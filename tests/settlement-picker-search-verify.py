"""
Live browser verification for the Settlement BMR picker search on
/financial/settlements/new.

The Early Settlement page's BMR picker must support ONE search box that finds
eligible (ACTIVE) BMRs by either BMR number or customer name, without
weakening RLS or changing eligibility. Scenarios A-J are asserted through the
real UI only. Eligibility fixtures come from the service-role REST API
(fixtures only, never drive the page).

Batch 51: service-role discovery bypasses RLS, so service-role visibility is
never treated as operator visibility. Fixture discovery is scoped to the
acting admin's company (profiles.company_id of the authenticated session,
migration 00068 root SELECT rule): foreign/invisible candidates are skipped
with evidence and may never be selected; the chosen fixture is additionally
proved in-scope with an explicit "fixture scope:" assertion block, including
an authenticated-REST retrieval check.

Run from the repo root while `next dev` and Supabase are up:
    python tests/settlement-picker-search-verify.py
"""
import importlib.util
import base64
import hashlib
import hmac
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
# NOTE: settlement-runtime-verify.py already replaced sys.stdout with a UTF-8
# wrapper at import time; do NOT wrap it again.

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
ANON = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")

APP_URL = h.APP_URL
results = []


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


def rest(path):
    url = SUPA + "/rest/v1" + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": "Bearer " + SVC_KEY})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def auth_admin():
    """Password-grant sign-in as the seeded dev admin — the same established
    mechanism as tests/notification-producers-verify.py — returning
    (user id, access token) for authenticated (RLS-scoped) REST checks."""
    req = urllib.request.Request(
        SUPA + "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": h.EMAIL, "password": h.PASSWORD}).encode("utf-8"),
        headers={"apikey": ANON, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"auth {e.code}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise
    return body["user"]["id"], body["access_token"]


def authed_rest(path, admin_token):
    """Authenticated (acting-admin) GET — proves a row is retrievable under the
    app's own RLS visibility, exactly like the SSR repositories read it with
    the signed-in session's token (same pattern as
    tests/notification-producers-verify.py)."""
    url = SUPA + path
    req = urllib.request.Request(
        url, headers={"apikey": ANON, "Authorization": "Bearer " + admin_token}
    )
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"authed REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def fetch_fixtures(admin_id, admin_company_id):
    """Per-customer BMR ownership + status, from the DB (service role, fixtures only).

    Batch 51 fixture scoping: candidate discovery stays on the service-role
    REST GET (broad set), but service-role visibility is NEVER treated as
    operator visibility. Every discovered customer/BMR pair is validated
    against the acting admin's visibility rule from migration 00068 root
    SELECT (owner_id = auth.uid() OR company_id = current_company_id()) before
    it may become a fixture candidate: foreign/invisible candidates are
    recorded as evidence and skipped, never selected. Surviving candidates
    keep their original discovery order and scenario fields unchanged.
    """
    fixtures = {"customers": [], "skipped_foreign": []}
    for c in rest("/customers?select=id,full_name,company_id,owner_id"):
        owned = rest(
            f"/bmr_accounts?select=id,bmr_number,status,company_id,owner_id"
            f"&customer_id=eq.{c['id']}&order=bmr_number"
        )
        if not owned:
            continue
        cust_visible = c["company_id"] == admin_company_id or c["owner_id"] == admin_id
        visible_owned = []
        for r in owned:
            bmr_visible = r["company_id"] == admin_company_id or r["owner_id"] == admin_id
            if cust_visible and bmr_visible:
                visible_owned.append(r)
                continue
            if cust_visible:
                reason = "BMR outside the acting admin's company/ownership"
            elif bmr_visible:
                reason = "customer outside the acting admin's company/ownership"
            else:
                reason = "customer and BMR outside the acting admin's company/ownership"
            fixtures["skipped_foreign"].append(
                {"bmr_number": r["bmr_number"], "customer": c["full_name"], "reason": reason}
            )
            print(
                f"fixture scope: skipped candidate BMR {r['bmr_number']}"
                f" ('{c['full_name']}') — {reason}",
                flush=True,
            )
        if not visible_owned:
            continue
        fixtures["customers"].append(
            {
                "id": c["id"],
                "full_name": c["full_name"],
                "bmr_numbers": sorted(r["bmr_number"] for r in visible_owned),
                "active_numbers": sorted(r["bmr_number"] for r in visible_owned if r["status"] == "ACTIVE"),
                "bmr_ids": {r["bmr_number"]: r["id"] for r in visible_owned},
            }
        )
    return fixtures


def verify_fixture_scope(probe, probe_num, probe_id, admin_id, admin_company_id,
                         admin_token, skipped_foreign):
    """Batch 51 fixture-scope proofs — service-role discovery bypasses RLS, so
    a discovered fixture may only be used when the acting admin can see it:
      A. the selected fixture's customer AND BMR both satisfy the acting
         admin's migration-00068 visibility rule (owner = acting admin OR
         company = profiles.company_id of the authenticated session);
      B. the acting admin's authenticated REST session can actually retrieve
         both rows — the same reads the picker name/number search and the
         settlement form perform under the session's RLS — so an RLS-hidden
         row can never reach the UI scenarios;
      C. every foreign/invisible candidate discovered during fixture
         filtering (e.g. CompA/BMR 253, Scope Company B/BMR 254) was skipped,
         never selected.
    """
    accts = rest(f"/bmr_accounts?select=company_id,owner_id&id=eq.{probe_id}")
    custs = rest(f"/customers?select=company_id,owner_id&id=eq.{probe['id']}")
    acct = accts[0] if accts else None
    cust = custs[0] if custs else None
    bmr_in_scope = acct is not None and (
        acct["company_id"] == admin_company_id or acct["owner_id"] == admin_id
    )
    cust_in_scope = cust is not None and (
        cust["company_id"] == admin_company_id or cust["owner_id"] == admin_id
    )
    record(
        "fixture scope: selected fixture within the acting admin's company/ownership scope",
        bmr_in_scope and cust_in_scope,
        f"BMR {probe_num} company={acct and acct['company_id']} owner={acct and acct['owner_id']};"
        f" customer '{probe['full_name']}' company={cust and cust['company_id']}"
        f" owner={cust and cust['owner_id']}; admin company={admin_company_id} id={admin_id}",
    )
    assert bmr_in_scope and cust_in_scope, (
        f"cross-company fixture refused: BMR {probe_num} / '{probe['full_name']}'"
        f" is outside the acting admin's scope (company {admin_company_id},"
        f" admin {admin_id})"
    )
    bmr_visible = authed_rest(
        f"/rest/v1/bmr_accounts?select=id,bmr_number&id=eq.{probe_id}", admin_token
    )
    cust_visible = authed_rest(
        f"/rest/v1/customers?select=id,full_name&id=eq.{probe['id']}", admin_token
    )
    record(
        "fixture scope: selected fixture retrievable by the acting admin (authenticated REST)",
        len(bmr_visible) == 1 and len(cust_visible) == 1,
        f"authenticated GET returned bmr={len(bmr_visible)} row(s),"
        f" customer={len(cust_visible)} row(s)",
    )
    assert bmr_visible and cust_visible, (
        f"fixture BMR {probe_num} / '{probe['full_name']}' is invisible to the acting"
        " admin under the app's RLS; the UI could not use it"
    )
    skipped_nums = [s["bmr_number"] for s in skipped_foreign]
    record(
        "fixture scope: foreign/invisible candidates skipped, never selected",
        probe_num not in skipped_nums,
        f"skipped={skipped_nums} selected=BMR {probe_num}",
    )
    assert probe_num not in skipped_nums, (
        f"selected fixture BMR {probe_num} is a skipped out-of-scope candidate"
    )


def click_button(cdp, scope_js, text):
    pred = "t === " + json.dumps(text)
    expr = f"""
    (() => {{
      const root = {scope_js} || document;
      const b = [...root.querySelectorAll('button')].find(x => {{
        const t = (x.innerText || '').trim();
        return {pred};
      }});
      if (!b || b.disabled) return false;
      b.click();
      return true;
    }})()
    """
    return h.js(cdp, expr)


def set_value(cdp, finder_expr, value):
    expr = f"""
    (() => {{
      const el = {finder_expr};
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, {json.dumps(value)});
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      return true;
    }})()
    """
    return h.js(cdp, expr)


PICKER_INPUT = ("Array.from(document.querySelectorAll('input'))"
                ".find(i => (i.placeholder||'').includes('BMR number or customer name'))")
MAIN = "document.querySelector('main')"
NO_RESULTS = "document.body.innerText.includes('No matching active BMR or customer.')"


def picker_rows(cdp):
    out = h.js(cdp, "Array.from(document.querySelectorAll('main ul li')).map(li => li.innerText || '')")
    return [r for r in (out or []) if r]


def button_state(cdp):
    return h.js(
        cdp,
        """(() => {
        const b = [...document.querySelectorAll('main button')].find(x => {
          const t = (x.innerText || '').trim();
          return t === 'Find' || t === 'Searching…';
        });
        return b ? (b.innerText || '').trim() : null;
      })()""",
    )


def search_for(cdp, text, timeout=25):
    """Type into the picker, click Find, wait for the search to settle."""
    h.wait_for(cdp, f"({PICKER_INPUT}) !== null", timeout=15)
    assert set_value(cdp, PICKER_INPUT, text), "could not set picker value"
    time.sleep(0.2)
    find_enabled = (
        "(() => { const b = [...document.querySelectorAll('main button')]"
        ".find(x => (x.innerText||'').trim() === 'Find'); "
        "return b && !b.disabled ? 'Find' : null; })()"
    )
    h.wait_for(cdp, f"({find_enabled}) === 'Find'", timeout=10)
    assert click_button(cdp, MAIN, "Find"), "Find button not clickable"
    deadline = time.time() + timeout
    while time.time() < deadline:
        state = button_state(cdp)
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        if state == "Find" and (rows or nores):
            time.sleep(0.4)
            return
        time.sleep(0.25)
    raise Exception(f"search never settled for: {text!r} (state={button_state(cdp)!r})")


def row_numbers(cdp):
    return sorted({int(m) for r in picker_rows(cdp) for m in re.findall(r"BMR (\d+)", r)})


# --------------------------------------------------------------------------
# MFA-aware login (same approach as tests/bmr-search-verify.py).
# --------------------------------------------------------------------------
MFA_SECRET_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "scripts", "_mfa_secret.txt")


