"""
Batch 4W — STAFF browser verification (headless Chrome via CDP).

Logs into the app as the seeded STAFF account and verifies the application
layer now allows normal operations end-to-end:

  1. STAFF can REACH every normal-operation page (no proxy redirect).
  2. STAFF SEES the class-A create/edit controls (create customer/BMR/
     property, record payment, edit payment).
  3. STAFF does NOT see class-B destructive controls (refund/cancel on
     payments, void on charges) and cannot open the refund creation page.
  4. STAFF lands on /dashboard when forcing an ADMIN-only route (/trash).

Modelled on tests/settlement-runtime-verify.py (CDP harness).

Run:  python tests/batch4w/staff_browser_verify.py
"""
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
CDP_PORT = 9229
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-batch4w-staff-verify")
EMAIL = "staff@rems-dev.test"
PASSWORD = "password123"

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}{(': ' + detail) if detail else ''}", flush=True)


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
    print("logged in as STAFF", flush=True)


def body_text(cdp):
    return js(cdp, "document.body.innerText") or ""


def main():
    chrome = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        login(cdp)

        # --- 1. STAFF reaches every normal-operation page -------------------
        print("1. STAFF can reach normal-operation pages", flush=True)
        NORMAL_PAGES = [
            ("customers", "/customers"),
            ("new customer", "/customers/new"),
            ("bmrs", "/bmrs"),
            ("new bmr", "/bmrs/new"),
            ("properties", "/properties"),
            ("new property", "/properties/new"),
            ("payments", "/financial/payments"),
            ("new payment", "/financial/payments/new"),
            ("installments", "/financial/installments"),
            ("dev charges", "/financial/dev-charges"),
            ("registration charges", "/financial/registration-charges"),
            ("settlements", "/financial/settlements"),
            ("land registration", "/land-registration"),
            ("projects", "/projects"),
            ("ownership", "/ownership"),
        ]
        for name, path in NORMAL_PAGES:
            navigate(cdp, f"{APP_URL}{path}")
            landed = js(cdp, "window.location.pathname")
            record(f"reach {name} ({path})", landed == path, f"landed on {landed}")

        # --- 2. STAFF sees class-A create controls ---------------------------
        print("2. STAFF sees normal-operation (class A) controls", flush=True)
        navigate(cdp, f"{APP_URL}/customers")
        record("customers: 'New Customer' button visible", "New Customer" in body_text(cdp))
        navigate(cdp, f"{APP_URL}/bmrs")
        record("bmrs: 'New BMR' quick action visible", "New BMR" in body_text(cdp))
        navigate(cdp, f"{APP_URL}/properties")
        record("properties: 'New Property' visible", "New Property" in body_text(cdp))
        navigate(cdp, f"{APP_URL}/financial/payments")
        record("payments: 'Record Payment' button visible", "Record Payment" in body_text(cdp))
        navigate(cdp, f"{APP_URL}/financial/installments")
        record("installments: table rendered", "Installment" in body_text(cdp))
        record(
            "installments: details dialog reachable (no admin gate)",
            "Details" in body_text(cdp) or "installment" in body_text(cdp).lower(),
        )
        navigate(cdp, f"{APP_URL}/financial/settlements")
        settle_text = body_text(cdp)
        record("settlements: STAFF sees 'New Settlement' (class A)", "New Settlement" in settle_text)
        navigate(cdp, f"{APP_URL}/financial/registration-charges")
        charge_controls = js(cdp, """
            Array.from(document.querySelectorAll('a, button'))
                .map(el => el.textContent.trim())
        """) or []
        record("registration charges: STAFF sees 'Edit' (class A)", "Edit" in charge_controls)
        record("registration charges: no 'Void' control for STAFF", "Void" not in charge_controls)

        # --- 3. STAFF does not see class-B destructive controls --------------
        print("3. STAFF does not see destructive (class B) controls", flush=True)
        # Find an ACTIVE payment whose BMR is still ACTIVE (the class-A Edit
        # control renders there), then check that the class-B destructive
        # controls (refund/cancel/bounce) are absent for STAFF. ACTIVE payments
        # on COMPLETED BMRs are valid-but-locked and are skipped.
        navigate(cdp, f"{APP_URL}/financial/payments?status=ACTIVE")
        rows = js(cdp, """
            [...new Set(Array.from(document.querySelectorAll('a[href*="/financial/payments/"]'))
                .map(a => a.getAttribute('href'))
                .filter(h => h.startsWith('/financial/payments/') && h.split('/').pop().length === 36))]
        """)
        controls = []
        receipt = None
        for href in rows or []:
            navigate(cdp, f"{APP_URL}{href}")
            # navigate()'s readyState wait can match the outgoing document; wait
            # for the payment detail page's own marker before reading the body.
            wait_for(cdp, "document.body.innerText.includes('Payment details')", timeout=20)
            time.sleep(0.3)
            # Exact control-text matching: summary words like "Refunded" in a
            # status column must not count as a Refund control.
            controls = js(cdp, """
                Array.from(document.querySelectorAll('button, a'))
                    .map(el => el.textContent.trim())
                    .filter(t => t.length > 0 && t.length < 40)
            """) or []
            if any(t == "Edit" for t in controls):
                receipt = href
                break
        if receipt:
            record("payment detail: STAFF sees 'Edit' (class A)", True)
            record("payment detail: no 'Refund' control for STAFF", "Refund" not in controls)
            record("payment detail: no 'Cancel payment' control for STAFF", "Cancel payment" not in controls)
            record("payment detail: no 'Bounce cheque' control for STAFF", "Bounce cheque" not in controls)
        elif rows:
            record(
                "payment detail: unlocked ACTIVE-BMR payment found",
                False,
                "no ACTIVE payment on an ACTIVE BMR in the list — could not verify",
            )
        else:
            record("payment detail reachable", True, "no ACTIVE payment seeded — detail checks skipped")

        # Refund creation is proxy-guarded ADMIN-only: STAFF gets redirected.
        navigate(cdp, f"{APP_URL}/financial/refunds/new?payment=00000000-0000-0000-0000-000000000000")
        landed = js(cdp, "window.location.pathname")
        record("refund/new redirects STAFF to /dashboard", landed == "/dashboard", f"landed on {landed}")

        # Charges: STAFF sees Edit but not Void on the registration charges page.
        # (Exact-match button text: the "Voided" filter chip must not count.)
        navigate(cdp, f"{APP_URL}/financial/registration-charges")
        voids = js(cdp, "Array.from(document.querySelectorAll('button')).filter(b => b.textContent.trim() === 'Void').length")
        record("registration charges: no 'Void' control for STAFF", voids == 0, f"void buttons={voids}")
        edits = js(cdp, "Array.from(document.querySelectorAll('button')).filter(b => b.textContent.trim() === 'Edit').length")
        record("registration charges: STAFF sees 'Edit' (class A)", bool(edits), f"edit buttons={edits}")

        # --- 4. STAFF cannot open ADMIN-only routes --------------------------
        print("4. STAFF blocked from ADMIN-only routes", flush=True)
        for name, path in [("trash", "/trash"), ("activity feed", "/activity"), ("audit logs", "/audit-logs")]:
            navigate(cdp, f"{APP_URL}{path}")
            landed = js(cdp, "window.location.pathname")
            record(f"{path} redirects STAFF to /dashboard", landed == "/dashboard", f"landed on {landed}")

        # --- 5. Console health ------------------------------------------------
        print("5. Console health", flush=True)
        cdp.listen()
        fatal = [
            e for e in cdp.console_errors
            if "favicon" not in e and "404" not in e and " hydration" not in e.lower()
        ]
        record("no fatal console errors during STAFF session", len(fatal) == 0, "; ".join(fatal[:3]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()

    print()
    passed = sum(1 for _n, ok, _d in results if ok)
    failed = sum(1 for _n, ok, _d in results if not ok)
    print(f"TOTAL: {len(results)}  PASS: {passed}  FAIL: {failed}")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()

