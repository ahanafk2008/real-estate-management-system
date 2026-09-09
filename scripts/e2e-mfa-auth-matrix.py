#!/usr/bin/env python3
"""
E2E authentication matrix for the MFA regression fix (00061/00062 + auth flow
fixes). Drives a REAL Chromium browser over CDP like a human user, exactly like
scripts/e2e-auth-ux.py. Nothing is faked.

Matrix:
  1. Demo STAFF email login        -> /dashboard (user WITHOUT MFA reaches dashboard)
  2. Demo ADMIN email login        -> /auth/mfa-enroll (mandatory, not yet enrolled)
  3. Google OAuth wiring           -> browser lands on accounts.google.com
  4. New signup default role       -> 00062 trigger creates STAFF (not ADMIN),
                                      new user reaches /dashboard with no MFA
  5. Promoted temp ADMIN: MFA enrollment works (secret -> first code ->
     recovery codes -> continue -> /dashboard)
  6. User WITH MFA reaches challenge on next sign-in
  7. Challenge preserves ?next=    -> /audit-logs -> challenge?next=%2Faudit-logs
     -> verify -> /audit-logs
  8. Recovery-code challenge works (recovery grant path)
  9. Stale marker / factor mismatch: mfa_enrolled_at set but NO verified
     factor -> challenge routes to enroll, enroll shows the setup form,
     NO infinite loop

The SEEDED admin/staff accounts are never modified: MFA enrollment runs on a
temporary, explicitly promoted account that is hard-deleted afterwards.
"""
import base64
import hashlib
import hmac
import json
import os
import struct
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

APP = "http://localhost:3000"
SUPA = "http://localhost:54321"
CDP_PORT = 9225
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

RUN = int(time.time())
STAFF_EMAIL = f"mfa-matrix-staff-{RUN}@rems.test"
ADMIN_EMAIL = f"mfa-matrix-admin-{RUN}@rems.test"
STALE_EMAIL = f"mfa-matrix-stale-{RUN}@rems.test"
PASSWORD = "Matrix#Pass2026!"

RESULTS = []


def record(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    RESULTS.append((name, status, detail))
    print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))


def load_env(path=".env.local"):
    env = {}
    with open(path, "r", encoding="utf-8-sig") as fh:
        for line in fh:
            line = line.strip()
            if line and "=" in line and not line.startswith("#"):
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip()
    return env


ENV = load_env()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]


def req(method, url, data=None):
    r = urllib.request.Request(
        url, method=method,
        headers={"apikey": SVC_KEY, "Authorization": f"Bearer {SVC_KEY}",
                 "Content-Type": "application/json"})
    if data is not None:
        r.data = json.dumps(data).encode("utf-8")
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            raw = resp.read().decode("utf-8")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        raw = e.read().decode("utf-8", "replace")
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, {"raw": raw}


def find_user_by_email(email):
    _, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200")
    for u in body.get("users", []):
        if (u.get("email") or "").lower() == email.lower():
            return u
    return None


def create_user(email):
    s, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                  data={"email": email, "password": PASSWORD,
                        "email_confirm": True,
                        "user_metadata": {"full_name": "MFA Matrix"}})
    assert s == 200, f"admin create user failed: {s} {body}"
    return body["id"]


def hard_delete_user(uid):
    req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}")
    for _ in range(3):
        s, _b = req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")
        if s == 200:
            break
        time.sleep(0.5)


# ---------------------------------------------------------------------------
# TOTP (RFC 6238, SHA-1, 6 digits, 30 s) — computed like an authenticator app
# ---------------------------------------------------------------------------

def totp_now(secret_b32):
    pad = (8 - len(secret_b32) % 8) % 8
    key = base64.b32decode(secret_b32 + "=" * pad)
    counter = int(time.time()) // 30
    msg = struct.pack(">Q", counter)
    digest = hmac.new(key, msg, hashlib.sha1).digest()
    o = digest[19] & 0x0F
    val = ((digest[o] & 0x7F) << 24) | (digest[o + 1] << 16) | (digest[o + 2] << 8) | digest[o + 3]
    return f"{val % 10**6:06d}"


