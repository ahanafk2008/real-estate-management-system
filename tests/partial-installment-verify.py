"""
Live browser verification for PARTIAL installment payments (defect D-2).

The confirmed business rule (docs/BUSINESS_RULES.md, "Installments") is that a
payment may be distributed across installments including partial amounts, so an
installment can be funded by one payment and completed by a later one. Two
obsolete schema artefacts still rejected that lifecycle and were dropped by
migration:

  * 00077 dropped the all-or-nothing CHECK on installments
    (paid_amount = 0 OR paid_amount = amount) and replaced it with the minimum
    correct invariant paid_amount <= amount;
  * 00078 dropped the partial unique index uq_active_installment_alloc (one
    ACTIVE allocation per installment) that made the follow-up payment collide
    with the earlier partial allocation.

This probe drives the shipped UI in a real (headless) Chrome via CDP against the
local dev server and confirms every step through PostgREST with the service role:

  A. PARTIAL   — ৳1,000 recorded through the Record Payment wizard against one
                 installment, allocated MANUALLY (not auto-distributed):
                   1. the allocation step accepts an amount below "Available"
                   2. the payment redirects to its detail page
                   3. DB: exactly one ACTIVE allocation of ৳1,000; the
                      installment cache holds paid_amount = 1,000 with the exact
                      outstanding remainder
                   4. v_installments_with_payment_state keeps it UNPAID
                   5. v_bmr_ledger counts the partial as paid money
                   6. the BMR Installments tab shows Paid ৳1,000 / Remaining /
                      "Unpaid"
  B. COMPLETION — the remainder recorded by a second payment allocated to the
                 SAME installment:
                   7. DB: paid_amount = amount with TWO ACTIVE allocations on
                      that installment (the shape 00078 unblocked)
                   8. the view reports PAID with outstanding ৳0 and the BMR
                      Installments tab shows the full paid amount and "Paid"
  C. GUARD     — a fully funded installment is never offered as an allocation
                 target (the wizard filters out targets with no remaining
                 balance).

Console errors are collected throughout.

Modelled on tests/receipt-record-verify.py.
"""
import importlib.util
import json
import os
import re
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
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]

APP_URL = h.APP_URL
results = []


def record(name, ok, detail=""):
    print(f"  {'PASS' if ok else 'FAIL'} {name}" + (f": {detail}" if detail else ""), flush=True)
    results.append((name, ok, detail))


def rest(path):
    url = SUPA + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": f"Bearer {SVC_KEY}"})
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            return json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        print(f"REST {e.code} for {path}: {e.read().decode('utf-8', 'replace')[:400]}")
        raise


def num(value):
    """PostgREST returns numeric columns as JSON numbers; normalise to float."""
    try:
        return round(float(value), 2)
    except (TypeError, ValueError):
        return None

def click_button(cdp, scope_js, text, partial=False):
    pred = "t.startsWith(" + json.dumps(text) + ")" if partial else "t === " + json.dumps(text)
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


MAIN = "document.querySelector('main')"
# The AppShell mounts an always-present mobile drawer with role="dialog"
# (aria-label="Navigation") BEFORE the page content, so the wizard sheet is
# located by its own content instead of querySelector('[role="dialog"]').
RECORD_SHEET = (
    "(() => { const ds = Array.from(document.querySelectorAll('[role=\\\"dialog\\\"]')); "
    "return ds.find(d => (d.innerText || '').includes('Payment information')) || null; })()"
)
# The allocation step is identified by its per-target checkboxes: the stepper
# renders every step NAME at all times, so step names cannot be step markers.
ALLOC_CHECKBOX = f"({RECORD_SHEET}).querySelector('input[aria-label^=\\\"Allocate to \\\"]')"


def sheet_finder(selector):
    """A JS expression locating one control inside the Record Payment sheet."""
    return f"(() => {{ const sheet = {RECORD_SHEET}; return sheet ? sheet.querySelector({json.dumps(selector)}) : null; }})()"


def sheet_set(cdp, selector, value):
    return set_value(cdp, sheet_finder(selector), value)

def open_record_wizard(cdp, bmr_id):
    """Open the Record Payment sheet from the BMR's Payments tab (step 1)."""
    h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=payments")
    h.wait_for(cdp, "document.body.innerText.includes('Record Payment')", timeout=60)
    cdp.listen()
    assert click_button(cdp, MAIN, "Record Payment"), "Record Payment button unavailable"
    h.wait_for(cdp, f"({RECORD_SHEET}) !== null", timeout=30)
    h.wait_for(cdp, f"({RECORD_SHEET}).querySelector('input[type=number]') !== null", timeout=30)
    time.sleep(0.4)


