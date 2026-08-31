"""Runtime verification for the Edit Financials full-correction feature.

Drives the LOCAL Supabase stack (Kong REST gateway) as the signed-in admin —
the same session path the browser uses — against the existing dev BMRs
(BMR 100 and BMR 101). Every check reflects an observed API response; the
original figures are restored at the end of the run.

Proves, per category (Booking Money, Installments, Development Charges,
Registration Charges, Total):
  * Payable + Paid editable, save succeeds
  * values persist after reload (fresh ledger read)
  * the authoritative v_bmr_ledger reports the corrected figures
  * outstanding = payable - paid and component sums == totals
Business rules:
  * installment schedule resyncs to the corrected payable; PAID installment
    rows keep their original amounts (BMR 100 has 4 paid installments)
  * paid > payable rejected; negative rejected; empty reason rejected;
    no-change rejected
  * payments / payment_allocations counts and REG_CHARGE rows unchanged
  * audit_logs entry written (old values, new values, reason)
  * financial_adjustments row written with the signed deltas
"""
import io
import json
import sys

import requests

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

BASE = "http://127.0.0.1:54321"
ANON_KEY = (
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9."
    "CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0"
)
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"
BMR_101 = "21e316c5-fb06-45a0-a2bd-a7b106086e46"
BMR_100 = "1b7f409e-f2d9-47ef-a08b-481b4efd15d6"

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


def rest_get(token, table, params):
    r = requests.get(
        f"{BASE}/rest/v1/{table}",
        params=params,
        headers={"apikey": ANON_KEY, "Authorization": f"Bearer {token}"},
        timeout=30,
    )
    r.raise_for_status()
    return r.json()


def rpc(token, name, args):
    return requests.post(
        f"{BASE}/rest/v1/rpc/{name}",
        json=args,
        headers={
            "apikey": ANON_KEY,
            "Authorization": f"Bearer {token}",
            "Prefer": "return=representation",
        },
        timeout=60,
    )


def ledger(token, bmr_id):
    rows = rest_get(token, "v_bmr_ledger", {"bmr_id": f"eq.{bmr_id}", "select": "*"})
    return rows[0] if rows else None


def correction_args(bmr_id, vals, reason):
    return {
        "p_bmr_id": bmr_id,
        "p_booking_money_payable": vals["bm_p"],
        "p_booking_money_paid": vals["bm_d"],
        "p_installments_payable": vals["in_p"],
        "p_installments_paid": vals["in_d"],
        "p_dev_charges_payable": vals["dv_p"],
        "p_dev_charges_paid": vals["dv_d"],
        "p_reg_charges_payable": vals["rg_p"],
        "p_reg_charges_paid": vals["rg_d"],
        "p_total_payable": vals["to_p"],
        "p_total_paid": vals["to_d"],
        "p_reason": reason,
    }


