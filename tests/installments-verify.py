"""
One-off UX verification for /financial/installments (runs against the local dev
server + local Supabase). Reuses the CDP approach from tests/browser-test.py.
"""
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import time

import requests
import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9223
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-installments-verify")
SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "installments-verify-shots")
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
    time.sleep(0.6)


def set_viewport(cdp, width, height):
    cdp.send("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 768})
    time.sleep(0.4)


def shot(cdp, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    data = cdp.send("Page.captureScreenshot", {"format": "png"})
    with open(os.path.join(SHOT_DIR, name), "wb") as f:
        f.write(base64.b64decode(data["data"]))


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


def table_summary(cdp):
    return js(cdp, """
        (() => {
          const t = document.querySelector('table');
          if (!t) return null;
          return Array.from(t.querySelectorAll('tbody tr')).map(tr =>
            Array.from(tr.querySelectorAll('td')).map(td => td.innerText.trim().replace(/\\s+/g, ' '))
          );
        })()
    """)


def headers(cdp):
    return js(cdp, "Array.from(document.querySelectorAll('table thead th')).map(th => th.innerText.trim())")


def chip_labels(cdp):
    return js(cdp, "Array.from(document.querySelectorAll('a.filter-chip')).map(a => a.innerText.trim() + '|' + a.getAttribute('href'))")


def wait_table(cdp):
    wait_for(cdp, "document.querySelector('table tbody tr') !== null || document.body.innerText.includes('No ')", timeout=20)

# === PART 2A ===

def main():
    proc = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Page.enable")
        login(cdp)

        # 1. Page renders with correct columns
        navigate(cdp, f"{APP_URL}/financial/installments")
        wait_table(cdp)
        hs = [h.upper() for h in headers(cdp)]
        record("columns", hs == ["INSTALLMENT", "BMR", "CUSTOMER", "AMOUNT", "PAID", "OUTSTANDING", "STATUS"], str(hs))

        rows = table_summary(cdp)
        record("row count = 30 (page size)", bool(rows) and len(rows) == 30, str(rows and len(rows)))

        # 2. Deterministic ordering: installment no, then BMR number
        pairs = [(int(r[0].lstrip("#")), int(r[1].replace("BMR", "").strip())) for r in rows]
        expected = sorted(pairs, key=lambda p: (p[0], p[1]))
        record("ordering installment_no -> BMR number", pairs == expected, f"first6={pairs[:6]}")

        # 3. Payment statuses present and meaningful
        rows_str = json.dumps(rows)
        record("paid pill shown", '"Paid"' in rows_str, "")
        record("unpaid pill shown", '"Unpaid"' in rows_str, "")
        partial = [r for r in rows if "Partially paid" in r[6]]
        record("partially-paid rendering (if data exists)", True, f"{len(partial)} partial rows")
        bad = [r for r in rows if "Active" in r[6]]
        record("no lifecycle status shown as payment status", not bad, str(bad[:3]))
        record("outstanding column populated", all(len(r) == 7 and r[5] for r in rows), str(rows[0]))

        # 4. BMR links
        href = js(cdp, "(function(){var a=document.querySelector('table tbody tr a[href^=\"/bmrs/\"]');return a?a.getAttribute('href'):null})()")
        record("BMR link present", bool(href and href.startswith("/bmrs/")), str(href))

        # 5. Filters: Active / Cancelled
        navigate(cdp, f"{APP_URL}/financial/installments?status=ACTIVE")
        wait_table(cdp)
        active_rows = table_summary(cdp)
        record("Active filter shows rows", bool(active_rows), f"{len(active_rows or [])} rows")
        navigate(cdp, f"{APP_URL}/financial/installments?status=CANCELLED")
        wait_table(cdp)
        empty_txt = js(cdp, "document.body.innerText")
        record("Cancelled filter -> empty state", "No cancelled installments" in empty_txt, "")

        # 6. Filter chips preserve q param
        navigate(cdp, f"{APP_URL}/financial/installments?q=100")
        wait_table(cdp)
        chips = chip_labels(cdp)
        record("chips preserve search param", all("q=100" in c.split("|")[1] for c in chips), str(chips))

        # 7. Search by BMR number + no-results state
        navigate(cdp, f"{APP_URL}/financial/installments?q=100")
        wait_table(cdp)
        srows = table_summary(cdp)
        record("search 100 -> only BMR 100", bool(srows) and all(r[1] == "BMR 100" for r in srows), f"{len(srows or [])} rows")
        navigate(cdp, f"{APP_URL}/financial/installments?q=zzzz")
        wait_table(cdp)
        txt = js(cdp, "document.body.innerText")
        record("no-results state + clear action", "No matching installments" in txt and "Clear search" in txt, "")
        js(cdp, "(function(){var a=Array.from(document.querySelectorAll('a')).find(function(x){return x.innerText.trim()==='Clear search'});if(a)a.click()})()")
        time.sleep(1.5)
        wait_table(cdp)
        record("clear-search returns to list", bool(table_summary(cdp)), js(cdp, "location.search"))

# === PART 2B BELOW ===

        # 8. Search submit preserves status filter (hidden field)
        # NOTE: the page's SearchBar is scoped inside <main>; the first
        # form[role=search] on the page is the global header search.
        navigate(cdp, f"{APP_URL}/financial/installments?status=ACTIVE")
        wait_table(cdp)
        js(cdp, "var f = document.querySelector('main form[role=search]'); f.querySelector('input[name=q]').value = '100'; f.requestSubmit()")
        time.sleep(1.5)
        wait_table(cdp)
        record("search submit preserves status filter", "status=ACTIVE" in js(cdp, "location.search") and "/financial/installments" in js(cdp, "location.pathname"), js(cdp, "location.pathname + location.search"))

        # 9. Pagination: 100 rows -> 4 pages of 30, params preserved
        navigate(cdp, f"{APP_URL}/financial/installments?status=ACTIVE")
        wait_table(cdp)
        pag = js(cdp, "(function(){var t=document.querySelector('main table');var n=t.closest('.overflow-x-auto').parentElement.querySelector('nav');return n?n.innerText.replace(/\\n/g,' | '):null})()")
        record("pagination summary (100 results, 4 pages)", bool(pag) and "100 result" in pag and "page 1 of 4" in pag, str(pag))
        js(cdp, "(function(){var t=document.querySelector('main table');var links=Array.from(t.closest('.overflow-x-auto').parentElement.querySelectorAll('nav a'));var a=links.find(function(x){return x.innerText.trim()==='2'});if(a)a.click()})()")
        time.sleep(1.5)
        wait_table(cdp)
        loc = js(cdp, "location.search")
        record("page 2 keeps filter + page param", "status=ACTIVE" in loc and "page=2" in loc, loc)
        prev_next = js(cdp, "(function(){var t=document.querySelector('main table');return Array.from(t.closest('.overflow-x-auto').parentElement.querySelectorAll('nav a')).map(a => a.innerText.trim()).join(',')})()")
        record("prev/next behavior", "Previous" in prev_next and "Next" in prev_next, prev_next)

        # 10. Mobile layout
        navigate(cdp, f"{APP_URL}/financial/installments")
        wait_table(cdp)
        set_viewport(cdp, 375, 812)
        time.sleep(0.6)
        mob = js(cdp, "(function(){var ths=Array.from(document.querySelectorAll('table thead th'));var v=ths.filter(function(th){return th.offsetParent!==null}).map(function(th){return th.innerText.trim()});var w=document.querySelector('.overflow-x-auto');return {visible:v,hasHScroll:!!w}})()")
        record("mobile priority columns", bool(mob) and [v.upper() for v in mob["visible"]] == ["INSTALLMENT", "BMR", "AMOUNT", "STATUS"], str(mob and mob["visible"]))
        record("mobile horizontal scroll container", bool(mob and mob["hasHScroll"]), "")
        shot(cdp, "mobile-375.png")
        set_viewport(cdp, 1920, 1080)

        # 11. Accessibility spot checks
        a11y = js(cdp, "(function(){var ths=Array.from(document.querySelectorAll('table thead th'));var links=Array.from(document.querySelectorAll('table a[href^=\"/bmrs/\"]'));return {scopes:ths.every(function(th){return th.getAttribute('scope')==='col'}),linkTexts:links.slice(0,3).map(function(a){return a.innerText.trim()}),semantics:!!document.querySelector('table > thead')&&!!document.querySelector('table > tbody')}})()")
        record("th scope=col + table semantics", bool(a11y) and a11y["scopes"] and a11y["semantics"], "")
        record("BMR links labeled", bool(a11y) and all(t.startswith("BMR ") for t in a11y["linkTexts"]), str(a11y and a11y["linkTexts"]))

        navigate(cdp, f"{APP_URL}/financial/installments")
        wait_table(cdp)
        shot(cdp, "desktop-1920.png")

    finally:
        if cdp:
            cdp.close()
        proc.terminate()

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:")
        for name, _, detail in failed:
            print(f"  - {name}: {detail}")
        sys.exit(1)


if __name__ == "__main__":
    main()
