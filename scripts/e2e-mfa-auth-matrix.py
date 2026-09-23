#!/usr/bin/env python3
"""
E2E authentication matrix for the auth-flow regression fix (MFA mandate 00061 +
onboarding 00075; this matrix began life covering the pre-4X 00062 signup
trigger and now asserts the current 00075 contract — see Step 4). Drives a REAL
Chromium browser over CDP like a human user, exactly like
scripts/e2e-auth-ux.py. Nothing is faked.

Matrix:
  1. Demo STAFF email login        -> /dashboard (user WITHOUT MFA reaches dashboard)
  2. Demo ADMIN email login        -> /auth/mfa-enroll (mandatory, not yet enrolled)
  3. Google OAuth wiring           -> browser lands on accounts.google.com
  4. New signup onboarding (00075) -> trigger provisions a PRIVATE company and
                                      makes the creator its ADMIN; company_id
                                      non-null and never client-chosen; the new
                                      account routes to mandatory MFA enrollment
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
temporary, explicitly promoted account. Temp-account cleanup follows the 00075
schema contract — see retire_temp_user(): the account is hard-deleted when the
schema allows it and otherwise deactivated (inert), never falsely reported as
deleted. Signup accounts are audit-anchored: signup writes an append-only
COMPANY_BOOTSTRAP audit_logs row whose actor_id/company_id are ON DELETE
RESTRICT, so those rows outlive the test run by design.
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
import urllib.parse
import urllib.request

APP = "http://localhost:3000"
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
# Kong API port comes from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine), so it is derived from the same .env.local
# entry the Next.js app uses rather than hard-coded. The CLI default stays as
# the fallback for a stock `supabase start` stack.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL")
        or "http://localhost:54321").rstrip("/")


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


def _users_page(page, per_page):
    """One page of admin users, or None when this page cannot be read."""
    s, body = req("GET", f"{SUPA}/auth/v1/admin/users?page={page}&per_page={per_page}")
    if s != 200 or not isinstance(body, dict):
        return None
    return body.get("users", [])


def find_user_by_email(email):
    """Resolve a GoTrue user by email through the admin API (service role).

    This GoTrue build answers HTTP 500 'Database error finding users' for the
    pages whose rows it cannot materialise on this stack (page 2 with
    per_page=50 and page 9 with per_page=10 both do), so a page is retried once
    and then skipped: a single bad page must never hide an account. A short
    page still marks the end of the list, so the scan can stop early.
    """
    target = email.lower()
    for per_page in (50, 10):
        for page in range(1, 101):
            users = _users_page(page, per_page)
            if users is None:
                time.sleep(0.3)
                users = _users_page(page, per_page)
            if users is None:
                continue  # unreadable page: keep scanning instead of aborting
            for u in users:
                if (u.get("email") or "").lower() == target:
                    return u
            if len(users) < per_page:
                break  # end of the user list for this page size
    return None


def verified_factor_count(uid):
    """Verified TOTP factors of an account (read-only), or None if the admin
    factors endpoint cannot be read."""
    s, body = req("GET", f"{SUPA}/auth/v1/admin/users/{uid}/factors")
    if s != 200 or not isinstance(body, list):
        return None
    return len([f for f in body if f.get("status") == "verified"])


def create_user(email):
    s, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                  data={"email": email, "password": PASSWORD,
                        "email_confirm": True,
                        "user_metadata": {"full_name": "MFA Matrix"}})
    assert s == 200, f"admin create user failed: {s} {body}"
    return body["id"]


def user_exists(uid):
    s, _b = req("GET", f"{SUPA}/auth/v1/admin/users/{uid}")
    return s == 200


def profile_state(uid):
    """(company_id, is_active) of a profile; (None, None) when unreadable."""
    s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}"
                  "&select=company_id,is_active")
    if s == 200 and isinstance(rows, list) and rows:
        return rows[0].get("company_id"), rows[0].get("is_active")
    return None, None


def delete_organization(cid):
    """Best-effort drop of a temp account's trigger-provisioned private
    workspace; returns the HTTP status (409 when the schema retains it)."""
    s, _b = req("DELETE", f"{SUPA}/rest/v1/organizations?id=eq.{cid}")
    return s


def retire_temp_user(uid):
    """Remove a temporary test account, or leave it inert and say which.

    00075 makes a plain signup permanent in the audit sense: signup writes a
    COMPANY_BOOTSTRAP row into the append-only `audit_logs` table
    (trg_audit_logs_immutable) and both audit_logs.actor_id and
    audit_logs.company_id are ON DELETE RESTRICT. An account with audited
    activity therefore cannot be hard-deleted through any supported path, and
    neither can its private company — which is exactly what the earlier
    unconditional "hard-deleted" message hid.

    The cleanup contract is "no usable residue": hard-delete when the schema
    allows it, otherwise deactivate. A deactivated profile is inert everywhere
    — lib/server/auth.ts refuses it (NotActiveError) before any page or action
    runs, and every company RPC calls public.require_company_member(), which
    raises for an inactive actor.

    Returns (mode, inert, detail).
    """
    s, _b = req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")
    if s in (200, 204) and not user_exists(uid):
        return "hard-deleted", True, f"HTTP {s}"
    s2, _b = req("PATCH", f"{SUPA}/rest/v1/profiles?id=eq.{uid}",
                 data={"is_active": False})
    _cid, active = profile_state(uid)
    return (
        "deactivated (audited account; audit_logs is append-only)",
        active is False,
        f"user-delete=HTTP {s} deactivate=HTTP {s2} is_active={active}",
    )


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

        # ---- 2. Demo ADMIN email login -> MFA gate (00061+/00075 contract) ----
        # The route the sign-in flow must take is derived from the account's
        # ACTUAL enrollment state instead of being hard-coded here: an ADMIN
        # without a verified TOTP factor must be forced into
        # /auth/mfa-enroll (enrollment is mandatory), while an enrolled ADMIN
        # must be forced into /auth/mfa-challenge and must never reach the app
        # on the password alone. Both branches prove the gate; no factor,
        # profile or recovery-code state is modified.
        admin_seed = find_user_by_email("admin@rems-dev.test") or {}
        admin_seed_id = admin_seed.get("id")
        s2, rows2 = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{admin_seed_id}"
                        "&select=role,is_active,company_id,mfa_enrolled_at")
        seed_profile = rows2[0] if s2 == 200 and rows2 else {}
        factor_count = verified_factor_count(admin_seed_id) if admin_seed_id else None
        enrolled = bool(seed_profile.get("mfa_enrolled_at")) or (factor_count or 0) > 0
        print(f"[info] seeded demo ADMIN enrolled={enrolled} "
              f"verified_factors={factor_count} "
              f"company_id={seed_profile.get('company_id')}", flush=True)

        login(cdp, "admin@rems-dev.test", "password123")
        if enrolled:
            url = wait_url(cdp, f"{APP}/auth/mfa-challenge")
            record("enrolled demo ADMIN sign-in is held at the TOTP challenge "
                   "(MFA enforced, marker untouched)", bool(url), url or "timeout")
            record("enrolled demo ADMIN password alone never reaches the app",
                   not (cdp.url() or "").startswith(f"{APP}/dashboard"),
                   cdp.url() or "no url")
        else:
            url = wait_url(cdp, f"{APP}/auth/mfa-enroll")
            record("demo ADMIN without a verified factor is routed to mandatory "
                   "MFA enrollment", bool(url), url or "timeout")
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

        # ---- 4. New signup onboarding (00075 contract) ----
        uid = create_user(STAFF_EMAIL)
        temp_ids.append(uid)
        time.sleep(1.0)  # let the on_auth_user_created trigger settle
        s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}"
                      "&select=role,is_active,company_id")
        role = rows[0]["role"] if s == 200 and rows else None
        company_id = rows[0]["company_id"] if s == 200 and rows else None
        record("new signup profile role is ADMIN (00075 private-company signup)",
               role == "ADMIN", f"role={role}")
        record("new signup profile company_id is non-null", bool(company_id),
               f"company_id={company_id}")
        # The company must be the trigger-provisioned PRIVATE workspace, never
        # a client-chosen existing one: the signup metadata carries no
        # company_name, so 00075 falls back to "<full name>'s Workspace" and
        # the deployment company ('Main Company') must be untouched.
        s2, orgs = req("GET", f"{SUPA}/rest/v1/organizations?id=eq.{company_id}"
                       "&select=id,name")
        org_name = orgs[0]["name"] if s2 == 200 and orgs else None
        s3, main_co = req("GET", f"{SUPA}/rest/v1/organizations?name=eq."
                          f"{urllib.parse.quote('Main Company', safe='')}"
                          "&select=id")
        main_id = main_co[0]["id"] if s3 == 200 and main_co else None
        expected_private = "MFA Matrix's Workspace"
        record("signup company is the trigger-provisioned private workspace",
               bool(org_name) and org_name == expected_private
               and company_id != main_id,
               f"company={org_name!r}, is Main Company={company_id == main_id}")

        login(cdp, STAFF_EMAIL, PASSWORD)
        url = wait_url(cdp, f"{APP}/auth/mfa-enroll")
        record("new ADMIN signup routed to mandatory MFA enrollment (00075)",
               bool(url), url or "timeout")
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
            # Capture the 00075 private signup company BEFORE the profile row
            # goes away, so it can be removed right after the user.
            cid, _active = profile_state(uid)
            mode, inert, detail = retire_temp_user(uid)
            company_note = ""
            if cid:
                # Best-effort: the private workspace the 00075 trigger
                # provisioned for this temp account. A 409 here is expected and
                # legitimate — the signup COMPANY_BOOTSTRAP row is append-only
                # and its company_id is ON DELETE RESTRICT, so an audited empty
                # workspace legitimately outlives the account by design.
                s2 = delete_organization(cid)
                company_note = f"; private company {cid} delete=HTTP {s2}"
            print(f"[cleanup] temp user {uid}: {mode} (inert={inert}, {detail})"
                  f"{company_note}", flush=True)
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




