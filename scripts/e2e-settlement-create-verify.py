#!/usr/bin/env python3
"""
E2E verification for the settlements list fix.

Bug: settling a BMR saved fine (payment + audit + BMR COMPLETED) but the
/financial/settlements list stayed at "0 active settlements", because the list
was sourced from bmr_properties.status = 'COMPLETED' plot links — and a BMR
without linked plots has none to update.

Drives a REAL Chromium browser over CDP through the complete user flow:
  login -> /financial/settlements (baseline count)
        -> New Settlement -> BMR picker -> search BMR -> select BMR
        -> Review settlement -> Confirm settlement (the Save button)
        -> lands on the payment page -> settlement detail renders
        -> back to /financial/settlements: count + row must appear
        -> fresh reload: still there -> search still finds it
        -> cancelled tab still renders -> no console errors

Settles an eligible plot-less ACTIVE BMR owned by the seeded dev admin
(discovered dynamically — the bug scenario). The settlement is CANCELLED
again through the canonical cancel_settlement RPC at the end of the run,
which reopens the BMR atomically and restores the active-list count, so
repeat runs settle the same fixture and leave no active residue (only
canonical cancelled-payment/audit history). DB duplicate/status assertions
are done separately via psql after this script.
"""
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import urllib.error

# The settlement detail page renders the Taka sign (৳, U+09F3); force a UTF-8
# stdout so redirected output can never crash the run mid-flight (a crash
# would also skip the run's cleanup phase).
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8",
                              errors="replace")

APP = "http://localhost:3000"
CDP_PORT = 9227
# The seeded dev admin belongs to the deployment company ('Main Company',
# provisioned by seed.sql under the 00066+ company model). Settlement rows are
# company-scoped — visible to members of the company that owns them — so the
# flow must run as this account.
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
ANON_KEY = ENV.get("NEXT_PUBLIC_SUPABASE_ANON_KEY", "")
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
RUN_STAMP = time.strftime("%Y%m%d-%H%M%S")
CLEANUP_REASON = f"Settlement create-verify cleanup ({RUN_STAMP})"

RESULTS = []


def record(name, ok, detail=""):
    status = "PASS" if ok else "FAIL"
    RESULTS.append((name, status, detail))
    print(f"[{status}] {name}" + (f" - {detail}" if detail else ""))


def headers(key):
    return {"apikey": key, "Authorization": f"Bearer {key}",
            "Content-Type": "application/json"}


def req(method, url, key, data=None, prefer=None):
    h = headers(key)
    if prefer:
        h["Prefer"] = prefer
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


def find_admin_user():
    """Resolve the seeded admin's GoTrue user by email.

    The admin list endpoint returns HTTP 500 'Database error finding users'
    for per_page >= 100 on this GoTrue build (50 works), and individual
    middle pages can also fail transiently. Pages of 50 are therefore scanned
    with one retry, an unreadable page is skipped (never allowed to end the
    scan), and a short page marks the end of the list."""
    target = TEST_EMAIL.lower()
    for page in range(1, 41):
        users = None
        for _ in range(2):
            s, body = req("GET",
                          f"{SUPA}/auth/v1/admin/users?page={page}&per_page=50",
                          SVC_KEY)
            if s == 200 and isinstance(body, dict):
                users = body.get("users", [])
                break
            time.sleep(0.3)
        if users is None:
            continue  # unreadable page: keep scanning instead of ending early
        for u in users:
            if (u.get("email") or "").lower() == target:
                return u
        if len(users) < 50:
            break
    return None


def ensure_admin():
    """Make sure the seeded admin exists, is confirmed, and its password
    matches the documented seed value (needed for the browser login). The
    profile row itself is only created when missing — an existing profile is
    never renamed or overwritten."""
    user = find_admin_user()
    if user:
        req("PUT", f"{SUPA}/auth/v1/admin/users/{user['id']}", SVC_KEY,
            data={"password": TEST_PASSWORD, "email_confirm": True})
        uid = user["id"]
    else:
        status, body = req("POST", f"{SUPA}/auth/v1/admin/users", SVC_KEY,
                           data={"email": TEST_EMAIL, "password": TEST_PASSWORD,
                                 "email_confirm": True})
        if status != 200:
            raise RuntimeError(f"could not create test admin: {status} {body}")
        uid = body["id"]
    _, existing = req("GET", f"{SUPA}/rest/v1/profiles?id=eq.{uid}&select=id", SVC_KEY)
    if isinstance(existing, list) and existing:
        return uid
    status, _ = req("POST", f"{SUPA}/rest/v1/profiles", SVC_KEY,
                    data={"id": uid, "full_name": "Dev Admin",
                          "role": "ADMIN", "is_active": True,
                          "phone": "0170000001"},
                    prefer="resolution=merge-duplicates")
    if status not in (200, 201):
        raise RuntimeError(f"could not create missing admin profile: {status}")
    return uid