# ---------------------------------------------------------------------------
# real-browser driver (CDP over websocket) — same approach as e2e-auth-ux.py
# ---------------------------------------------------------------------------

class CDPClient:
    def __init__(self, port, timeout=8):
        self.port = port
        self.timeout = timeout
        self.ws = None
        self.next_id = 0
        self._connect()

    def _http_targets(self):
        """Read the CDP /json/list HTTP endpoint — survives page navigations."""
        with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/json/list", timeout=5) as r:
            return json.loads(r.read().decode())

    def _connect(self, deadline_sec=30):
        from websocket import create_connection
        end = time.time() + deadline_sec
        last = None
        while time.time() < end:
            try:
                targets = self._http_targets()
                pages = [t for t in targets if t.get("type") == "page"]
                if pages:
                    self.ws = create_connection(pages[0]["webSocketDebuggerUrl"],
                                                timeout=self.timeout, suppress_origin=True)
                    return
                last = "no page target"
            except Exception as exc:  # noqa: BLE001
                last = exc
            time.sleep(0.5)
        raise RuntimeError(f"cannot connect CDP: {last}")

    def reconnect(self):
        """Re-connect the websocket (e.g. after a page closed mid-navigation)."""
        try:
            if self.ws:
                self.ws.close()
        except Exception:  # noqa: BLE001
            pass
        self._connect()

    def send(self, method, **params):
        last = None
        for _attempt in range(3):
            try:
                self.next_id += 1
                mid = self.next_id
                self.ws.send(json.dumps({"id": mid, "method": method, "params": params}))
                deadline = time.time() + self.timeout
                while time.time() < deadline:
                    try:
                        self.ws.settimeout(0.5)
                        msg = json.loads(self.ws.recv())
                    except Exception:  # noqa: BLE001
                        continue
                    if msg.get("id") == mid:
                        if "error" in msg:
                            raise RuntimeError(f"CDP error {msg['error']}")
                        return msg.get("result", {})
                raise TimeoutError(method)
            except Exception as exc:  # noqa: BLE001
                last = exc
                self.reconnect()
        raise RuntimeError(f"CDP send failed: {method} {last}")

    def eval(self, expr, retries=1):
        """Evaluate JS in the page. Fails fast to None when the page context is
        mid-navigation; the poll loops treat None as 'not yet'."""
        last = None
        for _attempt in range(max(1, retries)):
            try:
                out = self.send("Runtime.evaluate", expression=expr, awaitPromise=True,
                                returnByValue=True)
                res = out.get("result", {})
                if res.get("subtype") == "error":
                    return res.get("description")
                return out.get("result", {}).get("value")
            except Exception as exc:  # noqa: BLE001
                last = exc
        return None

    def navigate(self, url):
        self.send("Page.navigate", url=url)

    def clear_cookies(self):
        try:
            try:
                self.send("Network.enable")
            except Exception:  # noqa: BLE001
                pass
            try:
                self.send("Network.clearBrowserCookies")
                return
            except Exception:  # noqa: BLE001
                pass
            # Fallback: delete each known cookie individually.
            cookies = []
            try:
                cookies = (self.send("Network.getAllCookies") or {}).get("cookies", []) or []
            except Exception:  # noqa: BLE001
                pass
            for c in cookies:
                params = {"name": c.get("name"), "url": c.get("url")}
                if not params.get("url") and c.get("domain") and c.get("path"):
                    params = {"name": c.get("name"), "domain": c.get("domain"), "path": c.get("path")}
                try:
                    self.send("Network.deleteCookies", **params)
                except Exception:  # noqa: BLE001
                    pass
        except Exception:  # noqa: BLE001
            pass

    def url(self):
        """Poll the HTTP /json/list endpoint for the page URL. Never depends on
        the websocket, so navigation cannot wedge it."""
        try:
            targets = self._http_targets()
        except Exception:  # noqa: BLE001
            return None
        for t in targets:
            if t.get("type") == "page":
                return t.get("url") or ""
        return ""


def poll(fn, timeout=45, interval=0.7):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
        except Exception:  # noqa: BLE001
            last = None
        if last:
            return last  # every caller below returns a truthy sentinel on success
        time.sleep(interval)
    return last


