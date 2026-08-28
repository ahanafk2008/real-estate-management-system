#!/usr/bin/env python3
"""
End-to-end verification of Account Settings -> Account profile editing against
the REAL local stack (Next.js on :3000 + Supabase on :54321). Drives a real
Chromium browser over CDP so React state / server actions / cookies behave
normally.
"""
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import uuid
import urllib.request

APP = "http://localhost:3000"
SUPA = "http://localhost:54321"
CDP_PORT = 9225

TEST_EMAIL = f"e2eacc{int(time.time())}@run.test"
TEST_PASSWORD = "AccPass#2026"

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
    s, ws = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=workspace_id")
    if s == 200 and ws and ws[0].get("workspace_id"):
        req("DELETE", f"{SUPA}/rest/v1/workspaces?id=eq.{ws[0]['workspace_id']}")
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
                             "user_metadata": {"full_name": "E2E Account Test"}})
    if status != 200:
        raise RuntimeError(f"could not create test user: {status} {body}")
    uid = body["id"]
    # The live RLS model is workspace-per-admin: a profile can only update its
    # own row when (workspace_id == get_current_workspace_id()) AND is_admin().
    # So the test subject must own a workspace and its profile must be ADMIN and
    # belong to that workspace — exactly like the real Dev Admin account.
    wid = str(uuid.uuid4())
    WORKS_ID = wid
    req("POST", f"{SUPA}/rest/v1/workspaces",
        data={"id": wid, "owner_id": uid, "name": "E2E Account Workspace"})
    req("POST", f"{SUPA}/rest/v1/profiles",
        data={"id": uid, "full_name": "E2E Account Test", "role": "ADMIN",
              "is_active": True, "phone": "1780000000", "workspace_id": wid})
    return uid