def admin_token():
    """Sign in as the seeded admin (password grant) for canonical, RLS-scoped
    RPC calls — the same authorization the browser session has."""
    s, body = req("POST", f"{SUPA}/auth/v1/token?grant_type=password", ANON_KEY,
                  data={"email": TEST_EMAIL, "password": TEST_PASSWORD})
    if s != 200 or "access_token" not in body:
        raise RuntimeError(f"admin sign-in failed: {s} {body}")
    return body["access_token"]


def discover_settle_bmr():
    """Dynamically resolve the BMR this run settles.

    Eligibility = the properties the settlement flow actually needs:
      * ACTIVE (the picker only lists active BMRs) with a positive remaining
        balance (an early settlement pays the whole remaining balance);
      * plot-less — the original bug scenario (a settled plot-less BMR used to
        be invisible in the settlements list); no canonical seed/demo BMR is
        plot-less, so the eligible pool may come from earlier dev fixtures;
      * owned by the seeded dev admin's company (company-scoped visibility).
    Deterministic tie-break: lowest bmr_number (bmr_number_seq starts at 100,
    so the choice is stable across re-runs). No UUID is hard-coded, no
    specific accumulated probe row is required, and the run fails loudly when
    nothing is eligible — it never invents data.
    """
    _, ledger = req("GET", f"{SUPA}/rest/v1/v_bmr_ledger"
                    "?bmr_status=eq.ACTIVE&remaining=gt.0"
                    "&select=bmr_id,bmr_number,remaining&order=bmr_number.asc",
                    SVC_KEY)
    if not isinstance(ledger, list):
        raise RuntimeError(f"could not read v_bmr_ledger: {ledger}")
    _, linked = req("GET", f"{SUPA}/rest/v1/bmr_properties?select=bmr_id", SVC_KEY)
    linked_ids = {r["bmr_id"] for r in linked} if isinstance(linked, list) else set()
    # profiles has no email column; the admin's company is resolved through the
    # signed-in admin's own RLS-scoped profile row (id == auth.uid()).
    token = admin_token()
    _, prof = req("GET", f"{SUPA}/rest/v1/profiles?select=id,company_id",
                  key=token)
    admin_company = None
    if isinstance(prof, list):
        admin_company = next((p.get("company_id") for p in prof), None)
    for row in ledger:
        if row["bmr_id"] in linked_ids:
            continue
        _, bmr = req("GET", f"{SUPA}/rest/v1/bmr_accounts"
                     f"?id=eq.{row['bmr_id']}&select=company_id", SVC_KEY)
        company = bmr[0]["company_id"] if isinstance(bmr, list) and bmr else None
        if company and admin_company and company == admin_company:
            return row
    raise RuntimeError(
        "no eligible plot-less ACTIVE BMR with a positive remaining balance "
        "owned by the seeded admin's company — cannot run the settlement flow")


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
                        pages[0]["webSocketDebuggerUrl"], timeout=90,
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
    profile = tempfile.mkdtemp(prefix="e2e-settle-create-profile-")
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


def click_button(cdp, text):
    js = ("(() => { const b = Array.from(document.querySelectorAll('button'))"
          ".find(b => b.innerText.trim() === " + json.dumps(text) + ");"
          " if (b) { b.click(); return true; } return false; })()")
    return cdp.eval(js)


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


def body_text(cdp):
    return cdp.eval("document.body ? document.body.innerText : ''") or ""


def complete_enrollment(cdp):
    """Drive /auth/mfa-enroll: Begin setup -> first TOTP code -> recovery
    codes -> Continue. Returns the base32 secret (persisted for later runs)."""
    click_button(cdp, "Begin setup")
    secret = ""
    for _ in range(60):
        secret = cdp.eval(
            "document.querySelector('main code')?.innerText.trim() || ''") or ""
        if secret:
            break
        time.sleep(0.5)
    if not secret:
        return ""
    with open(MFA_SECRET_FILE, "w", encoding="utf-8") as fh:
        fh.write(secret)

    # Submit the first code; a code generated right at the window boundary can
    # be rejected, so retry with a freshly computed code a few times.
    enrolled = False
    for _ in range(4):
        cdp.eval(f"({SET_INPUT})('#enroll-code','{totp_code(secret)}')")
        cdp.eval("document.querySelector('form').requestSubmit()")
        for _ in range(30):
            if "Save your recovery codes" in body_text(cdp):
                enrolled = True
                break
            time.sleep(0.5)
        if enrolled:
            break
        time.sleep(2)
    if not enrolled:
        return ""

    # Recovery codes are shown once; tick the acknowledgement and continue.
    cdp.eval("(() => { const c = document.querySelector("
             "'input[type=checkbox]'); if (c) c.click(); return !!c; })()")
    click_button(cdp, "Continue")
    for _ in range(30):
        if "/auth/" not in cdp.url():
            break
        time.sleep(0.5)
    return secret