def advance_to_allocation(cdp, amount):
    """Step 1 (amount + Cash) -> step 2 (method details) -> step 3 (allocation)."""
    assert sheet_set(cdp, "input[type=number]", amount), "amount input missing"
    time.sleep(0.4)
    assert click_button(cdp, RECORD_SHEET, "Continue"), "step 1 Continue unavailable"
    # Step 2 renders only the method details; for CASH that is this sentence.
    h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('No additional details required for Cash')", timeout=25)
    time.sleep(0.4)
    assert click_button(cdp, RECORD_SHEET, "Continue"), "step 2 Continue unavailable"
    h.wait_for(cdp, ALLOC_CHECKBOX + " !== null", timeout=25)
    time.sleep(0.4)


def allocate_manual(cdp, installment_no, amount):
    """Tick the installment's row and type a manual (possibly partial) amount."""
    selector = f'input[aria-label="Allocate to Installment {installment_no}"]'
    state = h.js(
        cdp,
        f"""
        (() => {{
          const sheet = {RECORD_SHEET};
          if (!sheet) return 'no-sheet';
          const cb = sheet.querySelector({json.dumps(selector)});
          if (!cb) return 'no-row';
          if (!cb.checked) cb.click();
          return 'ok';
        }})()
        """,
    )
    assert state == "ok", f"allocation row for installment {installment_no}: {state}"
    amount_selector = f'input[aria-label="Amount for Installment {installment_no}"]'
    h.wait_for(cdp, f"({RECORD_SHEET}).querySelector({json.dumps(amount_selector)}) !== null", timeout=20)
    assert sheet_set(cdp, amount_selector, amount), "per-installment amount input missing"
    time.sleep(0.5)
    return h.js(cdp, f"({RECORD_SHEET}).innerText")


def submit_wizard(cdp):
    """Step 4 -> Record Payment; returns the payment id from the detail URL."""
    time.sleep(0.4)
    assert click_button(cdp, RECORD_SHEET, "Record Payment"), "final Record Payment button unavailable"
    h.wait_for(cdp, "window.location.pathname.startsWith('/financial/payments/')", timeout=60)
    time.sleep(1.0)
    cdp.listen()
    return h.js(cdp, "window.location.pathname.split('/').filter(Boolean).pop()")

def taka(amount):
    """Mirror utils/format.ts formatTaka (Intl.NumberFormat 'en-IN')."""
    amount = round(float(amount), 2)
    whole = int(amount)
    digits = str(whole)
    if len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        head = re.sub(r"(\d)(?=(\d\d)+$)", r"\1,", head)
        digits = head + "," + tail
    text = "৳" + digits
    frac = round(amount - whole, 2)
    if frac:
        text += ("%.2f" % frac)[1:].rstrip("0")
    return text


def installment_row(cdp, bmr_id, installment_no):
    """Amount/Paid/Remaining/Status cells of one row on the BMR Installments tab."""
    h.navigate(cdp, f"{APP_URL}/bmrs/{bmr_id}?tab=installments")
    h.wait_for(cdp, "document.body.innerText.includes('Installment Schedule')", timeout=60)
    time.sleep(0.6)
    cdp.listen()
    return h.js(
        cdp,
        f"""
        (() => {{
          const row = [...document.querySelectorAll('table tbody tr')].find(
            (r) => ((r.querySelector('td') || {{}}).innerText || '').trim() === {json.dumps(str(installment_no))}
          );
          return row
            ? [...row.querySelectorAll('td')].map((td) => (td.innerText || '').replace(/\\s+/g, ' ').trim())
            : null;
        }})()
        """,
    )


def pick_fixture():
    """First ACTIVE installment that is untouched and large enough to split.

    `paid_amount = 0` keeps the partial-before / completed-after story exact and
    makes the probe repeatable: each run consumes the earliest such installment
    and the next run picks the following one.
    """
    ledgers = rest(
        "/rest/v1/v_bmr_ledger?select=bmr_id,bmr_number,remaining"
        "&bmr_status=eq.ACTIVE&remaining=gt.4000&order=bmr_number.asc"
    )
    for L in ledgers:
        insts = rest(
            f"/rest/v1/installments?select=id,installment_no,amount,paid_amount,status"
            f"&bmr_id=eq.{L['bmr_id']}&status=eq.ACTIVE&order=installment_no.asc"
        )
        for i in insts:
            if num(i["paid_amount"]) == 0 and (num(i["amount"]) or 0) >= 2000:
                return L, i
    return None, None

