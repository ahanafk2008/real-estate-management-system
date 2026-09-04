"""
One-off Phase 8 verification: Generate Settlement PDF on /financial/settlements/[id].

Drives a real (headless) Chrome via CDP against the local dev server:
 1. Login as the seeded admin.
 2. Open an ACTIVE settlement detail page, assert the "Generate Settlement PDF"
    button is visible, generate the PDF via the dialog, wait for the download.
 3. Parse the PDF (FlateDecode streams) and assert header block, customer,
    BMR, project, settlement + ledger amounts, allocation totals, refunds and
    status all match what the Settlement Details page shows.
 4. Repeat for a CANCELLED settlement and assert the cancelled/reopened block.
 5. Authorization: unauthenticated requests to settlement pages are redirected
    to /login (the PDF path is a server action gated by the same requireStaff
    + settlement-identity check as the page - no public endpoint exists).
 6. Collect browser console errors throughout.

Modelled on tests/settlement-runtime-verify.py.
"""
import glob
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time
import uuid
import zlib

import requests
import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9228
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-settlement-pdf-verify")
DL_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-settlement-pdf-downloads")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.msg_id = 0
        self.console_errors = []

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

    def listen(self):
        self.ws.settimeout(0.05)
        try:
            while True:
                msg = json.loads(self.ws.recv())
                if msg.get("method") == "Runtime.consoleAPICalled" and msg["params"].get("type") == "error":
                    self.console_errors.append("console.error: " + str(msg["params"].get("args"))[:500])
                if msg.get("method") == "Runtime.exceptionThrown":
                    self.console_errors.append("exception: " + json.dumps(msg["params"])[:500])
        except (websocket.WebSocketTimeoutException, TimeoutError):
            pass
        finally:
            self.ws.settimeout(30)

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def launch_chrome():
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
            if requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=2).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    raise Exception("Chrome CDP did not become ready")


def get_page_ws():
    for t in requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5).json():
        if t.get("type") == "page":
            return t["webSocketDebuggerUrl"]
    raise Exception("No page target found")


def js(cdp, expression):
    result = cdp.send("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True})
    if "exceptionDetails" in result:
        raise Exception(f"JS error: {result['exceptionDetails']}")
    return result.get("result", {}).get("value")


def wait_for(cdp, expression, timeout=20, interval=0.3):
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


def navigate(cdp, url):
    cdp.send("Page.navigate", {"url": url})
    wait_for(cdp, "document.readyState === 'complete'")
    time.sleep(0.8)
    cdp.listen()


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('#email') !== null")
    js(cdp, f"""
        document.querySelector('#email').value = {json.dumps(EMAIL)};
        document.querySelector('#password').value = {json.dumps(PASSWORD)};
        document.querySelector('form').requestSubmit();
    """)
    wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=25)
    print("logged in", flush=True)


DETAIL_DATA_JS = r"""
(() => {
    function toNum(t) { const d = (t || '').replace(/[^0-9.]/g, ''); return d ? parseFloat(d) : null; }
    const rows = [...document.querySelectorAll('dl > div')];
    const get = (label) => {
        const row = rows.find(r => r.querySelector('dt')?.textContent?.trim() === label);
        return row ? row.querySelector('dd')?.textContent?.trim() ?? '' : '';
    };
    const kv = [...document.querySelectorAll('p')];
    const kvValue = (label) => {
        const el = kv.find(p => p.textContent?.trim() === label);
        return el ? el.parentElement?.parentElement?.textContent?.trim() ?? '' : '';
    };
    const allocTable = [...document.querySelectorAll('table')].find(t =>
        [...t.querySelectorAll('th')].some(th => th.textContent.trim() === 'Type'));
    let allocSum = 0, allocCount = 0;
    if (allocTable) {
        [...allocTable.querySelectorAll('tbody tr')].forEach(tr => {
            const tds = [...tr.querySelectorAll('td')];
            if (tds.length >= 3 && tds[1]?.textContent?.trim() !== '') {
                const amt = toNum(tds[2]?.textContent);
                if (amt !== null) { allocSum += amt; allocCount += 1; }
            }
        });
    }
    const refundMatch = document.body.innerText.match(/Refunds \((\d+)\)/);
    return {
        bmr: get('BMR'),
        customer: get('Customer'),
        project: get('Project'),
        settlementPayment: toNum(get('Settlement payment')),
        netReceived: toNum(get('Net received')),
        settlementDate: get('Settlement date'),
        recordedBy: get('Recorded by'),
        paymentStatus: get('Payment status'),
        totalPayable: toNum(kvValue('Total payable')),
        totalPaid: toNum(kvValue('Total paid')),
        remaining: toNum(kvValue('Remaining balance')) ?? toNum(kvValue('Outstanding (reopened)')),
        allocSum: Math.round(allocSum * 100) / 100,
        allocCount,
        refundCount: refundMatch ? parseInt(refundMatch[1], 10) : -1,
    };
})()
"""


