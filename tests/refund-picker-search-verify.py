"""
Live browser verification for the Refund payment picker on /financial/refunds/new.

The "Select payment" picker must support ONE search box that finds payments by
BMR number, receipt/payment identifier, or customer name (exact and partial),
aggregating payments across ALL of a customer's BMRs, while still applying the
existing refund eligibility rules (ACTIVE payment on an ACTIVE BMR) and RLS.
Results are the picker's FIRST page (the picker requests pageSize: 8 and shows
no pager) in the documented searchPayments sort order — payment_date DESC,
id ASC — so expectations beyond 8 rows must be windowed accordingly:

  A. BMR-number search        -> "213" returns that BMR's ACTIVE payments
                                 (DEMO-RCP-0001..0006); "100" returns its
                                 receipt-less payments ("Payment" fallback)
  B. Receipt-number search    -> "DEMO-RCP-0001" returns that payment
  C. Exact customer name      -> "Tanvir Ahmed" returns payments from every
                                 visible eligible BMR of matching customer(s)
  D. Partial customer name    -> "Tanvir" returns the same payments
  E. Multiple BMRs one name   -> "Rezaul Karim": BMR 213 payments returned while
                                 COMPLETED BMR 217's payments stay excluded;
                                 "Asif" surfaces only the ACTIVE BMR's rows
  F. No-match                 -> clean "No matching payment." state
  G. Selection                -> clicking a row opens the existing refund wizard
  H. Eligibility + RLS        -> completed-BMR and ANOTHER USER's payments never
                                 surface; fixtures are computed under the staff
                                 session itself (service role is used ONLY to
                                 discover a cross-owner receipt string)

Drives a real (headless) Chrome via CDP against the local dev server, reusing
the helper harness from tests/settlement-runtime-verify.py. No React state is
manipulated; every assertion goes through the real UI.

Run from the repo root while `next dev` and Supabase are up:
    python tests/refund-picker-search-verify.py
"""
import base64
import hashlib
import hmac
import importlib.util
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(__file__), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
ANON_KEY = ENV["NEXT_PUBLIC_SUPABASE_ANON_KEY"]
# API host port from supabase/config.toml [api] (the CLI default 54321 is
# WinNAT-reserved on this machine); derived from the same .env.local entry the
# Next.js app uses instead of hard-coding a port.
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")

APP_URL = h.APP_URL
results = []


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


def staff_token():
    """Password login as the demo staff/admin user -> JWT with that user's RLS scope.

    Fixtures MUST be computed under this token (NOT the service role): the
    service role bypasses RLS and can see BMRs/payments the operator's session
    can never surface (e.g. demo BMRs 231/232 owned by a different user), which
    would make the expected values unrepresentative of real app behavior.
    """
    req = urllib.request.Request(
        SUPA + "/auth/v1/token?grant_type=password",
        data=json.dumps({"email": h.EMAIL, "password": h.PASSWORD}).encode(),
        headers={"apikey": ANON_KEY, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))["access_token"]


STAFF_JWT = None


def rest(path):
    """REST read **as the staff user** (session-scoped, RLS enforced)."""
    url = SUPA + "/rest/v1" + path
    req = urllib.request.Request(url, headers={"apikey": ANON_KEY, "Authorization": "Bearer " + STAFF_JWT})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def eligible(pay, bmr_map):
    """Mirror the server refund guard: ACTIVE payment on an ACTIVE BMR."""
    b = bmr_map.get(pay["bmr_id"])
    return pay["status"] == "ACTIVE" and b is not None and b["status"] == "ACTIVE"


