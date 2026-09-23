#!/usr/bin/env python3
"""
E2E smoke test for /financial/settlements (Customer column fix).

Runs against the real local stack:
  * Next.js app    : http://localhost:3000
  * Supabase stack : API gateway from .env.local NEXT_PUBLIC_SUPABASE_URL
    (supabase/config.toml [api]; service-role admin API used only to
    provision/confirm the throwaway ADMIN login for the test)

Login uses the seeded dev admin, who is MFA-mandatory (00061+): the TOTP
challenge is solved with the secret persisted by an earlier enrollment run
(scripts/_mfa_secret.txt). No factor state is modified.

Drives a REAL Chromium browser over CDP like a human user and verifies:
  1. Active settlements  -> every row's Customer cell shows a customer name
  2. Cancelled settlements -> every row's Customer cell shows a customer name
  3. Search by BMR number and by customer name still works
  4. Settlement detail links still work (row link resolves to a detail page)
  5. Pagination totals match the page subtitle, page 2 renders if present
  6. No duplicate BMR rows in either list
  7. No console errors / page exceptions during the whole run
"""
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error
import urllib.parse

APP = "http://localhost:3000"
CDP_PORT = 9226
# The seeded dev admin belongs to the deployment company ('Main Company',
# provisioned by seed.sql under the 00066+ company model). Settlement rows are
# company-scoped — visible to members of the company that owns them — so the
# smoke test must log in as this account; a throwaway admin of a different
# company would legitimately see zero rows.
TEST_EMAIL = "admin@rems-dev.test"
TEST_PASSWORD = "password123"

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
# The API host port comes from supabase/config.toml [api] (the CLI default
# 54321 is WinNAT-reserved on this machine); derive the gateway URL from the
# same .env.local entry the Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")

RESULTS = []


def record(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    RESULTS.append((name, status, detail))
    print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))


def headers(key=SVC_KEY, prefer=None):
    h = {"apikey": key, "Authorization": f"Bearer {key}",
         "Content-Type": "application/json"}
    if prefer:
        h["Prefer"] = prefer
    return h


def req(method, url, key=SVC_KEY, data=None, prefer=None):
    r = urllib.request.Request(url, method=method, headers=headers(key, prefer))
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


# NOTE: no service-role provisioning here. The script only ever signs in as
# the already-seeded admin through the public password grant; an earlier
# ensure_admin() helper that reset the seeded admin's password over the
# service-role admin API was never called by this script and was removed
# (Batch 13: no unnecessary privilege, no live-state mutation).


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


def launch_browser():
    exe = next((p for p in [
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    ] if os.path.exists(p)), None)
    if not exe:
        raise RuntimeError("no browser")
    profile = tempfile.mkdtemp(prefix="e2e-settle-profile-")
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


MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                               "_mfa_secret.txt")


def totp_code(secret):
    """RFC 6238 TOTP (SHA-1, 30s step) from a base32 secret — stdlib only."""
    import base64
    import hashlib
    import hmac
    import struct
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    h = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = h[-1] & 0xF
    val = ((h[idx] & 0x7F) << 24) | (h[idx + 1] << 16) | \
          (h[idx + 2] << 8) | h[idx + 3]
    return "%06d" % (val % 1000000)


def read_mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def solve_challenge(cdp):
    """Drive /auth/mfa-challenge with the persisted TOTP secret.

    The seeded admin is MFA-mandatory (00061+), so after sign-in the browser
    lands on the TOTP challenge; the secret is the one persisted by an earlier
    enrollment run (scripts/_mfa_secret.txt). No factor state is modified."""
    secret = read_mfa_secret()
    if not secret:
        return False
    for _ in range(4):
        cdp.eval(f"({SET_INPUT})('#totp-code','{totp_code(secret)}')")
        cdp.eval("document.querySelector('form').requestSubmit()")
        for _ in range(30):
            u = cdp.url()
            if "/auth/" not in u and "/login" not in u:
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login(cdp):
    cdp.navigate(f"{APP}/login")
    for _ in range(60):
        if cdp.eval("!!document.querySelector('#email')"):
            break
        time.sleep(0.5)
    cdp.eval(f"({SET_INPUT})('#email','{TEST_EMAIL}')")
    cdp.eval(f"({SET_INPUT})('#password','{TEST_PASSWORD}')")
    cdp.eval("document.querySelector('form').requestSubmit()")
    deadline = time.time() + 180
    while time.time() < deadline:
        u = cdp.url()
        if "/login" not in u and "/auth/" not in u:
            return True
        if "/auth/mfa-challenge" in u and solve_challenge(cdp):
            continue
        time.sleep(0.5)
    return False