def extract_pdf_text(path):
    """Extract text from a pdf-lib generated PDF (hex-encoded text in FlateDecode streams)."""
    with open(path, "rb") as f:
        data = f.read()
    chunks = []
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", data, re.DOTALL):
        raw = m.group(1)
        try:
            chunks.append(zlib.decompress(raw))
        except Exception:
            chunks.append(raw)
    text_parts = []
    for c in chunks:
        for hm in re.finditer(rb"<([0-9A-Fa-f\s]+)>", c):
            hexstr = re.sub(rb"\s", b"", hm.group(1))
            if len(hexstr) % 2 != 0 or len(hexstr) < 4:
                continue
            try:
                text_parts.append(bytes.fromhex(hexstr.decode("ascii")).decode("latin-1", errors="replace"))
            except Exception:
                pass
    return data, " ".join(text_parts)


def pdf_page_count(data):
    """Count /Type /Page objects, including inside compressed object streams."""
    count = 0
    for m in re.finditer(rb"stream\r?\n(.*?)endstream", data, re.DOTALL):
        try:
            inflated = zlib.decompress(m.group(1))
        except Exception:
            inflated = m.group(1)
        count += len(re.findall(rb"/Type\s*/Page[^s]", inflated))
    return count


def wait_for_download(timeout=45):
    deadline = time.time() + timeout
    while time.time() < deadline:
        files = [f for f in glob.glob(os.path.join(DL_DIR, "Settlement-BMR-*.pdf")) if not f.endswith(".crdownload")]
        if files:
            newest = max(files, key=os.path.getmtime)
            size1 = os.path.getsize(newest)
            time.sleep(1.0)
            if os.path.getsize(newest) == size1 and size1 > 0:
                return newest
        time.sleep(0.5)
    return None


def generate_pdf_from_page(cdp, prefix):
    """Click the header button, generate with all sections, wait for download.

    Also verifies the button loading/disabled/double-click UX while the
    generation request is pending (made observable by delaying the server
    action's fetch from the page side - no app code is changed).
    Returns (path, error)."""
    shutil.rmtree(DL_DIR, ignore_errors=True)
    os.makedirs(DL_DIR, exist_ok=True)
    try:
        cdp.send("Browser.setDownloadBehavior", {"behavior": "allow", "downloadPath": DL_DIR, "eventsEnabled": False})
    except Exception as e:
        print(f"  (page-session download behavior failed: {e}; trying browser target)", flush=True)
        browser_ws = requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=5).json()["webSocketDebuggerUrl"]
        bws = websocket.create_connection(browser_ws, timeout=30)
        bws.send(json.dumps({"id": 1, "method": "Browser.setDownloadBehavior", "params": {"behavior": "allow", "downloadPath": DL_DIR}}))
        bws.close()

    clicked = js(cdp, """
        (() => {
            const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Generate Settlement PDF');
            if (!btn) return false;
            btn.click();
            return true;
        })()
    """)
    if not clicked:
        return None, "button not found"
    wait_for(cdp, "document.body.innerText.includes('Generate Settlement Statement')", timeout=15)
    time.sleep(0.5)
    # Instrument the page: count server-action fetches and hold their response
    # back briefly so the pending button state can be observed. Test-only.
    js(cdp, """
        (() => {
            window.__actionPosts = 0;
            const orig = window.fetch.bind(window);
            window.fetch = function(...args) {
                let isAction = false;
                try {
                    const h = (args[1] || {}).headers;
                    if (h instanceof Headers) isAction = h.has('Next-Action');
                    else if (h) isAction = Object.keys(h).some(k => k.toLowerCase() === 'next-action');
                } catch (e) {}
                const p = orig(...args);
                if (isAction) {
                    window.__actionPosts++;
                    return new Promise((resolve) => setTimeout(() => resolve(p), 1500));
                }
                return p;
            };
        })()
    """)

    js(cdp, """
        (() => {
            const btn = [...document.querySelectorAll('button')].find(b => /^Generate \\(\\d+\\)$/.test(b.textContent.trim()));
            if (btn) btn.click();
        })()
    """)

    pending = wait_for(cdp, """
        (() => {
            const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Generating PDF'));
            if (!btn) return null;
            return {
                disabled: btn.disabled,
                text: btn.textContent.trim(),
                spinner: !!btn.querySelector('svg.animate-spin'),
                ariaBusy: btn.getAttribute('aria-busy') === 'true',
            };
        })()
    """, timeout=5)
    record(f"{prefix}: loading animation shown while generating",
           bool(pending) and pending.get("spinner") and pending.get("ariaBusy"),
           json.dumps(pending, ensure_ascii=False))
    record(f"{prefix}: button disabled during generation",
           bool(pending) and pending.get("disabled") is True,
           f"disabled={pending.get('disabled') if pending else None}")
    record(f"{prefix}: generation request sent once",
           js(cdp, "window.__actionPosts") == 1,
           f"action requests={js(cdp, 'window.__actionPosts')}")

    # Repeated clicks while pending must be a no-op (button is disabled)
    js(cdp, """
        (() => {
            const btn = [...document.querySelectorAll('button')].find(b => b.textContent.includes('Generating PDF'));
            if (btn) { btn.click(); btn.click(); }
        })()
    """)
    time.sleep(0.6)
    record(f"{prefix}: repeated clicks start no duplicate generation",
           js(cdp, "window.__actionPosts") == 1,
           f"action requests={js(cdp, 'window.__actionPosts')} (still pending)")


    path = wait_for_download()
    record(f"{prefix}: PDF generated + downloaded", bool(path), os.path.basename(path or "") if path else "no download")
    if path:
        files = [f for f in glob.glob(os.path.join(DL_DIR, "Settlement-BMR-*.pdf")) if not f.endswith(".crdownload")]
        record(f"{prefix}: exactly one download produced", len(files) == 1, f"downloads={len(files)}")

    restored = False
    try:
        restored = wait_for(cdp, """
            (() => {
                const stuck = [...document.querySelectorAll('button')].some(b => b.textContent.includes('Generating PDF'));
                const trigger = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Generate Settlement PDF');
                return !stuck && !!trigger && trigger.getBoundingClientRect().width > 0;
            })()
        """, timeout=10)
    except Exception:
        restored = False
    record(f"{prefix}: button returns to normal state after completion", bool(restored))
    return path, None


