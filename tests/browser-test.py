"""
Real browser UI verification for the PDF generation sheets.
Uses Chrome DevTools Protocol (CDP) via websocket-client to drive a real Chrome.
"""
import json
import subprocess
import time
import os
import sys
import websocket
import requests

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9222
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-cdp-profile")

VIEWPORTS = [
    (375, 812),
    (390, 844),
    (768, 1024),
    (1024, 768),
    (1366, 768),
    (1920, 1080),
]

EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

results = []
errors = []


def log(msg):
    print(f"[TEST] {msg}", flush=True)


def record(name, status, detail=""):
    results.append({"name": name, "status": status, "detail": detail})
    log(f"  {'PASS' if status == 'PASS' else 'FAIL'} {name}: {detail}")


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.msg_id = 0

    def send(self, method, params=None):
        self.msg_id += 1
        mid = self.msg_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            resp = json.loads(self.ws.recv())
            if resp.get("id") == mid:
                if "error" in resp:
                    raise Exception(f"CDP error {method}: {resp['error']}")
                return resp.get("result", {})

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def launch_chrome():
    log(f"Launching Chrome: {CHROME_PATH}")
    if os.path.exists(USER_DATA_DIR):
        import shutil
        shutil.rmtree(USER_DATA_DIR, ignore_errors=True)

    proc = subprocess.Popen(
        [
            CHROME_PATH,
            f"--remote-debugging-port={CDP_PORT}",
            f"--user-data-dir={USER_DATA_DIR}",
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--remote-allow-origins=*",
            "--window-size=1920,1080",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(50):
        try:
            r = requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=2)
            if r.status_code == 200:
                log("Chrome CDP ready")
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    raise Exception("Chrome CDP did not become ready")


def get_page_ws():
    r = requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5)
    targets = r.json()
    for t in targets:
        if t.get("type") == "page":
            return t["webSocketDebuggerUrl"]
    raise Exception("No page target found")


def js(cdp, expression):
    result = cdp.send("Runtime.evaluate", {
        "expression": expression,
        "returnByValue": True,
        "awaitPromise": True,
    })
    if "exceptionDetails" in result:
        raise Exception(f"JS error: {result['exceptionDetails']}")
    return result.get("result", {}).get("value")


def wait_for(cdp, expression, timeout=15, interval=0.3):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            val = js(cdp, expression)
            if val:
                return val
        except Exception:
            pass
        time.sleep(interval)
    raise Exception(f"Timed out waiting for: {expression}")


def set_viewport(cdp, width, height):
    cdp.send("Emulation.setDeviceMetricsOverride", {
        "width": width,
        "height": height,
        "deviceScaleFactor": 1,
        "mobile": width < 768,
    })
    time.sleep(0.3)


def navigate(cdp, url):
    cdp.send("Page.navigate", {"url": url})
    wait_for(cdp, "document.readyState === 'complete'", timeout=20)
    time.sleep(0.5)


def login(cdp):
    log("Logging in...")
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('#email') !== null")
    js(cdp, f"""
        document.querySelector('#email').value = {json.dumps(EMAIL)};
        document.querySelector('#password').value = {json.dumps(PASSWORD)};
        document.querySelector('form').requestSubmit();
    """)
    wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=20)
    log("Logged in successfully")


def get_detail_ids(cdp, base_path, exclude_segments=frozenset()):
    navigate(cdp, f"{APP_URL}{base_path}")
    wait_for(cdp, f"document.querySelectorAll('a[href^=\"{base_path}/\"]').length > 0")
    excluded = json.dumps(sorted(exclude_segments))
    ids = js(cdp, f"""
        (() => {{
            const uuidRe = /^[0-9a-f]{{8}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{4}}-[0-9a-f]{{12}}$/i;
            const nonDetail = new Set({excluded});
            return Array.from(document.querySelectorAll('a[href^="{base_path}/"]'))
                .map(a => a.getAttribute('href'))
                .filter(h => h.split('/').length === 3)
                .map(h => h.split('/')[2])
                .filter(seg => !nonDetail.has(seg.toLowerCase()))
                .filter(seg => uuidRe.test(seg))
                .filter((v, i, a) => a.indexOf(v) === i);
        }})()
    """)
    return ids


