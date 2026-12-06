import json
import urllib.request

SVC = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU"
SUPA = "http://127.0.0.1:54999"

def rest(p):
    req = urllib.request.Request(SUPA + "/rest/v1" + p, headers={"apikey": SVC, "Authorization": "Bearer " + SVC})
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode())

bmrs = rest("/bmr_accounts?select=id,bmr_number,status&status=eq.ACTIVE&order=bmr_number&limit=12")
for b in bmrs:
    bid = b["id"]
    installs = rest(f"/installments?select=id,amount,paid_amount,status&bmr_id=eq.{bid}&limit=50")
    devs = rest(f"/development_charges?select=id,amount_due,paid_amount,status&bmr_id=eq.{bid}&limit=50")
    links = rest(f"/bmr_properties?select=id,booking_money_amount,booking_money_received&bmr_id=eq.{bid}&limit=50")
    ia = sum(max(0, (i["amount"] or 0) - (i["paid_amount"] or 0)) for i in installs if i["status"] == "ACTIVE")
    da = sum(max(0, (d["amount_due"] or 0) - (d["paid_amount"] or 0)) for d in devs if d["status"] == "ACTIVE")
    ba = sum(max(0, (l["booking_money_amount"] or 0) - (l["booking_money_received"] or 0)) for l in links)
    print(b["bmr_number"], bid, f"inst_avail={ia} dev_avail={da} book_avail={ba} n_inst={len(installs)} n_dev={len(devs)} n_links={len(links)}")
