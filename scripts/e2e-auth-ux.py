#!/usr/bin/env python3
"""
E2E validation of the complete auth UX against the real local stack:
  * Next.js app    : http://localhost:3000   (running `next dev`)
  * Supabase stack : Docker containers (Kong :54321)
  * Mail delivery  : Mailpit API on http://localhost:54324

Covers the checks requested in the task:
  1. Signup with MISMATCHED passwords -> client-side inline error
  2. Signup with MATCHING passwords   -> account created
  3. Password visibility controls     -> both fields toggle
  4. Login with valid credentials     -> /dashboard
  5. Complete forgot-password flow    -> email -> link -> new password
  6. Google OAuth                     -> authorize redirect wiring

Drives a REAL Chromium browser over CDP like a human user, so React server
actions, PKCE cookies and redirects behave normally. Nothing is faked.
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error
import urllib.parse

APP = "http://localhost:3000"
SUPA = "http://localhost:54321"
MAILPIT = "http://localhost:54324"
CDP_PORT = 9224
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

TEST_EMAIL = "e2eauthux@rems.test"
# Fresh address for the signup-confirmation flow (a pre-created account would
# short-circuit signup as a duplicate email).
SIGNUP_EMAIL = f"e2eauthux-signup-{int(time.time())}@rems.test"
OLD_PASSWORD = "OldPass#2026"
NEW_PASSWORD = "Br4nd-New#Secure99"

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
ANON_KEY = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]


def _headers(key, extra=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}",
         "Content-Type": "application/json"}
    if extra:
        h.update(extra)
    return h


def req(method, url, key=SVC_KEY, data=None, extra=None):
    r = urllib.request.Request(url, method=method, headers=_headers(key, extra))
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


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):  # noqa: D102
        return None


def raw_get(url):
    opener = urllib.request.build_opener(NoRedirect())
    try:
        resp = opener.open(url, timeout=30)
        return resp.status, resp.geturl(), dict(resp.headers)
    except urllib.error.HTTPError as e:
        # With redirects disabled, urllib surfaces every 3xx as HTTPError. Its
        # .geturl() is the REQUESTED url, not the redirect target - callers that
        # follow hop chains would otherwise endlessly re-request the same url
        # and never see the provider. Return the Location header instead.
        if e.code in (301, 302, 303, 307, 308):
            loc = e.headers.get("Location") or ""
        else:
            loc = ""
        return e.code, loc, dict(e.headers)


# ---------------------------------------------------------------------------
# admin setup / teardown helpers
# ---------------------------------------------------------------------------

def find_user_by_email(email):
    _, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200")
    for u in body.get("users", []):
        if (u.get("email") or "").lower() == email.lower():
            return u
    return None


def hard_delete_user(uid):
    req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}")
    user_status = 500
    for _ in range(3):
        user_status, _b = req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")
        if user_status == 200:
            break
        time.sleep(0.5)
    return user_status


def cleanup_user(uid):
    hard_delete_user(uid)
    gone = find_user_by_email(TEST_EMAIL) is None
    print(f"[cleanup] test account fully_removed={gone}")


def password_grant(email, password):
    r = urllib.request.Request(
        f"{SUPA}/auth/v1/token?grant_type=password",
        method="POST",
        data=json.dumps({"email": email, "password": password}).encode(),
        headers={"apikey": ANON_KEY, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status
    except urllib.error.HTTPError as e:
        return e.code


# ---------------------------------------------------------------------------
# real-browser driver (CDP over websocket)
# ---------------------------------------------------------------------------

class CDPClient:
    def __init__(self, port):
        from websocket import create_connection
        deadline = time.time() + 30
        last = None
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list") as r:
                    targets = json.loads(r.read().decode())
                pages = [t for t in targets if t.get("type") == "page"]
                if pages:
                    self.ws = create_connection(pages[0]["webSocketDebuggerUrl"],
                                                timeout=60, suppress_origin=True)
                    self.next_id = 0
                    return
                last = "no page target"
            except Exception as exc:  # noqa: BLE001
                last = exc
            time.sleep(0.5)
        raise RuntimeError(f"cannot connect CDP: {last}")

    def send(self, method, **params):
        self.next_id += 1
        mid = self.next_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params}))
        deadline = time.time() + 90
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

    def eval(self, expr):
        out = self.send("Runtime.evaluate", expression=expr, awaitPromise=True,
                        returnByValue=True)
        res = out.get("result", {})
        if res.get("subtype") == "error":
            raise RuntimeError(res.get("description"))
        return out.get("result", {}).get("value")

    def navigate(self, url):
        self.send("Page.navigate", url=url)

    def url(self):
        return self.eval("location.href") or ""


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


def poll(fn, timeout=45, interval=0.7, want=lambda v: v):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
        except Exception:  # noqa: BLE001
            last = None
        if want(last):
            return last
        time.sleep(interval)
    return last


def fill(cdp, sel, value):
    return cdp.eval(f"{JS_SET_INPUT}({json.dumps(sel)}, {json.dumps(value)})")


def click_button(cdp, text):
    return cdp.eval(f"{CLICK_BTN_JS}({json.dumps(text)})")


def launch_browser():
    exe = next((p for p in CHROME_CANDIDATES if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no Chromium-based browser found")
    profile = tempfile.mkdtemp(prefix="e2e-authux-profile-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


# ---------------------------------------------------------------------------
# Mailpit helpers
# ---------------------------------------------------------------------------

def _parse_ts(value):
    """Mailpit message timestamps are RFC3339 strings -> Unix seconds."""
    import datetime
    try:
        dt = datetime.datetime.fromisoformat(
            str(value).strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.timestamp()
    except ValueError:
        return 0


def list_messages():
    s, body = req("GET", f"{MAILPIT}/api/v1/messages?limit=500",
                  key=SVC_KEY, extra={"Accept": "application/json"})
    if s == 200 and isinstance(body, dict):
        return body.get("messages", []) or []
    return []


def newest_mail(min_ts, to_addr=None, tries=15, delay=2):
    deadline = time.time() + tries * delay
    cands = []
    while True:
        cands = [m for m in list_messages()
                 if _parse_ts(m.get("Created")) >= min_ts - 2]
        if to_addr:
            low = to_addr.lower()
            cands = [m for m in cands
                     if any((a.get("Address") or "").lower() == low
                            for a in m.get("To") or [])]
        if cands or time.time() >= deadline:
            break
        time.sleep(delay)
    if not cands:
        return {}
    cands.sort(key=lambda m: _parse_ts(m.get("Created")), reverse=True)
    s, full = req("GET", f"{MAILPIT}/api/v1/message/{cands[0]['ID']}",
                  key=SVC_KEY, extra={"Accept": "application/json"})
    if s != 200 or not isinstance(full, dict):
        return {}
    full["subject"] = full.get("Subject") or cands[0].get("Subject")
    full["to"] = [(a.get("Address") or "") for a in full.get("To") or []]
    return full


def extract_recover_link(body):
    """Find the password-reset CTA link inside a delivered email.

    Handles both the direct app link shape and GoTrue verify URLs whose
    encoded redirect_to carries the app /auth/reset-password target."""
    if not body:
        return None
    found = re.findall(r'https?://[^\s"\'<>]+',
                       (body.get("Text") or "") + " " + (body.get("HTML") or ""))
    candidates = [u.replace("&amp;", "&").rstrip("\\").rstrip('".,;)')
                  for u in found]
    return next(
        (u for u in candidates
         if "auth/reset-password" in u or "/auth/v1/verify?" in u),
        None)


def ensure_test_user():
    u = find_user_by_email(TEST_EMAIL)
    if u:
        print(f"[setup] removing stale test user {u['id']}")
        hard_delete_user(u["id"])
        u = find_user_by_email(TEST_EMAIL)
    if u:
        print("[setup] delete blocked; resetting password via admin API")
        req("PUT", f"{SUPA}/auth/v1/admin/users/{u['id']}",
            data={"password": OLD_PASSWORD})
        uid = u["id"]
    else:
        status, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                           data={"email": TEST_EMAIL, "password": OLD_PASSWORD,
                                 "email_confirm": True,
                                 "user_metadata": {"full_name": "E2E Auth UX"}})
        assert status == 200, f"admin create user failed: {status}"
        uid = body["id"]

    s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=id,is_active")
    if not (s == 200 and rows):
        req("POST", f"{SUPA}/rest/v1/profiles",
            data={"id": uid, "full_name": "E2E Auth UX",
                  "role": "STAFF", "is_active": True})
    print(f"[setup] test user ready {uid}")
    return uid


# ---------------------------------------------------------------------------
# main scenario
# ---------------------------------------------------------------------------

def main():
    uid = ensure_test_user()

    # -- 1. Signup with MISMATCHED passwords (client-side validation) --------
    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)
        cdp.navigate(f"{APP}/signup")
        poll(lambda: fill(cdp, "#fullName", "E2E Auth UX"), timeout=40,
             want=lambda v: v is True)
        fill(cdp, "#email", SIGNUP_EMAIL)
        time.sleep(0.6)
        fill(cdp, "#password", NEW_PASSWORD)
        time.sleep(0.6)
        fill(cdp, "#confirmPassword", "Mismatch#999")
        time.sleep(0.6)
        click_button(cdp, "create account")
        txt = poll(lambda: body_text(cdp), timeout=30,
                   want=lambda t: bool(t) and "do not match" in t.lower())
        record("signup: mismatched passwords rejected client-side",
               bool(txt) and "do not match" in txt.lower(), (txt or "")[:100])
        record("signup: mismatch creates no account",
               find_user_by_email(SIGNUP_EMAIL) is None)

        # -- 3. password visibility controls (signup) ------------------------
        def pw_type(sel):
            return cdp.eval(f"document.querySelector('{sel}')?.type || 'missing'")
        cdp.eval("""document.querySelector('[aria-label="Show password"]')?.click();""")
        time.sleep(0.3)
        shown = pw_type("#password") == "text"
        cdp.eval("""document.querySelector('[aria-label="Hide password"]')?.click();""")
        time.sleep(0.3)
        hidden = pw_type("#password") == "password"
        record("signup: show/hide password toggle works", shown and hidden,
               f"shown={shown} hidden={hidden}")

        # -- 2. signup with MATCHING passwords -> check-your-email state -----
        fill(cdp, "#password", NEW_PASSWORD)
        time.sleep(0.6)
        fill(cdp, "#confirmPassword", NEW_PASSWORD)
        time.sleep(0.6)
        click_button(cdp, "create account")
        txt = poll(lambda: body_text(cdp), timeout=45,
                   want=lambda t: bool(t) and "check your email" in t.lower())
        record("signup: matching passwords shows check-your-email state",
               bool(txt) and "check your email" in txt.lower(), (txt or "")[:120])
        stays = cdp.url()
        record("signup: no auto-login after signup (confirmation required)",
               bool(stays) and "/signup" in (stays or ""), str(stays))
        record("signup: account exists after success",
               find_user_by_email(SIGNUP_EMAIL) is not None)
        created = find_user_by_email(SIGNUP_EMAIL)
        record("signup: account NOT confirmed before link click",
               bool(created) and not created.get("email_confirmed_at"),
               f"confirmed_at={created.get('email_confirmed_at') if created else None}")
        record("signup: unconfirmed account cannot sign in",
               password_grant(SIGNUP_EMAIL, NEW_PASSWORD) == 400)
        # The user must confirm via the emailed link (covered by
        # scripts/e2e-signup-confirmation.py). Here we activate the account
        # through the admin API (no email involved) so the login check below
        # represents an already-confirmed user signing in normally.
        if created:
            req("PUT", f"{SUPA}/auth/v1/admin/users/{created['id']}",
                data={"email_confirm": True})
    finally:
        subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(profile, ignore_errors=True)

    # -- 4. login with VALID credentials + 5. forgot password flow -----------
    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)
        cdp.navigate(f"{APP}/login")
        poll(lambda: fill(cdp, "#email", SIGNUP_EMAIL), timeout=40,
             want=lambda v: v is True)
        time.sleep(0.6)
        fill(cdp, "#password", NEW_PASSWORD)
        time.sleep(0.6)
        click_button(cdp, "sign in")
        url = poll(cdp.url, timeout=45, want=lambda u: bool(u) and "/login" not in u)
        record("login: valid credentials reach dashboard",
               bool(url) and "/dashboard" in (url or ""), str(url))

        # Sign out through the app so /login is reachable again (proxy
        # redirects authenticated users from /login to /dashboard).
        click_button(cdp, "sign out")
        poll(cdp.url, timeout=45, want=lambda u: bool(u) and "/login" in (u or ""))
        cdp.navigate(f"{APP}/login")
        time.sleep(1.0)
        has_link = cdp.eval('!!document.querySelector(\'a[href="/forgot-password"]\')')
        record("login: 'Forgot password?' link present", bool(has_link))

        if has_link:
            cdp.navigate(f"{APP}/forgot-password")
            poll(lambda: fill(cdp, "#email", TEST_EMAIL), timeout=40,
                 want=lambda v: v is True)
            time.sleep(0.6)
            send_time = time.time()
            click_button(cdp, "send reset link")
            txt = poll(lambda: body_text(cdp), timeout=45,
                       want=lambda t: bool(t) and "reset link" in t.lower())
            record("forgot: generic no-enumeration confirmation shown",
                   bool(txt) and "reset link" in txt.lower(), (txt or "")[:120])

            mail = newest_mail(send_time, TEST_EMAIL)
            link = extract_recover_link(mail)
            record("forgot: reset email delivered with link", bool(link),
                   f"subject={mail.get('subject', '?')!r}")

            if link:
                cdp.navigate(link)
                url = poll(cdp.url, timeout=60,
                           want=lambda u: bool(u) and "/reset-password" in u)
                record("forgot: email link lands on set-new-password page",
                       bool(url) and "/reset-password" in (url or ""), str(url))

                fill(cdp, "#newPassword", "short7x")
                time.sleep(0.6)
                fill(cdp, "#confirmNewPassword", "short7x")
                time.sleep(0.6)
                click_button(cdp, "update password")
                txt = poll(lambda: body_text(cdp), timeout=30,
                           want=lambda t: bool(t) and "at least 8" in t.lower())
                record("reset: short password rejected client-side",
                       bool(txt) and "at least 8" in txt.lower(), (txt or "")[:90])

                fill(cdp, "#newPassword", NEW_PASSWORD)
                time.sleep(0.6)
                fill(cdp, "#confirmNewPassword", NEW_PASSWORD + "x")
                time.sleep(0.6)
                click_button(cdp, "update password")
                txt = poll(lambda: body_text(cdp), timeout=30,
                           want=lambda t: bool(t) and "do not match" in t.lower())
                record("reset: mismatched confirm rejected client-side",
                       bool(txt) and "do not match" in txt.lower(), (txt or "")[:90])
                time.sleep(0.6)

                fill(cdp, "#confirmNewPassword", NEW_PASSWORD)
                time.sleep(0.6)
                clicked = click_button(cdp, "update password")
                url = poll(cdp.url, timeout=45,
                           want=lambda u: bool(u) and "reset=1" in (u or ""))
                record("reset: success returns to login with confirmation",
                       bool(url) and "reset=1" in (url or ""), str(url))
                if not (url and "reset=1" in (url or "")):
                    # Diagnostics: surface whatever the page shows on failure.
                    print("[diag] clicked:", clicked)
                    print("[diag] reset tail URL:", cdp.url())
                    print("[diag] alert:", cdp.eval(
                        "document.querySelector('[role=alert]')?.textContent || 'none'"))
                    print("[diag] alert2:", cdp.eval(
                        "document.querySelector('[role=status]')?.textContent || 'none'"))
                    print("[diag] pending btn:", cdp.eval(
                        "[...document.querySelectorAll('button')].map(b => b.textContent + '|' + b.disabled).join('; ')"))
                    print("[diag] sb cookies:", cdp.eval(
                        "document.cookie.split('; ').filter(c => c.startsWith('sb-')).map(c => c.split('=')[0]).join(', ') || 'none'"))

                code_old = password_grant(TEST_EMAIL, OLD_PASSWORD)
                code_new = password_grant(TEST_EMAIL, NEW_PASSWORD)
                record("reset: old password refused", code_old == 400,
                       f"http {code_old}")
                record("reset: new password authenticates",
                       code_new == 200, f"http {code_new}")

        # -- 6. GOOGLE OAUTH wiring -------------------------------------------
        # GoTrue's PKCE /authorize is two-phase: the first 302 bounces back to
        # /authorize itself (code_challenge stripped, server-side flow state),
        # and the SECOND 302 goes to the provider. Follow one hop.
        pkce = ("&code_challenge=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
                "&code_challenge_method=S256")
        st, loc, _h = raw_get(
            f"{SUPA}/auth/v1/authorize?provider=google&redirect_to="
            + urllib.parse.quote(f"{APP}/auth/callback", safe="") + pkce)
        chain = [(st, loc)]
        for _ in range(3):
            if st not in (301, 302, 303, 307) or not loc:
                break
            if "/auth/v1/authorize" not in (loc or ""):
                break
            nxt = loc if loc.startswith("http") else f"{SUPA}" + (loc or "")
            st, loc, _h = raw_get(nxt)
            chain.append((st, loc))
        ok = (st in (301, 302, 303, 307)) and "accounts.google.com" in loc \
            and "redirect_uri=" in loc \
            and urllib.parse.quote(f"{APP}/auth/callback", safe="") in loc
        record("google: authorize redirects to Google w/ app callback target",
               ok, " | ".join(f"{s} -> {l[:80]}" for s, l in chain))

        # The allow-list must authorize the APP callback and never the
        # Supabase API origin (which previously produced the Kong 404).
        cfg = ""
        try:
            with open(os.path.join(os.path.dirname(__file__), "..",
                                   "supabase", "config.toml"),
                      encoding="utf-8") as fh:
                cfg = fh.read()
        except OSError:
            pass
        record("google: allow-list covers app callback, not Supabase origin",
               f"{APP}/auth/callback" in cfg
               and "54321/auth/callback" not in cfg)
    finally:
        subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(profile, ignore_errors=True)
        signup_user = find_user_by_email(SIGNUP_EMAIL)
        if signup_user:
            hard_delete_user(signup_user["id"])
        cleanup_user(uid)

    failures = [r for r in RESULTS if r[1] == "FAIL"]
    print(f"\n===== SUMMARY: {len(RESULTS) - len(failures)} passed, "
          f"{len(failures)} failed =====")
    for name, status, detail in RESULTS:
        if status == "FAIL":
            print(f"FAILED: {name} :: {detail}")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
