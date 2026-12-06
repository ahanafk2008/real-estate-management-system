"""READ-ONLY fixture probe for the BMR mobile audit.

Picks data-rich BMR accounts (payments, charges, refunds, documents, ownership,
land registrations, linked plots, installments) so the browser audit can open
real surfaces. Uses the service-role key only to READ; no writes are issued.

Run from the repo root:  python tests/mobile-bmr-audit/probe-fixtures.py
"""
import json
import urllib.error
import urllib.request

env = {}
with open(".env.local", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip()
SVC = env["SUPABASE_SERVICE_ROLE_KEY"]
H = {"apikey": SVC, "Authorization": "Bearer " + SVC}
BASE = "http://127.0.0.1:54999/rest/v1"


def rest(path):
    req = urllib.request.Request(BASE + path, headers=H)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return json.loads(r.read().decode())
    except urllib.error.HTTPError:
        return None


bmrs = rest("/bmr_accounts?select=id,bmr_number,status,customer_id,project_id&order=bmr_number")
customers = {c["id"]: c for c in rest("/customers?select=id,full_name")}
projects = {p["id"]: p for p in rest("/projects?select=id,name")}

TABLES = [
    ("pay", "payments", "bmr_id"),
    ("dev", "development_charges", "bmr_id"),
    ("reg", "registration_charges", "bmr_id"),
    ("ref", "refunds", "bmr_id"),
    ("doc", "bmr_documents", "bmr_id"),
    ("own", "ownership_history", "bmr_id"),
    ("lnk", "bmr_properties", "bmr_id"),
    ("lr", "land_registrations", "bmr_id"),
    ("inst", "installments", "bmr_id"),
]
best = []
for b in bmrs:
    bid = b["id"]
    counts = {}
    for label, table, col in TABLES:
        rows = rest(f"/{table}?select=id&{col}=eq.{bid}&limit=500")
        counts[label] = len(rows) if rows is not None else -1
    score = sum(1 for v in counts.values() if v > 0)
    best.append((score, b["bmr_number"], b["status"], counts,
                 (customers.get(b["customer_id"]) or {}).get("full_name"),
                 (projects.get(b["project_id"]) or {}).get("name"), bid))
best.sort(reverse=True)
print("score | bmr | status | counts | customer | project | id")
for row in best[:14]:
    print(row)