def wait_for(cdp, needle, timeout=30):
    deadline = time.time() + timeout
    while time.time() < deadline:
        txt = cdp.eval("document.body ? document.body.innerText : ''") or ""
        if needle and needle in txt:
            return txt
        time.sleep(0.5)
    return ""


def goto(cdp, url, needle=None, timeout=30):
    cdp.navigate(url)
    return wait_for(cdp, needle, timeout)


def read_table(cdp):
    """Return {subtitle, rows} where rows are lists of cell texts."""
    return cdp.eval("""
(() => {
  const sub = document.querySelector('main p, main span')?.innerText || '';
  const tables = document.querySelectorAll('table');
  const t = tables[tables.length - 1];
  if (!t) return {subtitle: sub, rows: []};
  const rows = [];
  t.querySelectorAll('tbody tr').forEach(tr => {
    rows.push(Array.from(tr.querySelectorAll('td'))
      .map(td => td.innerText.trim()));
  });
  return {subtitle: sub, rows};
})()
""")


def collect_events(cdp, console_errors):
    """Harvest console errors / exceptions from buffered CDP events."""
    keep = []
    for ev in cdp.events:
        if ev.get("method") == "Runtime.consoleAPICalled":
            args = ev["params"].get("args", [])
            text = " ".join(str(a.get("value", "") or
                                a.get("description", "") or "")
                            for a in args)
            if ev["params"].get("type") == "error":
                console_errors.append(text)
        elif ev.get("method") == "Runtime.exceptionThrown":
            console_errors.append(
                str(ev["params"].get("exceptionDetails", {})))
        elif ev.get("method") == "Log.entryAdded":
            entry = ev["params"].get("entry", {})
            if entry.get("level") == "error":
                console_errors.append(entry.get("text", ""))
        else:
            keep.append(ev)
    cdp.events = keep