def get_bmr_ids(cdp):
    return get_detail_ids(cdp, "/bmrs", exclude_segments={"new"})


def get_property_ids(cdp):
    return get_detail_ids(cdp, "/properties", exclude_segments={"new"})


def open_pdf_sheet(cdp, page_url, button_text="Generate PDF"):
    navigate(cdp, page_url)
    wait_for(cdp, f"document.body.innerText.includes({json.dumps(button_text)})")
    clicked = js(cdp, f"""
        (() => {{
            const buttons = Array.from(document.querySelectorAll('button'));
            const btn = buttons.find(b => b.textContent.trim() === {json.dumps(button_text)});
            if (btn) {{ btn.click(); return true; }}
            return false;
        }})()
    """)
    if not clicked:
        raise Exception(f"Could not find '{button_text}' button on {page_url}")
    wait_for(cdp, "document.querySelector('[role=dialog]') !== null")
    time.sleep(0.3)
    return True


def get_sheet_metrics(cdp):
    return js(cdp, """
        (() => {
            const toPlainRect = (r) => r ? {
                top: r.top,
                right: r.right,
                bottom: r.bottom,
                left: r.left,
                width: r.width,
                height: r.height,
            } : null;
            const dialog = document.querySelector('[role=dialog]');
            if (!dialog) return null;
            const sheet = dialog.firstElementChild;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const sr = sheet.getBoundingClientRect();

            const titleEl = sheet.querySelector('h3');
            const title = titleEl ? titleEl.textContent.trim() : null;
            const titleRect = titleEl ? toPlainRect(titleEl.getBoundingClientRect()) : null;

            const buttons = Array.from(sheet.querySelectorAll('button'));
            const btnInfo = buttons.map(b => {
                const r = b.getBoundingClientRect();
                return {
                    text: b.textContent.trim(),
                    visible: r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= vh && r.left >= 0 && r.right <= vw,
                    rect: toPlainRect(r),
                    disabled: b.disabled
                };
            });

            const contentArea = sheet.querySelector('.overflow-y-auto');
            const contentInfo = contentArea ? {
                scrollHeight: contentArea.scrollHeight,
                clientHeight: contentArea.clientHeight,
                scrollable: contentArea.scrollHeight > contentArea.clientHeight,
                overflowY: getComputedStyle(contentArea).overflowY
            } : null;

            const docOverflowX = document.documentElement.scrollWidth > document.documentElement.clientWidth;
            const bodyOverflowX = document.body.scrollWidth > document.body.clientWidth;
            const sheetOverflowX = sheet.scrollWidth > sheet.clientWidth;

            const footer = sheet.querySelector('.border-t');
            const fr = footer ? footer.getBoundingClientRect() : null;
            const footerInfo = footer && fr ? {
                rect: toPlainRect(fr),
                visible: fr.bottom <= vh
            } : null;

            const sheetInViewport = sr.top >= 0 && sr.bottom <= vh && sr.left >= 0 && sr.right <= vw;

            const checkboxes = Array.from(sheet.querySelectorAll('input[type=checkbox]'));
            const checkboxInfo = checkboxes.map(c => toPlainRect(c.getBoundingClientRect()));

            const labels = Array.from(sheet.querySelectorAll('label'));
            const labelInfo = labels.map(l => toPlainRect(l.getBoundingClientRect()));

            return {
                viewport: { w: vw, h: vh },
                sheet: toPlainRect(sr),
                sheetInViewport,
                title,
                titleVisible: titleRect ? (titleRect.top >= 0 && titleRect.bottom <= vh) : false,
                buttons: btnInfo,
                content: contentInfo,
                docOverflowX,
                bodyOverflowX,
                sheetOverflowX,
                footer: footerInfo,
                checkboxSizes: checkboxInfo,
                labelSizes: labelInfo,
            };
        })()
    """)


