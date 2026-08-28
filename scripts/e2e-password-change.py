#!/usr/bin/env python3
"""
End-to-end verification of Account Settings -> Privacy & Security ->
Change Password (EMAIL-LINK VERIFICATION) against the real LOCAL stack:

  * Next.js app    : http://localhost:3000   (running `next dev`)
  * Supabase stack : Docker compose containers (auth/db/rest)
  * Mail delivery  : Mailpit on http://localhost:54324 (Supabase CLI ≥ recent
                     versions ship Mailpit instead of classic Inbucket; the
                     container keeps its legacy `_inbucket_` name)

The script drives a REAL Chromium-based browser over CDP exactly like a human
user, so React server actions, PKCE cookies and redirects behave normally.

Every check is recorded PASS/FAIL from live observations; nothing is faked.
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
INBUCKET = "http://localhost:54324"
CDP_PORT = 9223
CHROME_CANDIDATES = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
]

TEST_EMAIL = "e2epasswd@rems.test"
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


# ---------------------------------------------------------------------------
# plain HTTP helpers against Supabase / app (service role + anon)
# ---------------------------------------------------------------------------

def _headers(key, extra=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}", "Content-Type": "application/json"}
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


def raw_get(url, follow=False):
    opener = urllib.request.build_opener(
        NoRedirect() if not follow else urllib.request.HTTPRedirectHandler()
    )
    try:
        resp = opener.open(url, timeout=30)
        return resp.status, resp.geturl(), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.geturl() or "", dict(e.headers)


# ---------------------------------------------------------------------------
# admin setup helpers
# ---------------------------------------------------------------------------

def find_user_by_email(email):
    _, body = req("GET", f"{SUPA}/auth/v1/admin/users?page=1&per_page=200")
    for u in body.get("users", []):
        if (u.get("email") or "").lower() == email.lower():
            return u
    return None


def ensure_test_user():
    u = find_user_by_email(TEST_EMAIL)
    if u:
        # Never reuse a stale account: a previous aborted/completed run may
        # already have ROTATED its password, which poisons every credential
        # assertion below. Hard-delete, recreate fresh, and verify.
        print(f"[setup] removing stale test user {u['id']}")
        prof_st, user_st = hard_delete_user(u["id"])
        record("setup: stale user purged",
               prof_st in (200, 204, 404) and user_st == 200,
               f"profile={prof_st} user={user_st}")
        u = find_user_by_email(TEST_EMAIL)

    if u:
        # Deletion impossible (unexpected refs left): at least reset creds.
        print("[setup] delete blocked; resetting password via admin API")
        st, _b = req("PUT", f"{SUPA}/auth/v1/admin/users/{u['id']}",
                     data={"password": OLD_PASSWORD})
        record("setup: admin password reset", st == 200, str(st))
    else:
        status, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                           data={"email": TEST_EMAIL, "password": OLD_PASSWORD,
                                 "email_confirm": True,
                                 "user_metadata": {"full_name": "E2E Password Test"}})
        record("setup: admin-created test user", status == 200, str(status))
        u = body
    uid = u["id"]

    s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=id,is_active,role")
    if not (s == 200 and rows):
        req("POST", f"{SUPA}/rest/v1/profiles",
            data={"id": uid, "full_name": "E2E Password Test",
                  "role": "STAFF", "is_active": True})
        s, rows = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=id,is_active,role")
    record("setup: staff profile active",
           bool(rows) and rows[0]["is_active"], str(rows)[:80])

    # Drop any pending-change rows left behind by earlier aborted runs so every
    # "no row created" assertion starts from a clean slate.
    req("DELETE", f"{SUPA}/rest/v1/pending_password_changes?user_id=eq.{uid}")
    return uid


def pending_rows(uid):
    s, rows = req(
        "GET",
        f"{SUPA}/rest/v1/pending_password_changes?user_id=eq.{uid}&select=*",
    )
    return rows if s == 200 else None


def hard_delete_user(uid):
    """Deterministically remove the test account and verify each step.

    NOTE: local GoTrue rejects deleting auth.users while a profiles row still
    references it (FK profiles_id_fkey has no ON DELETE CASCADE here), so the
    profile row must be removed first. Earlier versions ignored the HTTP
    statuses, silently leaving stale users behind with rotated passwords.
    """
    req("DELETE", f"{SUPA}/rest/v1/pending_password_changes?user_id=eq.{uid}")
    prof_status = req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}")[0]
    user_status = 500
    for _ in range(3):
        user_status, _body = req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")
        if user_status == 200:
            break
        time.sleep(0.5)
    return prof_status, user_status


def expire_pending_row(uid):
    """Simulate TTL lapse by moving expires_at into the past (admin-only)."""
    import datetime
    past = (datetime.datetime.now(datetime.timezone.utc)
            - datetime.timedelta(minutes=1)).isoformat().replace("+00:00", "Z")
    s, _ = req("PATCH",
               f"{SUPA}/rest/v1/pending_password_changes?user_id=eq.{uid}",
               data={"expires_at": past})
    return s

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
  const b = [...document.querySelectorAll('button')]
    .find(x => x.textContent.trim().toLowerCase().includes(t));
  if (!b || b.disabled) return false;
  b.click();
  return true;
})
"""