def main():
    # ---------------------------------------------------------------- sign in
    r = requests.post(
        f"{BASE}/auth/v1/token?grant_type=password",
        json={"email": EMAIL, "password": PASSWORD},
        headers={"apikey": ANON_KEY},
        timeout=30,
    )
    record("admin sign-in", r.status_code == 200, f"HTTP {r.status_code}")
    token = r.json()["access_token"]

    before = ledger(token, BMR_101)
    record(
        "BMR 101 baseline ledger",
        before is not None
        and before["booking_money_payable"] == 50000
        and before["installments_payable"] == 140000
        and before["dev_charges_payable"] == 0
        and before["reg_charges_payable"] == 62000
        and before["total_payable"] == 252000
        and before["total_paid"] == 35000,
        json.dumps({k: before[k] for k in before if "payable" in k or "paid" in k or k == "remaining"}),
    )
    payments_before = rest_get(token, "payments", {"bmr_id": f"eq.{BMR_101}", "select": "id"})
    allocs_before = rest_get(token, "payment_allocations", {"bmr_id": f"eq.{BMR_101}", "select": "id,status,amount"})
    reg_before = rest_get(token, "registration_charges", {"bmr_id": f"eq.{BMR_101}", "select": "id,amount,paid_amount,status"})
    adj_before = rest_get(token, "financial_adjustments", {"bmr_id": f"eq.{BMR_101}", "select": "id"})
    record(
        "history baseline captured",
        len(payments_before) > 0 and len(allocs_before) > 0 and len(reg_before) > 0,
        f"payments={len(payments_before)} allocations={len(allocs_before)} reg_charges={len(reg_before)} adjustments={len(adj_before)}",
    )

    # ------------------------------------------- BMR 101: full 5-category fix
    target = {
        "bm_p": 60000, "bm_d": 10000,
        "in_p": 150000, "in_d": 5000,
        "dv_p": 12000, "dv_d": 2000,
        "rg_p": 65000, "rg_d": 36000,
        "to_p": 287000, "to_d": 53000,
    }
    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, target, "Runtime verification correction"))
    record("correction applied (all five categories)", r.status_code == 204, f"HTTP {r.status_code} {r.text[:200]}")

    after = ledger(token, BMR_101)
    ok = all([
        after["booking_money_payable"] == 60000, after["booking_money_paid"] == 10000,
        after["installments_payable"] == 150000, after["installments_paid"] == 5000,
        after["dev_charges_payable"] == 12000, after["dev_charges_paid"] == 2000,
        after["reg_charges_payable"] == 65000, after["reg_charges_paid"] == 36000,
        after["total_payable"] == 287000, after["total_paid"] == 53000,
        after["remaining"] == 287000 - 53000,
    ])
    record("ledger reports corrected values + outstanding", ok, json.dumps({k: after[k] for k in after if "payable" in k or "paid" in k or k == "remaining"}))

    inst = rest_get(token, "installments", {"bmr_id": f"eq.{BMR_101}", "select": "installment_no,amount,status,paid_amount"})
    active = [i for i in inst if i["status"] != "CANCELLED"]
    active_sum = sum(i["amount"] for i in active)
    record(
        "installment schedule resynced to 150000",
        len(active) == 50 and active_sum == 150000 and all(i["paid_amount"] == 0 for i in active),
        f"{len(active)} active rows, sum={active_sum}",
    )

    adj = rest_get(token, "financial_adjustments", {"bmr_id": f"eq.{BMR_101}", "select": "*", "order": "created_at.desc", "limit": 1})
    a = adj[0] if adj else {}
    ok = all([
        a.get("booking_money_payable_delta") == 10000, a.get("booking_money_paid_delta") == 10000,
        # the schedule was resynced to the target, so no payable delta is needed
        a.get("installments_payable_delta") == 0, a.get("installments_paid_delta") == 5000,
        a.get("dev_charges_payable_delta") == 12000, a.get("dev_charges_paid_delta") == 2000,
        a.get("reg_charges_payable_delta") == 3000, a.get("reg_charges_paid_delta") == 1000,
        a.get("total_payable_delta") == 0, a.get("total_paid_delta") == 0,
    ])
    record("financial_adjustments deltas correct", ok, json.dumps(a))

    logs = rest_get(token, "audit_logs", {
        "entity_id": f"eq.{BMR_101}", "summary": "ilike.*financial correction*",
        "select": "action,entity_type,summary,old_values,new_values", "order": "created_at.desc", "limit": 1,
    })
    record(
        "audit row written with old/new values + reason",
        len(logs) == 1
        and logs[0]["old_values"]["total_payable"] == 252000
        and logs[0]["new_values"]["total_payable"] == 287000
        and "Runtime verification correction" in logs[0]["summary"],
        (logs[0]["summary"][:160] if logs else "NO AUDIT ROW"),
    )

    payments_after = rest_get(token, "payments", {"bmr_id": f"eq.{BMR_101}", "select": "id"})
    allocs_after = rest_get(token, "payment_allocations", {"bmr_id": f"eq.{BMR_101}", "select": "id,status,amount"})
    reg_after = rest_get(token, "registration_charges", {"bmr_id": f"eq.{BMR_101}", "select": "id,amount,paid_amount,status"})
    record(
        "payment/allocation/REG_CHARGE history untouched",
        payments_after == payments_before and allocs_after == allocs_before and reg_after == reg_before,
        f"payments={len(payments_after)} allocations={len(allocs_after)} reg_charges={len(reg_after)}",
    )

    # ------------------------------------------------------------- rejections
    bad = dict(target, rg_d=99999)
    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, bad, "should fail: paid > payable"))
    record("paid > payable rejected", r.status_code == 400, f"HTTP {r.status_code} {r.text[:120]}")

    bad = dict(target, bm_d=-1)
    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, bad, "should fail: negative"))
    record("negative paid rejected", r.status_code == 400, f"HTTP {r.status_code} {r.text[:120]}")

    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, target, "  "))
    record("empty reason rejected", r.status_code == 400, f"HTTP {r.status_code} {r.text[:120]}")

    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, target, "no-op attempt"))
    record("no-change rejected", r.status_code == 400, f"HTTP {r.status_code} {r.text[:120]}")

    # ------------------------------ BMR 100: paid installment rows preserved
    inst100_before = rest_get(token, "installments", {"bmr_id": f"eq.{BMR_100}", "select": "installment_no,amount,status,paid_amount"})
    paid_rows = [i for i in inst100_before if i["paid_amount"] > 0 and i["status"] != "CANCELLED"]
    record("BMR 100 has paid installment rows", len(paid_rows) == 4, f"{len(paid_rows)} paid rows")

    r = rpc(token, "correct_bmr_financials", correction_args(
        BMR_100,
        {"bm_p": 100000, "bm_d": 40000, "in_p": 145000, "in_d": 11200, "dv_p": 30000, "dv_d": 0, "rg_p": 22000, "rg_d": 15000, "to_p": 297000, "to_d": 66200},
        "installment resync preserves paid rows",
    ))
    record("BMR 100 correction applied", r.status_code == 204, f"HTTP {r.status_code} {r.text[:200]}")

    inst100 = rest_get(token, "installments", {"bmr_id": f"eq.{BMR_100}", "select": "installment_no,amount,status,paid_amount"})
    active100 = [i for i in inst100 if i["status"] != "CANCELLED"]
    still_paid = [i for i in active100 if i["paid_amount"] > 0 and i["amount"] == 2800]
    ok = (
        abs(sum(i["amount"] for i in active100) - 145000) < 0.005
        and len(still_paid) == 4
        and ledger(token, BMR_100)["installments_payable"] == 145000
        and ledger(token, BMR_100)["installments_paid"] == 11200
    )
    record(
        "BMR 100 schedule sums to 145000, 4 paid rows intact",
        ok,
        f"active sum={sum(i['amount'] for i in active100)}, paid rows={len(still_paid)}",
    )

    # ------------------------------------------------------------- restore
    restore = {
        "bm_p": 50000, "bm_d": 0,
        "in_p": 140000, "in_d": 0,
        "dv_p": 0, "dv_d": 0,
        "rg_p": 62000, "rg_d": 35000,
        "to_p": 252000, "to_d": 35000,
    }
    r = rpc(token, "correct_bmr_financials", correction_args(BMR_101, restore, "Restore after runtime verification"))
    record("BMR 101 restore applied", r.status_code == 204, f"HTTP {r.status_code} {r.text[:200]}")

    restored = ledger(token, BMR_101)
    ok = all([
        restored["booking_money_payable"] == 50000, restored["booking_money_paid"] == 0,
        restored["installments_payable"] == 140000, restored["installments_paid"] == 0,
        restored["dev_charges_payable"] == 0, restored["dev_charges_paid"] == 0,
        restored["reg_charges_payable"] == 62000, restored["reg_charges_paid"] == 35000,
        restored["total_payable"] == 252000, restored["total_paid"] == 35000,
        restored["remaining"] == 217000,
    ])
    record("BMR 101 ledger restored to original figures", ok, json.dumps({k: restored[k] for k in restored if "payable" in k or "paid" in k or k == "remaining"}))

    inst = rest_get(token, "installments", {"bmr_id": f"eq.{BMR_101}", "select": "installment_no,amount,status,paid_amount"})
    active = [i for i in inst if i["status"] != "CANCELLED"]
    record(
        "BMR 101 schedule restored (50 active rows summing 140000)",
        len(active) == 50 and sum(i["amount"] for i in active) == 140000,
        f"{len(active)} active rows, sum={sum(i['amount'] for i in active)}",
    )

    r = rpc(token, "correct_bmr_financials", correction_args(
        BMR_100,
        {"bm_p": 100000, "bm_d": 40000, "in_p": 140000, "in_d": 11200, "dv_p": 30000, "dv_d": 0, "rg_p": 22000, "rg_d": 15000, "to_p": 292000, "to_d": 66200},
        "Restore after runtime verification",
    ))
    record("BMR 100 restore applied", r.status_code == 204, f"HTTP {r.status_code} {r.text[:200]}")
    restored100 = ledger(token, BMR_100)
    record(
        "BMR 100 ledger restored",
        restored100["total_payable"] == 292000 and restored100["installments_payable"] == 140000,
        f"total_payable={restored100['total_payable']} installments_payable={restored100['installments_payable']}",
    )

    failed = [n for n, ok, _ in results if not ok]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED: " + ", ".join(failed))
        sys.exit(1)


if __name__ == "__main__":
    main()