def wait_url(cdp, prefix, timeout=45):
    def check():
        u = cdp.url()
        return u if u.startswith(prefix) else None
    return poll(check, timeout=timeout)


def fill(cdp, sel, value):
    js = JS_SET_INPUT
    return poll(lambda: cdp.eval(f"{js}({json.dumps(sel)}, {json.dumps(value)})"),
                timeout=10, interval=0.4)


def click_button(cdp, text):
    js = CLICK_BTN_JS
    return poll(lambda: cdp.eval(f"{js}({json.dumps(text)})"),
                timeout=10, interval=0.4)


JS_SET_INPUT = """
((sel, val) => {
  const el = document.querySelector(sel);
  if (!el) return false;
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype, 'value').set;
  setter.call(el, val);
  el.dispatchEvent(new Event('input', {bubbles: true}));
  el.dispatchEvent(new Event('change', {bubbles: true}));
  return true;
})
"""

CLICK_BTN_JS = """
((t) => {
  const els = [...document.querySelectorAll('button, a, [role=button]')];
  const el = els.find(e => ((e.textContent || '')).toLowerCase().includes(t.toLowerCase()));
  if (!el) return false;
  el.click();
  return true;
})
"""


def body_text(cdp):
    return cdp.eval("document.body ? document.body.innerText : ''") or ""