def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable")
        cdp.send("Page.enable")
        cdp.send("Log.enable")
        h.login(cdp)
        cdp.listen()
        record("console: clean at login", not cdp.console_errors, "; ".join(cdp.console_errors[:2]))

        PARTIAL = 1000.00
        ledger, inst = pick_fixture()
        assert inst, "no ACTIVE BMR with an untouched ACTIVE installment of at least 2000"
        bmr_id = ledger["bmr_id"]
        inst_id = inst["id"]
        inst_no = inst["installment_no"]
        amount = num(inst["amount"])
        remainder = round(amount - PARTIAL, 2)
        print(f"using BMR {ledger['bmr_number']} ({bmr_id}) installment #{inst_no} amount={amount}", flush=True)
        before = rest(f"/rest/v1/v_bmr_ledger?select=total_paid,remaining&bmr_id=eq.{bmr_id}")[0]
        paid_before, remaining_before = num(before["total_paid"]), num(before["remaining"])

        # ================= A. PARTIAL payment (manual allocation) ============
        open_record_wizard(cdp, bmr_id)
        advance_to_allocation(cdp, f"{PARTIAL:.2f}")
        alloc_text = allocate_manual(cdp, inst_no, f"{PARTIAL:.2f}")
        record(
            "A: allocation step accepts a partial amount (no 'Exceeds available')",
            "Exceeds available" not in (alloc_text or "") and taka(PARTIAL) in (alloc_text or ""),
            " ".join((alloc_text or "").split())[:150],
        )
        assert click_button(cdp, RECORD_SHEET, "Continue"), "step 3 Continue unavailable"
        h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Total allocated')", timeout=25)
        review = " ".join((h.js(cdp, f"({RECORD_SHEET}).innerText") or "").split())
        record(
            "A: review lists the single partial allocation",
            f"Installment {inst_no}" in review and taka(PARTIAL) in review,
            review[:150],
        )
        payment_id = submit_wizard(cdp)
        record("A: redirect to payment detail", bool(re.fullmatch(r"[0-9a-f-]{36}", payment_id or "")), str(payment_id))
        detail = h.js(cdp, "document.body.innerText") or ""
        record(
            "A: payment detail renders the partial allocation",
            "Allocation breakdown" in detail and f"Installment {inst_no}" in detail and taka(PARTIAL) in detail,
            "",
        )

        pay = rest(f"/rest/v1/payments?select=amount,status&id=eq.{payment_id}")[0]
        record("A: DB stores the partial payment ACTIVE", pay["status"] == "ACTIVE" and num(pay["amount"]) == PARTIAL, str(pay))
        allocs = rest(f"/rest/v1/payment_allocations?select=amount,status,allocation_type&installment_id=eq.{inst_id}&status=eq.ACTIVE")
        record(
            "A: exactly one ACTIVE allocation of the partial amount",
            len(allocs) == 1 and num(allocs[0]["amount"]) == PARTIAL and allocs[0]["allocation_type"] == "INSTALLMENT",
            str(allocs),
        )
        row = rest(f"/rest/v1/installments?select=amount,paid_amount,status&id=eq.{inst_id}")[0]
        record(
            "A: installment cache holds exactly the partial payment",
            num(row["amount"]) == amount and num(row["paid_amount"]) == PARTIAL and row["status"] == "ACTIVE",
            str(row),
        )
        view = rest(f"/rest/v1/v_installments_with_payment_state?select=paid_amount,outstanding,payment_state&id=eq.{inst_id}")[0]
        record(
            "A: view keeps the partially funded installment UNPAID with the exact remainder",
            num(view["paid_amount"]) == PARTIAL and num(view["outstanding"]) == remainder and view["payment_state"] == "UNPAID",
            str(view),
        )
        after = rest(f"/rest/v1/v_bmr_ledger?select=total_paid,remaining&bmr_id=eq.{bmr_id}")[0]
        record(
            "A: ledger counts the partial as paid money",
            num(after["total_paid"]) == round(paid_before + PARTIAL, 2)
            and num(after["remaining"]) == round(remaining_before - PARTIAL, 2),
            f"paid {paid_before}->{num(after['total_paid'])} remaining {remaining_before}->{num(after['remaining'])}",
        )
        cells = installment_row(cdp, bmr_id, inst_no)
        record(
            "A: Installments tab shows Paid / Remaining / Unpaid for the partial",
            bool(cells) and cells[2] == taka(PARTIAL) and cells[3] == taka(remainder) and cells[4] == "Unpaid",
            str(cells),
        )

        # ================= B. COMPLETION payment (same installment) ==========
        open_record_wizard(cdp, bmr_id)
        advance_to_allocation(cdp, f"{remainder:.2f}")
        alloc_text2 = allocate_manual(cdp, inst_no, f"{remainder:.2f}")
        record(
            "B: the remaining balance of the same installment is allocatable",
            "Exceeds available" not in (alloc_text2 or "") and taka(remainder) in (alloc_text2 or ""),
            " ".join((alloc_text2 or "").split())[:150],
        )
        assert click_button(cdp, RECORD_SHEET, "Continue"), "step 3 Continue unavailable (completion)"
        h.wait_for(cdp, f"({RECORD_SHEET}).innerText.includes('Total allocated')", timeout=25)
        payment2 = submit_wizard(cdp)
        record("B: redirect to payment detail (completion)", bool(re.fullmatch(r"[0-9a-f-]{36}", payment2 or "")), str(payment2))
        allocs2 = rest(f"/rest/v1/payment_allocations?select=amount,status&installment_id=eq.{inst_id}&status=eq.ACTIVE")
        record(
            "B: the same installment now holds TWO ACTIVE allocations (00078 unblocked the follow-up)",
            len(allocs2) == 2 and round(sum(num(a["amount"]) for a in allocs2), 2) == amount,
            str(allocs2),
        )
        row2 = rest(f"/rest/v1/installments?select=amount,paid_amount,status&id=eq.{inst_id}")[0]
        record(
            "B: installment cache is fully funded",
            num(row2["amount"]) == amount and num(row2["paid_amount"]) == amount,
            str(row2),
        )
        view2 = rest(f"/rest/v1/v_installments_with_payment_state?select=paid_amount,outstanding,payment_state&id=eq.{inst_id}")[0]
        record(
            "B: view reports PAID with ৳0 outstanding",
            view2["payment_state"] == "PAID" and num(view2["outstanding"]) == 0.0 and num(view2["paid_amount"]) == amount,
            str(view2),
        )
        after2 = rest(f"/rest/v1/v_bmr_ledger?select=total_paid,remaining&bmr_id=eq.{bmr_id}")[0]
        record(
            "B: ledger reflects both payments",
            num(after2["total_paid"]) == round(paid_before + amount, 2)
            and num(after2["remaining"]) == round(remaining_before - amount, 2),
            f"paid {num(after2['total_paid'])} remaining {num(after2['remaining'])}",
        )
        cells2 = installment_row(cdp, bmr_id, inst_no)
        record(
            "B: Installments tab shows the full amount paid / ৳0 remaining / Paid",
            bool(cells2) and cells2[2] == taka(amount) and cells2[3] == taka(0) and cells2[4] == "Paid",
            str(cells2),
        )

        # ================= C. GUARD: no target without a remaining balance ====
        open_record_wizard(cdp, bmr_id)
        advance_to_allocation(cdp, "100.00")
        offered = h.js(cdp, f"({RECORD_SHEET}).querySelector('input[aria-label=\"Allocate to Installment {inst_no}\"]') !== null")
        targets = h.js(cdp, f"({RECORD_SHEET}).querySelectorAll('input[aria-label^=\"Allocate to \"]').length")
        record(
            "C: the completed installment is not offered as an allocation target",
            offered is False,
            f"offered={offered}",
        )
        record(
            "C: the allocation list still offers the other unpaid targets",
            isinstance(targets, int) and targets > 0,
            f"targets={targets}",
        )

        cdp.listen()
        record("console: no errors during the workflow", not cdp.console_errors, "; ".join(cdp.console_errors[:3]))

        failed = [r for r in results if not r[1]]
        print(f"\n{len(results) - len(failed)}/{len(results)} checks passed", flush=True)
        if failed:
            for name, _, detail in failed:
                print(f"FAILED: {name}: {detail}")
            sys.exit(1)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()


if __name__ == "__main__":
    main()
