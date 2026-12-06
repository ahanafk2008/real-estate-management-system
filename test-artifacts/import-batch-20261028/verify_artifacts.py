"""Cross-check the generated import artifacts. Read-only; no database access."""
import csv
import json
import os
import re
from decimal import Decimal

BASE = os.path.dirname(os.path.abspath(__file__))
checks = []


def check(label, ok, detail=""):
    checks.append({"check": label, "status": "PASS" if ok else "FAIL", "detail": detail})


with open(os.path.join(BASE, "extraction-manifest.json"), encoding="utf-8") as fh:
    m = json.load(fh)
with open(os.path.join(BASE, "import-preview.json"), encoding="utf-8") as fh:
    p = json.load(fh)
with open(os.path.join(BASE, "payment-rows.csv"), encoding="utf-8-sig", newline="") as fh:
    csv_rows = list(csv.DictReader(fh))

accounts = m["accounts"]
c = m["counts"]
f = m["financial_summary"]

check("manifest has 13 accounts", len(accounts) == 13, f"actual={len(accounts)}")
check("csv row count equals manifest payment_table_rows",
      len(csv_rows) == c["payment_table_rows"], f"csv={len(csv_rows)} manifest={c['payment_table_rows']}")
check("csv row count is 243", len(csv_rows) == 243, f"actual={len(csv_rows)}")
check("preview json counts equal manifest counts", p["counts"] == c)
check("preview json financial summary equals manifest", p["financial_summary"] == f)
check("preview json account list count equals manifest", len(p["accounts"]) == len(accounts))

sum_rows = sum(a["payment_row_count"] for a in accounts)
check("per-account row counts sum to manifest total", sum_rows == c["payment_table_rows"], f"sum={sum_rows}")
sum_props = sum(a["property_count"] for a in accounts)
check("per-account property units sum to property_references",
      sum_props == c["property_references"], f"sum={sum_props}")
check("unambiguous + ambiguous plots equals property references",
      c["unambiguous_plots"] + c["ambiguous_plot_references"] == c["property_references"])

installment_sum = sum(Decimal(a["installment_amount_total_bdt"]) for a in accounts)
extra_sum = sum(Decimal(a["extra_amount_total_bdt"]) for a in accounts)
forfeit_sum = sum(Decimal(a["forfeiture_total_bdt"]) for a in accounts)
refund_sum = sum(Decimal(a["refund_total_bdt"]) for a in accounts)
all_sum = sum(Decimal(a["extracted_amount_total_bdt"]) for a in accounts)

check("installment sums equal financial summary",
      installment_sum == Decimal(f["installment_amount_total_bdt"]),
      f"sum={installment_sum} summary={f['installment_amount_total_bdt']}")
check("outside-table cheque sums equal financial summary",
      extra_sum == Decimal(f["outside_table_cheque_notes_total_bdt"]),
      f"sum={extra_sum} summary={f['outside_table_cheque_notes_total_bdt']}")
check("forfeiture sums equal financial summary",
      forfeit_sum == Decimal(f["forfeiture_total_bdt"]))
check("refund sums equal financial summary", refund_sum == Decimal(f["refund_total_bdt"]))
check("per-account totals sum to all_extracted_amount_rows_total",
      all_sum == Decimal(f["all_extracted_amount_rows_total_bdt"]),
      f"sum={all_sum} summary={f['all_extracted_amount_rows_total_bdt']}")
check("all total equals installment + cheque notes + forfeiture + refund",
      all_sum == installment_sum + extra_sum + forfeit_sum + refund_sum,
      f"all={all_sum} parts={installment_sum + extra_sum + forfeit_sum + refund_sum}")

check("booking total equals financial summary",
      sum(Decimal(a["booking"]["booking_amount_bdt"]) for a in accounts) == Decimal(f["booking_amount_total_bdt"]))

check("uncertainty flag entries equal manifest count",
      len(m["uncertainties"]) == c["uncertainty_flags"], f"actual={len(m['uncertainties'])}")
uncertain_rows = sum(1 for a in accounts for r in a["payment_rows"] if r["flags"])
check("uncertain rows equal manifest count", uncertain_rows == c["uncertain_rows"], f"actual={uncertain_rows}")
check("duplicate reference groups equal count",
      len(m["duplicate_references"]) == c["potential_duplicate_references"])
check("shared IMR values equal count",
      len(m["shared_imr_values_across_accounts"]) == c["shared_imr_values_across_accounts"])

check("status is draft pending approval", m["status"] == "DRAFT_PENDING_APPROVAL")
check("approval gate records zero writes", p["approval_gate"]["business_records_written"] == 0)

# CSV cross-check: per-account row counts and totals
from collections import defaultdict
csv_rows_by_account = defaultdict(int)
csv_total = Decimal("0")
for row in csv_rows:
    csv_rows_by_account[row["account_ref"]] += 1
    csv_total += Decimal(row["amount_bdt"])
check("csv rows map to known accounts only", set(csv_rows_by_account) == {a["import_ref"] for a in accounts})
check("csv per-account counts match manifest",
      all(csv_rows_by_account[a["import_ref"]] == a["payment_row_count"] for a in accounts))
check("csv amount total equals all extracted total", csv_total == all_sum, f"csv={csv_total} manifest={all_sum}")

# Markdown preview cross-check
preview_md = open(os.path.join(BASE, "IMPORT-PREVIEW.md"), encoding="utf-8").read()
check("markdown says zero records written", "Business records written so far: 0" in preview_md)
check("markdown lists every import ref", all(a["import_ref"] in preview_md for a in accounts))
md_account_rows = len(re.findall(r"^\| PDF-P", preview_md, re.M))
check("markdown table has 13 account rows", md_account_rows == 13, f"actual={md_account_rows}")
for a in accounts:
    if a["import_ref"] not in preview_md:
        check(f"preview shows {a['import_ref']}", False)

failed = [x for x in checks if x["status"] == "FAIL"]
for x in checks:
    print(f"{x['status']:4}  {x['check']}" + (f"  [{x['detail']}]" if x["detail"] else ""))
print()
print(f"{len(checks) - len(failed)}/{len(checks)} checks passed")
if failed:
    raise SystemExit(1)
