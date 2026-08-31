"""
One-off: seed refund + settlement demo data into the LOCAL dev database using
only the authoritative financial RPCs (the same path the app uses), so the
/financial/refunds and /financial/settlements pages can be audited with
realistic data.

Created records are clearly marked DEMO in reason/notes fields:
  1. early_settlement on BMR 101 (exact remaining balance, enforced by RPC)
  2. ACTIVE cheque refund of the fake cheque payment on BMR 100
  3. ACTIVE mobile-banking refund of one whole installment allocation on BMR 100
  4. refund of one booking allocation on BMR 100, then cancelled via
     cancel_refund (allocations restored — ends financially neutral)

Every step goes through record/refund RPC validation; nothing is inserted
directly into financial tables.
"""
import io
import json
import re
import sys
import time

import requests

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

env = open(".env.local", encoding="utf-8").read()
SUPA_URL = re.search(r"^NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$", env, re.M).group(1).strip()
ANON = re.search(r"^NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$", env, re.M).group(1).strip()
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

r = requests.post(
    f"{SUPA_URL}/auth/v1/token?grant_type=password",
    headers={"apikey": ANON, "Content-Type": "application/json"},
    json={"email": EMAIL, "password": PASSWORD},
    timeout=10,
)
print("auth:", r.status_code, flush=True)
token = r.json()["access_token"]
actor = r.json()["user"]["id"]
hdr = {"apikey": ANON, "Authorization": "Bearer " + token, "Content-Type": "application/json"}


def rpc(name, payload):
    resp = requests.post(f"{SUPA_URL}/rest/v1/rpc/{name}", headers=hdr, json=payload, timeout=15)
    print(f"rpc {name} => {resp.status_code} {resp.text[:300]}", flush=True)
    resp.raise_for_status()
    return resp.json()


def allocations(payment_id):
    resp = requests.get(
        f"{SUPA_URL}/rest/v1/payment_allocations",
        headers=hdr,
        params={"select": "id,amount,status,allocation_type,installment_id,development_charge_id,bmr_property_id",
                "payment_id": f"eq.{payment_id}", "status": "eq.ACTIVE", "order": "created_at,id"},
        timeout=10,
    )
    resp.raise_for_status()
    return resp.json()


def main():
    today = time.strftime("%Y-%m-%d")
    created = {"refunds": [], "settlement": None}

    # ---- 1. Settlement: BMR 101, exact remaining balance ---------------------
    ledger = requests.get(
        f"{SUPA_URL}/rest/v1/v_bmr_ledger",
        headers=hdr,
        params={"select": "bmr_id,bmr_number,total_payable,total_paid,remaining,bmr_status",
                "bmr_number": "eq.101"},
        timeout=10,
    ).json()
    print("BMR 101 ledger:", json.dumps(ledger), flush=True)
    bmr101 = ledger[0]
    if bmr101["bmr_status"] == "COMPLETED":
        print("BMR 101 already settled — skipping settlement seed", flush=True)
    else:
        pay_id = rpc("early_settlement", {
            "p_bmr_id": bmr101["bmr_id"],
            "p_amount": bmr101["remaining"],
            "p_payment_date": today,
            "p_method": "BANK",
            "p_actor_id": actor,
            "p_notes": "DEMO early settlement (local test data)",
        })
        created["settlement"] = {"bmr": bmr101["bmr_id"], "bmr_number": bmr101["bmr_number"],
                                 "payment_id": pay_id, "amount": bmr101["remaining"]}


    # ---- helper to create one refund ----------------------------------------
    def make_refund(bmr_id, payment_id, amount, method, reason, target_ids, **extra):
        payload = {
            "p_bmr_id": bmr_id,
            "p_payment_id": payment_id,
            "p_amount": amount,
            "p_refund_date": today,
            "p_method": method,
            "p_reason": reason,
            "p_approved_by": actor,
            "p_target_allocation_ids": target_ids,
            "p_actor_id": actor,
        }
        payload.update({f"p_{k}": v for k, v in extra.items()})
        refund_id = rpc("refund_payment", payload)
        created["refunds"].append({"id": refund_id, "payment_id": payment_id,
                                   "amount": amount, "method": method, "reason": reason})
        return refund_id

    # ---- 2. ACTIVE cheque refund: full refund of the fake cheque payment ----
    payments = requests.get(
        f"{SUPA_URL}/rest/v1/payments",
        headers=hdr,
        params={"select": "id,bmr_id,method,amount,status,notes", "notes": "eq.fake cheque",
                "status": "eq.ACTIVE"},
        timeout=10,
    ).json()
    if not payments:
        print("no fake cheque payment found — skipping cheque refund", flush=True)
    else:
        p = payments[0]
        allocs = allocations(p["id"])
        if p["method"] == "CHEQUE" and allocs:
            total = sum(a["amount"] for a in allocs)
            make_refund(
                p["bmr_id"], p["id"], total, "CHEQUE",
                "DEMO refund: duplicate cheque payment returned (local test)",
                [a["id"] for a in allocs],
                cheque_number="DEMO-CHQ-9001", cheque_date=today, bank_name="Fake Bank (demo)",
            )

    # ---- 3. ACTIVE mobile-banking refund: one whole installment allocation ---
    inst_pay = requests.get(
        f"{SUPA_URL}/rest/v1/payments",
        headers=hdr,
        params={"select": "id,bmr_id,method,amount,status,notes", "notes": "eq.fake installments 1-3",
                "status": "eq.ACTIVE"},
        timeout=10,
    ).json()
    if not inst_pay:
        print("no fake installment payment found — skipping mobile refund", flush=True)
    else:
        p = inst_pay[0]
        allocs = allocations(p["id"])
        if allocs:
            target = allocs[0]
            make_refund(
                p["bmr_id"], p["id"], target["amount"], "MOBILE_BANKING",
                "DEMO refund: overpayment returned via mobile banking (local test)",
                [target["id"]],
                mobile_banking_provider="bKash (demo)", transaction_reference="DEMO-TRX-000123",
            )

    # ---- 4. CANCELLED refund: booking allocation refunded then cancelled ----
    book_pay = requests.get(
        f"{SUPA_URL}/rest/v1/payments",
        headers=hdr,
        params={"select": "id,bmr_id,method,amount,status,notes",
                "notes": "eq.fake multi-plot booking payment", "status": "eq.ACTIVE"},
        timeout=10,
    ).json()
    if not book_pay:
        print("no fake booking payment found — skipping cancelled-refund seed", flush=True)
    else:
        p = book_pay[0]
        allocs = allocations(p["id"])
        if allocs:
            target = allocs[0]
            rid = make_refund(
                p["bmr_id"], p["id"], target["amount"], "BANK",
                "DEMO refund: booking money reversal, later cancelled (local test)",
                [target["id"]],
            )
            rpc("cancel_refund", {
                "p_refund_id": rid,
                "p_reason": "DEMO cancel: refund cheque bounced, reversal undone (local test)",
                "p_actor_id": actor,
            })

    print("\nCREATED RECORDS:", flush=True)
    print(json.dumps(created, indent=1), flush=True)
    print("DONE", flush=True)


if __name__ == "__main__":
    main()

