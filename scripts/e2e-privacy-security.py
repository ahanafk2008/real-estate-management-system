#!/usr/bin/env python3
"""
End-to-end browser verification of Account Settings -> Privacy & Security
(three-section redesign) against the REAL local stack
(Next.js on :3000 + Supabase on :54321). Drives a real Chromium browser over
CDP so React/server-action/cookies behave normally, and collects console
errors to check for hydration / React errors.
"""
import datetime
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import urllib.parse
import urllib.request
import urllib.error

APP = "http://localhost:3000"
SUPA = "http://localhost:54321"
INBUCKET = "http://localhost:54324"
CDP_PORT = 9226

TEST_EMAIL = f"e2epsec{int(time.time())}@run.test"
TEST_PASSWORD = "PsecPass#2026"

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


def _headers(key):
    return {"apikey": key, "Authorization": f"Bearer {key}",
            "Content-Type": "application/json"}


def req(method, url, key=SVC_KEY, data=None):
    r = urllib.request.Request(url, method=method, headers=_headers(key))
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


WORKS_ID = None


def cleanup_user(uid):
    if WORKS_ID:
        req("DELETE", f"{SUPA}/rest/v1/workspaces?id=eq.{WORKS_ID}")
    req("DELETE", f"{SUPA}/rest/v1/profiles?id=eq.{uid}")
    req("DELETE", f"{SUPA}/auth/v1/admin/users/{uid}")


def ensure_test_user():
    global WORKS_ID
    u = find_user_by_email(TEST_EMAIL)
    if u:
        cleanup_user(u["id"])
    status, body = req("POST", f"{SUPA}/auth/v1/admin/users",
                       data={"email": TEST_EMAIL, "password": TEST_PASSWORD,
                             "email_confirm": True,
                             "user_metadata": {"full_name": "E2E Psec Test"}})
    if status != 200:
        raise RuntimeError(f"could not create test user: {status} {body}")
    uid = body["id"]
    wid = str(uuid.uuid4())
    WORKS_ID = wid
    req("POST", f"{SUPA}/rest/v1/workspaces",
        data={"id": wid, "owner_id": uid, "name": "E2E Psec Workspace"})
    req("POST", f"{SUPA}/rest/v1/profiles",
        data={"id": uid, "full_name": "E2E Psec Test", "role": "ADMIN",
              "is_active": True, "phone": "1780000000", "workspace_id": wid})
    return uid


# ---------------------------------------------------------------------------
# Mailpit helpers (adapted from e2e-password-change.py)
# ---------------------------------------------------------------------------