def launch_browser():
    exe = next((p for p in CHROME_CANDIDATES if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no Chromium-based browser found")
    profile = tempfile.mkdtemp(prefix="e2e-mfa-matrix-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


def login(cdp, email, password):
    cdp.navigate(f"{APP}/login")
    wait_url(cdp, f"{APP}/login")
    poll(lambda: cdp.eval("!!document.querySelector('#email')"))
    fill(cdp, "#email", email)
    fill(cdp, "#password", password)
    click_button(cdp, "Sign in")
    time.sleep(1.5)  # let the sign-in server action navigate


# ---------------------------------------------------------------------------
# main scenario
# ---------------------------------------------------------------------------

def main():
    proc, profile = launch_browser()
    cdp = None
    temp_ids = []
    try:
        time.sleep(1.5)
        cdp = CDPClient(CDP_PORT)
        print("STEP1 staff login", flush=True)

        # ---- 1. Demo STAFF email login -> dashboard (no MFA) ----
        login(cdp, "staff@rems-dev.test", "password123")
        url = wait_url(cdp, f"{APP}/dashboard")
        record("demo STAFF email login reaches dashboard (no MFA)", bool(url), url or "timeout")

        cdp.clear_cookies()
        print("STEP2 admin login", flush=True)

        # ---- 2. Demo ADMIN email login -> mandatory enrollment ----
        login(cdp, "admin@rems-dev.test", "password123")
        url = wait_url(cdp, f"{APP}/auth/mfa-enroll")
        record("demo ADMIN email login routed to MFA enrollment (marker untouched)",
               bool(url), url or "timeout")
        cdp.clear_cookies()
        print("STEP3 google oauth", flush=True)

        # ---- 3. Google OAuth wiring ----
        cdp.navigate(f"{APP}/login")
        wait_url(cdp, f"{APP}/login")
        poll(lambda: cdp.eval("!!document.querySelector('#email')"))
        gurl = None
        for _g in range(2):
            click_button(cdp, "Continue with Google")
            time.sleep(2)
            gurl = poll(
                lambda: cdp.url() if (cdp.url() or "") and "accounts.google.com" in (cdp.url() or "") else None,
                timeout=45)
            if gurl:
                break
            # Recovery: the sign-in page is back with an error message; retry once.
            time.sleep(3)
        record("Google OAuth lands on Google authorize endpoint", bool(gurl),
               (gurl or "no redirect")[:120])
        cdp.clear_cookies()
        print("STEP4 signup role", flush=True)

        # ---- 4. New signup default role (00062 trigger) ----
        uid = create_user(STAFF_EMAIL)
        temp_ids.append(uid)
        time.sleep(1.0)  # let the on_auth_user_created trigger settle
        s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=role,is_active")
        role = rows[0]["role"] if s == 200 and rows else None
        record("new signup profile defaults to STAFF (00062)", role == "STAFF", f"role={role}")

        login(cdp, STAFF_EMAIL, PASSWORD)
        url = wait_url(cdp, f"{APP}/dashboard")
        record("new STAFF signup reaches dashboard (NOT forced into MFA)", bool(url), url or "timeout")
        cdp.clear_cookies()
        print("STEP5 promote admin", flush=True)

        # ---- 5+6+7+8. Temp promoted ADMIN: full MFA lifecycle ----
        admin_uid = create_user(ADMIN_EMAIL)
        temp_ids.append(admin_uid)
        s, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{admin_uid}",
                    data={"role": "ADMIN"})
        assert s == 204, f"promote to ADMIN failed: {s}"
        print("[setup] temp user explicitly promoted to ADMIN")

        login(cdp, ADMIN_EMAIL, PASSWORD)
        url = wait_url(cdp, f"{APP}/auth/mfa-enroll")
        record("promoted ADMIN without MFA routed to enrollment", bool(url), url or "timeout")

        print("STEP6 enroll begin", flush=True)
        click_button(cdp, "Begin setup")
        secret = poll(lambda: cdp.eval("document.querySelector('code')?.innerText") or None, timeout=30)
        assert secret, "TOTP secret never rendered"
        secret = secret.strip()
        record("MFA enrollment shows QR/secret", bool(secret), f"secret len={len(secret)}")

        # Verify the first code. The codes page flashes only briefly: a
        # successful enrollment lands aal2 and the enroll page's own refresh
        # continues to the dashboard. So (a) we capture the plaintext codes
        # while the flash is on screen, and (b) success is ALSO measured
        # authoritatively in the DATABASE (marker + exact 10 hashed recovery
        # codes + the verified GoTrue factor).
        verified = False
        for _attempt in range(4):
            fill(cdp, "#enroll-code", totp_now(secret))
            click_button(cdp, "Verify and enable MFA")
            end = time.time() + 12
            while time.time() < end:
                if "Save your recovery codes" in (body_text(cdp) or ""):
                    verified = True
                    break
                if (cdp.url() or "").startswith(f"{APP}/dashboard"):
                    verified = True  # aal2 upgrade lands the user on the app
                    break
                time.sleep(0.1)
            if verified:
                break
            time.sleep(6)
        s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{admin_uid}&select=mfa_enrolled_at")
        marker_set = bool(s == 200 and rows and rows[0].get("mfa_enrolled_at"))
        s2, crows = req("GET",
                        f"{SUPA}/rest/v1/mfa_recovery_codes?user_id=eq.{admin_uid}&select=id,code_hash&used_at=is.null&limit=100")
        code_count = len(crows) if s2 == 200 and isinstance(crows, list) else -1
        # auth.mfa_factors lives in the auth schema (not exposed via PostgREST);
        # read it straight from the database.
        try:
            out = subprocess.run(
                ["docker", "exec", "supabase_db_real-estate-management-system", "psql",
                 "-U", "postgres", "-d", "postgres", "-tAc",
                 f"select count(*) from auth.mfa_factors where user_id = '{admin_uid}' and status = 'verified'"],
                capture_output=True, text=True, timeout=20)
            factor_ok = out.stdout.strip() == "1"
        except Exception:  # noqa: BLE001
            factor_ok = False
        record("MFA enrollment completes (marker + 10 hashed codes + verified factor)",
               verified and marker_set and code_count == 10 and factor_ok,
               f"ui={verified} marker={marker_set} codes={code_count} factor={factor_ok}")

        # Provision a single-use recovery code with KNOWN plaintext so the
        # recovery sign-in path can be verified END-TO-END through the UI.
        # The app hashes each code as SHA-256 of its trimmed UPPERCASE form
        # (lib/server/mfa.ts), so this row is byte-for-byte what
        # issueRecoveryCodes() would have stored for that plaintext.
        test_code = "AAAA-BBBB-CCCC-DDDD-5555"
        code_hash = hashlib.sha256(test_code.encode()).hexdigest()
        s, _b = req("POST", f"{SUPA}/rest/v1/mfa_recovery_codes",
                    data={"user_id": admin_uid, "code_hash": code_hash})
        record("single-use recovery code provisioned for recovery sign-in test",
               s in (200, 201), f"status={s}")

        print("STEP7 post-enroll continue", flush=True)
        # If the one-time enrollment codes screen is still up, click through the
        # checkbox + Continue; if the aal2 redirect already moved on, we are on
        # the dashboard already. Either way the session is at aal2.
        if cdp.eval("!!document.querySelector('input[type=checkbox]')"):
            cdp.eval("document.querySelector('input[type=checkbox]').click()")
            click_button(cdp, "Continue")
        url = wait_url(cdp, f"{APP}/dashboard", timeout=15)
        record("post-enrollment lands on dashboard (aal2)", bool(url), url or "timeout")

        # ---- 6. User WITH MFA reaches challenge ----
        cdp.clear_cookies()
        login(cdp, ADMIN_EMAIL, PASSWORD)
        url = wait_url(cdp, f"{APP}/auth/mfa-challenge")
        record("user WITH MFA reaches challenge on sign-in", bool(url), url or "timeout")

        print("STEP8 next-challenge", flush=True)
        # ---- 7. ?next= preservation through the challenge ----
        cdp.navigate(f"{APP}/audit-logs")
        url = wait_url(cdp, f"{APP}/auth/mfa-challenge")
        kept = bool(url) and "next=%2Faudit-logs" in url
        record("challenge preserves ?next= target", kept, url or "timeout")
        ok = False
        for _attempt in range(4):
            fill(cdp, "#totp-code", totp_now(secret))
            click_button(cdp, "Verify")
            if wait_url(cdp, f"{APP}/audit-logs", timeout=12):
                ok = True
                break
            time.sleep(6)
        record("TOTP challenge completes and lands on ?next= target", ok, cdp.url())

        print("STEP9 recovery challenge", flush=True)
        # ---- 8. Recovery-code challenge (known single-use code) ----
        cdp.clear_cookies()
        login(cdp, ADMIN_EMAIL, PASSWORD)
        wait_url(cdp, f"{APP}/auth/mfa-challenge")
        click_button(cdp, "Lost your device? Use a recovery code")
        poll(lambda: cdp.eval("!!document.querySelector('#recovery-code')"), timeout=8)
        fill(cdp, "#recovery-code", test_code)
        click_button(cdp, "Use recovery code")
        url = wait_url(cdp, f"{APP}/dashboard", timeout=20)
        s4, b4 = req("GET", f"{SUPA}/rest/v1/mfa_recovery_codes?code_hash=eq.{code_hash}&select=used_at")
        consumed = bool(s4 == 200 and isinstance(b4, list) and b4 and b4[0].get("used_at"))
        record("recovery-code challenge grants access (single-use + grant)", bool(url) and consumed,
               f"url={url or 'timeout'} consumed={consumed}")
        cdp.clear_cookies()
        print("STEP10 stale marker loop check", flush=True)

        # ---- 9. Stale marker / factor mismatch: no loop ----
        stale_uid = create_user(STALE_EMAIL)
        temp_ids.append(stale_uid)
        req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{stale_uid}",
            data={"mfa_enrolled_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
        login(cdp, STALE_EMAIL, PASSWORD)
        url = wait_url(cdp, f"{APP}/auth/mfa-enroll")
        stable = url
        if stable:
            time.sleep(4)  # give any (broken) loop ample time to bounce
            stable = cdp.url() if cdp.url().startswith(f"{APP}/auth/mfa-enroll") else None
        shows_form = bool(stable) and "Begin setup" in body_text(cdp)
        record("stale marker without factor -> re-enroll offered, NO redirect loop",
               shows_form, f"url={cdp.url()}")

    finally:
        for uid in temp_ids:
            hard_delete_user(uid)
            print(f"[cleanup] deleted temp user {uid}")
        if cdp:
            try:
                cdp.send("Browser.close")
            except Exception:  # noqa: BLE001
                pass
        proc.terminate()
        subprocess.run(["powershell", "-Command",
                        f"Remove-Item -Recurse -Force '{profile}' -ErrorAction SilentlyContinue"],
                       capture_output=True)
        print("[cleanup] browser closed")

    failed = [r for r in RESULTS if r[1] == "FAIL"]
    print()
    print(f"TOTAL={len(RESULTS)} PASS={len(RESULTS) - len(failed)} FAIL={len(failed)}")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()




