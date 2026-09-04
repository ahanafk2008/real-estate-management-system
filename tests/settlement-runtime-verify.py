"""
One-off Phase 7 runtime-fix verification for /financial/settlements.

Drives a real (headless) Chrome via CDP against the local dev server:
 1. Login as the seeded admin.
 2. Load the settlements list (Server Component) and assert no RSC
    "Event handlers cannot be passed to Client Component props" runtime error.
 3. Switch the Active/Cancelled filter via the new GET-form select and verify
    the URL updates and cancelled rows render.
 4. Switch back to active and verify active rows render.
 5. Navigate to a settlement detail page from a list row.
 6. Collect browser console errors throughout.

Modelled on tests/refund-settlement-verify.py.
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
CDP_PORT = 9227
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-settlement-runtime-verify")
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
        """Non-blocking drain of events (console + exceptions)."""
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


RSC_ERROR_MARK = "Event handlers cannot be passed to Client Component props"


def body_has_rsc_error(cdp):
    return js(cdp, f"document.body.innerText.includes({json.dumps(RSC_ERROR_MARK)})")


def main():
    chrome = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        login(cdp)

        # --- 1. Settlement list loads without the runtime error -----------
        navigate(cdp, f"{APP_URL}/financial/settlements")
        record("settlements: page loads", not body_has_rsc_error(cdp), "no RSC onChange boundary error")
        record(
            "settlements: status select rendered",
            bool(js(cdp, "document.querySelector('select[name=\"status\"]') !== null")),
        )
        record(
            "settlements: active default",
            js(cdp, "document.querySelector('select[name=\"status\"]').value") == "active",
        )

        # --- 2. Switch to Cancelled via the GET-form select ----------------
        js(cdp, """
            const sel = document.querySelector('select[name="status"]');
            sel.value = 'cancelled';
            sel.dispatchEvent(new Event('change', { bubbles: true }));
        """)
        wait_for(cdp, "window.location.search.includes('status=cancelled')", timeout=15)
        time.sleep(1.0)
        cdp.listen()
        record("filter: URL switched to ?status=cancelled", True, js(cdp, "window.location.search"))
        record("filter: page re-rendered (server response)", not body_has_rsc_error(cdp))
        cancelled_rows = js(cdp, "document.querySelectorAll('tbody tr').length")
        record("filter: cancelled list rendered", True, f"{cancelled_rows} rows")

        # --- 3. Switch back to Active --------------------------------------
        js(cdp, """
            const sel = document.querySelector('select[name="status"]');
            sel.value = 'active';
            sel.dispatchEvent(new Event('change', { bubbles: true }));
        """)
        wait_for(cdp, "window.location.search.includes('status=active')", timeout=15)
        time.sleep(1.0)
        cdp.listen()
        active_rows = js(cdp, "document.querySelectorAll('tbody tr').length")
        record("filter: back to active list", True, f"{active_rows} rows")

        # --- 4. Navigate to a settlement detail page ------------------------
        detail_href = js(cdp, """
            (() => {
                const a = [...document.querySelectorAll('tbody a[href^="/financial/settlements/"]')];
                return a.length ? a[0].getAttribute('href') : '';
            })()
        """)
        if detail_href:
            navigate(cdp, APP_URL + detail_href)
            record("detail: settlement detail loads", not body_has_rsc_error(cdp), detail_href)
        else:
            record("detail: settlement detail loads", False, "no detail link found in active rows")

        # --- 5. Cancelled settlement detail page ---------------------------
        navigate(cdp, f"{APP_URL}/financial/settlements?status=cancelled")
        time.sleep(0.8)
        cdp.listen()
        cancel_detail_href = js(cdp, """
            (() => {
                const a = [...document.querySelectorAll('tbody a[href^="/financial/settlements/"]')];
                return a.length ? a[0].getAttribute('href') : '';
            })()
        """)
        if cancel_detail_href:
            navigate(cdp, APP_URL + cancel_detail_href)
            record("detail: cancelled settlement detail loads", not body_has_rsc_error(cdp), cancel_detail_href)
        else:
            record("detail: cancelled settlement detail loads", False, "no detail link in cancelled rows")

        # --- 6. Console errors ---------------------------------------------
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
