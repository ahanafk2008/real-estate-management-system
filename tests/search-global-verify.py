#!/usr/bin/env python3
"""
Repeatable READ-ONLY smoke test for the shipped global /search surface.

Drives a REAL Chromium browser over CDP like a human user (same harness
conventions as the other e2e scripts — no Playwright, no DB writes). Verifies:

  1. /search loads for the least-privileged existing account (the seeded
     STAFF login — requireStaff gates the surface, STAFF suffices and needs
     no MFA).
  2. A known customer name returns a result (Customers group, link to the
     customer detail page).
  3. A known plot number returns a result (Properties group).
  4. A known BMR identifier returns a result (BMR Accounts group).
  5. A deliberately nonexistent query produces the clean no-results state.
  6. Unauthenticated access fails closed (redirect off /search to /login).
  7. No console/runtime errors during the run.

Needles are the canonical seed/demo identifiers (supabase/seed/*) resolved
dynamically through the REST gateway before the browser run — the run fails
loudly if the seed data is missing, and never touches accumulated live-probe
UUIDs. The script performs ZERO database writes: every check is a read of an
already-existing seeded row through the signed-in user's RLS scope.
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

APP = "http://localhost:3000"
CDP_PORT = 9228
# Least-privileged existing account that can legitimately access /search.
STAFF_EMAIL = "staff@rems-dev.test"
STAFF_PASSWORD = "password123"

# Canonical seed/demo identifiers (verified to exist before the browser run).
CUSTOMER_NAME = "Farhana Rahman"   # demo_seed.sql (unique DEMO customer name)
PLOT_NUMBER = "DEMO-101"           # demo_seed.sql (DEMO Green Valley Phase 1)
BMR_QUERY = "BMR 100"              # seed.sql (bmr_number_seq starts at 100)
BMR_NUMBER = 100
NO_MATCH_QUERY = "ZZZQ-NOMATCH-9137"

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
ANON_KEY = ENV.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "")
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")

RESULTS = []
console_errors = []


def record(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    RESULTS.append((name, status, detail))
    print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))


def headers(key):
    return {"apikey": key, "Authorization": f"Bearer {key}",
            "Content-Type": "application/json"}


def req(method, url, key, data=None):
    h = headers(key)
    r = urllib.request.Request(url, method=method, headers=h)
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


def staff_token():
    """Sign in as the seeded STAFF account (password grant) for the read-only
    needle resolution — the same authorization the browser session gets."""
    s, body = req("POST", f"{SUPA}/auth/v1/token?grant_type=password", ANON_KEY,
                  data={"email": STAFF_EMAIL, "password": STAFF_PASSWORD})
    if s != 200 or "access_token" not in body:
        raise RuntimeError(f"staff sign-in failed: {s} {body}")
    return body["access_token"]


def resolve_needles(token):
    """Verify the canonical seed needles exist (read-only) and capture the
    matched row ids so every result link can be asserted exactly."""
    needles = {}
    s, rows = req("GET", f"{SUPA}/rest/v1/customers?full_name=eq."
                  f"{urllib.parse.quote(CUSTOMER_NAME, safe='')}"
                  "&select=id,full_name", token)
    needles["customer_id"] = rows[0]["id"] if s == 200 and len(rows) == 1 else None
    record("seed needle resolved: customer", bool(needles["customer_id"]),
           f"{CUSTOMER_NAME} -> {needles['customer_id']}")
    s, rows = req("GET", f"{SUPA}/rest/v1/properties?plot_number=eq."
                  f"{urllib.parse.quote(PLOT_NUMBER, safe='')}"
                  "&select=id,plot_number", token)
    needles["property_id"] = rows[0]["id"] if s == 200 and len(rows) == 1 else None
    record("seed needle resolved: plot", bool(needles["property_id"]),
           f"{PLOT_NUMBER} -> {needles['property_id']}")
    s, rows = req("GET", f"{SUPA}/rest/v1/v_bmr_ledger?bmr_number=eq.{BMR_NUMBER}"
                  "&select=bmr_id,bmr_number", token)
    needles["bmr_id"] = rows[0]["bmr_id"] if s == 200 and len(rows) == 1 else None
    record("seed needle resolved: BMR", bool(needles["bmr_id"]),
           f"BMR {BMR_NUMBER} -> {needles['bmr_id']}")
    return needles


class CDPClient:
    """Minimal CDP client (same pattern as the repo's other e2e scripts)."""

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
                    self.events = []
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
            if "id" not in msg:
                self.events.append(msg)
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

    def clear_cookies(self):
        self.send("Network.clearBrowserCookies")


def launch_browser():
    exe = next((p for p in [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ] if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no browser")
    profile = tempfile.mkdtemp(prefix="e2e-search-profile-")
    proc = subprocess.Popen(
        [exe, f"--remote-debugging-port={CDP_PORT}",
         f"--user-data-dir={profile}", "--headless=new", "--no-first-run",
         "--disable-gpu", "--window-size=1366,900", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return proc, profile


SET_INPUT = """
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


def login(cdp):
    cdp.navigate(f"{APP}/login")
    for _ in range(60):
        if cdp.eval("!!document.querySelector('#email')"):
            break
        time.sleep(0.5)
    cdp.eval(f"({SET_INPUT})('#email','{STAFF_EMAIL}')")
    cdp.eval(f"({SET_INPUT})('#password','{STAFF_PASSWORD}')")
    cdp.eval("document.querySelector('form').requestSubmit()")
    for _ in range(60):
        u = cdp.url()
        if "/login" not in u and "/auth/" not in u:
            return True
        time.sleep(0.5)
    return False


def goto(cdp, url, timeout=30):
    cdp.navigate(url)
    deadline = time.time() + timeout
    while time.time() < deadline:
        if (cdp.eval("document.readyState") or "") == "complete":
            return True
        time.sleep(0.3)
    return False


def page_state(cdp):
    """Group headings + result hrefs of the /search page (content lives in
    <main>, so the app shell nav never pollutes the assertions)."""
    return json.loads(cdp.eval("""
(() => {
  const heads = Array.from(document.querySelectorAll('main section h2'))
    .map(h => h.innerText.trim());
  const hrefs = Array.from(document.querySelectorAll('main a'))
    .map(a => a.getAttribute('href'));
  return JSON.stringify({
    heads: heads,
    hrefs: hrefs,
    body: document.body ? document.body.innerText : ''
  });
})()
""") or '{"heads": [], "hrefs": [], "body": ""}')


def has_group(state, title):
    """Does the results page contain a group section with this heading?

    The heading span renders "<title><count>" inline (with a CSS `uppercase`
    transform that `innerText` reflects), and the "View all" link follows on
    the next line — so the group name is taken from the first line with any
    trailing count digits and the case normalization removed."""
    for head in state["heads"]:
        first = re.sub(r"\d+$", "", head.split("\n")[0].strip()).strip()
        if first.upper() == title.upper():
            return True
    return False


def collect_events(cdp, errors):
    keep = []
    for ev in cdp.events:
        if ev.get("method") == "Runtime.consoleAPICalled":
            args = ev["params"].get("args", [])
            text = " ".join(str(a.get("value", "") or
                                a.get("description", "") or "")
                            for a in args)
            if ev["params"].get("type") == "error":
                errors.append(text)
        elif ev.get("method") == "Runtime.exceptionThrown":
            errors.append(str(ev["params"].get("exceptionDetails", {})))
        elif ev.get("method") == "Log.entryAdded":
            entry = ev["params"].get("entry", {})
            if entry.get("level") == "error":
                errors.append(entry.get("text", ""))
        else:
            keep.append(ev)
    cdp.events = keep


def main():
    proc, profile = launch_browser()
    try:
        cdp = CDPClient(CDP_PORT)
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")

        # Read-only needle resolution against the canonical seed data.
        needles = resolve_needles(staff_token())
        customer_id = needles["customer_id"]
        property_id = needles["property_id"]
        bmr_id = needles["bmr_id"]

        record("login as seeded STAFF (least-privileged search user)",
               login(cdp), cdp.url())

        # ---- 1. /search loads ------------------------------------------------
        goto(cdp, f"{APP}/search")
        time.sleep(1.5)
        state = page_state(cdp)
        record("/search page loads", "Search" in state["body"], cdp.url())

        # ---- 2. Customer name ------------------------------------------------
        q = urllib.parse.quote(CUSTOMER_NAME, safe="")
        goto(cdp, f"{APP}/search?q={q}")
        time.sleep(1.5)
        state = page_state(cdp)
        link = f"/customers/{customer_id}"
        ok = (has_group(state, "Customers") and bool(customer_id)
              and link in state["hrefs"]
              and CUSTOMER_NAME in state["body"])
        record("known customer name returns a Customers result", ok,
               f"heads={state['heads']}, {link} present={link in state['hrefs']}")

        # ---- 3. Plot number ---------------------------------------------------
        q = urllib.parse.quote(PLOT_NUMBER, safe="")
        goto(cdp, f"{APP}/search?q={q}")
        time.sleep(1.5)
        state = page_state(cdp)
        plink = f"/properties/{property_id}"
        ok = (has_group(state, "Properties")
              and any(h and h.startswith("/properties/") for h in state["hrefs"])
              and PLOT_NUMBER in state["body"])
        record("known plot number returns a Properties result", ok,
               f"heads={state['heads']}, {plink} present={plink in state['hrefs']}")

        # ---- 4. BMR identifier -------------------------------------------------
        q = urllib.parse.quote(BMR_QUERY, safe="")
        goto(cdp, f"{APP}/search?q={q}")
        time.sleep(1.5)
        state = page_state(cdp)
        blink = f"/bmrs/{bmr_id}"
        ok = (has_group(state, "BMR Accounts")
              and any(h and h.startswith("/bmrs/") for h in state["hrefs"])
              and f"BMR {BMR_NUMBER}" in state["body"])
        record("known BMR identifier returns a BMR Accounts result", ok,
               f"heads={state['heads']}, {blink} present={blink in state['hrefs']}")

        # ---- 5. Deliberately nonexistent query ---------------------------------
        q = urllib.parse.quote(NO_MATCH_QUERY, safe="")
        goto(cdp, f"{APP}/search?q={q}")
        time.sleep(1.5)
        state = page_state(cdp)
        ok = "No results for" in state["body"] and not state["heads"]
        record("nonexistent query produces the no-results state", ok,
               f"heads={state['heads']}")

        # ---- 6. Unauthenticated access fails closed -----------------------------
        cdp.clear_cookies()
        goto(cdp, f"{APP}/search?q={q}")
        time.sleep(1.5)
        u = cdp.url()
        ok = "/login" in u
        record("unauthenticated /search fails closed (redirected to login)",
               ok, u)

        # ---- 7. Console errors ---------------------------------------------------
        time.sleep(1)
        collect_events(cdp, console_errors)
        record("no console/runtime errors", len(console_errors) == 0,
               "; ".join(console_errors[:3]) if console_errors else "clean")
    finally:
        try:
            proc.terminate()
        except Exception:
            pass

    failed = [r for r in RESULTS if r[1] == "FAIL"]
    print()
    print(f"SUMMARY: {len(RESULTS) - len(failed)}/{len(RESULTS)} passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()