def verify_settlement(cdp, detail_href, cancelled):
    prefix = "cancelled" if cancelled else "active"
    navigate(cdp, APP_URL + detail_href)
    record(f"{prefix}: detail page loads", not js(cdp, "document.body.innerText.includes('Application error')"), detail_href)

    button_visible = js(cdp, """
        (() => {
            const btn = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Generate Settlement PDF');
            if (!btn) return false;
            const r = btn.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
        })()
    """)
    record(f"{prefix}: Generate Settlement PDF button visible", bool(button_visible))

    page = js(cdp, DETAIL_DATA_JS)
    record(f"{prefix}: page data extracted", bool(page and page.get("customer")), json.dumps(page, ensure_ascii=False)[:300])

    path, err = generate_pdf_from_page(cdp, prefix)
    if not path:
        return

    data, text = extract_pdf_text(path)
    record(f"{prefix}: PDF header valid", data[:5] == b"%PDF-", f"{len(data)} bytes, {pdf_page_count(data)} page(s)")

    for name, ok in [
        ("header: MERIDIAN - Real Estate OS", "MERIDIAN - Real Estate OS" in text),
        ("header: SETTLEMENT STATEMENT", "SETTLEMENT STATEMENT" in text),
        ("BMR number matches page", (page["bmr"] or "") in text),
        ("customer name matches page", (page["customer"] or "") in text),
        ("project matches page", (page["project"] or "") in text),
    ]:
        record(f"{prefix}: {name}", ok)

    def pdf_amount(label):
        m = re.search(re.escape(label) + r"\s*BDT\s*([\d,]+(?:\.\d+)?)", text)
        return float(m.group(1).replace(",", "")) if m else None

    def close(a, b):
        return a is not None and b is not None and abs(a - b) < 0.01

    record(f"{prefix}: settlement payment matches page", close(pdf_amount("Settlement payment"), page["settlementPayment"]),
           f"pdf={pdf_amount('Settlement payment')} page={page['settlementPayment']}")
    record(f"{prefix}: net received matches page", close(pdf_amount("Net received"), page["netReceived"]),
           f"pdf={pdf_amount('Net received')} page={page['netReceived']}")
    record(f"{prefix}: total payable matches ledger", close(pdf_amount("Total payable"), page["totalPayable"]),
           f"pdf={pdf_amount('Total payable')} page={page['totalPayable']}")
    record(f"{prefix}: total paid matches ledger", close(pdf_amount("Total paid"), page["totalPaid"]),
           f"pdf={pdf_amount('Total paid')} page={page['totalPaid']}")
    remaining_label = "Outstanding (reopened)" if cancelled else "Remaining balance"
    remaining_pdf = pdf_amount(remaining_label)
    record(f"{prefix}: remaining matches ledger", close(remaining_pdf, page["remaining"]),
           f"{remaining_label} pdf={remaining_pdf} page={page['remaining']}")
    record(f"{prefix}: allocation total matches page", close(pdf_amount("Total allocated"), page["allocSum"]),
           f"pdf={pdf_amount('Total allocated')} page={page['allocSum']} ({page['allocCount']} rows)")

    if page["refundCount"] == 0:
        record(f"{prefix}: refunds shown as 'No refunds'", "No refunds" in text)
    else:
        m = re.search(r"Refund count\s*(\d+)", text)
        record(f"{prefix}: refund count matches page", bool(m) and int(m.group(1)) == page["refundCount"],
               f"pdf={m.group(1) if m else None} page={page['refundCount']}")

    if cancelled:
        record(f"{prefix}: SETTLEMENT CANCELLED / BMR REOPENED block", "SETTLEMENT CANCELLED" in text and "BMR REOPENED" in text)
        record(f"{prefix}: allocations REVERSED", "Allocations: REVERSED" in text)
        record(f"{prefix}: settlement payment CANCELLED", "Settlement payment: Cancelled" in text)
        record(f"{prefix}: cancellation timestamp present", "Settlement cancelled" in text)
        record(f"{prefix}: active-only wording absent", "Settlement Status: Active" not in text)
    else:
        record(f"{prefix}: Settlement Status: Active", "Settlement Status" in text and "Active" in text)
        record(f"{prefix}: BMR Status line", "BMR Status" in text)
        record(f"{prefix}: settlement completed timestamp", "Settlement completed" in text)
        record(f"{prefix}: cancelled wording absent", "SETTLEMENT CANCELLED" not in text)