def _parse_ts(value):
    """Mailpit message timestamps are RFC3339 strings -> Unix seconds."""
    try:
        dt = datetime.datetime.fromisoformat(
            str(value).strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.timestamp()
    except ValueError:
        return 0


def list_messages():
    s, body = req("GET", f"{INBUCKET}/api/v1/messages?limit=500")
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
    s, full = req("GET", f"{INBUCKET}/api/v1/message/{cands[0]['ID']}")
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
      direct app link      .../auth/recovery-email-verify?pt=<token>
      GoTrue verify URL    .../auth/v1/verify?token=..&redirect_to=<encoded
                           form of the app link carrying pt>
    """
    m = re.search(r"[?&]pt=([^&\s\"']+)", _decoded_redirect(url))
    return m.group(1) if m else None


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
    html = [u.replace("&", "&") for u in find(body.get("HTML") or "")]
    candidates = list(dict.fromkeys(text + html))
    primary = next(
        (u for u in candidates
         if "auth/recovery-email-verify" in u or "/auth/v1/verify?" in u),
        None,
    )
    return primary, candidates


class CDPClient:
    def __init__(self, port):
        from websocket import create_connection
        deadline = time.time() + 30
        while time.time() < deadline:
            try:
                with urllib.request.urlopen(
                        f"http://127.0.0.1:{port}/json/list") as r:
                    targets = json.loads(r.read().decode())
                pages = [t for t in targets if t.get("type") == "page"]
                if pages:
                    self.ws = create_connection(
                        pages[0]["webSocketDebuggerUrl"], timeout=60,
                        suppress_origin=True)
                    self.next_id = 0
                    return
            except Exception:
                time.sleep(0.5)
        raise RuntimeError("cannot connect CDP")

    def send(self, method, **params):
        self.next_id += 1
        mid = self.next_id
        self.ws.send(json.dumps(
            {"id": mid, "method": method, "params": params}))
        deadline = time.time() + 90
        while time.time() < deadline:
            try:
                self.ws.settimeout(0.5)
                msg = json.loads(self.ws.recv())
            except Exception:
                continue
            if msg.get("id") == mid:
                if "error" in msg:
                    raise RuntimeError(f"CDP error {msg['error']}")
                return msg.get("result", {})
        raise TimeoutError(method)

    def eval(self, expr):
        out = self.send("Runtime.evaluate", expression=expr,
                        awaitPromise=True, returnByValue=True)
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

# Installed on every new document; collects console.error / window errors so we
# can check for hydration / React errors caused by this change.
COLLECTOR_JS = """
(() => {
  window.__errs = window.__errs || [];
  const origErr = console.error;
  console.error = (...a) => {
    window.__errs.push('console.error: ' + a.map(x =>
      typeof x === 'string' ? x
        : (x && x.message ? x.message : String(x))).join(' '));
    try { origErr.apply(console, a); } catch (e) {}
  };
  window.addEventListener('error', (e) => {
    window.__errs.push('window.error: ' + (e.message || ''));
  });
  window.addEventListener('unhandledrejection', (e) => {
    window.__errs.push('unhandledrejection: ' +
      (e.reason && e.reason.message ? e.reason.message : String(e.reason)));
  });
})();
"""


def body_text(cdp):
    return (cdp.eval("document.body ? document.body.innerText : ''") or "")


def poll(fn, timeout=45, interval=0.7, want=lambda v: v):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
        except Exception:
            last = None
        if want(last):
            return last
        time.sleep(interval)
    return last


def click_button(cdp, text):
    return cdp.eval(f"{CLICK_BTN_JS}({json.dumps(text)})")


def launch_browser():
    exe = next((p for p in [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ] if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no browser")
    profile = tempfile.mkdtemp(prefix="e2e-psec-profile-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


def goto_security(cdp):
    cdp.send("Page.navigate", url=f"{APP}/account?section=security")
    seen = poll(lambda: body_text(cdp).find("Account Settings") >= 0,
                timeout=50, want=lambda v: v is True)
    time.sleep(6)
    return bool(seen)


def set_theme_and_reload(cdp, pref):
    """Persist a theme preference through the Account-Settings preference key
    (the source of truth on the /account page: AccountPreferencesProvider
    mirrors it into the global theme key on mount). We clear the global theme
    key first, then wait for the provider effect to persist it back — which
    proves the account theme actually applied — before returning."""
    prefs_json = json.dumps({"theme": pref, "timezone": "system",
                             "dateFormat": "system"})
    cdp.eval(
        "localStorage.removeItem('theme'); "
        "localStorage.setItem('rems:account-preferences', %s)" % prefs_json)
    cdp.send("Page.navigate", url=f"{APP}/account?section=security")
    seen = poll(lambda: body_text(cdp).find("Recovery email") >= 0,
                timeout=45, want=lambda v: v is True)
    # Wait until AccountPreferencesProvider's effect persists the chosen theme
    # into the global theme storage key (proves it was applied).
    waited = poll(lambda: cdp.eval("localStorage.getItem('theme')"),
                  timeout=40, want=lambda v: v == pref)
    time.sleep(1)
    return seen and bool(waited)


def main():
    uid = ensure_test_user()
    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)

        # --- login ---
        cdp.send("Page.navigate", url=f"{APP}/login")
        poll(lambda: cdp.eval(
            f"{JS_SET_INPUT}({json.dumps('#email')}, {json.dumps(TEST_EMAIL)})"),
            timeout=40, want=lambda v: v is True)
        cdp.eval(f"{JS_SET_INPUT}({json.dumps('#password')}, "
                 f"{json.dumps(TEST_PASSWORD)})")
        click_button(cdp, "sign in")
        url = poll(cdp.url, timeout=45, want=lambda u: u and "/login" not in u)
        record("login succeeds", bool(url), url)

        # --- install console-error collector, then load security section ---
        cdp.send("Page.addScriptToEvaluateOnNewDocument", source=COLLECTOR_JS)
        record("security section loads", goto_security(cdp))

        txt = poll(lambda: body_text(cdp), timeout=45,
                   want=lambda t: "Privacy & Security" in t)
        time.sleep(2)

        # --- early hydration check for the security page load itself ---
        early_errs = cdp.eval("window.__errs || []") or []
        early_react = [e for e in early_errs if any(
            k in e.lower() for k in
            ["hydrat", "maximum update depth", "react", "a tree hydrated",
             "text content does not match", "did not match"])]
        record("no hydration/React errors on initial load",
               len(early_react) == 0, "; ".join(early_react[:5]))

        # 1) exactly three security sections present
        for label in ["Change password", "Active sessions", "Recovery email"]:
            record(f"section '{label}' present", label in body_text(cdp))

        # 2) password form NOT shown initially
        pw_absent = cdp.eval(
            "!document.querySelector('#currentPassword') && "
            "!document.querySelector('#newPassword') && "
            "!document.querySelector('#confirmPassword')")
        record("password form NOT displayed initially", bool(pw_absent))

        # also ensure header copy is the new one
        record("overview subtitle updated", "account recovery" in body_text(cdp))

        # 3) click Change password -> form appears
        click_button(cdp, "change password")
        open_ok = poll(lambda: cdp.eval(
            "!!document.querySelector('#currentPassword') && "
            "!!document.querySelector('#newPassword') && "
            "!!document.querySelector('#confirmPassword')"),
            timeout=30, want=lambda v: v is True)
        record("click Change password opens existing form", bool(open_ok))
        record("Save/Change Password submit visible",
               "save changes" in body_text(cdp).lower() or
               "change password" in body_text(cdp).lower())

        # 6) Cancel returns to overview
        rec = click_button(cdp, "cancel")
        record("Cancel returns to overview", bool(rec is not None))
        time.sleep(1)
        pw_absent2 = cdp.eval("!document.querySelector('#currentPassword')")
        record("password form hidden after Cancel", bool(pw_absent2))

        # 4) sessions button present
        record("Sign out other devices present",
               "sign out other devices" in body_text(cdp).lower())

        # 5) recovery email -> click Add recovery email -> form appears with input
        click_button(cdp, "add recovery email")
        form_open = poll(lambda: cdp.eval(
            "!!document.querySelector('#recoveryEmail')"),
            timeout=30, want=lambda v: v is True)
        record("Add recovery email opens form with input", bool(form_open))
        # Verify validation elements exist
        record("Recovery email label present",
               "recovery email" in body_text(cdp).lower())
        record("Send verification email button present",
               "send verification email" in body_text(cdp).lower())
        close_ok = click_button(cdp, "close")
        record("Recovery email Close collapses", bool(close_ok))
        time.sleep(0.5)
        form_closed = cdp.eval("!document.querySelector('#recoveryEmail')")
        record("Recovery email form hidden after Close", bool(form_closed))

        # ================================================================
        # RECOVERY EMAIL — FULL E2E FLOW TESTS
        # ================================================================

        # --- 1. Initial state: unconfigured ---
        goto_security(cdp)
        poll(lambda: body_text(cdp), timeout=30,
             want=lambda t: "Recovery email is not configured yet" in t)
        record("initial state shows 'Recovery email is not configured yet'",
               "recovery email is not configured yet" in body_text(cdp).lower())
        no_input = cdp.eval("!document.querySelector('#recoveryEmail')")
        record("no recovery email input visible initially", bool(no_input))

# --- 2. Add recovery email (happy path) ---
        click_button(cdp, "add recovery email")
        form_open = poll(lambda: cdp.eval(
            "!!document.querySelector('#recoveryEmail')"),
            timeout=30, want=lambda v: v is True)
        record("Add recovery email opens form with input", bool(form_open))

        recovery_email = f"recovery{int(time.time())}@example.com"
        send_time = time.time()
        cdp.eval(f"{JS_SET_INPUT}({json.dumps('#recoveryEmail')}, {json.dumps(recovery_email)})")
        
        # Enable network monitoring
        cdp.send("Network.enable")
        
        # Use form.requestSubmit() to properly trigger React 19 server action
        cdp.eval("document.querySelector('#recoveryEmail')?.closest('form')?.requestSubmit?.()")
        time.sleep(10)  # wait longer for server action + email sending
        txt = poll(lambda: body_text(cdp), timeout=30,
                   want=lambda t: "check your email" in t.lower() or "verification link" in t.lower() or "error" in t.lower() or "sending" not in t.lower())
        print(f"[DEBUG] Page text after submit: {txt[:500]}")
        print(f"[DEBUG] Current URL: {cdp.url()}")
        
        # Check if pending row was created in database
        _, pend = req("GET", f"{SUPA}/rest/v1/recovery_email_verifications?user_id=eq.{uid}&select=*")
        print(f"[DEBUG] Pending rows after submit: {pend}")
        
        # Check what the recovery email form area shows
        form_area = cdp.eval("""
            (() => {
                const input = document.querySelector('#recoveryEmail');
                if (!input) return 'no input';
                const form = input.closest('form');
                if (!form) return 'no form';
                return form.innerText;
            })()
        """)
        print(f"[DEBUG] Recovery email form area text: {form_area[:300]}")
        
        record("submit valid recovery email -> Check-your-email state",
               "check your email" in txt.lower() and recovery_email in txt,
               txt[:150])

        # Verify NOT yet in profiles
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("profiles.recovery_email still NULL before verification",
               prof_row.get("recovery_email") is None, str(prof_row))
        record("profiles.recovery_email_verified_at still NULL before verification",
               prof_row.get("recovery_email_verified_at") is None, str(prof_row))

        # --- 3. Mailpit: fetch verification email ---
        mail = newest_mail(send_time, recovery_email)
        verify_link, all_links = extract_verify_link(mail)
        to_list = [t.lower() for t in (mail.get("to") or [])]
        mail_ok = bool(mail) and bool(verify_link or all_links) and \
            recovery_email.lower() in to_list
        record("verification email delivered to recovery email",
               mail_ok, f"subject={mail.get('subject', '?')!r} n_links={len(all_links)} link={bool(verify_link)}")

        # Verify link contains pt token, not secrets
        token = link_token(verify_link) if verify_link else None
        record("verification link contains pt token", bool(token), f"token={token[:12] if token else 'None'}...")
        bad_patterns = ["password", TEST_EMAIL.lower(), uid, "token_hash"]
        link_lower = (verify_link or "").lower()
        for bad in bad_patterns:
            record(f"verification link does NOT contain '{bad}'",
                   bad not in link_lower, f"link={link_lower[:120]}")

        # --- 4. Verification: navigate to link ---
        cdp.navigate(verify_link)
        end_url = poll(cdp.url, timeout=45, want=lambda u: "rev=" in u)
        final_txt = body_text(cdp)
        verify_ok = bool(end_url) and "rev=ok" in end_url and "recovery email verified" in final_txt.lower()
        record("verification link succeeds -> rev=ok",
               verify_ok, f"{end_url} :: {final_txt[:100]}")

        # Verify profiles updated
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("profiles.recovery_email now set to submitted email",
               prof_row.get("recovery_email") == recovery_email, str(prof_row))
        record("profiles.recovery_email_verified_at populated",
               prof_row.get("recovery_email_verified_at") is not None, str(prof_row))

        # Verify recovery_email_verifications.consumed_at populated
        _, pend = req("GET", f"{SUPA}/rest/v1/recovery_email_verifications?user_id=eq.{uid}&select=consumed_at,email")
        pend_row = pend[0] if pend else {}
        record("recovery_email_verifications.consumed_at populated after verification",
               pend_row.get("consumed_at") is not None, str(pend_row))
        record("recovery_email_verifications.email matches submitted email",
               (pend_row.get("email") or "").lower() == recovery_email.lower(), str(pend_row))

        # --- Refresh and verify UI shows verified state ---
        goto_security(cdp)
        poll(lambda: body_text(cdp), timeout=30,
             want=lambda t: "recovery email verified" in t.lower())
        refreshed_txt = body_text(cdp)
        masked_first = recovery_email[0] + "***" + recovery_email[recovery_email.index("@"):]
        record("UI shows verified recovery email (masked) after refresh",
               masked_first in refreshed_txt, refreshed_txt[:200])
        record("UI shows 'Verified' badge after refresh",
               "verified" in refreshed_txt.lower(), refreshed_txt[:200])

        # --- 5. Primary email rejection ---
        goto_security(cdp)
        click_button(cdp, "change recovery email")
        form_open = poll(lambda: cdp.eval("!!document.querySelector('#recoveryEmail')"),
                         timeout=30, want=lambda v: v is True)
        record("Change recovery email opens form", bool(form_open))
        # Try to submit primary email
        cdp.eval(f"{JS_SET_INPUT}({json.dumps('#recoveryEmail')}, {json.dumps(TEST_EMAIL)})")
        clicked = click_button(cdp, "send verification email")
        time.sleep(1.5)
        txt = body_text(cdp)
        primary_rejected = "different from your primary email" in txt.lower() or "must be different" in txt.lower()
        record("primary email rejected as recovery email", primary_rejected, txt[:150])
        # No email should be sent
        _, pend = req("GET", f"{SUPA}/rest/v1/recovery_email_verifications?user_id=eq.{uid}&select=email,consumed_at,created_at")
        # The previous row is consumed; a new one should NOT be created
        new_pending = [r for r in (pend or []) if r.get("consumed_at") is None]
        record("no new pending row created for primary email rejection",
               len(new_pending) == 0, f"pending={new_pending}")

        # --- 6. Malformed email validation ---
        for bad_email in ["abc", "abc@", "@example.com"]:
            goto_security(cdp)
            click_button(cdp, "change recovery email")
            form_open = poll(lambda: cdp.eval("!!document.querySelector('#recoveryEmail')"),
                             timeout=30, want=lambda v: v is True)
            cdp.eval(f"{JS_SET_INPUT}({json.dumps('#recoveryEmail')}, {json.dumps(bad_email)})")
            clicked = click_button(cdp, "send verification email")
            time.sleep(1)
            txt = body_text(cdp)
            rejected = "valid email" in txt.lower() or "required" in txt.lower() or "at most" in txt.lower()
            record(f"malformed email '{bad_email}' rejected", rejected, txt[:100])
            _, pend = req("GET", f"{SUPA}/rest/v1/recovery_email_verifications?user_id=eq.{uid}&select=email,consumed_at,created_at")
            new_pending = [r for r in (pend or []) if r.get("consumed_at") is None]
            record(f"no pending row for malformed '{bad_email}'",
                   len(new_pending) == 0, f"pending={new_pending}")

        # --- 7. Resend cooldown ---
        goto_security(cdp)
        click_button(cdp, "change recovery email")
        form_open = poll(lambda: cdp.eval("!!document.querySelector('#recoveryEmail')"),
                         timeout=30, want=lambda v: v is True)
        new_recovery = f"recovery2-{int(time.time())}@example.com"
        send_time2 = time.time()
        cdp.eval(f"{JS_SET_INPUT}({json.dumps('#recoveryEmail')}, {json.dumps(new_recovery)})")
        clicked = click_button(cdp, "send verification email")
        time.sleep(1.5)
        txt = body_text(cdp)
        record("second recovery email submission -> check-your-email",
               "check your email" in txt.lower(), txt[:100])

        # Immediate resend should be blocked by cooldown
        click_button(cdp, "resend")
        time.sleep(1)
        txt = body_text(cdp)
        cooldown_active = "wait a moment" in txt.lower() or "cooldown" in txt.lower() or "seconds" in txt.lower()
        record("immediate resend blocked by cooldown", cooldown_active, txt[:100])

        # --- 8. Token rotation ---
        # Wait for cooldown to expire (server 45s, UI 60s)
        time.sleep(50)
        click_button(cdp, "resend")
        time.sleep(1.5)
        txt = body_text(cdp)
        resent_ok = "check your email" in txt.lower() or "verification link" in txt.lower()
        record("resend after cooldown succeeds", resent_ok, txt[:100])

        # Fetch new email and verify token rotated
        mail2 = newest_mail(send_time2, new_recovery)
        verify_link2, _ = extract_verify_link(mail2)
        token2 = link_token(verify_link2) if verify_link2 else None
        record("resend delivers fresh link with ROTATED token",
               bool(token2) and token2 != token, f"old={token[:12] if token else 'None'} new={token2[:12] if token2 else 'None'}")

        # Old token should now be invalid
        cdp.navigate(verify_link)
        end_url = poll(cdp.url, timeout=30, want=lambda u: "rev=" in u)
        record("OLD token rejected after rotation (rev=used or rev=invalid)",
               bool(end_url) and ("rev=used" in end_url or "rev=invalid" in end_url), str(end_url))

        # New token should work
        cdp.navigate(verify_link2)
        end_url = poll(cdp.url, timeout=45, want=lambda u: "rev=" in u)
        final_txt = body_text(cdp)
        record("NEW token succeeds -> rev=ok",
               bool(end_url) and "rev=ok" in end_url and "recovery email verified" in final_txt.lower(),
               f"{end_url} :: {final_txt[:100]}")

        # Verify profile updated to new email
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("profiles.recovery_email updated to NEW email after verification",
               prof_row.get("recovery_email") == new_recovery, str(prof_row))

        # --- 9. Single-use verification ---
        # Try to use the same link again
        cdp.navigate(verify_link2)
        end_url = poll(cdp.url, timeout=30, want=lambda u: "rev=" in u)
        record("verification link rejected on second use (rev=used)",
               bool(end_url) and "rev=used" in end_url, str(end_url))

        # --- 10. Changing existing recovery email ---
        goto_security(cdp)
        poll(lambda: body_text(cdp), timeout=30,
             want=lambda t: "recovery email verified" in t.lower())
        click_button(cdp, "change recovery email")
        form_open = poll(lambda: cdp.eval("!!document.querySelector('#recoveryEmail')"),
                         timeout=30, want=lambda v: v is True)
        record("Change recovery email opens form while one is verified", bool(form_open))

        # Verify old email still in profile during change flow
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("old recovery email remains in profile during change flow",
               prof_row.get("recovery_email") == new_recovery, str(prof_row))

        third_recovery = f"recovery3-{int(time.time())}@example.com"
        send_time3 = time.time()
        cdp.eval(f"{JS_SET_INPUT}({json.dumps('#recoveryEmail')}, {json.dumps(third_recovery)})")
        clicked = click_button(cdp, "send verification email")
        time.sleep(1.5)
        txt = body_text(cdp)
        record("third recovery email submission -> check-your-email",
               "check your email" in txt.lower(), txt[:100])

        # Old email should STILL be in profile
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("old recovery email STILL in profile while new one pending",
               prof_row.get("recovery_email") == new_recovery, str(prof_row))

        # Fetch and verify new link
        mail3 = newest_mail(send_time3, third_recovery)
        verify_link3, _ = extract_verify_link(mail3)
        token3 = link_token(verify_link3) if verify_link3 else None
        record("third verification link has new token", bool(token3) and token3 != token2,
               f"prev={token2[:12] if token2 else 'None'} new={token3[:12] if token3 else 'None'}")

        cdp.navigate(verify_link3)
        end_url = poll(cdp.url, timeout=45, want=lambda u: "rev=" in u)
        final_txt = body_text(cdp)
        record("third verification succeeds -> rev=ok",
               bool(end_url) and "rev=ok" in end_url and "recovery email verified" in final_txt.lower(),
               f"{end_url} :: {final_txt[:100]}")

        # Profile should now have the third email
        _, prof = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=recovery_email,recovery_email_verified_at")
        prof_row = prof[0] if prof else {}
        record("profiles.recovery_email updated to THIRD email",
               prof_row.get("recovery_email") == third_recovery, str(prof_row))
        record("profiles.recovery_email_verified_at updated for third email",
               prof_row.get("recovery_email_verified_at") is not None, str(prof_row))

        # Final refresh confirms persistence
        goto_security(cdp)
        poll(lambda: body_text(cdp), timeout=30,
             want=lambda t: "recovery email verified" in t.lower())
        final_txt = body_text(cdp)
        masked_third = third_recovery[0] + "***" + third_recovery[third_recovery.index("@"):]
        record("final refresh shows third verified email",
               masked_third in final_txt, final_txt[:200])

        # ================================================================
        # END RECOVERY EMAIL TESTS
        # ================================================================

        # 7) light / dark / system themes re-theme the security cards
        for pref in ["light", "dark", "system"]:
            applied = set_theme_and_reload(cdp, pref)
            attr = cdp.eval("document.documentElement.getAttribute('data-theme')") or ""
            dark_cls = cdp.eval(
                "document.documentElement.classList.contains('dark')")
            resolved = ("dark" if cdp.eval(
                "window.matchMedia('(prefers-color-scheme: dark)').matches")
                else "light") if pref == "system" else pref
            ok_theme = bool(applied) and attr == resolved and \
                bool(dark_cls) == (resolved == "dark")
            all3 = all(s in body_text(cdp) for s in
                       ["Change password", "Active sessions", "Recovery email"])
            record(f"theme '{pref}' applies ({resolved}) and renders three sections",
                   bool(ok_theme) and bool(all3),
                   f"applied={applied} data-theme={attr} dark={dark_cls}")

        # 8) mobile viewport renders all three sections
        cdp.send("Emulation.setDeviceMetricsOverride",
                 width=390, height=844, deviceScaleFactor=1, mobile=True)
        goto_security(cdp)
        mtxt = poll(lambda: body_text(cdp), timeout=45,
                    want=lambda t: "Recovery email" in t)
        all3 = all(s in body_text(cdp) for s in
                   ["Change password", "Active sessions", "Recovery email"])
        record("mobile renders three sections", bool(mtxt) and bool(all3))

        # 9) console: no hydration / React errors from the change
        errs = cdp.eval("window.__errs || []") or []
        errs = list(errs)
        react_errs = [e for e in errs if any(
            k in e.lower() for k in
            ["hydrat", "maximum update depth", "react", "a tree hydrated",
             "text content does not match", "did not match"])]
        record("no console hydration/React errors",
               len(react_errs) == 0, "; ".join(react_errs[:5]))
        print("   (all collected console.error entries: %d)" % len(errs))
        for e in errs[:20]:
            print("     - " + e[:160])
    finally:
        try:
            subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except Exception:
            pass
        shutil.rmtree(profile, ignore_errors=True)
        cleanup_user(uid)

    failures = [r for r in RESULTS if r[1] == "FAIL"]
    print(f"\n===== SUMMARY: {len(RESULTS) - len(failures)} passed, "
          f"{len(failures)} failed =====")
    for name, status, detail in RESULTS:
        if status == "FAIL":
            print(f"FAILED: {name} :: {detail}")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())