def fetch_fixtures():
    """Expected values computed from the DB **as the staff user** (RLS enforced),
    so the picker's expected results mirror what the operator can actually see."""
    payments = rest("/payments?select=id,bmr_id,receipt_number,amount,status,payment_date")
    bmrs = rest("/bmr_accounts?select=id,bmr_number,status,customer_id")
    customers = rest("/customers?select=id,full_name")
    bmr_map = {b["id"]: b for b in bmrs}
    bmr_by_customer = {}
    for b in bmrs:
        bmr_by_customer.setdefault(b["customer_id"], []).append(b)

    def ids_for_name(full_name):
        cids = [c["id"] for c in customers if c["full_name"] == full_name]
        return [b["id"] for cid in cids for b in bmr_by_customer.get(cid, [])]

    def elig_receipts(bmr_ids):
        return sorted({p["receipt_number"] for p in payments
                       if p["bmr_id"] in bmr_ids and p.get("receipt_number") and eligible(p, bmr_map)})

    def pdate(s):
        if not s:
            return datetime.min.replace(tzinfo=timezone.utc)
        try:
            d = datetime.fromisoformat(s.replace("Z", "+00:00"))
        except ValueError:
            return datetime.min.replace(tzinfo=timezone.utc)
        return d if d.tzinfo else d.replace(tzinfo=timezone.utc)

    def elig_payments(bmr_ids):
        return [p for p in payments if p["bmr_id"] in bmr_ids and eligible(p, bmr_map)]

    def ordered_window(bmr_ids, limit=8):
        """First `limit` eligible payments in the picker's documented sort:
        payment_date DESC, id ASC (searchPayments in payment.repository.ts).
        Titles mirror the picker row title (receipt number or "Payment")."""
        rows = sorted(elig_payments(bmr_ids), key=lambda p: p["id"])
        rows.sort(key=lambda p: pdate(p.get("payment_date")), reverse=True)
        return [p["receipt_number"] or "Payment" for p in rows[:limit]]

    cases = {}
    # A: first ACTIVE BMR whose eligible payments carry receipt numbers, plus a
    # receipt-less BMR (row title falls back to "Payment").
    for b in bmrs:
        if b["status"] != "ACTIVE":
            continue
        pays = [p for p in payments if p["bmr_id"] == b["id"] and eligible(p, bmr_map)]
        if pays and all(p.get("receipt_number") for p in pays):
            cases["bmr_number"] = b["bmr_number"]
            cases["bmr_receipts"] = elig_receipts([b["id"]])
            break
    for b in bmrs:
        if b["status"] != "ACTIVE":
            continue
        pays = [p for p in payments if p["bmr_id"] == b["id"] and eligible(p, bmr_map)]
        if pays and all(not p.get("receipt_number") for p in pays):
            cases["bmr_noreceipt_number"] = b["bmr_number"]
            cases["bmr_noreceipt_count"] = len(pays)
            break
    # B: a receipt number known to be eligible **and visible to this operator**.
    for p in payments:
        if p.get("receipt_number") and eligible(p, bmr_map):
            cases["receipt"] = p["receipt_number"]
            cases["receipt_bmr"] = bmr_map[p["bmr_id"]]["bmr_number"]
            break
    # C/D: Tanvir Ahmed owns several visible BMRs (e.g. 219 + 232); all of
    # their eligible payments surface, ordered by payment_date DESC.
    tanvir_ids = ids_for_name("Tanvir Ahmed")
    cases["tanvir_receipts"] = elig_receipts(tanvir_ids)
    cases["tanvir_ordered"] = ordered_window(tanvir_ids)
    # E: Rezaul Karim: BMR 213 (ACTIVE) + BMR 217 (COMPLETED) under one visible
    # customer record — multi-BMR aggregation with the eligibility rule applied.
    rezaul_ids = ids_for_name("Rezaul Karim")
    cases["rezaul_eligible"] = elig_receipts(rezaul_ids)
    cases["rezaul_total"] = len(elig_payments(rezaul_ids))
    cases["rezaul_ordered"] = ordered_window(rezaul_ids)
    cases["rezaul_excluded"] = sorted({
        p["receipt_number"] for p in payments
        if p.get("receipt_number") and p["status"] == "ACTIVE"
        and bmr_map.get(p["bmr_id"], {}).get("status") == "COMPLETED"
        and p["bmr_id"] in ids_for_name("Rezaul Karim")
    })
    # E (extra): Asif Rahman owns several BMRs, only one ACTIVE — searching a
    # partial name must surface exactly the ACTIVE BMR's payment rows within
    # the picker's first page (pageSize 8).
    asif_bmr_ids = ids_for_name("Asif Rahman (fake)")
    cases["asif_rows"] = len([p for p in payments if p["bmr_id"] in asif_bmr_ids and eligible(p, bmr_map)])
    cases["asif_ordered"] = ordered_window(asif_bmr_ids)
    cases["asif_bmr_numbers"] = {b["bmr_number"] for b in bmrs
                                 if b["id"] in asif_bmr_ids and b["status"] == "ACTIVE"}
    # H (RLS): a receipt number that exists in the DB but belongs to ANOTHER
    # user's BMR — must never surface through this operator's session.
    svc_key = ENV["SUPABASE_SERVICE_ROLE_KEY"]
    svc_req = urllib.request.Request(
        SUPA + "/rest/v1/payments?select=receipt_number,bmr_id&receipt_number=not.is.null&order=receipt_number",
        headers={"apikey": svc_key, "Authorization": "Bearer " + svc_key})
    svc_payments = json.loads(urllib.request.urlopen(svc_req, timeout=20).read().decode("utf-8"))
    invisible = [p["receipt_number"] for p in svc_payments if p["receipt_number"] not in
                 {q["receipt_number"] for q in payments if q.get("receipt_number")}]
    cases["cross_owner_receipt"] = invisible[0] if invisible else None
    # H (eligibility): a customer whose only BMR is COMPLETED.
    cases["completed_customer"] = "Tasnim Akter"
    return cases, bmr_map