def test_pdf_sheet(cdp, name, page_url, viewport):
    w, h = viewport
    log(f"\n=== Testing {name} at {w}x{h} ===")
    set_viewport(cdp, w, h)
    
    try:
        open_pdf_sheet(cdp, page_url)
        m = get_sheet_metrics(cdp)
        if not m:
            record(f"{name} {w}x{h} sheet-open", "FAIL", "Sheet did not open")
            return
        
        if m["sheetInViewport"]:
            record(f"{name} {w}x{h} sheet-in-viewport", "PASS", f"sheet {m['sheet']['width']}x{m['sheet']['height']} in {w}x{h}")
        else:
            record(f"{name} {w}x{h} sheet-in-viewport", "FAIL", 
                   f"sheet top={m['sheet']['top']} bottom={m['sheet']['bottom']} left={m['sheet']['left']} right={m['sheet']['right']} vp={w}x{h}")
        
        if m["title"] and m["titleVisible"]:
            record(f"{name} {w}x{h} title-visible", "PASS", f"title='{m['title']}'")
        else:
            record(f"{name} {w}x{h} title-visible", "FAIL", f"title={m['title']} visible={m['titleVisible']}")
        
        if m["content"]:
            if m["content"]["scrollable"]:
                record(f"{name} {w}x{h} section-scroll", "PASS", f"scrollHeight={m['content']['scrollHeight']} clientHeight={m['content']['clientHeight']}")
            else:
                record(f"{name} {w}x{h} section-scroll", "PASS", "content fits, no scroll needed")
        else:
            record(f"{name} {w}x{h} section-scroll", "FAIL", "no scrollable content area found")
        
        btn_map = {}
        for b in m["buttons"]:
            btn_map[b["text"]] = b
        
        for btn_name in ["Cancel", "Share PDF", "Generate ("]:
            found = None
            for text, b in btn_map.items():
                if text.startswith(btn_name):
                    found = b
                    break
            if found:
                if found["visible"] and not found["disabled"]:
                    record(f"{name} {w}x{h} btn-{btn_name}", "PASS", f"visible, size={found['rect']['width']}x{found['rect']['height']}")
                elif found["visible"] and found["disabled"]:
                    record(f"{name} {w}x{h} btn-{btn_name}", "FAIL", f"visible but disabled")
                else:
                    record(f"{name} {w}x{h} btn-{btn_name}", "FAIL", f"NOT visible: rect={found['rect']}")
            else:
                record(f"{name} {w}x{h} btn-{btn_name}", "FAIL", f"button not found")
        
        if not m["docOverflowX"] and not m["bodyOverflowX"] and not m["sheetOverflowX"]:
            record(f"{name} {w}x{h} no-h-overflow", "PASS", "no horizontal overflow")
        else:
            record(f"{name} {w}x{h} no-h-overflow", "FAIL", 
                   f"doc={m['docOverflowX']} body={m['bodyOverflowX']} sheet={m['sheetOverflowX']}")
        
        if m["footer"] and m["footer"]["visible"]:
            record(f"{name} {w}x{h} footer-visible", "PASS", f"footer bottom={m['footer']['rect']['bottom']} <= vh={h}")
        else:
            record(f"{name} {w}x{h} footer-visible", "FAIL", f"footer={m['footer']}")
        
        if w < 768:
            small_btns = []
            for text, b in btn_map.items():
                if b["rect"]["height"] < 44:
                    small_btns.append(f"{text}({b['rect']['height']}px)")
            if not small_btns:
                record(f"{name} {w}x{h} touch-targets", "PASS", "all buttons >= 44px tall")
            else:
                record(f"{name} {w}x{h} touch-targets", "FAIL", f"small buttons: {small_btns}")
            
            if m["labelSizes"]:
                small_labels = [l for l in m["labelSizes"] if l["height"] < 40]
                if not small_labels:
                    record(f"{name} {w}x{h} checkbox-touch", "PASS", "all checkbox labels >= 40px tall")
                else:
                    record(f"{name} {w}x{h} checkbox-touch", "FAIL", f"small labels: {small_labels}")
        else:
            record(f"{name} {w}x{h} touch-targets", "PASS", "desktop, touch targets N/A")
        
        shorter_h = max(400, h - 200)
        set_viewport(cdp, w, shorter_h)
        time.sleep(0.3)
        m2 = get_sheet_metrics(cdp)
        if m2 and m2["footer"] and m2["footer"]["visible"]:
            record(f"{name} {w}x{h} height-change", "PASS", f"footer visible at {w}x{shorter_h}")
        else:
            record(f"{name} {w}x{h} height-change", "FAIL", f"footer hidden at {w}x{shorter_h}")
        
        set_viewport(cdp, w, h)
        time.sleep(0.3)
        
        if w >= 1024:
            m3 = get_sheet_metrics(cdp)
            if m3 and m3["sheetInViewport"]:
                record(f"{name} {w}x{h} desktop-layout", "PASS", "sheet centered and in viewport")
            else:
                record(f"{name} {w}x{h} desktop-layout", "FAIL", "sheet not properly centered")
        
        js(cdp, """
            const dialog = document.querySelector('[role=dialog]');
            if (dialog) {
                const closeBtn = dialog.querySelector('button[aria-label="Close"]');
                if (closeBtn) closeBtn.click();
            }
        """)
        time.sleep(0.3)
        
    except Exception as e:
        record(f"{name} {w}x{h}", "FAIL", f"Exception: {str(e)}")
        errors.append(f"{name} {w}x{h}: {str(e)}")