def totp_code(secret):
    s = secret.replace(" ", "").replace("-", "").upper()
    key = base64.b32decode(s + "=" * ((8 - len(s) % 8) % 8))
    counter = int(time.time()) // 30
    hh = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    idx = hh[-1] & 0xF
    val = ((hh[idx] & 0x7F) << 24) | (hh[idx + 1] << 16) | (hh[idx + 2] << 8) | hh[idx + 3]
    return "%06d" % (val % 1000000)


def set_field(cdp, sel, value):
    expr = f"""(() => {{
      const el = document.querySelector({json.dumps(sel)});
      if (!el) return false;
      const proto = el instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, {json.dumps(value)});
      el.dispatchEvent(new Event('input', {{ bubbles: true }}));
      el.dispatchEvent(new Event('change', {{ bubbles: true }}));
      return true;
    }})()"""
    return h.js(cdp, expr)


def mfa_secret():
    try:
        with open(MFA_SECRET_FILE, "r", encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def solve_challenge(cdp, secret):
    for _ in range(4):
        set_field(cdp, "#totp-code", totp_code(secret))
        h.js(cdp, "document.querySelector('form').requestSubmit()")
        deadline = time.time() + 20
        while time.time() < deadline:
            p = h.js(cdp, "window.location.pathname") or ""
            if p not in ("/auth/mfa-challenge", "/login"):
                return True
            time.sleep(0.5)
        time.sleep(2)
    return False


def login_mfa(cdp):
    h.navigate(cdp, f"{APP_URL}/login")
    h.wait_for(cdp, "document.querySelector('#email') !== null", timeout=20)
    assert set_field(cdp, "#email", h.EMAIL), "email field not found"
    assert set_field(cdp, "#password", h.PASSWORD), "password field not found"
    h.js(cdp, "document.querySelector('form').requestSubmit()")
    deadline = time.time() + 90
    while time.time() < deadline:
        p = h.js(cdp, "window.location.pathname") or ""
        if p == "/dashboard":
            return True
        if p == "/auth/mfa-challenge" and solve_challenge(cdp, mfa_secret()):
            h.wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=30)
            return True
        time.sleep(0.5)
    return False


