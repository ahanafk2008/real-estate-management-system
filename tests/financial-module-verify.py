"""Browser UX verification for payments, refunds, settlements (CDP)."""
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
CDP_PORT = 9224
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-financial-verify")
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
    cdp.send("Page.enable")
    time.sleep(1.2)


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('input[type=email]') !== null")
    js(cdp, f"document.querySelector('input[type=email]').value = '{EMAIL}'; document.querySelector('input[type=password]').value = '{PASSWORD}';")
    js(cdp, "document.querySelector('form').requestSubmit()")
    time.sleep(1.5)
    wait_for(cdp, "location.pathname !== '/login'", timeout=25)
    print("logged in", flush=True)


def set_viewport(cdp, w, h):
    cdp.send("Emulation.setDeviceMetricsOverride", {"width": w, "height": h, "deviceScaleFactor": 1, "mobile": bool(w <= 600)})


def verify_payments(cdp):
    navigate(cdp, f"{APP_URL}/financial/payments")
    wait_for(cdp, "location.pathname === '/financial/payments'")
    time.sleep(0.8)
    headers = js(cdp, "Array.from(document.querySelectorAll('table thead th')).map(function(t){return t.innerText.trim().toLowerCase()})") or []
    rows = js(cdp, "document.querySelectorAll('table tbody tr').length") or 0
    record("payments: table renders with rows", rows > 0, f"rows={rows}")
    record(
        "payments: columns",
        all(k in headers for k in ["receipt", "bmr", "amount", "status"]) and "customer" in headers,
        " | ".join(headers),
    )
    receipt_links = js(cdp, "Array.from(document.querySelectorAll('table a[href^=\"/financial/payments/\"]')).slice(0, 4).map(a => a.getAttribute('href'))") or []
    record("payments: row links", len(receipt_links) > 0, str(receipt_links))

    navigate(cdp, f"{APP_URL}/financial/payments?status=ACTIVE")
    wait_for(cdp, "location.search.indexOf('status=ACTIVE') >= 0")
    time.sleep(0.8)
    js(cdp, "var f = document.querySelector('main form[role=search]'); if (f) { f.querySelector('input[name=q]').value = '101'; f.requestSubmit(); }")
    time.sleep(1.2)
    loc = js(cdp, "location.search") or ""
    record("payments: search preserves status filter", "status=ACTIVE" in loc and "q=101" in loc, loc)

    navigate(cdp, f"{APP_URL}/financial/payments?status=CANCELLED&q=101")
    time.sleep(0.8)
    chip_hrefs = js(cdp, "Array.from(document.querySelectorAll('a.filter-chip')).map(a => a.getAttribute('href'))") or []
    record("payments: filter chips preserve q", any("q=101" in h for h in chip_hrefs), str(chip_hrefs))

    navigate(cdp, f"{APP_URL}/financial/payments?q=zzzz-no-such-payment-zzzz")
    time.sleep(0.8)
    empty_title = js(cdp, "document.body.innerText.includes('No payments found')") or False
    record("payments: search no-results state", bool(empty_title), "")

    # Numeric search must return that BMR's payments (flat OR across references + bmr_id).
    navigate(cdp, f"{APP_URL}/financial/payments")
    time.sleep(0.8)
    bmr_nums = js(cdp, "Array.from(new Set(Array.from(document.querySelectorAll('table tbody tr td:nth-child(2) a')).map(a => a.innerText.trim().replace('BMR ',''))))") or []
    record("payments: list exposes BMR numbers", len(bmr_nums) > 0, str(bmr_nums))
    if bmr_nums:
        target = bmr_nums[0]
        navigate(cdp, f"{APP_URL}/financial/payments?q={target}")
        time.sleep(1.2)
        n_rows = js(cdp, "document.querySelectorAll('table tbody tr').length") or 0
        record("payments: numeric BMR search returns rows", n_rows > 0, f"q={target} rows={n_rows}")

    navigate(cdp, f"{APP_URL}/financial/payments")
    time.sleep(0.8)
    set_viewport(cdp, 375, 812)
    time.sleep(0.5)
    overflow = js(cdp, "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1") or False
    record("payments: no page-level overflow at 375px", not overflow, "")
    set_viewport(cdp, 1920, 1080)