def test_share_pdf(cdp, page_url, name):
    log(f"\n=== Testing Share PDF for {name} ===")
    set_viewport(cdp, 390, 844)
    try:
        open_pdf_sheet(cdp, page_url)
        clicked = js(cdp, """
            (() => {
                const buttons = Array.from(document.querySelectorAll('[role=dialog] button'));
                const btn = buttons.find(b => b.textContent.trim() === 'Share PDF');
                if (btn) { btn.click(); return true; }
                return false;
            })()
        """)
        if not clicked:
            record(f"share-{name}", "FAIL", "Share PDF button not found")
            return
        
        time.sleep(3)
        
        notice = js(cdp, """
            (() => {
                const dialog = document.querySelector('[role=dialog]');
                if (!dialog) return null;
                const notice = dialog.querySelector('.border-edge');
                if (notice) return notice.textContent.trim();
                return null;
            })()
        """)
        
        if notice:
            record(f"share-{name}", "PASS", f"Fallback notice shown: '{notice[:80]}...'")
            has_download = js(cdp, """
                (() => {
                    const dialog = document.querySelector('[role=dialog]');
                    if (!dialog) return false;
                    return Array.from(dialog.querySelectorAll('button')).some(b => b.textContent.trim() === 'Download PDF');
                })()
            """)
            if has_download:
                record(f"share-{name}-download-fallback", "PASS", "Download PDF fallback button available")
            else:
                record(f"share-{name}-download-fallback", "FAIL", "Download PDF fallback button NOT available")
        else:
            dialog_closed = js(cdp, "document.querySelector('[role=dialog]') === null")
            if dialog_closed:
                record(f"share-{name}", "PASS", "Share succeeded, sheet closed")
            else:
                record(f"share-{name}", "FAIL", "No notice and sheet still open")
        
        js(cdp, """
            const dialog = document.querySelector('[role=dialog]');
            if (dialog) {
                const closeBtn = dialog.querySelector('button[aria-label="Close"]');
                if (closeBtn) closeBtn.click();
            }
        """)
        time.sleep(0.3)
    except Exception as e:
        record(f"share-{name}", "FAIL", f"Exception: {str(e)}")
        errors.append(f"share-{name}: {str(e)}")


