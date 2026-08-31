"""Probe the local dev DB state for the refunds/settlements UX audit."""
import io
import json
import re
import sys

import requests

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

env = open(".env.local", encoding="utf-8").read()
SUPA_URL = re.search(r"^NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$", env, re.M).group(1).strip()
ANON = re.search(r"^NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$", env, re.M).group(1).strip()

r = requests.post(
    f"{SUPA_URL}/auth/v1/token?grant_type=password",
    headers={"apikey": ANON, "Content-Type": "application/json"},
    json={"email": "admin@rems-dev.test", "password": "password123"},
    timeout=10,
)
print("auth:", r.status_code)
token = r.json()["access_token"]
hdr = {"apikey": ANON, "Authorization": "Bearer " + token}

def q(path, params=None):
    resp = requests.get(f"{SUPA_URL}/rest/v1/{path}", headers=hdr, params=params, timeout=10)
    print(f"--- {path} [{resp.status_code}]")
    data = resp.json()
    print(json.dumps(data, indent=1)[:3500])
    return data

q("bmr_accounts?select=id,bmr_number,status,total_payable,total_paid&order=bmr_number")
q("payments?select=id,bmr_id,receipt_number,method,amount,status,notes&order=created_at")
q("refunds?select=id,bmr_id,payment_id,amount,refund_date,method,reason,status,transaction_reference&order=refund_date")
q("v_bmr_ledger?select=*")
q("audit_logs?select=id,entity_type,entity_id,action,created_at&entity_type=eq.bmr_accounts&order=created_at.desc&limit=10")
q("refund_allocations?select=id,refund_id,payment_allocation_id,amount,status&order=created_at")