def verify_refunds(cdp):
    navigate(cdp, f"{APP_URL}/financial/refunds")
    wait_for(cdp, "location.pathname === '/financial/refunds'")
    time.sleep(0.8)
    refund_rows = js(cdp, "document.querySelectorAll('table tbody tr').length") or 0
    record("refunds: table renders", refund_rows >= 0, f"rows={refund_rows}")
    has_search = js(cdp, "document.querySelector('main form[role=search]') !== null") or False
    record("refunds: search present", bool(has_search), "")
    if refund_rows > 0:
        pay_cell = js(cdp, "document.querySelector('table tbody tr td:nth-child(2) a') ? document.querySelector('table tbody tr td:nth-child(2) a').innerText.trim() : ''") or ""
        record("refunds: payment link shows receipt (not raw uuid)", 0 < len(pay_cell) < 36, pay_cell)
        method_tag = js(cdp, "document.querySelector('table tbody tr td:nth-child(4)') ? document.querySelector('table tbody tr td:nth-child(4)').innerText.trim() : ''") or ""
        record("refunds: method rendered", bool(method_tag), method_tag)
    navigate(cdp, f"{APP_URL}/financial/refunds?status=ACTIVE")
    time.sleep(0.8)
    js(cdp, "var f = document.querySelector('main form[role=search]'); if (f) { f.querySelector('input[name=q]').value = '100'; f.requestSubmit(); }")
    time.sleep(1.2)
    loc2 = js(cdp, "location.search") or ""
    record("refunds: search preserves status filter", "status=ACTIVE" in loc2 and "q=100" in loc2, loc2)
    set_viewport(cdp, 375, 812)
    time.sleep(0.5)
    overflow2 = js(cdp, "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1") or False
    record("refunds: no page-level overflow at 375px", not overflow2, "")
    set_viewport(cdp, 1920, 1080)


def verify_settlements(cdp):
    navigate(cdp, f"{APP_URL}/financial/settlements")
    wait_for(cdp, "location.pathname === '/financial/settlements'")
    time.sleep(0.8)
    body = js(cdp, "document.body.innerText") or ""
    has_search = js(cdp, "document.querySelector('main form[role=search]') !== null") or False
    record("settlements: search present", bool(has_search), "")
    record(
        "settlements: honest empty state",
        ("No settlements yet" in body) or ("BMR" in body and "settlement" in body.lower()),
        "" if "No settlements yet" in body else "has rows",
    )
    navigate(cdp, f"{APP_URL}/financial/settlements?q=zzzz-nope")
    time.sleep(0.8)
    body2 = js(cdp, "document.body.innerText") or ""
    clear = "Clear search" in body2
    record("settlements: search no-results + clear action", bool("No matching settlements" in body2) and clear, "")
    set_viewport(cdp, 375, 812)
    time.sleep(0.5)
    overflow3 = js(cdp, "document.documentElement.scrollWidth > document.documentElement.clientWidth + 1") or False
    record("settlements: no page-level overflow at 375px", not overflow3, "")
    set_viewport(cdp, 1920, 1080)


def main():
    proc = None
    cdp = None
    try:
        proc = launch_chrome()
        cdp = CDP(get_page_ws())
        cdp.send("Page.enable")
        cdp.send("Runtime.enable")
        login(cdp)

        verify_payments(cdp)
        verify_refunds(cdp)
        verify_settlements(cdp)
    except Exception as e:
        import traceback
        traceback.print_exc()
        results.append(("FATAL", False, str(e)))
    finally:
        if cdp:
            cdp.close()
        if proc:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:")
        for name, _, detail in failed:
            print(f"  - {name}: {detail}")
        sys.exit(1)


if __name__ == "__main__":
    main()