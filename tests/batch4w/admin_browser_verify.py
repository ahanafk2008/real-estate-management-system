"""
Batch 4W — ADMIN destructive-controls browser verification.

Complements staff_browser_verify.py: proves ADMIN keeps every destructive /
administrative control while normal operations stay available.

Run:  python tests/batch4w/admin_browser_verify.py
"""
import io
import json
import os
import subprocess
import sys
import time
import urllib.request

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9231
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-batch4w-admin-verify")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}{(' — ' + detail) if detail else ''}", flush=True)


class CDP:
    def __init__(self, ws_url):
        import websocket
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self._id = 0
        self.console_errors = []

    def send(self, method, params=None):
        self._id += 1
        self.ws.send(json.dumps({"id": self._id, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self._id:
                return msg.get("result", {})
            if msg.get("method") == "Log.entryAdded":
                entry = msg["params"]["entry"]
                if entry.get("level") == "error":
                    self.console_errors.append(entry.get("text", ""))
            elif msg.get("method") == "Runtime.exceptionThrown":
                det = msg["params"].get("exceptionDetails", {})
                text = str(det.get("text", ""))
                desc = str((det.get("exception") or {}).get("description", ""))
                self.console_errors.append(f"{text} {desc}".strip())

    def listen(self, seconds=2.0):
        end = time.time() + seconds
        while time.time() < end:
            try:
                self.ws.settimeout(max(0.1, end - time.time()))
                msg = json.loads(self.ws.recv())
                if msg.get("method") == "Log.entryAdded":
                    entry = msg["params"]["entry"]
                    if entry.get("level") == "error":
                        self.console_errors.append(entry.get("text", ""))
            except Exception:
                break
        self.ws.settimeout(30)

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def launch_chrome():
    flags = [
        CHROME_PATH,
        f"--remote-debugging-port={CDP_PORT}",
        f"--user-data-dir={USER_DATA_DIR}",
        "--remote-allow-origins=*",
        "--disable-gpu", "--no-default-browser-check", "--disable-extensions",
        "--no-first-run", "--headless=new", "--window-size=1360,900",
        "about:blank",
    ]
    return subprocess.Popen(flags, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def get_page_ws():
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://localhost:{CDP_PORT}/json") as r:
                tabs = json.loads(r.read().decode())
            pages = [t for t in tabs if t.get("type") == "page"]
            if pages:
                return pages[0]["webSocketDebuggerUrl"]
        except Exception:
            pass
        time.sleep(0.5)
    raise RuntimeError("could not attach to Chrome")


def js(cdp, expression):
    res = cdp.send("Runtime.evaluate", {"expression": expression, "returnByValue": True})
    return res.get("result", {}).get("value")


def wait_for(cdp, expression, timeout=20, interval=0.3):
    end = time.time() + timeout
    while time.time() < end:
        if js(cdp, f"!!({expression})"):
            return True
        time.sleep(interval)
    return False


def navigate(cdp, url):
    cdp.send("Page.navigate", {"url": url})
    wait_for(cdp, "document.readyState === 'complete'")
    time.sleep(0.8)
    cdp.listen()


# ---------------------------------------------------------------------------
# MFA-aware login (the ADMIN account is TOTP-enrolled; the factor secret is
# persisted in scripts/_mfa_secret.txt). Mirrors tests/bmr-search-verify.py.
# ---------------------------------------------------------------------------
MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts", "_mfa_secret.txt")


def totp_code(secret):
    import base64
    import hashlib
    import hmac
    import struct
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    hh = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = hh[-1] & 0xF
    val = ((hh[idx] & 0x7F) << 24) | (hh[idx + 1] << 16) | (hh[idx + 2] << 8) | hh[idx + 3]
    return "%06d" % (val % 1000000)


def set_field(cdp, sel, value):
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


def mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def solve_challenge(cdp, secret):
    for _ in range(4):
        set_field(cdp, "#totp-code", totp_code(secret))
        js(cdp, "document.querySelector('form').requestSubmit()")
        deadline = time.time() + 20
        while time.time() < deadline:
            p = js(cdp, "window.location.pathname") or ""
            if p not in ("/auth/mfa-challenge", "/login"):
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('#email') !== null")
    set_field(cdp, "#email", EMAIL)
    set_field(cdp, "#password", PASSWORD)
    js(cdp, "document.querySelector('form').requestSubmit()")
    deadline = time.time() + 90
    while time.time() < deadline:
        p = js(cdp, "window.location.pathname") or ""
        if p == "/dashboard":
            print("logged in as ADMIN", flush=True)
            return
        if p == "/auth/mfa-challenge" and solve_challenge(cdp, mfa_secret()):
            wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=30)
            print("logged in as ADMIN (MFA solved)", flush=True)
            return
        time.sleep(0.5)
    raise Exception("ADMIN login (with MFA) failed")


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

        # --- 1. ADMIN keeps normal operations --------------------------------
        print("1. ADMIN keeps normal operations", flush=True)
        for name, path in [
            ("customers", "/customers"),
            ("new customer", "/customers/new"),
            ("bmrs", "/bmrs"),
            ("properties", "/properties"),
            ("payments", "/financial/payments"),
            ("installments", "/financial/installments"),
            ("registration charges", "/financial/registration-charges"),
        ]:
            navigate(cdp, f"{APP_URL}{path}")
            landed = js(cdp, "window.location.pathname")
            record(f"ADMIN reaches {name} ({path})", landed == path, f"landed on {landed}")

        # --- 2. ADMIN sees destructive controls ------------------------------
        print("2. ADMIN sees destructive (class B) controls", flush=True)
        # Edit/Bounce/Refund/Cancel render only for an ACTIVE payment on an
        # ACTIVE BMR — select from the ACTIVE-filtered list (mirrors the
        # STAFF harness) instead of the first row of the mixed list.
        navigate(cdp, f"{APP_URL}/financial/payments?status=ACTIVE")
        rows = js(cdp, """
            [...new Set(Array.from(document.querySelectorAll('a[href*="/financial/payments/"]'))
                .map(a => a.getAttribute('href'))
                .filter(h => h.startsWith('/financial/payments/') && h.split('/').pop().length === 36))]
        """)
        record("payment detail: candidate payment rows found", bool(rows), f"{len(rows) if rows else 0} candidates")
        if rows:
            # ACTIVE payments on closed (COMPLETED) BMRs are valid but locked —
            # the controls are hidden there by design. Find the first payment
            # whose BMR is still ACTIVE (destructive controls rendered).
            chosen = None
            chosen_href = rows[0]
            for href in rows:
                navigate(cdp, f"{APP_URL}{href}")
                # navigate()'s readyState wait can match the outgoing document;
                # wait for this page's own marker before reading the body.
                wait_for(cdp, "document.body.innerText.includes('Payment details')", timeout=20)
                time.sleep(0.3)
                text = body_text(cdp)
                if "Cancel payment" in text:
                    chosen = text
                    chosen_href = href
                    break
            if chosen:
                record("payment detail: unlocked (ACTIVE BMR) payment found", True)
                text = chosen
                record("payment detail: ADMIN sees 'Edit'", "Edit" in text)
                record("payment detail: ADMIN sees 'Refund'", "Refund" in text)
                record("payment detail: ADMIN sees 'Cancel payment'", "Cancel payment" in text)
                record("payment detail: ADMIN sees 'Bounce cheque'", "Bounce cheque" in text)
            else:
                chosen = body_text(cdp)
                record(
                    "payment detail controls",
                    False,
                    "no ACTIVE payment on an ACTIVE BMR in the list — could not verify",
                )

            # Refund creation for a REAL payment id (a dummy UUID would make the
            # page throw "Payment not found", which pollutes the console log).
            payment_id = chosen_href.rsplit("/", 1)[-1]
            navigate(cdp, f"{APP_URL}/financial/refunds/new?payment={payment_id}")
        else:
            record("payment detail controls", False, "no ACTIVE payment seeded — could not verify")
            navigate(cdp, f"{APP_URL}/financial/refunds/new?payment=00000000-0000-0000-0000-000000000000")
        landed = js(cdp, "window.location.pathname")
        record("refund/new reachable for ADMIN", landed != "/dashboard", f"landed on {landed}")

        # --- 3. ADMIN keeps administrative routes ----------------------------
        print("3. ADMIN keeps administrative routes", flush=True)
        for name, path in [("trash", "/trash"), ("activity feed", "/activity"), ("audit logs", "/audit-logs")]:
            navigate(cdp, f"{APP_URL}{path}")
            landed = js(cdp, "window.location.pathname")
            record(f"ADMIN reaches {name} ({path})", landed == path, f"landed on {landed}")

        # --- 4. Console health ------------------------------------------------
        print("4. Console health", flush=True)
        cdp.listen()
        fatal = [
            e for e in cdp.console_errors
            if "favicon" not in e and "404" not in e and " hydration" not in e.lower()
        ]
        record("no fatal console errors during ADMIN session", len(fatal) == 0, "; ".join(fatal[:3]))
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