def solve_challenge(cdp):
    """Drive /auth/mfa-challenge with the persisted TOTP secret."""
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
        if "/auth/mfa-enroll" in u and complete_enrollment(cdp):
            continue
        if "/auth/mfa-challenge" in u and solve_challenge(cdp):
            continue
        time.sleep(0.5)
    return False


def wait_for(cdp, needle, timeout=45):
    deadline = time.time() + timeout
    while time.time() < deadline:
        txt = cdp.eval("document.body ? document.body.innerText : ''") or ""
        if needle and needle in txt:
            return txt
        time.sleep(0.5)
    return ""


def goto(cdp, url, needle=None, timeout=45):
    cdp.navigate(url)
    return wait_for(cdp, needle, timeout)


def read_table(cdp):
    """Return {subtitle, rows} where rows are lists of cell texts.

    Cells that contain a link are read from the first anchor's text — the
    settlement rows embed an sr-only "View settlement details ..." span that
    would otherwise pollute innerText."""
    return cdp.eval("""
(() => {
  const sub = document.querySelector('main p, main span')?.innerText || '';
  const tables = document.querySelectorAll('table');
  const t = tables[tables.length - 1];
  if (!t) return {subtitle: sub, rows: []};
  const rows = [];
  t.querySelectorAll('tbody tr').forEach(tr => {
    rows.push(Array.from(tr.querySelectorAll('td'))
      .map(td => (td.querySelector('a')?.innerText || td.innerText).trim()));
  });
  return {subtitle: sub, rows};
})()
""")


def parse_total(subtitle, word):
    m = re.search(r"(\d+) " + word, subtitle or "")
    return int(m.group(1)) if m else None