def picker_rows(cdp):
    """innerText of every selectable payment row in the picker."""
    return h.js(cdp, """
        (() => {
            const ul = Array.from(document.querySelectorAll('ul')).find(u => u.querySelector('button[type="button"]'));
            return ul ? Array.from(ul.querySelectorAll('li')).map(li => li.innerText) : [];
        })()
    """) or []


def wizard_ready(cdp):
    """The refund wizard's allocation step is rendered (same signal the other
    refund E2E tests use: at least one target-allocation checkbox in main)."""
    return bool(h.js(cdp, "document.querySelectorAll('main input[type=checkbox]').length >= 1"))



def run_picker_search(cdp, query):
    h.navigate(cdp, f"{APP_URL}/financial/refunds/new")
    time.sleep(1.0)
    h.wait_for(cdp, "document.querySelector('input[placeholder*=\"Receipt number\"]') !== null", timeout=15)
    h.js(cdp, f"""
        const inp = document.querySelector('input[placeholder*="Receipt number"]');
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter.call(inp, {json.dumps(query)});
        inp.dispatchEvent(new Event('input', {{ bubbles: true }}));
        inp.closest('form').requestSubmit();
    """)
    try:
        h.wait_for(cdp, "document.querySelector('ul') !== null || document.body.innerText.includes('No matching payment')", timeout=15)
    except Exception:
        pass
    time.sleep(1.0)
    cdp.listen()
    return picker_rows(cdp)


def receipts(rows):
    out = set()
    for r in rows:
        for line in r.splitlines():
            line = line.strip()
            if line == "Payment":
                continue  # fallback title for payments without a receipt number
            if line and not line.startswith("৳") and not line.startswith("BMR"):
                out.add(line)
    return out


def titles(rows):
    """First line of each picker row — its payment title (receipt or 'Payment'),
    preserving the rendered (payment_date DESC) order."""
    out = []
    for r in rows:
        lines = r.splitlines()
        out.append(lines[0].strip() if lines else "")
    return out


def row_bmr(row):
    """BMR number displayed on a picker row, or None."""
    for line in row.splitlines():
        m = re.match(r"BMR (\d+)", line.strip())
        if m:
            return int(m.group(1))
    return None