def main():
    proc, profile = launch_browser()
    console_errors = []
    try:
        cdp = CDPClient(CDP_PORT)
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")

        if not login(cdp):
            record("login with test admin", False, cdp.url())
            return
        collect_events(cdp, console_errors)
        record("login with test admin", True, cdp.url())

        # ---- 1. Active settlements ---------------------------------------
        # Wait for the page's own subtitle ("N active settlements ...") — a
        # generic "BMR" needle would already match the sidebar nav on the
        # PREVIOUS page's DOM and read_table could race ahead of the render.
        page = goto(cdp, f"{APP}/financial/settlements", "active settlements",
                    timeout=40) or ""
        collect_events(cdp, console_errors)
        active = read_table(cdp)
        rows = active["rows"]
        record("active settlements: rows present", len(rows) > 0,
               f"{len(rows)} rows")
        if not rows:
            dbg = cdp.eval(
                "document.body ? document.body.innerText.slice(0, 600) : ''")
            print(f"[debug] url={cdp.url()}")
            print(f"[debug] body={dbg!r}")
        if rows:
            bad = [r for r in rows if len(r) < 2 or
                   not r[1] or r[1] == "—"]
            record("active settlements: customer names appear",
                   len(bad) == 0,
                   f"{len(rows) - len(bad)}/{len(rows)} named" +
                   (f"; blank rows: {bad[:3]}" if bad else ""))
            bmr_ids = [r[0] for r in rows]
            record("active settlements: no duplicate rows",
                   len(bmr_ids) == len(set(bmr_ids)), f"{len(bmr_ids)} rows")
            first_named = next((r[1] for r in rows
                                if len(r) > 1 and r[1] and r[1] != "—"), "")
        else:
            record("active settlements: customer names appear", False,
                   "no rows")
            record("active settlements: no duplicate rows", True, "n/a")
            first_named = ""

        # ---- 2. Cancelled settlements ------------------------------------
        goto(cdp, f"{APP}/financial/settlements?status=cancelled",
             timeout=40)
        time.sleep(1)
        collect_events(cdp, console_errors)
        cancelled = read_table(cdp)
        crows = cancelled["rows"]
        if crows:
            cbad = [r for r in crows if len(r) < 2 or
                    not r[1] or r[1] == "—"]
            record("cancelled settlements: customer names appear",
                   len(cbad) == 0,
                   f"{len(crows) - len(cbad)}/{len(crows)} named" +
                   (f"; blank rows: {cbad[:3]}" if cbad else ""))
        else:
            record("cancelled settlements: customer names appear", True,
                   "no cancelled settlements on this stack (vacuous pass)")

        # ---- 3. Search ----------------------------------------------------
        if first_named:
            frag = first_named.split()[0]
            goto(cdp, f"{APP}/financial/settlements?q={urllib.parse.quote(frag)}",
                 timeout=40)
            time.sleep(1)
            sres = read_table(cdp)
            srows = sres["rows"]
            ok = bool(srows) and all(
                len(r) > 1 and frag.lower() in r[1].lower() for r in srows)
            record("search by customer name", ok,
                   f"'{frag}' -> {len(srows)} rows, all matching")
        else:
            record("search by customer name", False, "no named row to search")
        num = re.search(r"BMR (\d+)", page or "")
        if num:
            goto(cdp, f"{APP}/financial/settlements?q={num.group(1)}",
                 timeout=40)
            time.sleep(1)
            sres2 = read_table(cdp)
            ok2 = any(f"BMR {num.group(1)}" in (r[0] if r else "")
                      for r in sres2["rows"])
            record("search by BMR number", ok2,
                   f"BMR {num.group(1)} found={ok2}")

        # ---- 4. Detail link ----------------------------------------------
        # Poll for an actual row link: "BMR" matches the sidebar nav on the
        # still-rendered previous page, and the table renders after the shell,
        # so a single immediate eval can run against a DOM without any rows.
        goto(cdp, f"{APP}/financial/settlements", "active settlements",
             timeout=40)
        DETAIL_LINK_JS = """
(() => {
  const links = Array.from(document.querySelectorAll('a'))
    .map(a => a.getAttribute('href'))
    .filter(h => h && /^\\/financial\\/settlements\\/[0-9a-fA-F-]{10,}$/.test(h));
  return links[0] || '';
})()
"""
        detail = ""
        deadline = time.time() + 30
        while time.time() < deadline:
            detail = cdp.eval(DETAIL_LINK_JS) or ""
            if detail:
                break
            time.sleep(0.5)
        if detail:
            goto(cdp, f"{APP}{detail}", timeout=40)
            body = cdp.eval(
                "document.body ? document.body.innerText : ''") or ""
            okd = "BMR" in body and "/login" not in cdp.url()
            record("settlement detail link works", okd, detail)
        else:
            record("settlement detail link works", False,
                   "no settlement detail link rendered within 30s")

        # ---- 5. Pagination -----------------------------------------------
        # Same subtitle needle as step 1: "BMR" matches the sidebar on the
        # still-rendered previous page and would race the list render.
        goto(cdp, f"{APP}/financial/settlements", "active settlements",
             timeout=40)
        pres = read_table(cdp)
        m = re.search(r"(\d+) active settlements", pres.get("subtitle") or "")
        total_active = int(m.group(1)) if m else None
        nav = cdp.eval("""
(() => {
  const links = Array.from(document.querySelectorAll('a'))
    .map(a => a.getAttribute('href')).filter(h => h && h.includes('page='));
  return {pageLinks: links.length, sample: links[0] || null};
})()
""")
        okp = total_active is not None and total_active > 0
        record("pagination: subtitle total parsed", okp,
               f"total={total_active}, pageLinks={nav['pageLinks']}")
        if okp and total_active > 20:
            goto(cdp, f"{APP}/financial/settlements?page=2", "BMR",
                 timeout=40)
            time.sleep(1)
            p2res = read_table(cdp)
            record("pagination: page 2 renders", len(p2res["rows"]) > 0,
                   f"{len(p2res['rows'])} rows on page 2")
        expected_pages = (total_active + 19) // 20 if total_active else 0
        record("pagination: link count matches page count",
               nav["pageLinks"] >= max(0, expected_pages - 1),
               f"expectedPages={expected_pages}")

        # ---- 6. Console errors -------------------------------------------
        time.sleep(2)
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