def main():
    # Acting admin identity + company come from the authenticated session
    # (profiles.company_id — the verified source of truth for auth.uid()),
    # never hard-coded; fixture discovery is scoped to it (Batch 51).
    admin_id, admin_token = auth_admin()
    prof = authed_rest(
        f"/rest/v1/profiles?select=company_id&id=eq.{admin_id}", admin_token
    )
    admin_company_id = prof[0]["company_id"] if prof else None
    assert admin_company_id, (
        f"acting admin {admin_id} has no profiles.company_id; cannot scope fixture discovery"
    )
    print(f"fixture scope: acting admin company {admin_company_id}", flush=True)

    fixtures = fetch_fixtures(admin_id, admin_company_id)
    customers = fixtures["customers"]
    skipped_foreign = fixtures["skipped_foreign"]

    active_any = [c for c in customers if c["active_numbers"]]
    multi = [c for c in customers if len(c["bmr_numbers"]) > 1]
    completed_only = [c for c in customers if c["bmr_numbers"] and not c["active_numbers"]]

    record("fixtures: >=1 customer with an ACTIVE BMR", len(active_any) > 0,
           "; ".join(f"{c['full_name']}->{c['active_numbers']}" for c in active_any[:3]) or "none")
    record("fixtures: >=1 customer with multiple BMRs (mixed statuses)", len(multi) > 0,
           "; ".join(f"{c['full_name']}->{c['bmr_numbers']}" for c in multi[:3]) or "none")
    record("fixtures: >=1 customer with only COMPLETED (ineligible) BMRs", len(completed_only) > 0,
           "; ".join(f"{c['full_name']}->{c['bmr_numbers']}" for c in completed_only[:3]) or "none")

    # Loud stop: no operator-visible probe fixture -> FAIL, never fall back to
    # a foreign/invisible fixture and never manufacture one.
    assert active_any, (
        "STOP: no operator-visible fixture — no customer with an ACTIVE BMR is visible"
        f" to the acting admin (company {admin_company_id}) under the migration-00068"
        " visibility rule; refusing to select a cross-company fixture"
    )

    # Pick a stable probe BMR: an ACTIVE BMR owned by the first VISIBLE customer.
    probe = active_any[0]
    probe_num = probe["active_numbers"][0]
    probe_id = probe["bmr_ids"][probe_num]

    verify_fixture_scope(
        probe, probe_num, probe_id, admin_id, admin_company_id, admin_token,
        skipped_foreign,
    )
    print(f"selected fixture: '{probe['full_name']}' BMR {probe_num}", flush=True)

    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        assert login_mfa(cdp), "MFA-aware login failed"

        # ---- 0. Picker UI ---------------------------------------------------
        h.navigate(cdp, f"{APP_URL}/financial/settlements/new")
        h.wait_for(cdp, "document.body.innerText.includes('Early Settlement')", timeout=20)
        ph = h.js(cdp, f"({PICKER_INPUT}) ? ({PICKER_INPUT}).placeholder : ''")
        record("0: picker placeholder advertises BMR number OR customer name",
               "BMR number or customer name" in ph, ph)
        hint = h.js(cdp, "document.body.innerText.includes('Search by BMR number or customer name')")
        record("0: field hint explains both search modes", bool(hint), "")
        numeric_mode = h.js(cdp, f"({PICKER_INPUT}) && ({PICKER_INPUT}).getAttribute('inputmode') === 'numeric'")
        record("0: text input accepted (inputMode is no longer numeric)", not numeric_mode, "")

        # ---- A. Exact BMR number search --------------------------------------
        search_for(cdp, str(probe_num))
        nums = row_numbers(cdp)
        rows = picker_rows(cdp)
        rec = next((r for r in rows if re.match(rf"BMR {probe_num}\b", r.strip())), "")
        record(f"A: exact BMR number '{probe_num}' finds only BMR {probe_num}",
               nums == [probe_num], f"got={nums}")
        record("A: row shows BMR number, customer, status, remaining",
               (probe["full_name"] in rec and "Remaining" in rec and "Active" in rec),
               rec.replace("\n", " | ")[:180])
        search_for(cdp, f"BMR {probe_num}")
        record(f"A: prefixed search 'BMR {probe_num}' also works",
               row_numbers(cdp) == [probe_num], f"got={row_numbers(cdp)}")

        # ---- C. Exact customer name -------------------------------------------
        search_for(cdp, probe["full_name"])
        nums = row_numbers(cdp)
        record(f"C: exact name returns ALL ACTIVE BMRs of '{probe['full_name']}'",
               set(nums) == set(probe["active_numbers"]),
               f"got={nums} want={probe['active_numbers']}")

        # ---- D. Partial customer name -----------------------------------------
        token = next((w for w in re.split(r"\s+", probe["full_name"]) if len(w) >= 3), probe["full_name"])
        search_for(cdp, token)
        nums = row_numbers(cdp)
        record(f"D: partial name '{token}' returns the same ACTIVE BMRs",
               set(nums) == set(probe["active_numbers"]),
               f"got={nums} want={probe['active_numbers']}")

        # ---- E. Customer with multiple BMRs -> only eligible ACTIVE ones appear -
        # Batch 53: the picker searches at NAME level (name -> ALL visible
        # matching customers -> their eligible ACTIVE BMRs), so the expectation
        # is the union of ACTIVE BMR numbers across every fixture customer
        # sharing the searched name — the same duplicate-name pattern as
        # ids_for_name() in tests/refund-picker-search-verify.py. Derived from
        # fixture data only; COMPLETED BMRs stay excluded via active_numbers.
        e_checked = 0
        for c in multi[:3]:
            if not c["active_numbers"]:
                continue
            search_name = c["full_name"]
            matches = [m for m in customers if m["full_name"] == search_name]
            expected = sorted({n for m in matches for n in m["active_numbers"]})
            search_for(cdp, search_name)
            nums = row_numbers(cdp)
            e_checked += 1
            who = ", ".join(f"{m['id']}:{m['active_numbers']}" for m in matches)
            record(f"E: '{search_name}' (owns BMRs {c['bmr_numbers']}) -> only eligible ACTIVE BMRs",
                   set(nums) == set(expected),
                   f"name={search_name!r} customers=[{who}] want_union={expected} got={nums}")
        record("E: multi-BMR customer coverage (>=1 checked)", e_checked >= 1, f"checked {e_checked} customer(s)")

        # ---- I. Only ACTIVE rows are offered (eligibility) ----------------------
        ineligible_visible = h.js(
            cdp,
            "Array.from(document.querySelectorAll('main ul li')).some(li => (li.innerText||'').includes('Completed'))",
        )
        record("I: no COMPLETED BMR rows offered in results", not ineligible_visible, "")

        # ---- F. Customer with only COMPLETED BMRs -> no eligible result ----------
        for c in completed_only[:2]:
            search_for(cdp, c["full_name"])
            rows = picker_rows(cdp)
            nores = h.js(cdp, NO_RESULTS)
            record(f"F: COMPLETED-only customer '{c['full_name']}' -> no eligible result",
                   len(rows) == 0 and nores,
                   f"rows={len(rows)} nores={nores}")
        if not completed_only:
            record("F: skipped (no COMPLETED-only customer fixture)", True, "fixture absent")

        # ---- G. Nonexistent search -> clean empty state --------------------------
        search_for(cdp, "Zxqj NoName 42424271")
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        record("G: nonexistent name -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")
        search_for(cdp, "99123")
        rows = picker_rows(cdp)
        nores = h.js(cdp, NO_RESULTS)
        record("G: nonexistent BMR number -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")

        # ---- B/H. Valid search + selection -> existing settlement flow -----------
        search_for(cdp, str(probe_num))
        clicked = h.js(
            cdp,
            f"""
            (() => {{
              const li = [...document.querySelectorAll('main ul li')].find(x => (x.innerText || '').match(/BMR {probe_num}\\b/));
              if (!li) return false;
              const b = li.querySelector('button');
              if (!b || b.disabled) return false;
              b.click();
              return true;
            }})()
            """,
        )
        record("B: result row clickable", clicked, "")
        h.wait_for(cdp,
                   "window.location.pathname === '/financial/settlements/new' && window.location.search.includes('bmr=')",
                   timeout=20)
        h.wait_for(cdp, "document.body.innerText.toLowerCase().includes('total due')", timeout=25)
        time.sleep(0.5)
        url = h.js(cdp, "window.location.href")
        body = h.js(cdp, "document.body.innerText").replace("\u00a0", " ")
        record("H: navigates to ?bmr=<selected BMR id>", probe_id in url, url.split("?")[-1][:80])
        record("H: settlement form shows selected BMR + customer",
               f"BMR {probe_num}" in body and probe["full_name"] in body, "")
        lbody = body.lower()
        record("H: breakdown + settlement form rendered",
               "booking money" in lbody and "installments" in lbody and "dev charges" in lbody
               and "total due" in lbody and "payment date" in lbody, "")

        # ---- J. Console errors ---------------------------------------------------
        cdp.listen()
        record("J: no console errors during the flow",
               len(cdp.console_errors) == 0, "; ".join(cdp.console_errors[:3]))

    finally:
        if cdp:
            cdp.close()
        chrome.terminate()

    passed = sum(1 for _, ok, _ in results if ok)
    print(f"\n{passed}/{len(results)} checks passed", flush=True)
    sys.exit(0 if passed == len(results) else 1)


if __name__ == "__main__":
    main()