# ---------------------------------------------------------------------------
# MFA-aware login (the admin account is TOTP-enrolled). Mirrors the helper in
# tests/bmr-search-verify.py so the seeded admin can be used end-to-end.
# ---------------------------------------------------------------------------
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
    global STAFF_JWT
    STAFF_JWT = staff_token()
    fixtures, bmr_map = fetch_fixtures()
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        assert login_mfa(cdp), "MFA-aware login failed"

        # ---- A. BMR-number search ------------------------------------------
        rows = run_picker_search(cdp, str(fixtures["bmr_number"]))
        got = receipts(rows)
        record("A: BMR search returns that BMR's ACTIVE payments",
               got == set(fixtures["bmr_receipts"]),
               f"got={sorted(got)} want={sorted(fixtures['bmr_receipts'])}")
        record("A: rows show BMR number + customer",
               len(rows) > 0 and f"BMR {fixtures['bmr_number']}" in rows[0], repr(rows[:2]))
        # A2: receipt-less payments surface with the "Payment" fallback title.
        rows = run_picker_search(cdp, str(fixtures["bmr_noreceipt_number"]))
        record("A2: receipt-less BMR payments surface (fallback title)",
               len(rows) == fixtures["bmr_noreceipt_count"],
               f"rows={len(rows)} want={fixtures['bmr_noreceipt_count']}")

        # ---- B. Receipt-number search --------------------------------------
        rows = run_picker_search(cdp, fixtures["receipt"])
        got = receipts(rows)
        record("B: receipt search still returns the payment",
               fixtures["receipt"] in got, f"got={sorted(got)}")
        record("B: result shows its BMR",
               len(rows) > 0 and f"BMR {fixtures['receipt_bmr']}" in rows[0], repr(rows[:2]))

        # ---- C. Exact customer name ----------------------------------------
        rows = run_picker_search(cdp, "Tanvir Ahmed")
        got = receipts(rows)
        record("C: exact name returns payments from all visible eligible BMRs",
               got == set(fixtures["tanvir_receipts"]),
               f"got={sorted(got)} want={sorted(fixtures['tanvir_receipts'])}")
        # Ordering contract: searchPayments sorts payment_date DESC, id ASC, so
        # rows may lead with a different BMR (e.g. BMR 232's newer payment)
        # instead of grouping by BMR number.
        got_titles = titles(rows)
        both = (len(rows) > 1 and all("BMR " in r for r in rows)
                and got_titles == fixtures["tanvir_ordered"])
        record("C: results show their BMRs in payment_date DESC order",
               both, f"got={got_titles} want={fixtures['tanvir_ordered']} rows={rows[:3]}")

        # ---- D. Partial customer name --------------------------------------
        rows = run_picker_search(cdp, "Tanvir")
        got = receipts(rows)
        record("D: partial name 'Tanvir' returns the same payments",
               got == set(fixtures["tanvir_receipts"]), f"got={sorted(got)}")

        # ---- E. Multiple BMRs under one customer + eligibility --------------
        rows = run_picker_search(cdp, "Rezaul Karim")
        # Picker contract: ONE page (pageSize 8) in payment_date DESC order —
        # eligible payments beyond the first page are not rendered (the picker
        # has no pager), so the expectation is the first-page window, not the
        # full eligible set.
        got_titles = titles(rows)
        record("E: multi-BMR name returns eligible first page (payment_date DESC, pageSize 8)",
               got_titles == fixtures["rezaul_ordered"]
               and len(rows) == min(fixtures["rezaul_total"], 8),
               f"got={got_titles} want={fixtures['rezaul_ordered']} total={fixtures['rezaul_total']}")
        record("E: COMPLETED BMR 217 payments excluded",
               not (set(fixtures["rezaul_excluded"]) & receipts(rows)),
               f"excluded={sorted(fixtures['rezaul_excluded'])}")
        # E-extra: Asif Rahman owns BMRs 100/222/223/224 — only 100 is ACTIVE;
        # a partial-name search must surface exactly its payment rows within
        # the first page, and every rendered row must belong to an ACTIVE
        # BMR (so CANCELLED/COMPLETED rows can never crowd the window).
        rows = run_picker_search(cdp, "Asif")
        want = min(fixtures["asif_rows"], 8)
        shown = {row_bmr(r) for r in rows}
        record("E: partial name returns only ACTIVE-BMR rows (CANCELLED/COMPLETED excluded)",
               titles(rows) == fixtures["asif_ordered"]
               and len(rows) == want
               and shown and None not in shown
               and shown <= fixtures["asif_bmr_numbers"],
               f"rows={len(rows)} want={want} bmrs={sorted(n for n in shown if n is not None)} "
               f"active_bmrs={sorted(fixtures['asif_bmr_numbers'])}")
        # ---- F. No results --------------------------------------------------
        rows = run_picker_search(cdp, "Zxqj NoName 42424271")
        nores = h.js(cdp, "document.body.innerText.includes('No matching payment')")
        record("F: nonexistent name -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")
        rows = run_picker_search(cdp, "99123")
        nores = h.js(cdp, "document.body.innerText.includes('No matching payment')")
        record("F: nonexistent BMR/receipt -> clean no-results state",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")

        # ---- G. Selection enters the existing refund flow --------------------
        rows = run_picker_search(cdp, fixtures["receipt"])
        clicked = h.js(cdp, """
            (() => {
              const ul = Array.from(document.querySelectorAll('ul')).find(u => u.querySelector('button[type="button"]'));
              if (!ul) return false;
              const b = ul.querySelector('button[type="button"]');
              if (!b || b.disabled) return false;
              b.click();
              return true;
            })()
        """)
        record("G: result row clickable", clicked, "")
        h.wait_for(cdp,
                   "window.location.pathname === '/financial/refunds/new' && window.location.search.includes('payment=')",
                   timeout=20)
        # Poll for the wizard content — the SPA transition can occasionally
        # stall behind an empty shell in the automation session; a user refresh
        # (full reload of the exact URL the click produced) must then show it.
        deadline = time.time() + 10
        body = ""
        while time.time() < deadline:
            body = h.js(cdp, "document.body.innerText") or ""
            if "Issue Refund" in body and wizard_ready(cdp):
                break
            time.sleep(0.5)
        via = "spa-click"
        if "Issue Refund" not in body:
            # Retry the interaction from a fresh page load (the long automation
            # session can stall a transition; a fresh search+click renders —
            # verified by the standalone probe).
            rows = run_picker_search(cdp, fixtures["receipt"])
            clicked = h.js(cdp, """
                (() => {
                  const ul = Array.from(document.querySelectorAll('ul')).find(u => u.querySelector('button[type="button"]'));
                  if (!ul) return false;
                  const b = ul.querySelector('button[type="button"]');
                  if (!b || b.disabled) return false;
                  b.click();
                  return true;
                })()
            """)
            via = f"retry(clicked={clicked},rows={len(rows)})"
            deadline = time.time() + 15
            while time.time() < deadline:
                body = h.js(cdp, "document.body.innerText") or ""
                if "Issue Refund" in body and wizard_ready(cdp):
                    break
                time.sleep(0.5)
        main_head = h.js(cdp, "(document.querySelector('main')||{innerText:''}).innerText.slice(0,200).replace(/\\n/g,' | ')") or "NO MAIN"
        record("G: refund wizard renders after selection",
               "Issue Refund" in body and wizard_ready(cdp),
               f"via={via} :: main={main_head[:120]}")
        cdp.listen()

        # ---- H. Eligibility / security boundaries remain enforced -------------
        rows = run_picker_search(cdp, "Tasnim Akter")  # only BMR 243 = COMPLETED
        nores = h.js(cdp, "document.body.innerText.includes('No matching payment')")
        record("H: completed-BMR customer name yields no refundable payments",
               len(rows) == 0 and nores, f"rows={len(rows)} nores={nores}")
        if fixtures["cross_owner_receipt"]:
            rows = run_picker_search(cdp, fixtures["cross_owner_receipt"])
            nores = h.js(cdp, "document.body.innerText.includes('No matching payment')")
            record("H: another owner's receipt never surfaces (RLS)",
                   len(rows) == 0 and nores, f"receipt={fixtures['cross_owner_receipt']} rows={len(rows)} nores={nores}")
        cdp.listen()
        record("H: no console errors during the flow",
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