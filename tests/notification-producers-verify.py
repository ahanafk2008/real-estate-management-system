"""
Focused runtime verification for the Tier 1 synchronous notification producers
(PAYMENT_RECEIVED / REFUND_STATUS_CHANGED / BMR_STATUS_CHANGED).
Drives a real (headless) Chrome via CDP against the local dev server — same
harness family as tests/settlement-runtime-verify.py and
tests/receipt-record-verify.py, whose payment-wizard helpers are reused — and
proves, end to end through the REAL UI flows (every business mutation goes
through the app's own server actions; the notification producers run inside
them on the server):
  1. FAILED payment (a valid Step-1 amount paired with a whitespace-only
     Receipt number — legal through the wizard's client checks, rejected by
     the server's requireOptionalString before any DB write; since D-5 the old
     trigger, a 3-decimal amount, is refused client-side at Step 1 and is
     covered by tests/d5-step1-amount-verify.py instead)
        -> NO notification row of any type is created
  2. SUCCESSFUL payment (full-installment allocation, unique receipt marker)
        -> exactly ONE PAYMENT_RECEIVED row for that payment id, no duplicates
        -> recipient_id is the signed-in admin, link_path deep-links to
           /financial/payments/<id>, message carries amount/method/receipt
        -> the notification bell receives the row at runtime (Realtime INSERT)
  3. DISABLED preference (Payments received = Off in /settings/notifications)
        -> the next successful payment creates NO PAYMENT_RECEIVED row
        -> the category is restored to enabled afterwards (state left clean)
  4. Refund created  -> exactly ONE REFUND_STATUS_CHANGED ("Refund recorded")
     Refund cancelled -> exactly ONE REFUND_STATUS_CHANGED ("Refund cancelled")
     (two rows for the same refund id, one per status change — no duplicates)
  5. BMR cancelled (after all paid money is refunded, so the server allows it)
        -> exactly ONE BMR_STATUS_CHANGED deep-linking to /bmrs/<id>
  6. No cross-user leakage: every notification row created during the run has
     recipient_id = the signed-in admin's id
  7. No browser console errors / uncaught exceptions during the whole run
Read-only service-role REST (GET only) is used for DB assertions, mirroring
tests/payment-refund-verify.py; nothing else is ever written through REST.
The single documented exception is fixture selection: when no existing BMR
satisfies the wizard's requirements, the fixture-selection path calls the
existing `create_bmr` RPC through `/rest/v1/rpc/create_bmr` — the same
authoritative function the Create BMR flow calls — to seed a fresh fixture so
the test stays rerunnable. Fixture discovery is additionally scoped to the
acting admin's company (profiles.company_id of the authenticated session), so
a cross-company BMR the acting admin's UI cannot open is never selected.
Every business mutation under verification still runs exclusively through the
real UI/server actions.
Run with the local dev stack up:  python tests/notification-producers-verify.py
"""
import importlib.util
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
import requests
spec = importlib.util.spec_from_file_location(
    "rw", os.path.join(os.path.dirname(__file__), "receipt-record-verify.py")
)
rw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rw)
# NOTE: the imported harnesses already replaced sys.stdout with a UTF-8
# wrapper at import time; do NOT wrap it again.
h = rw.h  # settlement-runtime-verify harness (login, CDP, navigate, wait_for, js)
APP_URL = h.APP_URL
MAIN = rw.MAIN
ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA_URL = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
ANON = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
ADMIN_EMAIL = h.EMAIL
ADMIN_PASSWORD = h.PASSWORD
MARK = f"NT-PROD-{int(time.time())}"
RECEIPT1 = f"{MARK}-P1"
RECEIPT2 = f"{MARK}-P2"
# Server-failure fixture (D-1/D-3 pattern): an amount that passes Step 1 plus
# a whitespace-only optional Receipt number, which the server's
# requireOptionalString rejects before any DB write. D-5 refuses a 3-decimal
# amount client-side at Step 1, so it can no longer reach the server.
FAIL_AMOUNT = "1"
FAIL_RECEIPT = "   "
REFUND_REASON_R1 = f"{MARK} refund created (producer verify)"
REFUND_REASON_CANCEL = f"{MARK} refund cancelled (producer verify)"
BMR_CANCEL_REASON = f"{MARK} BMR cancelled (producer verify)"
PREF_LABEL = "Payments received"
results = []
def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))
def rest(path):
    """Service-role GET against this file's environment-derived REST base."""
    url = SUPA_URL + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": f"Bearer {SVC_KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise
def authed_rest(path, admin_token):
    """Authenticated (acting-admin) GET against this file's REST base — used to
    prove a row is retrievable under the app's own RLS visibility, exactly like
    the SSR repositories read it with the signed-in session's token."""
    url = SUPA_URL + path
    req = urllib.request.Request(
        url, headers={"apikey": ANON, "Authorization": f"Bearer {admin_token}"}
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"authed REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise
def msg_has_amount(msg, amount):
    """True when the given amount appears in a formatted (৳ + grouping)
    notification message, tolerant of currency symbols/grouping commas."""
    norm = re.sub(r"[^\d.]", "", msg)
    return any(x in norm for x in (str(amount), f"{amount:.0f}", f"{amount:.2f}"))
def auth_admin():
    r = requests.post(
        f"{SUPA_URL}/auth/v1/token?grant_type=password",
        headers={"apikey": ANON, "Content-Type": "application/json"},
        json={"email": ADMIN_EMAIL, "password": ADMIN_PASSWORD},
        timeout=15,
    )
    r.raise_for_status()
    body = r.json()
    return body["user"]["id"], body["access_token"]
BASELINE = (
    datetime.now(timezone.utc) - timedelta(seconds=30)
).strftime("%Y-%m-%dT%H:%M:%S.000Z")
def new_notifs(ntype=None):
    q = (
        "/rest/v1/notifications?select=id,recipient_id,type,title,message,link_path,"
        "entity_type,entity_id,created_at"
        f"&created_at=gte.{BASELINE}&order=created_at.asc"
    )
    if ntype:
        q += f"&type=eq.{ntype}"
    return rest(q)
def verify_fixture_scope(fixture, fixture_company_id, admin_company_id, admin_token,
                         skipped_qualifying):
    """Batch 49B fixture-scope proofs — the defect was selecting a BMR the acting
    admin's UI could not open through RLS/current-company visibility:
      A. the selected fixture's bmr_accounts.company_id equals the acting
         admin's company (profiles.company_id of the authenticated session);
      B. the acting admin's authenticated REST session can actually retrieve
         the selected BMR — the same bmr_accounts-by-id read the BMR page's
         getBmr() performs — so an RLS-hidden row can never reach the UI;
      C. every qualifying cross-company candidate was skipped, never selected
         (lower-numbered ones in particular).
    """
    record(
        "fixture scope: selected fixture belongs to the acting admin's company",
        fixture_company_id == admin_company_id,
        f"BMR {fixture['bmr_number']} company {fixture_company_id}"
        f" == admin company {admin_company_id}",
    )
    assert fixture_company_id == admin_company_id, (
        f"cross-company fixture refused: BMR {fixture['bmr_number']} belongs to"
        f" company {fixture_company_id}, acting admin to {admin_company_id}"
    )
    visible = authed_rest(
        f"/rest/v1/bmr_accounts?select=id,bmr_number&id=eq.{fixture['bmr_id']}",
        admin_token,
    )
    record(
        "fixture scope: selected fixture retrievable by the acting admin (authenticated REST)",
        len(visible) == 1,
        f"authenticated GET returned {len(visible)} row(s)",
    )
    assert visible, (
        f"fixture BMR {fixture['bmr_number']} is invisible to the acting admin"
        " under the app's RLS; the UI could not open it"
    )
    lower_skips = [n for n in skipped_qualifying if n < fixture["bmr_number"]]
    record(
        "fixture scope: qualifying cross-company candidates skipped, never selected",
        fixture["bmr_number"] not in skipped_qualifying,
        f"skipped={skipped_qualifying} (lower-numbered={lower_skips}),"
        f" selected=BMR {fixture['bmr_number']}",
    )
def pick_fixture(admin_id, admin_token):
    """ACTIVE BMR with >= 2 fully-unpaid installments (>= 100 each): the wizard
    auto-distributes across INSTALLMENT targets and the DB rejects partial
    installment allocations, so each payment must equal one installment's
    exact remaining amount. total_paid must be 0 so the final BMR cancellation
    is accepted by cancel_bmr.

    Batch 49B fixture scoping: candidate discovery stays on the service-role
    REST GET (broad set), but every candidate is resolved against
    bmr_accounts — v_bmr_ledger exposes no company_id — and candidates the
    acting admin cannot see under the app's own visibility rule
    (owner_id = auth.uid() OR company_id = current_company_id(), migration
    00068) are skipped, never selected. The acting admin's company comes from
    profiles.company_id through the authenticated session; it is never
    hard-coded. Financial predicates and bmr_number ordering are unchanged
    among the surviving (same-company) candidates.
    """
    # Acting admin's company: profiles.company_id — the verified source of truth
    # for auth.uid() — read through the authenticated profile path (RLS
    # profiles_select_own allows id = auth.uid()). No secrets are logged.
    prof = authed_rest(
        f"/rest/v1/profiles?select=company_id&id=eq.{admin_id}", admin_token
    )
    admin_company_id = prof[0]["company_id"] if prof else None
    assert admin_company_id, (
        f"acting admin {admin_id} has no profiles.company_id; cannot scope fixture discovery"
    )
    print(f"fixture scope: acting admin company {admin_company_id}", flush=True)
    ledgers = rest(
        "/rest/v1/v_bmr_ledger?select=bmr_id,bmr_number,bmr_status,total_paid,remaining"
        "&bmr_status=eq.ACTIVE&total_paid=eq.0&remaining=gt.5000&order=bmr_number.asc"
    )
    # Qualifying cross-company candidates are recorded as evidence for
    # assertion C but can never be selected.
    skipped_qualifying = []
    for L in ledgers:
        # v_bmr_ledger exposes no company_id: resolve ownership/company from
        # the base row (service-role) and apply the app's visibility boundary
        # (owner OR same-company, migration 00068 root SELECT).
        accts = rest(
            f"/rest/v1/bmr_accounts?select=company_id,owner_id&id=eq.{L['bmr_id']}"
        )
        acct = accts[0] if accts else None
        operator_visible = acct is not None and (
            acct["company_id"] == admin_company_id or acct["owner_id"] == admin_id
        )
        # Existing financial predicates, evaluated unchanged for every
        # candidate (also on skipped rows, to prove their qualification).
        insts = rest(
            f"/rest/v1/installments?select=id,installment_no,status,amount,paid_amount"
            f"&bmr_id=eq.{L['bmr_id']}&status=eq.ACTIVE&order=installment_no.asc"
        )
        remaining = [round(i["amount"] - (i["paid_amount"] or 0), 2) for i in insts]
        remaining = [r for r in remaining if r >= 100]
        if len(remaining) >= 2:
            if not operator_visible:
                skipped_qualifying.append(L["bmr_number"])
                continue
            fixture = {"bmr_id": L["bmr_id"], "bmr_number": L["bmr_number"]}
            verify_fixture_scope(
                fixture, acct["company_id"], admin_company_id, admin_token,
                skipped_qualifying,
            )
            return fixture, remaining[0], remaining[1]
    # No existing fixture (previous run cancelled the last one): seed a fresh
    # BMR through the app's own create_bmr RPC — the same authoritative
    # function the Create BMR flow calls — so the test is self-contained and
    # rerunnable. The business mutations under test still run exclusively
    # through the real UI/server actions.
    # Batch 49B: the borrow basis is constrained to the acting admin's company,
    # so a cross-company customer/project/BMR basis is never borrowed; with no
    # same-company basis rows the fallback fails loudly instead of silently
    # widening scope to cross-company data (assertion D below).
    basis = rest(
        "/rest/v1/bmr_accounts?select=customer_id,project_id,company_id"
        f"&company_id=eq.{admin_company_id}&limit=1"
    )
    assert basis, (
        f"no same-company (company {admin_company_id}) BMR basis rows to borrow"
        " customer/project ids from — refusing a cross-company fixture fallback"
    )
    record(
        "fixture scope: fallback borrow basis is same-company",
        basis[0]["company_id"] == admin_company_id,
        f"borrowed BMR basis company {basis[0]['company_id']}",
    )
    assert basis[0]["company_id"] == admin_company_id, (
        f"cross-company fallback basis refused: {basis[0]['company_id']}"
        f" != {admin_company_id}"
    )
    customer_id = basis[0]["customer_id"]
    project_id = basis[0]["project_id"]
    resp = requests.post(
        f"{SUPA_URL}/rest/v1/rpc/create_bmr",
        headers={
            "apikey": ANON,
            "Authorization": f"Bearer {admin_token}",
            "Content-Type": "application/json",
        },
        json={
            "p_customer_id": customer_id,
            "p_project_id": project_id,
            "p_installment_amount": 2800.0,
            "p_actor_id": admin_id,
        },
        timeout=20,
    )
    resp.raise_for_status()
    data = resp.json()
    bmr_id = data.get("create_bmr") if isinstance(data, dict) else data
    assert isinstance(bmr_id, str) and len(bmr_id) > 30, f"create_bmr returned {data!r}"
    bmr = rest(
        f"/rest/v1/bmr_accounts?select=id,bmr_number,company_id&id=eq.{bmr_id}"
    )
    assert bmr, "seeded BMR not found"
    print(f"seeded fixture BMR via create_bmr RPC: number {bmr[0]['bmr_number']}", flush=True)
    fixture = {"bmr_id": bmr[0]["id"], "bmr_number": bmr[0]["bmr_number"]}
    verify_fixture_scope(
        fixture, bmr[0]["company_id"], admin_company_id, admin_token,
        skipped_qualifying,
    )
    return fixture, 2800.0, 2800.0
def open_record_wizard(cdp, bmr_id):
    h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
    h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=90)
    cdp.listen()
    ok = rw.click_button(cdp, MAIN, "Record Payment")
    assert ok, "Record Payment opener unavailable"
    h.wait_for(cdp, f"({rw.RECORD_SHEET}) !== null", timeout=60)
    h.wait_for(
        cdp,
        f"Array.from(({rw.RECORD_SHEET}).querySelectorAll('label')).some("
        f"l => (l.textContent||'').trim() === 'Receipt number')",
        timeout=60,
    )
def bell_wait_for_text(cdp, needle, timeout=40):
    """Open the notification bell panel and poll until the text shows up
    (Realtime INSERT push or panel fetch)."""
    deadline = time.time() + timeout
    clicked = False
    while time.time() < deadline:
        cdp.listen()
        panel = h.js(
            cdp,
            "(()=>{const p=document.querySelector('[role=dialog][aria-label=Notifications]');"
            "return p ? (p.innerText||'') : null;})()",
        )
        if panel and needle in panel:
            return True
        if not panel and not clicked:
            clicked = bool(
                h.js(
                    cdp,
                    "(()=>{const b=document.querySelector('button[aria-label^=Notifications]');"
                    "if(!b) return false; b.click(); return true;})()",
                )
            )
        time.sleep(1.0)
    return False
def wait_for_failed_payment(cdp, timeout=30):
    """A failed submission keeps the admin on the sheet's Review step with the
    friendly role="alert" banner (D-1) and never redirects to
    /financial/payments. Returns True only for that state."""
    deadline = time.time() + timeout
    while time.time() < deadline:
        path = h.js(cdp, "window.location.pathname") or ""
        if str(path).startswith("/financial/payments/"):
            return False
        state = h.js(
            cdp,
            "(()=>{const ds=Array.from(document.querySelectorAll('[role=\"dialog\"]'));"
            "const d=ds.find(x=>(x.innerText||'').includes('Payment information'));"
            "if(!d) return null;"
            "const t=d.innerText||'';"
            "const a=d.querySelector('[role=\"alert\"]');"
            "return {review:t.includes('Total allocated')&&t.includes('Current Payment'),"
            "alert:!!a&&(a.innerText||'').trim().length>0};})()",
        )
        if state and state.get("review") is True and state.get("alert") is True:
            return True
        time.sleep(0.5)
    return False
def wait_refund_cancelled(refund_id, timeout=40):
    deadline = time.time() + timeout
    while time.time() < deadline:
        rows = rest(f"/rest/v1/refunds?select=id,status&id=eq.{refund_id}")
        if rows and rows[0]["status"] == "CANCELLED":
            return True
        time.sleep(1.0)
    return False
def wait_bmr_cancelled(bmr_id, timeout=40):
    deadline = time.time() + timeout
    while time.time() < deadline:
        rows = rest(f"/rest/v1/bmr_accounts?select=id,status&id=eq.{bmr_id}")
        if rows and rows[0]["status"] == "CANCELLED":
            return True
        time.sleep(1.0)
    return False
def toggle_pref(cdp, label, expect_checked):
    h.navigate(cdp, f"{APP_URL}/settings/notifications")
    h.wait_for(
        cdp,
        "document.querySelectorAll('ul input[type=checkbox][aria-label]').length === 8",
        timeout=90,
    )
    sel = json.dumps(label)
    want = "true" if expect_checked else "false"
    find_cb = (
        "[...document.querySelectorAll('ul input[type=checkbox][aria-label]')]"
        ".find(x=>x.getAttribute('aria-label')===" + sel + ")"
    )
    h.js(
        cdp,
        "(()=>{const c=" + find_cb + ";"
        "if(c && c.checked !== " + want + ") c.click(); return !!c;})()",
    )
    state = h.wait_for(
        cdp,
        "(()=>{const c=" + find_cb + ";"
        "return c ? (c.checked === " + want + ") : false;})()",
        timeout=20,
    )
    return bool(state)
def set_dialog_textarea(cdp, title_text, value):
    finder = (
        "(()=>{const d=[...document.querySelectorAll('[role=dialog]')]"
        ".find(x=>(x.innerText||'').includes(" + json.dumps(title_text) + "));"
        "return d ? d.querySelector('textarea') : null;})()"
    )
    return rw.set_value(cdp, finder, value)
def confirm_dialog(cdp, title_text, confirm_label, timeout=25):
    expr = (
        "(()=>{const d=[...document.querySelectorAll('[role=dialog]')]"
        ".find(x=>(x.innerText||'').includes(" + json.dumps(title_text) + "));"
        "if(!d) return false;"
        "const b=[...d.querySelectorAll('button')]"
        ".find(x=>(x.innerText||'').trim()===" + json.dumps(confirm_label) + ");"
        "if(!b||b.disabled) return false; b.click(); return true;})()"
    )
    return h.wait_for(cdp, expr, timeout=timeout)
# Selector contract of the shipped refund wizard (components/refund/wizard.tsx):
# the "Approving admin" control is NOT a native <select> any more. It is a
# trigger button with aria-haspopup=listbox (main button[aria-label="Approving
# admin"]), a portalled div[role=listbox] of button[role=option] rows whose text
# is the admin's full_name, and a leading placeholder row ("Select…"). The
# chosen value lives in the wizard's own component state, is reflected in the
# trigger text, and is exactly what the server action receives as `approvedBy`
# — the wizard's `valid` gate still requires it (!!approvedBy), so a refund
# cannot be issued without an approving admin. Mirrors the maintained listbox
# pattern in tests/reg-charge-runtime-verify.py (select_charge_type).
APPROVER_TRIGGER = 'main button[aria-label="Approving admin"]'
APPROVER_OPTIONS = '[role=listbox][aria-label="Approving admin options"] button[role=option]'
APPROVER_PLACEHOLDER = "Select\u2026"
def select_approving_admin(cdp):
    """Pick an active admin through the shipped custom listbox control.

    The option row is clicked for real (open the trigger, click the row labelled
    with an admin's full_name): the trigger label, the wizard state and the
    server-action payload all stay the app's own behaviour. When the wizard
    already carries an approver (the single-active-admin default) that same row
    is re-picked, so an existing choice is preserved — the old `if (!s.value)`
    semantics. Returns the admin name the trigger reflects.
    """
    assert h.js(
        cdp, "document.querySelector(" + json.dumps(APPROVER_TRIGGER) + ") !== null"
    ), "approving admin trigger not found"
    current = h.js(
        cdp,
        "(()=>{const t=document.querySelector(" + json.dumps(APPROVER_TRIGGER) + ");"
        "return t ? (t.innerText||'').trim() : '';})()",
    ) or ""
    h.js(cdp, "document.querySelector(" + json.dumps(APPROVER_TRIGGER) + ").click()")
    h.wait_for(
        cdp,
        "document.querySelector(" + json.dumps(APPROVER_OPTIONS) + ") !== null",
        timeout=30,
    )
    picked = h.js(
        cdp,
        "(()=>{const cur=" + json.dumps(current) + ";"
        "const ph=" + json.dumps(APPROVER_PLACEHOLDER) + ";"
        "const opts=[...document.querySelectorAll(" + json.dumps(APPROVER_OPTIONS) + ")];"
        # Re-pick the already-selected admin only when one really is selected:
        # the placeholder is an option row too, so it must never count as one.
        "const keep=(cur.length > 0 && cur !== ph)"
        "  ? opts.find(o=>(o.innerText||'').trim()===cur) : null;"
        "const row=keep || opts.find(o=>{const t=(o.innerText||'').trim();"
        "return t.length > 0 && t !== ph;});"
        "if(!row) return null;row.click();return (row.innerText||'').trim();})()",
    )
    assert picked, "no approving admin option available"
    # The list closes and the trigger reflects the picked admin — that reflected
    # name is the selection the wizard submits as `approvedBy`.
    reflected = h.wait_for(
        cdp,
        "(()=>{const t=document.querySelector(" + json.dumps(APPROVER_TRIGGER) + ");"
        "const s=t ? (t.innerText||'').trim() : '';"
        "return (s.length > 0 && s !== " + json.dumps(APPROVER_PLACEHOLDER) + ") ? s : null;})()",
        timeout=15,
    )
    assert reflected == picked, f"trigger shows {reflected!r}, expected {picked!r}"
    assert h.js(
        cdp, "document.querySelector(" + json.dumps(APPROVER_OPTIONS) + ") === null"
    ), "approving admin listbox stayed open"
    return reflected
def create_refund_via_wizard(cdp, payment_id, reason):
    """Full refund of the payment's ACTIVE allocations via the refund wizard."""
    h.navigate(cdp, f"{APP_URL}/financial/refunds/new?payment={payment_id}")
    h.wait_for(cdp, "document.body.innerText.includes('Issue Refund')", timeout=90)
    h.wait_for(cdp, "document.querySelectorAll('main input[type=checkbox]').length >= 1", timeout=60)
    time.sleep(0.5)
    h.js(
        cdp,
        "Array.from(document.querySelectorAll('main input[type=checkbox]'))"
        ".forEach(c => { if (!c.checked) c.click(); })",
    )
    time.sleep(0.4)
    ok = rw.set_value(cdp, "document.querySelector('main textarea')", reason)
    assert ok, "refund reason textarea not found"
    approver = select_approving_admin(cdp)
    assert approver, "no approving admin option available"
    time.sleep(0.3)
    ok = rw.click_button(cdp, MAIN, "Review refund")
    assert ok, "Review refund button unavailable"
    time.sleep(0.5)
    confirmed = confirm_dialog(cdp, "Issue this refund?", "Issue refund", timeout=30)
    assert confirmed, "Issue refund confirm unavailable"
    h.wait_for(
        cdp,
        "window.location.pathname.startsWith('/financial/refunds/')"
        " && window.location.pathname.split('/').filter(Boolean).length === 3",
        timeout=90,
    )
    time.sleep(0.8)
    cdp.listen()
    return h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
UUID_RE = re.compile(r"^[0-9a-f-]{36}$")
def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        h.login(cdp)
        admin_id, admin_token = auth_admin()
        prefs0 = rest(
            f"/rest/v1/notification_preferences?select=type,enabled&user_id=eq.{admin_id}"
        )
        pay_pref0 = next((p for p in prefs0 if p["type"] == "PAYMENT_RECEIVED"), None)
        if pay_pref0 is not None and not pay_pref0["enabled"]:
            record("baseline: PAYMENT_RECEIVED preference state", False,
                   "left disabled by a previous crashed run — re-enable and rerun")
            return
        record("baseline: no disabled PAYMENT_RECEIVED override (default-enabled provable)",
               True, repr(pay_pref0))
        fixture, amount1, amount2 = pick_fixture(admin_id, admin_token)
        bmr_id, bmr_number = fixture["bmr_id"], fixture["bmr_number"]
        print(f"fixture: BMR {bmr_number} ({bmr_id}) installments {amount1} / {amount2}", flush=True)
        # ============ 1. FAILED payment -> no notification =================
        pay_before = rest(f"/rest/v1/payments?select=id&bmr_id=eq.{bmr_id}")
        open_record_wizard(cdp, bmr_id)
        rw.run_wizard(cdp, FAIL_AMOUNT, receipt=FAIL_RECEIPT)
        bounced = wait_for_failed_payment(cdp, timeout=30)
        time.sleep(1.0)
        cdp.listen()
        record("failed payment: server rejected it (stayed on Review with the "
               "friendly alert, no redirect)",
               bounced)
        payF = rest(f"/rest/v1/payments?select=id&bmr_id=eq.{bmr_id}")
        record("failed payment: no payment row committed",
               len(payF) == len(pay_before), f"{len(payF)} row(s), was {len(pay_before)}")
        rows = new_notifs()
        record("failed payment: NO notification rows created", len(rows) == 0,
               f"{len(rows)} row(s)")
        # ============ 2. SUCCESSFUL payment -> exactly one row =============
        open_record_wizard(cdp, bmr_id)
        rw.run_wizard(cdp, str(amount1), receipt=RECEIPT1)
        h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=90)
        time.sleep(1.0)
        cdp.listen()
        payment1_id = h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
        record("successful payment: wizard redirected to payment detail",
               bool(UUID_RE.match(payment1_id or "")), payment1_id)
        pay_rows = rest(
            f"/rest/v1/payments?select=id,receipt_number,amount,bmr_id&id=eq.{payment1_id}"
        )
        record("successful payment: business row committed",
               len(pay_rows) == 1 and pay_rows[0]["receipt_number"] == RECEIPT1,
               repr([(p["receipt_number"], p["amount"]) for p in pay_rows]))
        rows = new_notifs("PAYMENT_RECEIVED")
        ok1 = (
            len(rows) == 1
            and rows[0]["entity_id"] == payment1_id
            and rows[0]["recipient_id"] == admin_id
            and rows[0]["link_path"] == f"/financial/payments/{payment1_id}"
            and rows[0]["title"] == "Payment received"
            and RECEIPT1 in rows[0]["message"]
        )
        record("successful payment: exactly ONE PAYMENT_RECEIVED for the payment",
               ok1, json.dumps(rows, ensure_ascii=False)[:300])
        record("no duplicate: 1 business event -> 1 notification row (total)",
               len(new_notifs()) == 1, f"{len(new_notifs())} row(s) so far")
        # Bell runtime: the new row reaches the bell (Realtime INSERT).
        h.navigate(cdp, f"{APP_URL}/bmrs")
        h.wait_for(
            cdp, "document.querySelector('button[aria-label^=Notifications]') !== null", timeout=60
        )
        got = bell_wait_for_text(cdp, RECEIPT1, timeout=45)
        record("bell: PAYMENT_RECEIVED row received at runtime", got,
               f"receipt marker {RECEIPT1}")
        # ============ 3. DISABLED preference suppresses ====================
        off_ok = toggle_pref(cdp, PREF_LABEL, expect_checked=False)
        record("preference: Payments received toggled Off (persisted)", off_ok)
        open_record_wizard(cdp, bmr_id)
        rw.run_wizard(cdp, str(amount2), receipt=RECEIPT2)
        h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=90)
        time.sleep(1.0)
        cdp.listen()
        payment2_id = h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")
        pay2 = rest(f"/rest/v1/payments?select=id,receipt_number&receipt_number=eq.{RECEIPT2}")
        record("suppressed payment: business row still committed",
               len(pay2) == 1 and pay2[0]["id"] == payment2_id, payment2_id)
        rows = new_notifs("PAYMENT_RECEIVED")
        record("suppressed payment: NO new PAYMENT_RECEIVED row",
               len(rows) == 1 and rows[0]["entity_id"] == payment1_id,
               f"{len(rows)} row(s), entity={rows[0]['entity_id'] if rows else None}")
        on_ok = toggle_pref(cdp, PREF_LABEL, expect_checked=True)
        record("preference: Payments received restored to On (persisted)", on_ok)
        # ============ 4. Refund created -> REFUND_STATUS_CHANGED ===========
        refund1_id = create_refund_via_wizard(cdp, payment1_id, REFUND_REASON_R1)
        record("refund create: wizard redirected to refund detail",
               bool(UUID_RE.match(refund1_id or "")), refund1_id)
        rows = [n for n in new_notifs("REFUND_STATUS_CHANGED") if n["entity_id"] == refund1_id]
        ok2 = (
            len(rows) == 1
            and rows[0]["title"] == "Refund recorded"
            and rows[0]["recipient_id"] == admin_id
            and rows[0]["link_path"] == f"/financial/refunds/{refund1_id}"
            and msg_has_amount(rows[0]["message"], amount1)
        )
        record("refund created: exactly ONE REFUND_STATUS_CHANGED for the refund", ok2,
               json.dumps(rows, ensure_ascii=False)[:300])
        # ============ 5. Refund cancelled -> status-changed row ============
        h.navigate(cdp, f"{APP_URL}/financial/refunds/{refund1_id}")
        h.wait_for(cdp, "document.body.innerText.includes('Cancel refund')", timeout=90)
        ok = rw.click_button(cdp, MAIN, "Cancel refund")
        assert ok, "Cancel refund opener unavailable"
        time.sleep(0.5)
        ok = set_dialog_textarea(cdp, "Cancel this refund?", REFUND_REASON_CANCEL)
        assert ok, "cancel-reason textarea not found"
        time.sleep(0.3)
        confirmed = confirm_dialog(cdp, "Cancel this refund?", "Cancel refund", timeout=30)
        assert confirmed, "Cancel refund confirm unavailable"
        cancelled_db = wait_refund_cancelled(refund1_id)
        assert cancelled_db, "refund did not reach CANCELLED status"
        time.sleep(1.0)
        cdp.listen()
        rows = [n for n in new_notifs("REFUND_STATUS_CHANGED") if n["entity_id"] == refund1_id]
        cancelled = [n for n in rows if n["title"] == "Refund cancelled"]
        ok3 = (
            len(rows) == 2
            and len(cancelled) == 1
            and cancelled[0]["recipient_id"] == admin_id
            and REFUND_REASON_CANCEL[:60] in cancelled[0]["message"]
        )
        record("refund cancelled: exactly ONE Refund-cancelled row, no duplicates", ok3,
               f"{len(rows)} row(s) for refund, titles={[n['title'] for n in rows]}")
        # ============ 6. Free the BMR's paid money =========================
        # R1's cancellation restored the money; refund it again (R2) and also
        # refund payment #2 (R3), leaving both ACTIVE so total_paid = 0 and
        # the server allows the BMR cancellation.
        refund2_id = create_refund_via_wizard(cdp, payment1_id, f"{MARK} refund R2")
        refund3_id = create_refund_via_wizard(cdp, payment2_id, f"{MARK} refund R3")
        rows = new_notifs("REFUND_STATUS_CHANGED")
        per_refund = {
            "refund1": len([n for n in rows if n["entity_id"] == refund1_id]),
            "refund2": len([n for n in rows if n["entity_id"] == refund2_id]),
            "refund3": len([n for n in rows if n["entity_id"] == refund3_id]),
        }
        record("refund R2/R3: one REFUND_STATUS_CHANGED each (no duplicates)",
               per_refund == {"refund1": 2, "refund2": 1, "refund3": 1}, repr(per_refund))
        # ============ 7. BMR cancelled -> BMR_STATUS_CHANGED ===============
        h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}/cancel")
        h.wait_for(
            cdp,
            "document.querySelector('main textarea[placeholder*=\"Why is this BMR\"]') !== null",
            timeout=90,
        )
        ok = rw.set_value(
            cdp,
            "document.querySelector('main textarea[placeholder*=\"Why is this BMR\"]')",
            BMR_CANCEL_REASON,
        )
        assert ok, "BMR cancellation reason textarea not found"
        time.sleep(0.3)
        ok = rw.click_button(cdp, MAIN, "Cancel BMR")
        assert ok, "Cancel BMR opener unavailable"
        time.sleep(0.5)
        confirmed = confirm_dialog(cdp, "Cancel this BMR?", "Cancel BMR", timeout=30)
        assert confirmed, "Cancel BMR confirm unavailable"
        h.wait_for(cdp, f"window.location.pathname === '/bmrs/{bmr_id}'", timeout=90)
        bmr_cancelled = wait_bmr_cancelled(bmr_id)
        assert bmr_cancelled, "BMR did not reach CANCELLED status"
        time.sleep(1.0)
        cdp.listen()
        rows = new_notifs("BMR_STATUS_CHANGED")
        ok4 = (
            len(rows) == 1
            and rows[0]["entity_id"] == bmr_id
            and rows[0]["recipient_id"] == admin_id
            and rows[0]["link_path"] == f"/bmrs/{bmr_id}"
            and rows[0]["title"] == "BMR cancelled"
            and f"BMR #{bmr_number}" in rows[0]["message"]
        )
        record("BMR cancelled: exactly ONE BMR_STATUS_CHANGED deep-linking the BMR", ok4,
               json.dumps(rows, ensure_ascii=False)[:300])
        # ============ 8. Leakage + totals + console ========================
        rows = new_notifs()
        leaked = [n for n in rows if n["recipient_id"] != admin_id]
        record("no cross-user leakage: every created row is addressed to the actor",
               len(leaked) == 0, f"{len(leaked)} leaked of {len(rows)}")
        expected_total = 6  # 1 payment + 4 refund status changes + 1 BMR
        record("producer totals: exactly one row per status-changing event",
               len(rows) == expected_total,
               f"{len(rows)} rows (expected {expected_total})")
        cdp.listen()
        record("console: no errors / uncaught exceptions during run",
               len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()
    failed = [r for r in results if not r[1]]
    print(
        "\n== NOTIFICATION PRODUCERS RUNTIME VERIFY: "
        + ("ALL PASSED" if not failed else f"{len(failed)} FAILED")
        + " ==",
        flush=True,
    )
    for name, ok, detail in failed:
        print(f"  FAIL {name}: {detail}", flush=True)
    sys.exit(0 if not failed else 1)
if __name__ == "__main__":
    main()