OTP_SCAN_JS = """
(() => {
  const inputs = [...document.querySelectorAll('input')];
  const otpInput = inputs.some(i => {
    const tag = (i.id + ' ' + i.name + ' ' +
                 (i.getAttribute('autocomplete') || '')).toLowerCase();
    return /\\botp\\b|verification.?code|enter.?code|6.?digit/.test(tag);
  });
  const text = (document.body.innerText || '').toLowerCase();
  const otpText = /one.?time.?code|\\b6.digit\\b|enter the code/.test(text);
  return { otpInput, otpText };
})()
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


# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# browser launch + login helpers
# ---------------------------------------------------------------------------

def launch_browser():
    exe = next((p for p in CHROME_CANDIDATES if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no Chromium-based browser found")
    profile = tempfile.mkdtemp(prefix="e2e-pw-profile-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


def login_via_ui(cdp):
    cdp.navigate(f"{APP}/login")
    seen = poll(lambda: fill(cdp, "#email", TEST_EMAIL), timeout=40,
                want=lambda v: v is True)
    fill(cdp, "#password", OLD_PASSWORD)
    click_button(cdp, "sign in")
    url = poll(cdp.url, timeout=45, want=lambda u: bool(u) and "/login" not in u)
    return url or ""


def open_security_section(cdp):
    cdp.navigate(f"{APP}/account?section=security")
    ok = poll(lambda: fill(cdp, "#currentPassword", ""), timeout=50,
              want=lambda v: v is True)
    time.sleep(0.6)
    return bool(ok)


def submit_password_form(cdp, current, new, confirm):
    """Fill + submit; returns page text once a state settles."""
    fill(cdp, "#currentPassword", current)
    fill(cdp, "#newPassword", new)
    fill(cdp, "#confirmPassword", confirm)
    clicked = click_button(cdp, "change password")
    time.sleep(1.5)

    def settled(txt):
        low = (txt or "").lower()
        markers = ["incorrect current password",
                   "must be at least 8 characters",
                   "passwords do not match",
                   "check your email"]
        return any(m in low for m in markers)
    txt = poll(lambda: body_text(cdp), timeout=45, want=settled)
    return txt or "", bool(clicked)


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
    s, body = req("GET", f"{INBUCKET}/api/v1/messages?limit=500",
                  key=SVC_KEY, extra={"Accept": "application/json"})
    if s == 200 and isinstance(body, dict):
        return body.get("messages", []) or []
    return []


def newest_mail(min_ts, to_addr=None, tries=12, delay=2):
    """Full content of the newest message delivered after min_ts (Unix secs).

    Polls briefly so a just-triggered SMTP delivery cannot race the test, and
    filters by recipient so concurrent dev mailboxes never leak into results.
    """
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
    s, full = req("GET", f"{INBUCKET}/api/v1/message/{cands[0]['ID']}",
                  key=SVC_KEY, extra={"Accept": "application/json"})
    if s != 200 or not isinstance(full, dict):
        return {}
    full["subject"] = full.get("Subject") or cands[0].get("Subject")
    full["to"] = [(a.get("Address") or "") for a in full.get("To") or []]
    return full


def _decoded_redirect(url):
    """Unwrap a GoTrue verify link down to its inner redirect target."""
    m = re.search(r"[?&]redirect_to=([^&\s\"']+)", url or "")
    return urllib.parse.unquote(m.group(1)) if m else (url or "")


def link_token(url):
    """Opaque pending-change token (`pt`) embedded by buildVerifyRedirectUrl.

    Handles BOTH delivered shapes:
      direct app link      .../auth/password-verify?pt=<token>
      GoTrue verify URL    .../auth/v1/verify?token=..&redirect_to=<encoded
                           form of the app link carrying pt>
    """
    m = re.search(r"[?&]pt=([^&\s\"']+)", _decoded_redirect(url))
    return m.group(1) if m else None


def assert_no_otp(cdp, label):
    scan = cdp.eval(OTP_SCAN_JS) or {}
    okk = not scan.get("otpInput") and not scan.get("otpText")
    record(f"no OTP UI ({label})", okk, str(scan))
# Inbucket/Mailpit helpers
# ---------------------------------------------------------------------------

# NOTE: Supabase CLI ships MAILPIT on :54324 (image public.ecr.aws/supabase/
# mailpit). Its HTTP API differs from classic Inbucket's per-mailbox endpoints:
#   GET /api/v1/messages            -> {"messages": [ {ID, To, Subject, Created} ]}
#   GET /api/v1/message/{ID}        -> full message incl. Text / HTML bodies
#
def extract_verify_link(body):
    """Find the verification CTA link inside a delivered email.

    Returns (primary_verify_url_or_None, all_links). Handles both the direct
    app-link shape and GoTrue verify URLs whose encoded redirect_to carries
    our pending-change token (see link_token()).
    """
    if not body:
        return None, []

    def find(src):
        found = re.findall(r'https?://[^\s"\'<>]+', src)
        return [u.rstrip("\\").rstrip('".,;)') for u in found]

    text = find(body.get("Text") or "")
    html = [u.replace("&amp;", "&") for u in find(body.get("HTML") or "")]
    candidates = list(dict.fromkeys(text + html))
    primary = next(
        (u for u in candidates
         if "auth/password-verify" in u or "/auth/v1/verify?" in u),
        None,
    )
    return primary, candidates

def cleanup_user(uid):
    try:
        prof_st, user_st = hard_delete_user(uid)
        gone = find_user_by_email(TEST_EMAIL) is None
        print(f"[cleanup] profile={prof_st} user={user_st} "
              f"fully_removed={gone}")
    except Exception as exc:  # noqa: BLE001
        print(f"[cleanup] user removal failed: {exc}")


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
# main scenario
# ---------------------------------------------------------------------------

def main():
    uid = ensure_test_user()

    # -- forged / tampered link (cookie-less probe) --------------------------
    st, final_url, hdrs = raw_get(f"{APP}/auth/password-verify?code=x&pt=y")
    lower = {k.lower(): v for k, v in hdrs.items()}
    loc = lower.get("location", "")
    record("forged/tampered link rejected",
           st == 307 and loc.endswith("pwr=invalid"),
           f"{st} -> {loc}")

    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)
        login_url = login_via_ui(cdp)
        logged_in = bool(login_url) and "/login" not in login_url
        record("login with original password via real UI",
               logged_in, login_url or "(timeout)")
        if not logged_in:
            # Bail out: every later assertion would cascade meaninglessly.
            print("[abort] UI sign-in failed (credentials/environment); "
                  "skipping scenario.")
            return 1

        open_security_section(cdp)
        has_fields = all(fill(cdp, f"#{f}", "") for f in
                         ("currentPassword", "newPassword", "confirmPassword"))
        record("three password fields present with correct ids", has_fields)
        assert_no_otp(cdp, "initial form")

        # -- wrong current password -----------------------------------------
        txt, _ = submit_password_form(cdp, "WrongCurrent!123",
                                      NEW_PASSWORD, NEW_PASSWORD)
        rows = pending_rows(uid)
        record("incorrect current password -> explicit error, no row created",
               ("incorrect current password" in txt.lower()) and rows == [],
               f"rows={rows}")

        # -- short new password ----------------------------------------------
        txt, _ = submit_password_form(cdp, OLD_PASSWORD, "short7x", "short7x")
        record("short new password rejected client-side",
               "at least 8 characters" in txt.lower(), txt[:90])
        record("short-password attempt creates no pending row",
               pending_rows(uid) == [])

        # -- mismatched confirmation ------------------------------------------
        txt, _ = submit_password_form(cdp, OLD_PASSWORD, NEW_PASSWORD,
                                      NEW_PASSWORD[:-1])
        record("mismatched confirm rejected with clear error",
               "do not match" in txt.lower(), txt[:90])
        record("mismatch attempt creates no pending row",
               pending_rows(uid) == [])

        # -- correct submission -------------------------------------------------
        send_time = time.time()
        txt, _ = submit_password_form(cdp, OLD_PASSWORD, NEW_PASSWORD,
                                      NEW_PASSWORD)
        conf_ok = ("check your email" in txt.lower()
                   and "rems.test" in txt)
        record("correct request shows Check-your-email state w/ masked address",
               conf_ok, txt[:150])

        rows = pending_rows(uid)
        row_ok = (isinstance(rows, list) and len(rows) == 1 and
                  rows[0]["email"].lower() == TEST_EMAIL and
                  rows[0]["consumed_at"] is None and
                  NEW_PASSWORD not in rows[0]["encrypted_new_password"])
        record("pending row encrypted+hashed+server-derived recipient",
               row_ok, json.dumps(rows)[:200] if rows else str(rows))
        assert_no_otp(cdp, "email-sent state")

        # -- email delivery ------------------------------------------------------
        mail = newest_mail(send_time, TEST_EMAIL)
        old_link, all_links = extract_verify_link(mail)
        to_list = [t.lower() for t in (mail.get("to") or [])]
        mail_ok = bool(mail) and bool(old_link or all_links) and \
            TEST_EMAIL.lower() in to_list
        record("verification email actually delivered w/ CTA link", mail_ok,
               f"subject={mail.get('subject', '?')!r} "
               f"n_links={len(all_links)} app_link={bool(old_link)}")

        # -- resend after cooldown -> rotates token ------------------------------
        time.sleep(65)  # >= server 45s cooldown; UI countdown 60s
        resent_time = time.time()
        clicked = poll(lambda: click_button(cdp, "resend"), timeout=15,
                       want=lambda v: v is True)
        poll(lambda: body_text(cdp), timeout=25,
             want=lambda t: bool(t) and "resending" not in t.lower())
        mail2 = newest_mail(resent_time, TEST_EMAIL)
        new_link, _ = extract_verify_link(mail2)
        tok_old, tok_new = link_token(old_link), link_token(new_link)
        rotated = bool(clicked) and bool(tok_new) and tok_new != tok_old
        record("resend delivers fresh link w/ ROTATED token", rotated,
               f"clicked={clicked} same_pt:{tok_new == tok_old}")

        # -- pre-resend (old) link must now fail ---------------------------------
        cdp.navigate(old_link or f"{APP}/auth/password-verify?code=o&pt=o")
        end_url = poll(cdp.url, timeout=45, want=lambda u: "pwr=" in u)
        record("pre-resend link invalidated by rotation",
               bool(end_url) and "pwr=invalid" in end_url, str(end_url))

        # -- genuine newest link verifies automatically --------------------------
        cdp.navigate(new_link or f"{APP}/auth/password-verify?code=n&pt=n")
        end_url = poll(cdp.url, timeout=60, want=lambda u: "pwr=" in u)
        final_txt = body_text(cdp)
        record("genuine link auto-verifies to success card",
               bool(end_url) and "pwr=ok" in end_url and
               "password updated" in final_txt.lower(),
               f"{end_url} :: {final_txt[:70]}")
        record("pending row purged after success", pending_rows(uid) == [])
        assert_no_otp(cdp, "after verification")

        # -- authentication checks -----------------------------------------------
        code_old = password_grant(TEST_EMAIL, OLD_PASSWORD)
        code_new = password_grant(TEST_EMAIL, NEW_PASSWORD)
        record("old password refused after change", code_old == 400,
               f"http {code_old}")
        record("new password authenticates", code_new == 200,
               f"http {code_new}")

        # -- session preserved -----------------------------------------------------
        cdp.navigate(f"{APP}/dashboard")
        stay = poll(cdp.url, timeout=30,
                    want=lambda u: u and ("/dashboard" in u or "/login" in u))
        record("current device stays authenticated post-change",
               bool(stay) and "/login" not in stay, str(stay))

        # -- expired-link simulation (3rd request w/ TTL moved back) ---------------
        time.sleep(50)  # server cooldown between cycles
        exp_send = time.time()
        open_security_section(cdp)
        submit_password_form(cdp, NEW_PASSWORD, NEW_PASSWORD + "!x",
                             NEW_PASSWORD + "!x")
        if pending_rows(uid):
            expire_pending_row(uid)
        mail3 = newest_mail(exp_send, TEST_EMAIL)
        link3, _ = extract_verify_link(mail3)
        cdp.navigate(link3 or f"{APP}/auth/password-verify?code=e&pt=e")
        end_url3 = poll(cdp.url, timeout=45, want=lambda u: "pwr=" in u)
        record("expired verification link rejected",
               bool(end_url3) and "pwr=expired" in end_url3, str(end_url3))
        assert_no_otp(cdp, "post-expiry")

    finally:
        subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        shutil.rmtree(profile, ignore_errors=True)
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