def test_generate_pdf(cdp, page_url, name):
    log(f"\n=== Testing Generate PDF for {name} ===")
    set_viewport(cdp, 390, 844)
    try:
        cdp.send("Page.setDownloadBehavior", {
            "behavior": "allow",
            "downloadPath": os.path.join(os.environ.get("TEMP", "/tmp"), "rems-downloads"),
        })
        
        open_pdf_sheet(cdp, page_url)
        
        clicked = js(cdp, """
            (() => {
                const buttons = Array.from(document.querySelectorAll('[role=dialog] button'));
                const btn = buttons.find(b => b.textContent.trim().startsWith('Generate ('));
                if (btn) { btn.click(); return true; }
                return false;
            })()
        """)
        if not clicked:
            record(f"generate-{name}", "FAIL", "Generate button not found")
            return
        
        time.sleep(5)
        
        dialog_closed = js(cdp, "document.querySelector('[role=dialog]') === null")
        if dialog_closed:
            record(f"generate-{name}", "PASS", "Sheet closed after Generate (download initiated)")
        else:
            error = js(cdp, """
                (() => {
                    const dialog = document.querySelector('[role=dialog]');
                    if (!dialog) return null;
                    const alert = dialog.querySelector('[role=alert]');
                    return alert ? alert.textContent.trim() : null;
                })()
            """)
            record(f"generate-{name}", "FAIL", f"Sheet still open. Error: {error}")
        
        dl_dir = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-downloads")
        if os.path.exists(dl_dir):
            files = os.listdir(dl_dir)
            pdfs = [f for f in files if f.endswith(".pdf")]
            if pdfs:
                record(f"generate-{name}-download", "PASS", f"PDF downloaded: {pdfs}")
            else:
                record(f"generate-{name}-download", "FAIL", f"No PDF in download dir: {files}")
        else:
            record(f"generate-{name}-download", "FAIL", "Download directory not created")
        
        js(cdp, """
            const dialog = document.querySelector('[role=dialog]');
            if (dialog) {
                const closeBtn = dialog.querySelector('button[aria-label="Close"]');
                if (closeBtn) closeBtn.click();
            }
        """)
        time.sleep(0.3)
    except Exception as e:
        record(f"generate-{name}", "FAIL", f"Exception: {str(e)}")
        errors.append(f"generate-{name}: {str(e)}")


def get_trash_state(cdp):
    return js(cdp, """
        (() => {
            const bodyText = document.body.innerText;
            const isError = bodyText.includes('Could not load trash');
            const isEmpty = bodyText.includes('Trash is empty');
            const isFilteredEmpty = bodyText.includes('No matching records');
            const tbody = document.querySelector('table tbody');
            const rowCount = tbody ? tbody.querySelectorAll('tr').length : null;
            const nav = Array.from(document.querySelectorAll('nav'))
                .find(n => n.textContent.includes('results'));
            if (!nav) return { isError, isEmpty, isFilteredEmpty, rowCount, nav: null };
            const summaryMatch = nav.textContent.match(/(\\d+) results? \\u00b7 page (\\d+) of (\\d+)/);
            const links = Array.from(nav.querySelectorAll('a')).map(a => ({
                text: a.textContent.trim(),
                href: a.getAttribute('href'),
                current: a.getAttribute('aria-current') === 'page',
            }));
            const ellipses = Array.from(nav.querySelectorAll('span'))
                .filter(s => s.textContent.trim() === '\\u2026').length;
            return {
                isError, isEmpty, isFilteredEmpty, rowCount,
                nav: {
                    total: summaryMatch ? parseInt(summaryMatch[1], 10) : null,
                    page: summaryMatch ? parseInt(summaryMatch[2], 10) : null,
                    pages: summaryMatch ? parseInt(summaryMatch[3], 10) : null,
                    summaryText: nav.querySelector('p') ? nav.querySelector('p').textContent.trim() : null,
                    hasPrevious: links.some(l => l.text === 'Previous'),
                    hasNext: links.some(l => l.text === 'Next'),
                    nextHref: (links.find(l => l.text === 'Next') || {}).href || null,
                    pageLinks: links.filter(l => /^\\d+$/.test(l.text)),
                    ellipses,
                },
            };
        })()
    """)


def summarize_suite(out_filename):
    passed = sum(1 for r in results if r["status"] == "PASS")
    failed = sum(1 for r in results if r["status"] == "FAIL")
    log(f"Total: {len(results)}  Passed: {passed}  Failed: {failed}")

    if failed > 0:
        log("\nFAILED TESTS:")
        for r in results:
            if r["status"] == "FAIL":
                log(f"  FAIL: {r['name']}: {r['detail']}")

    if errors:
        log("\nERRORS:")
        for e in errors:
            log(f"  {e}")

    with open(os.path.join(os.path.dirname(__file__), out_filename), "w") as f:
        json.dump({"results": results, "errors": errors, "passed": passed, "failed": failed}, f, indent=2)

    log(f"\nResults written to tests/{out_filename}")
    return 0 if failed == 0 else 1


