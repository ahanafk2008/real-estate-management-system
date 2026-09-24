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
import hashlib
import hmac
import io
import json
import os
import shutil
import struct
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


# The seeded admin is MFA-mandatory (00061+), so a plain credential sign-in
# lands on /auth/mfa-challenge. The TOTP secret is the one persisted by an
# earlier enrollment run (same file and convention as the settlement scripts
# under scripts/ and tests/reg-charge-runtime-verify.py); no factor state is
# created, changed or bypassed here, and the secret is never printed.
MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                               "..", "scripts", "_mfa_secret.txt")


def totp_code(secret):
    """RFC 6238 TOTP (SHA-1, 30s step) from a base32 secret — stdlib only."""
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    digest = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = digest[-1] & 0xF
    val = ((digest[idx] & 0x7F) << 24) | (digest[idx + 1] << 16) | \
          (digest[idx + 2] << 8) | digest[idx + 3]
    return "%06d" % (val % 1000000)


def read_mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def set_field(cdp, sel, value):
    """Set an input through the native value setter (React-controlled safe)."""
    expr = f"""(() => {{
      const el = document.querySelector({json.dumps(sel)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, {json.dumps(value)});
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      return true;
    }})()"""
    return js(cdp, expr)


def solve_challenge(cdp):
    """Drive the real /auth/mfa-challenge form with a fresh persisted-secret TOTP.

    Returns True only after the browser has left the challenge (and /login).
    Retries with a freshly computed code because a code generated at the window
    boundary can be rejected. Never modifies factor state; raises nothing
    itself — login() fails loudly when this returns False.
    """
    secret = read_mfa_secret()
    if not secret:
        return False
    try:
        wait_for(cdp, "document.querySelector('#totp-code') !== null", timeout=15)
    except Exception:
        return False
    for _ in range(4):
        if not set_field(cdp, "#totp-code", totp_code(secret)):
            return False
        js(cdp, "document.querySelector('form').requestSubmit()")
        deadline = time.time() + 25
        while time.time() < deadline:
            path = js(cdp, "window.location.pathname") or ""
            if path not in ("/auth/mfa-challenge", "/login"):
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('#email') !== null")
    js(cdp, f"""
        document.querySelector('#email').value = {json.dumps(EMAIL)};
        document.querySelector('#password').value = {json.dumps(PASSWORD)};
        document.querySelector('form').requestSubmit();
    """)
    # MFA-aware: wait for the post-password route. The enrolled admin must be
    # routed to /auth/mfa-challenge and complete the real TOTP challenge; a
    # non-MFA account keeps the original straight-through behaviour. Any
    # unexpected state fails loudly below — an MFA failure is never success.
    deadline = time.time() + 90
    path = ""
    while time.time() < deadline:
        path = js(cdp, "window.location.pathname") or ""
        if path == "/auth/mfa-challenge":
            break
        if path not in ("/login", ""):
            break
        time.sleep(0.5)
    if path == "/auth/mfa-challenge":
        if not solve_challenge(cdp):
            raise Exception(
                "MFA challenge failed: persisted TOTP code rejected or challenge never completed")
    else:
        # No challenge routed: only an authenticated continuation is acceptable.
        wait_for(cdp, "window.location.pathname !== '/login'", timeout=5)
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
        # The status filter is no longer a native <select>: the shipped control
        # (app/(app)/financial/settlements/status-filter.tsx) is a trigger button
        # with aria-haspopup=listbox (aria-label="Settlement status"), a portalled
        # div[role=listbox] of button[role=option] rows, and a hidden
        # input[name=status] that carries the submitted value. The GET form and
        # the ?status= contract it drives are unchanged. The status field is read
        # from the filter form itself — the search bar preserves its own hidden
        # `status` field on submit, so the selector is scoped to the filter form.
        STATUS_TRIGGER = 'button[aria-label="Settlement status"]'
        STATUS_OPTIONS = '[role=listbox][aria-label="Settlement status options"] button[role=option]'
        STATUS_FIELD = 'form[aria-label="Filter settlements by status"] input[type=hidden][name=status]'

        def status_control_state():
            """Trigger label + submitted value of the shipped status control."""
            return js(
                cdp,
                "(()=>{const t=document.querySelector(" + json.dumps(STATUS_TRIGGER) + ");"
                "const i=document.querySelector(" + json.dumps(STATUS_FIELD) + ");"
                "return {trigger: t ? (t.innerText||'').trim() : null,"
                " submitted: i ? i.value : null};})()",
            )

        def pick_status(label):
            """Open the Meridian listbox and click the row labelled `label`."""
            js(cdp, "document.querySelector(" + json.dumps(STATUS_TRIGGER) + ").click()")
            wait_for(
                cdp,
                "document.querySelector(" + json.dumps(STATUS_OPTIONS) + ") !== null",
                timeout=15,
            )
            return bool(
                js(
                    cdp,
                    "(()=>{const row=[...document.querySelectorAll(" + json.dumps(STATUS_OPTIONS) + ")]"
                    ".find(o=>(o.innerText||'').trim()===" + json.dumps(label) + ");"
                    "if(!row) return false;row.click();return true;})()",
                )
            )

        record(
            "settlements: status control rendered",
            bool(js(cdp, "document.querySelector(" + json.dumps(STATUS_TRIGGER) + ") !== null")),
        )
        record(
            "settlements: active default",
            status_control_state() == {"trigger": "Active settlements", "submitted": "active"},
            str(status_control_state()),
        )

        # --- 2. Switch to Cancelled through the shipped listbox ------------
        picked = pick_status("Cancelled settlements")
        record("filter: cancelled option selected", picked, "Cancelled settlements")
        if picked:
            wait_for(cdp, "window.location.search.includes('status=cancelled')", timeout=15)
        time.sleep(1.0)
        cdp.listen()
        url_after_pick = js(cdp, "window.location.search") or ""
        record(
            "filter: URL switched to ?status=cancelled",
            "status=cancelled" in url_after_pick,
            url_after_pick,
        )
        record("filter: page re-rendered (server response)", not body_has_rsc_error(cdp))
        cancelled_rows = js(cdp, "document.querySelectorAll('tbody tr').length")
        record(
            "filter: cancelled list rendered",
            status_control_state() == {"trigger": "Cancelled settlements", "submitted": "cancelled"}
            and bool(
                js(
                    cdp,
                    "(()=>{return document.querySelector('tbody tr') !== null"
                    " || document.body.innerText.includes('No cancelled settlements');})()",
                )
            ),
            f"{cancelled_rows} rows",
        )

        # --- 3. Switch back to Active through the shipped listbox ----------
        picked = pick_status("Active settlements")
        record("filter: active option selected", picked, "Active settlements")
        if picked:
            wait_for(cdp, "window.location.search.includes('status=active')", timeout=15)
        time.sleep(1.0)
        cdp.listen()
        active_rows = js(cdp, "document.querySelectorAll('tbody tr').length")
        record(
            "filter: back to active list",
            status_control_state() == {"trigger": "Active settlements", "submitted": "active"}
            and bool(
                js(
                    cdp,
                    "(()=>{return document.querySelector('tbody tr') !== null"
                    " || document.body.innerText.includes('No settlements yet');})()",
                )
            ),
            f"{active_rows} rows",
        )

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
