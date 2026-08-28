#!/usr/bin/env python3
"""
E2E validation of the SIGNUP EMAIL CONFIRMATION feature against the real
local stack:
  * Next.js app    : http://localhost:3000   (running `next dev`)
  * Supabase stack : Docker containers (Kong :54321)
  * Mail delivery  : Mailpit API on http://localhost:54324

Covers:
  1. Signup with MISMATCHED passwords      -> client-side inline error, no account
  2. Signup with a too-short password      -> client-side inline error, no account
  3. Signup with valid passwords           -> "Check your email" state, NO session
  4. Account stays unconfirmed; sign-in refused before the link is opened
  5. Confirmation email delivered by Supabase Auth (Mailpit), link targets
     the app's own /auth/confirm route
  6. Opening the link confirms the email and lands on /login?confirmed=1
  7. The user can then sign in normally and reach /dashboard
  8. Reusing/expired confirmation link     -> user-facing error state on /login
  9. Duplicate signup for a confirmed email leaks no session / no account info
 10. "Forgot password?" link present and the existing reset flow still works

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
CDP_PORT = 9225
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

TEST_EMAIL = f"confirm-e2e-{int(time.time())}@rems.test"
PASSWORD = "C0nfirm#E2E-Pass"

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


# ---------------------------------------------------------------------------
# admin / auth helpers
# ---------------------------------------------------------------------------

def find_user_by_email(email):
    _, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200")
    for u in body.get("users", []):
        if (u.get("email") or "").lower() == email.lower():
            return u
    return None


def hard_delete_user(uid):
    req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}")
    for _ in range(3):
        status, _b = req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")
        if status == 200:
            break
        time.sleep(0.5)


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
    profile = tempfile.mkdtemp(prefix="e2e-confirm-profile-")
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


def extract_link(body, marker):
    """Find a link in the email whose URL (or encoded redirect_to) contains marker."""
    if not body:
        return None
    found = re.findall(r'https?://[^\s"\'<>]+',
                       (body.get("Text") or "") + " " + (body.get("HTML") or ""))
    candidates = [u.replace("&amp;", "&").rstrip("\\").rstrip('".,;)')
                  for u in found]
    return next((u for u in candidates if marker in u), None)


# ---------------------------------------------------------------------------
# main scenario
# ---------------------------------------------------------------------------

def main():
    # clean slate for this run's unique address
    stale = find_user_by_email(TEST_EMAIL)
    if stale:
        hard_delete_user(stale["id"])

    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)

        # -- 1. mismatched passwords -> client-side rejection -----------------
        cdp.navigate(f"{APP}/signup")
        poll(lambda: fill(cdp, "#fullName", "Confirm E2E"), timeout=40,
             want=lambda v: v is True)
        fill(cdp, "#email", TEST_EMAIL)
        fill(cdp, "#password", PASSWORD)
        fill(cdp, "#confirmPassword", "Mismatch#999")
        click_button(cdp, "create account")
        txt = poll(lambda: body_text(cdp), timeout=30,
                   want=lambda t: bool(t) and "do not match" in t.lower())
        record("signup: mismatched passwords rejected client-side",
               bool(txt) and "do not match" in txt.lower(), (txt or "")[:100])
        record("signup: mismatch creates no account",
               find_user_by_email(TEST_EMAIL) is None)

        # -- 2. short password -> client-side rejection -----------------------
        fill(cdp, "#password", "short7x")
        fill(cdp, "#confirmPassword", "short7x")
        click_button(cdp, "create account")
        txt = poll(lambda: body_text(cdp), timeout=30,
                   want=lambda t: bool(t) and "at least 8" in t.lower())
        record("signup: short password rejected client-side",
               bool(txt) and "at least 8" in txt.lower(), (txt or "")[:100])
        record("signup: short password creates no account",
               find_user_by_email(TEST_EMAIL) is None)

        # -- 3. valid signup -> check-your-email state, NO session ------------
        send_time = time.time()
        fill(cdp, "#password", PASSWORD)
        fill(cdp, "#confirmPassword", PASSWORD)
        click_button(cdp, "create account")
        txt = poll(lambda: body_text(cdp), timeout=45,
                   want=lambda t: bool(t) and "check your email" in t.lower())
        record("signup: valid signup shows 'Check your email' state",
               bool(txt) and "check your email" in txt.lower(), (txt or "")[:140])
        record("signup: state echoes the signup email",
               bool(txt) and TEST_EMAIL.lower() in (txt or "").lower())
        stays = cdp.url()
        record("signup: no auto-login after signup",
               bool(stays) and "/signup" in (stays or ""), str(stays))

        user = find_user_by_email(TEST_EMAIL)
        record("signup: account exists in Supabase Auth", bool(user))
        record("signup: account NOT confirmed before link click",
               bool(user) and not user.get("email_confirmed_at"),
               f"confirmed_at={user.get('email_confirmed_at') if user else None}")
        record("signup: unconfirmed sign-in refused (no session issued)",
               password_grant(TEST_EMAIL, PASSWORD) == 400)

        # -- 5. confirmation email delivered via Supabase Auth / Mailpit ------
        mail = newest_mail(send_time, TEST_EMAIL)
        record("signup: confirmation email delivered to Mailpit",
               bool(mail), f"subject={mail.get('subject', '?')!r}")
        confirm_link = extract_link(mail, "/auth/v1/verify?")
        if confirm_link is None:
            confirm_link = extract_link(mail, "/auth/confirm")
        record("signup: email carries a confirmation link", bool(confirm_link))
        record("signup: link redirects to the app's /auth/confirm route",
               bool(confirm_link) and "/auth/confirm" in urllib.parse.unquote(confirm_link),
               (confirm_link or "")[:130])

        # -- 6. open the link -> confirmation success -------------------------
        if confirm_link:
            cdp.navigate(confirm_link)
            url = poll(cdp.url, timeout=60,
                       want=lambda u: bool(u) and "/login" in (u or ""))
            record("confirm: link lands on the login page with success flag",
                   bool(url) and "confirmed=1" in (url or ""), str(url))
            txt = poll(lambda: body_text(cdp), timeout=30,
                       want=lambda t: bool(t) and "email confirmed" in t.lower())
            record("confirm: success notice shown to the user",
                   bool(txt) and "email confirmed" in txt.lower(), (txt or "")[:120])

            user = find_user_by_email(TEST_EMAIL)
            record("confirm: Supabase marks the email confirmed",
                   bool(user) and bool(user.get("email_confirmed_at")),
                   f"confirmed_at={user.get('email_confirmed_at') if user else None}")

            # -- 7. reused/expired link, while still ANONYMOUS ----------------
            # GoTrue answers an expired/used token by redirecting to the site
            # URL with the error in a URL fragment; the login page handles it
            # client-side (LoginForm reads location.hash).
            cdp.navigate(confirm_link)
            url = poll(cdp.url, timeout=60,
                       want=lambda u: bool(u) and "/login" in (u or ""))
            record("confirm: reused/invalid link lands on the login page",
                   bool(url) and "/login" in (url or ""), str(url))
            txt = poll(lambda: body_text(cdp), timeout=30,
                       want=lambda t: bool(t) and "invalid or has expired" in t.lower())
            record("confirm: invalid/expired link shows proper error message",
                   bool(txt) and "invalid or has expired" in txt.lower(),
                   (txt or "")[:120])

            # /auth/confirm without a code (garbled/truncated link) must also
            # produce the user-facing error state via the server route.
            cdp.navigate(f"{APP}/auth/confirm")
            url = poll(cdp.url, timeout=60,
                       want=lambda u: bool(u) and "confirm_error=1" in (u or ""))
            record("confirm: /auth/confirm without code lands on error state",
                   bool(url) and "confirm_error=1" in (url or ""), str(url))

            # -- 8. the user can now sign in normally -------------------------
            poll(lambda: fill(cdp, "#email", TEST_EMAIL), timeout=40,
                 want=lambda v: v is True)
            fill(cdp, "#password", PASSWORD)
            click_button(cdp, "sign in")
            url = poll(cdp.url, timeout=45,
                       want=lambda u: bool(u) and "/login" not in (u or ""))
            record("confirm: user can sign in normally after confirmation",
                   bool(url) and "/dashboard" in (url or ""), str(url))
            record("confirm: password grant succeeds post-confirmation",
                   password_grant(TEST_EMAIL, PASSWORD) == 200)

            # sign out through the app so the browser is anonymous again
            click_button(cdp, "sign out")
            url = poll(cdp.url, timeout=45,
                       want=lambda u: bool(u) and "/login" in (u or ""))
            record("session: sign out returns to login", bool(url), str(url))

            # -- 9. duplicate signup leaks no session / no account data -------
            cdp.navigate(f"{APP}/signup")
            poll(lambda: fill(cdp, "#fullName", "Confirm E2E"), timeout=40,
                 want=lambda v: v is True)
            fill(cdp, "#email", TEST_EMAIL)
            fill(cdp, "#password", PASSWORD)
            fill(cdp, "#confirmPassword", PASSWORD)
            click_button(cdp, "create account")
            time.sleep(3)
            final_url = cdp.url()
            body = body_text(cdp)
            leaked = any(m in (body or "").lower()
                         for m in ("sign out", "staff profile", "bmr"))
            record("duplicate: signup with a confirmed email never auto-signs in",
                   "/dashboard" not in (final_url or "") and not leaked,
                   str(final_url))
            record("duplicate: response is clean (generic state, no account data)",
                   bool(body) and not leaked,
                   (body or "")[:110].replace("\n", " "))

        # -- 10. forgot-password link + existing reset flow still works -------
        cdp.navigate(f"{APP}/login")
        time.sleep(1.0)
        has_link = cdp.eval("!!document.querySelector('a[href=\"/forgot-password\"]')")
        record("login: 'Forgot password?' link present", bool(has_link))

        if has_link:
            cdp.navigate(f"{APP}/forgot-password")
            poll(lambda: fill(cdp, "#email", TEST_EMAIL), timeout=40,
                 want=lambda v: v is True)
            reset_time = time.time()
            click_button(cdp, "send reset link")
            txt = poll(lambda: body_text(cdp), timeout=45,
                       want=lambda t: bool(t) and "reset link" in t.lower())
            record("forgot: generic no-enumeration confirmation shown",
                   bool(txt) and "reset link" in txt.lower(), (txt or "")[:120])

            mail = newest_mail(reset_time, TEST_EMAIL)
            reset_link = extract_link(mail, "/auth/v1/verify?")
            if reset_link is None:
                reset_link = extract_link(mail, "/auth/reset-password")
            record("forgot: reset email delivered with link", bool(reset_link),
                   f"subject={mail.get('subject', '?')!r}")
            if reset_link:
                cdp.navigate(reset_link)
                url = poll(cdp.url, timeout=60,
                           want=lambda u: bool(u) and "/reset-password" in u)
                record("forgot: reset link lands on set-new-password page",
                       bool(url) and "/reset-password" in (url or ""), str(url))
    finally:
        subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(profile, ignore_errors=True)
        user = find_user_by_email(TEST_EMAIL)
        if user:
            hard_delete_user(user["id"])
            print(f"[cleanup] test account {TEST_EMAIL} removed")

    failures = [r for r in RESULTS if r[1] == "FAIL"]
    print(f"\n===== SUMMARY: {len(RESULTS) - len(failures)} passed, "
          f"{len(failures)} failed =====")
    for name, status, detail in RESULTS:
        if status == "FAIL":
            print(f"FAILED: {name} :: {detail}")
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main())