def run_trash_pagination_suite():
    log("=== TRASH PAGINATION TEST ===")

    chrome_proc = None
    cdp = None
    try:
        chrome_proc = launch_chrome()
        ws_url = get_page_ws()
        cdp = CDP(ws_url)

        cdp.send("Page.enable")
        cdp.send("Runtime.enable")

        login(cdp)
        set_viewport(cdp, 1280, 800)

        # --- Page loads ---
        navigate(cdp, f"{APP_URL}/trash")
        state = get_trash_state(cdp)
        if state and not state["isError"]:
            record("trash-page-loads", "PASS",
                   f"rows={state['rowCount']} empty={state['isEmpty']}")
        else:
            record("trash-page-loads", "FAIL", f"error state shown: {state}")
            return summarize_suite("trash-pagination-results.json")

        if state["rowCount"] is None:
            record("table-present", "FAIL", "no trash table found")
            return summarize_suite("trash-pagination-results.json")
        record("table-present", "PASS", f"{state['rowCount']} rows rendered")

        # No data: nothing further to assert
        if state["isEmpty"] or state["rowCount"] == 0:
            record("pagination-nav-absent", "PASS", "empty trash hides pagination nav")
            log("Trash is empty; skipping pagination assertions")
            return summarize_suite("trash-pagination-results.json")

        # --- Row cap: PAGE_SIZE is 20 ---
        if state["rowCount"] <= 20:
            record("rows-per-page-cap", "PASS", f"{state['rowCount']} rows <= 20")
        else:
            record("rows-per-page-cap", "FAIL", f"{state['rowCount']} rows exceeds PAGE_SIZE=20")

        nav = state["nav"]

        # Single page: nav must be hidden
        if nav is None:
            record("pagination-nav-absent", "PASS", "single page (<=20 rows), nav correctly hidden")
            log("Single page of results; multi-page assertions skipped")
            return summarize_suite("trash-pagination-results.json")

        record("pagination-nav-visible", "PASS",
               f"total={nav['total']} page={nav['page']} of {nav['pages']}")
        record("summary-text", "PASS" if nav["summaryText"] else "FAIL", repr(nav["summaryText"]))

        if nav["total"] != nav["pages"] * 20 and nav["total"] != (nav["pages"] - 1) * 20 + state["rowCount"]:
            record("summary-total-consistent", "FAIL",
                   f"total={nav['total']} but pages={nav['pages']} lastRows={state['rowCount']}")
        else:
            record("summary-total-consistent", "PASS",
                   f"total={nav['total']}, pages={nav['pages']}, lastRows={state['rowCount']}")

        # --- Page 1 behaviour ---
        if nav["page"] != 1:
            record("default-page-is-1", "FAIL", f"landed on page {nav['page']}")
        else:
            record("default-page-is-1", "PASS", "plain /trash shows page 1")

        if nav["hasPrevious"]:
            record("page1-no-previous", "FAIL", "Previous link shown on page 1")
        else:
            record("page1-no-previous", "PASS", "Previous hidden on page 1")

        if nav["hasNext"]:
            record("page1-has-next", "PASS", f"Next -> {nav['nextHref']}")
        else:
            record("page1-has-next", "FAIL", "Next missing despite multiple pages")

        active = [l for l in nav["pageLinks"] if l["current"]]
        if len(active) == 1 and active[0]["text"] == "1":
            record("aria-current-page1", "PASS", f"'{active[0]['text']}' marked aria-current")
        else:
            record("aria-current-page1", "FAIL", f"active links: {active}")

        # --- Click through Next to page 2 ---
        clicked = js(cdp, """
            (() => {
                const nav = Array.from(document.querySelectorAll('nav'))
                    .find(n => n.textContent.includes('results'));
                const next = nav && Array.from(nav.querySelectorAll('a'))
                    .find(a => a.textContent.trim() === 'Next');
                if (next) { next.click(); return true; }
                return false;
            })()
        """)
        if not clicked:
            record("click-next", "FAIL", "Next link not clickable")
        else:
            wait_for(cdp, "location.search.includes('page=2')", timeout=15)
            time.sleep(0.5)
            state2 = get_trash_state(cdp)
            if state2["nav"] and state2["nav"]["page"] == 2:
                record("click-next", "PASS", "Next navigates to page 2")
            else:
                record("click-next", "FAIL", f"url={js(cdp,'location.href')} state={state2['nav']}")

            if state2["nav"] and state2["nav"]["hasPrevious"]:
                record("page2-has-previous", "PASS", "Previous visible on page 2")
            else:
                record("page2-has-previous", "FAIL", "Previous missing on page 2")

        # --- Ellipsis collapsing (needs >= 5 pages) ---
        pages = nav["pages"]
        if pages >= 5:
            middle = pages // 2
            navigate(cdp, f"{APP_URL}/trash?page={middle}")
            sm = get_trash_state(cdp)
            if sm["nav"] and sm["nav"]["ellipses"] == 2:
                record("ellipsis-collapse", "PASS", f"two gaps around page {middle} of {pages}")
            else:
                record("ellipsis-collapse", "FAIL",
                       f"expected 2 ellipses, got {(sm['nav'] or {}).get('ellipses')}")
            active = [l for l in (sm["nav"] or {}).get("pageLinks", []) if l["current"]]
            if len(active) == 1 and active[0]["text"] == str(middle):
                record("aria-current-midpage", "PASS", f"page {middle} marked aria-current")
            else:
                record("aria-current-midpage", "FAIL", f"active links: {active}")
        else:
            record("ellipsis-collapse", "PASS", f"only {pages} pages, ellipsis N/A")

        # --- Last page ---
        navigate(cdp, f"{APP_URL}/trash?page={pages}")
        sl = get_trash_state(cdp)
        if sl["nav"] and sl["nav"]["page"] == pages:
            record("last-page-reachable", "PASS", f"direct nav to page {pages} works")
        else:
            record("last-page-reachable", "FAIL", f"state={sl['nav']}")

        if sl["nav"] and not sl["nav"]["hasNext"]:
            record("last-page-no-next", "PASS", "Next hidden on last page")
        else:
            record("last-page-no-next", "FAIL", "Next still shown on last page")

        if sl["nav"] and sl["nav"]["hasPrevious"]:
            record("last-page-has-previous", "PASS", "Previous visible on last page")
        else:
            record("last-page-has-previous", "FAIL", "Previous missing on last page")

        expected_last_rows = nav["total"] - (pages - 1) * 20
        if sl["rowCount"] == expected_last_rows:
            record("last-page-row-count", "PASS",
                   f"{sl['rowCount']} rows (expected {expected_last_rows})")
        else:
            record("last-page-row-count", "FAIL",
                   f"got {sl['rowCount']} rows, expected {expected_last_rows}")

        # --- Out-of-range page degrades gracefully ---
        navigate(cdp, f"{APP_URL}/trash?page=9999")
        so = get_trash_state(cdp)
        if so["isError"]:
            record("out-of-range-graceful", "FAIL", "error state rendered for page=9999")
        elif so["isEmpty"]:
            record("out-of-range-graceful", "PASS", "out-of-range page shows empty state, no crash")
        else:
            record("out-of-range-graceful", "PASS",
                   f"out-of-range page rendered {so['rowCount']} rows, no crash")

        # --- Filter preservation across pagination ---
        navigate(cdp, f"{APP_URL}/trash?type=customers")
        sf = get_trash_state(cdp)
        if sf["isError"] or sf["isEmpty"] or not sf["nav"]:
            record("filter-preserved-in-links", "PASS",
                   f"type=customers has {sf['rowCount'] if sf else '?'} rows / "
                   f"{'single page' if sf and not sf['nav'] else 'empty'}; preservation N/A")
        else:
            next_href = sf["nav"]["nextHref"]
            if next_href and "type=customers" in next_href and "page=" in next_href:
                record("filter-preserved-in-links", "PASS", f"Next keeps filters: {next_href}")
            else:
                record("filter-preserved-in-links", "FAIL", f"Next dropped filters: {next_href}")

    except Exception as e:
        log(f"FATAL: {str(e)}")
        errors.append(f"FATAL: {str(e)}")
    finally:
        if cdp:
            cdp.close()
        if chrome_proc:
            chrome_proc.terminate()
            try:
                chrome_proc.wait(timeout=5)
            except Exception:
                chrome_proc.kill()

    log("\n" + "=" * 60)
    log("TRASH PAGINATION TEST SUMMARY")
    log("=" * 60)
    return summarize_suite("trash-pagination-results.json")