def db_profile(uid):
    s, rows = req("GET",
                  f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=full_name,phone")
    return (rows[0] if s == 200 and rows else None)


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

EVAL_EDIT_CHECKS = """
(() => {
  const q = (sel) => !!document.querySelector(sel);
  const inputs = [...document.querySelectorAll('input')];
  const nameInput = q('#account-name');
  const phoneInput = q('#account-phone');
  const text = (document.body.innerText || '');
  const readonlyText = ['Email', 'Account ID', 'Created', 'Last login']
    .every(l => new RegExp(l, 'i').test(text));
  const btns = [...document.querySelectorAll('button')].map(
    b => b.textContent.trim().toLowerCase());
  const editableOutsidePair = inputs.some(i =>
    !['account-name', 'account-phone'].includes(i.id) &&
    !i.disabled && i.type !== 'hidden' &&
    /email|username|account *id|created|last *login|role|authentication|password/i.test(
      (i.id || '') + ' ' + (i.name || '') + ' ' +
      (i.getAttribute('placeholder') || '')));
  return {
    nameInput,
    phoneInput,
    inputCount: inputs.length,
    onlyEditablePair: nameInput && phoneInput && !editableOutsidePair,
    nameEditable: nameInput && !document.querySelector('#account-name').disabled,
    phoneEditable: phoneInput && !document.querySelector('#account-phone').disabled,
    noEmailInput: !q('input[name="email"]'),
    readonlyText,
    saveVisible: btns.some(t => t.includes('save changes')),
    cancelVisible: btns.some(t => t.includes('cancel')),
  };
})()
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


def fill(cdp, sel, value):
    return cdp.eval(f"{JS_SET_INPUT}({json.dumps(sel)}, {json.dumps(value)})")


def click_button(cdp, text):
    return cdp.eval(f"{CLICK_BTN_JS}({json.dumps(text)})")


def launch_browser():
    exe = next((p for p in [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ] if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no browser")
    profile = tempfile.mkdtemp(prefix="e2e-acc-profile-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


def goto_account(cdp):
    cdp.send("Page.navigate", url=f"{APP}/account?section=account")
    seen = poll(lambda: body_text(cdp).find("Account") >= 0, timeout=50,
                want=lambda v: v is True)
    # allow React to hydrate the client-side Account section (the app's
    # NotificationBell logs regeneration which briefly replaces the tree).
    time.sleep(6)
    return bool(seen)


def open_edit(cdp):
    """Click the Account 'Edit' button and wait for #account-name to render."""
    time.sleep(2)
    for _ in range(5):
        click_button(cdp, "edit")
        got = poll(lambda: cdp.eval(EVAL_EDIT_CHECKS), timeout=20,
                   want=lambda c: bool(c) and c.get("nameInput"))
        if got and got.get("nameInput"):
            return got
        time.sleep(2)
    return None


def main():
    uid = ensure_test_user()
    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)

        # --- login ---
        cdp.send("Page.navigate", url=f"{APP}/login")
        poll(lambda: fill(cdp, "#email", TEST_EMAIL), timeout=40,
             want=lambda v: v is True)
        fill(cdp, "#password", TEST_PASSWORD)
        click_button(cdp, "sign in")
        url = poll(cdp.url, timeout=45, want=lambda u: u and "/login" not in u)
        record("login succeeds", bool(url), url)

        # --- account section loads ---
        record("account page loads", goto_account(cdp))

        # --- Edit button present ---
        edit_visible = poll(
            lambda: cdp.eval(
                "[...document.querySelectorAll('button')].some("
                "b => b.textContent.trim().toLowerCase() === 'edit')"),
            timeout=40, want=lambda v: v is True)
        record("Edit button present", bool(edit_visible))

        # --- click Edit -> editable Name/Phone, read-only rest ---
        time.sleep(3)
        checks = open_edit(cdp)
        record("Edit activates editable fields",
               bool(checks) and checks["nameEditable"] and checks["phoneEditable"],
               str(checks))
        record("only Name + Phone are inputs",
               bool(checks) and checks["onlyEditablePair"], str(checks))
        record("Email/ID/Created/Last login stay read-only",
               bool(checks) and checks["readonlyText"] and checks["noEmailInput"],
               str(checks))
        record("Cancel + Save changes shown",
               bool(checks) and checks["saveVisible"] and checks["cancelVisible"],
               str(checks))

        # --- empty-name validation (no request sent) ---
        fill(cdp, "#account-name", "   ")
        click_button(cdp, "save changes")
        err = poll(lambda: body_text(cdp), timeout=30,
                   want=lambda t: "Name is required" in t)
        record("empty name validation blocks save", bool(err), str(err)[:60])
        record("still in edit mode after validation",
               cdp.eval("!!document.querySelector('#account-name')"))

        # --- empty-phone validation ---
        fill(cdp, "#account-name", "E2E Account Test")
        fill(cdp, "#account-phone", "   ")
        click_button(cdp, "save changes")
        err2 = poll(lambda: body_text(cdp), timeout=30,
                    want=lambda t: "Phone number is required" in t)
        record("empty phone validation blocks save", bool(err2), str(err2)[:60])

        # --- successful save ---
        new_name = "E2E Account Updated"
        new_phone = "1787654321"
        fill(cdp, "#account-name", new_name)
        fill(cdp, "#account-phone", new_phone)
        click_button(cdp, "save changes")
        saved = poll(lambda: body_text(cdp), timeout=45,
                     want=lambda t: "profile has been updated" in t)
        record("success feedback shown", bool(saved), str(saved)[:60])
        time.sleep(1.2)
        closed = cdp.eval(
            "!document.querySelector('#account-name') && "
            "[...document.querySelectorAll('button')].some("
            "b => b.textContent.trim().toLowerCase() === 'edit')")
        record("edit mode closes after save", bool(closed))
        txt = body_text(cdp)
        record("updated Name displayed", new_name in txt)
        record("updated Phone displayed", new_phone in txt)

        # persisted in DB
        db = db_profile(uid)
        record("DB persisted Name+Phone",
               bool(db) and db["full_name"] == new_name and db["phone"] == new_phone,
               str(db))

        # --- hard refresh -> persists ---
        goto_account(cdp)
        txt2 = poll(lambda: body_text(cdp), timeout=40,
                    want=lambda t: "Account" in t and
                    "Personal account information" in t)
        record("persists after hard refresh",
               new_name in txt2 and new_phone in txt2, "")

        # --- cancel discards ---
        open_edit(cdp)
        fill(cdp, "#account-name", "SHOULD NOT SAVE")
        fill(cdp, "#account-phone", "999")
        click_button(cdp, "cancel")
        time.sleep(1.0)
        txt3 = body_text(cdp)
        record("Cancel returns to saved values",
               "SHOULD NOT SAVE" not in txt3 and new_name in txt3, "")
        db3 = db_profile(uid)
        record("Cancel does not change DB",
               db3["full_name"] == new_name and db3["phone"] == new_phone,
               str(db3))

        # --- mobile viewport renders edit controls ---
        cdp.send("Emulation.setDeviceMetricsOverride",
                 width=390, height=844, deviceScaleFactor=1, mobile=True)
        goto_account(cdp)
        mobile = open_edit(cdp)
        record("mobile layout renders editable fields",
               bool(mobile) and mobile["nameInput"] and mobile["phoneInput"],
               str(mobile))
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



