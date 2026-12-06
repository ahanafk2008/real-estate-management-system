"""Dump fixture data from the local demo DB (service role, fixtures only)."""
import json
import os
import urllib.error
import urllib.request

SUPA = "http://localhost:54321"
ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]


def rest(path):
    url = SUPA + "/rest/v1" + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": "Bearer " + SVC_KEY})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    customers = rest("/customers?select=id,full_name,phone,nid&deleted_at=is.null&order=full_name&limit=200")
    cname = {c["id"]: c["full_name"] for c in customers}
    print("== CUSTOMERS ==")
    for c in customers:
        if c["phone"] or "Fatema" in c["full_name"] or "Asif" in c["full_name"]:
            print(f"  {c['full_name']} | {c['phone']} | {c['nid']} | {c['id']}")

    print("== BMRs (with customer) ==")
    for b in rest("/bmr_accounts?select=id,bmr_number,status,customer_id&order=bmr_number.asc&limit=200"):
        print(f"  BMR {b['bmr_number']} | {b['status']} | {cname.get(b['customer_id'], '?')} | {b['id']}")

    print("== PROPERTIES (first 15) ==")
    for p in rest("/properties?select=id,plot_number,status,project_id&deleted_at=is.null&order=plot_number.asc&limit=30"):
        print(f"  Plot {p['plot_number']} | {p['status']} | {p['id']}")

    print("== PAYMENTS (first 25) ==")
    for p in rest("/payments?select=id,receipt_number,transaction_reference,cheque_number,bmr_id,amount,payment_date&order=payment_date.desc&limit=30"):
        print(f"  {p['receipt_number']} | txn={p['transaction_reference']} | cheque={p['cheque_number']} | amt={p['amount']} | {p['id']}")

    print("== REFUNDS ==")
    for r in rest("/refunds?select=id,amount,status,payment_id,reason&limit=20"):
        print(f"  refund amt={r['amount']} | {r['status']} | {r['reason']} | {r['id']}")

    for name, tbl in [("DEV CHARGES", "development_charges"), ("REG CHARGES", "registration_charges"), ("INSTALLMENTS", "installments"), ("LAND REG", "land_registrations")]:
        rows = rest(f"/{tbl}?select=*&limit=12")
        print(f"== {name} ({len(rows)} of first 12 shown) ==")
        for r in rows:
            keys = [k for k in ("label", "charge_type", "description", "installment_no", "deed_number", "bmr_id", "amount", "amount_due") if k in r]
            print(f"  " + " | ".join(f"{k}={r[k]}" for k in keys) + f" | {r['id']}")

    aud = rest("/audit_logs?select=id,action,entity_type,summary,created_at&order=created_at.desc&limit=25")
    print("== AUDIT (25 most recent) ==")
    for a in aud:
        print(f"  {a['action']} | {a['entity_type']} | {(a['summary'] or '')[:60]}")


if __name__ == "__main__":
    main()