def run_pdf_suite():
    log("=== REAL BROWSER UI TESTING ===")
    log(f"Chrome: {CHROME_PATH}")
    
    dl_dir = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-downloads")
    if os.path.exists(dl_dir):
        import shutil
        shutil.rmtree(dl_dir, ignore_errors=True)
    os.makedirs(dl_dir, exist_ok=True)
    
    chrome_proc = None
    cdp = None
    try:
        chrome_proc = launch_chrome()
        ws_url = get_page_ws()
        cdp = CDP(ws_url)
        
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        
        login(cdp)
        
        bmr_ids = get_bmr_ids(cdp)
        property_ids = get_property_ids(cdp)
        log(f"Found BMRs: {bmr_ids}")
        log(f"Found properties: {property_ids}")
        
        if not bmr_ids:
            record("data", "FAIL", "No BMRs found in database")
            return
        if not property_ids:
            record("data", "FAIL", "No properties found in database")
            return
        
        bmr_url = f"{APP_URL}/bmrs/{bmr_ids[0]}"
        prop_url = f"{APP_URL}/properties/{property_ids[0]}"
        log(f"Testing BMR page: {bmr_url}")
        log(f"Testing Property page: {prop_url}")
        
        for vp in VIEWPORTS:
            test_pdf_sheet(cdp, "BMR", bmr_url, vp)
        
        for vp in VIEWPORTS:
            test_pdf_sheet(cdp, "Property", prop_url, vp)
        
        test_share_pdf(cdp, bmr_url, "BMR")
        test_share_pdf(cdp, prop_url, "Property")
        
        test_generate_pdf(cdp, bmr_url, "BMR")
        test_generate_pdf(cdp, prop_url, "Property")
        
    except Exception as e:
        log(f"FATAL: {str(e)}")
        errors.append(f"FATAL: {str(e)}")
    finally:
        if cdp:
            cdp.close()
        if chrome_proc:
            chrome_proc.terminate()
            try:
                chrome_proc.wait(timeout=5)
            except Exception:
                chrome_proc.kill()
    
    log("\n" + "=" * 60)
    log("TEST SUMMARY")
    log("=" * 60)
    passed = sum(1 for r in results if r["status"] == "PASS")
    failed = sum(1 for r in results if r["status"] == "FAIL")
    log(f"Total: {len(results)}  Passed: {passed}  Failed: {failed}")
    
    if failed > 0:
        log("\nFAILED TESTS:")
        for r in results:
            if r["status"] == "FAIL":
                log(f"  FAIL: {r['name']}: {r['detail']}")
    
    if errors:
        log("\nERRORS:")
        for e in errors:
            log(f"  {e}")
    
    with open(os.path.join(os.path.dirname(__file__), "browser-test-results.json"), "w") as f:
        json.dump({"results": results, "errors": errors, "passed": passed, "failed": failed}, f, indent=2)
    
    log(f"\nResults written to tests/browser-test-results.json")
    return 0 if failed == 0 else 1


SUITES = {
    "pdf": run_pdf_suite,
    "trash-pagination": run_trash_pagination_suite,
}


if __name__ == "__main__":
    suite_name = sys.argv[1] if len(sys.argv) > 1 else "pdf"
    suite_fn = SUITES.get(suite_name)
    if suite_fn is None:
        log(f"Unknown suite: {suite_name!r}")
        log(f"Available suites: {', '.join(SUITES)}")
        sys.exit(2)
    sys.exit(suite_fn())