def collect_events(cdp, console_errors):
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
    admin_uid = ensure_admin()
    fixture = discover_settle_bmr()
    settle_id = fixture["bmr_id"]
    settle_number = str(fixture["bmr_number"])
    print(f"[setup] settle fixture: BMR {settle_number} ({settle_id}), "
          f"remaining={fixture['remaining']}", flush=True)
    proc, profile = launch_browser()
    console_errors = []
    try:
        cdp = CDPClient(CDP_PORT)
        cdp.send("Runtime.enable")
        cdp.send("Log.enable")
        cdp.send("Page.enable")

        record("login with seeded dev admin", login(cdp))

        # ---- baseline --------------------------------------------------------
        page = goto(cdp, f"{APP}/financial/settlements",
                    "active settlement", 60)
        base = read_table(cdp)
        baseline_total = parse_total(base.get("subtitle"), "active settlement")
        record("baseline list loads", page is not None and
               baseline_total is not None,
               f"subtitle={base.get('subtitle')!r}")

        # In VERIFY_ONLY mode the fixture BMR's settlement has already been
        # performed by an earlier run whose cleanup could not complete (the
        # BMR is COMPLETED now); re-settling it would violate the business
        # rules, so the mutation steps are skipped and only the read-model
        # checks below are re-verified.
        verify_only = os.environ.get("VERIFY_ONLY") == "1"
        payment_id = ""
        if not verify_only:
            # ---- New Settlement -> pick BMR ---------------------------------------
            goto(cdp, f"{APP}/financial/settlements/new", "Select active BMR", 60)
            typed = cdp.eval(
                f"({SET_INPUT})('input[placeholder*=\\\"BMR number\\\"]','{settle_number}')")
            record("type BMR number into picker", bool(typed))
            record("click Find", bool(click_button(cdp, "Find")))
            results = wait_for(cdp, f"BMR {settle_number}", 30)
            record("picker finds the active BMR",
                   bool(results and f"BMR {settle_number}" in results))
            picked = cdp.eval(
                "(() => { const b = Array.from(document.querySelectorAll('ul button'))"
                ".find(b => b.innerText.includes('BMR " + settle_number + "'));"
                " if (b) { b.click(); return true; } return false; })()")
            record("select the BMR from results", bool(picked))

            # ---- Review + Save ----------------------------------------------------
            form = wait_for(cdp, "Review settlement", 60)
            record("settlement form loaded", bool(form and "Review settlement" in form))
            record("click Review settlement",
                   bool(click_button(cdp, "Review settlement")))
            confirm = wait_for(cdp, "Confirm settlement", 30)
            record("confirm dialog shown",
                   bool(confirm and "Confirm settlement" in confirm))
            record("click Confirm settlement (Save)",
                   bool(click_button(cdp, "Confirm settlement")))

            payment_url = ""
            deadline = time.time() + 60
            while time.time() < deadline:
                payment_url = cdp.url()
                if "/financial/payments/" in payment_url:
                    break
                time.sleep(0.5)
            record("save lands on the payment page",
                   "/financial/payments/" in payment_url, payment_url)
            m = re.search(r"/financial/payments/([0-9a-f-]{36})", payment_url)
            payment_id = m.group(1) if m else ""

            # ---- settlement detail renders ----------------------------------------
            if payment_id:
                detail = goto(cdp, f"{APP}/financial/settlements/{payment_id}",
                              "Settlement", 60)
                record("settlement detail page renders", bool(detail), payment_id)

            # ---- list updates ------------------------------------------------------
            page = goto(cdp, f"{APP}/financial/settlements", "active settlement", 60)
            after = read_table(cdp)
            after_total = parse_total(after.get("subtitle"), "active settlement")
            record("count updates after save",
                   after_total == (baseline_total or 0) + 1,
                   f"{baseline_total} -> {after_total}")
        else:
            page = goto(cdp, f"{APP}/financial/settlements", "active settlement", 60)
            after = read_table(cdp)
            after_total = parse_total(after.get("subtitle"), "active settlement")
            record("list loads in verify-only mode",
                   after_total is not None and after_total >= 1,
                   f"subtitle={after.get('subtitle')!r}")

        row = next((r for r in after.get("rows", [])
                    if r and r[0] == f"BMR {settle_number}"), None)
        record("settled BMR appears in the active list", row is not None,
               str(row))
        record("customer name shown on the row",
               bool(row) and len(row) > 1 and row[1] not in ("", "—"),
               row[1] if row and len(row) > 1 else "")

        # ---- fresh reload -------------------------------------------------------
        page = goto(cdp, f"{APP}/financial/settlements", "active settlement", 60)
        reload = read_table(cdp)
        record("still present after a fresh page load",
               parse_total(reload.get("subtitle"), "active settlement") == after_total
               and any(r and r[0] == f"BMR {settle_number}"
                       for r in reload.get("rows", [])),
               f"subtitle={reload.get('subtitle')!r}")

        # ---- search -------------------------------------------------------------
        page = goto(cdp, f"{APP}/financial/settlements?q={settle_number}",
                    "active settlement", 60)
        searched = read_table(cdp)
        record("search by BMR number finds the settlement",
               any(r and r[0] == f"BMR {settle_number}"
                   for r in searched.get("rows", [])),
               f"subtitle={searched.get('subtitle')!r}")

        # ---- cleanup: cancel the settlement through the canonical RPC ----------
        # cancel_settlement (00047) reopens the BMR atomically: the fixture is
        # ACTIVE again and the active list returns to its baseline, so repeat
        # runs re-settle the same fixture. Only canonical cancelled-payment /
        # audit history remains.
        if not verify_only and payment_id:
            r = req("POST", f"{SUPA}/rest/v1/rpc/cancel_settlement",
                    admin_token(),
                    data={"p_bmr_id": settle_id, "p_reason": CLEANUP_REASON,
                          "p_actor_id": admin_uid, "p_payment_id": payment_id})
            record("cleanup: settlement cancelled via cancel_settlement",
                   r[0] in (200, 204), f"HTTP {r[0]} {str(r[1])[:200]}")
            _, bmr = req("GET", f"{SUPA}/rest/v1/bmr_accounts"
                         f"?id=eq.{settle_id}&select=status", SVC_KEY)
            record("cleanup: fixture BMR reopened to ACTIVE",
                   bool(bmr) and bmr[0]["status"] == "ACTIVE", str(bmr))
            page = goto(cdp, f"{APP}/financial/settlements",
                        "active settlement", 60)
            restored = read_table(cdp)
            restored_total = parse_total(restored.get("subtitle"),
                                         "active settlement")
            record("cleanup: active list count restored to baseline",
                   restored_total == baseline_total,
                   f"{after_total} -> {restored_total} (baseline {baseline_total})")

        # ---- cancelled tab still renders -----------------------------------------
        page = goto(cdp, f"{APP}/financial/settlements?status=cancelled",
                    "settlement", 60)
        cancelled = read_table(cdp)
        record("cancelled tab renders", bool(page),
               f"subtitle={cancelled.get('subtitle')!r}")

        collect_events(cdp, console_errors)
        record("no console errors", not console_errors,
               "; ".join(console_errors[:3]))
    finally:
        proc.terminate()

    failed = [r for r in RESULTS if r[1] == "FAIL"]
    print(f"\n{len(RESULTS) - len(failed)}/{len(RESULTS)} checks passed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()