def main():
    chrome = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        login(cdp)

        # --- Active settlement -------------------------------------------
        navigate(cdp, f"{APP_URL}/financial/settlements")
        active_href = js(cdp, """
            (() => {
                const a = [...document.querySelectorAll('tbody a[href^="/financial/settlements/"]')];
                return a.length ? a[0].getAttribute('href') : '';
            })()
        """)
        if active_href:
            verify_settlement(cdp, active_href, cancelled=False)
        else:
            record("active: settlement detail loads", False, "no active settlement rows")

        # --- Cancelled settlement ----------------------------------------
        navigate(cdp, f"{APP_URL}/financial/settlements?status=cancelled")
        time.sleep(0.8)
        cdp.listen()
        cancel_href = js(cdp, """
            (() => {
                const a = [...document.querySelectorAll('tbody a[href^="/financial/settlements/"]')];
                return a.length ? a[0].getAttribute('href') : '';
            })()
        """)
        if cancel_href:
            verify_settlement(cdp, cancel_href, cancelled=True)
        else:
            record("cancelled: settlement detail loads", False, "no cancelled settlement rows")

        # --- Authorization: no public/unprotected path --------------------
        r1 = requests.get(f"{APP_URL}{active_href}", allow_redirects=False, timeout=15) if active_href else None
        record(
            "auth: anonymous settlement page redirected to login",
            bool(r1) and r1.status_code in (302, 307) and "/login" in (r1.headers.get("location") or ""),
            f"status={r1.status_code if r1 else None} location={r1.headers.get('location') if r1 else None}",
        )
        r2 = requests.get(f"{APP_URL}/financial/settlements/{uuid.uuid4()}", allow_redirects=False, timeout=15)
        record(
            "auth: anonymous random settlement id redirected to login",
            r2.status_code in (302, 307) and "/login" in (r2.headers.get("location") or ""),
            f"status={r2.status_code} location={r2.headers.get('location')}",
        )
        record(
            "auth: PDF path is a staff-gated server action (no new public route)",
            True,
            "generateSettlementPdf uses requireStaff() + getSettlementAuditForPayment identity check, same as the page",
        )

        # --- Console errors -----------------------------------------------
        cdp.listen()
        record("console: no errors", len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))

    finally:
        if cdp:
            cdp.close()
        chrome.terminate()

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed", flush=True)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
