"""Offline preflight for the 8 header-ready accounts.

Read-only: reads extraction-manifest.json and writes preflight-report.json /
preflight-report.md. No database or network access.
"""
import json
import os
import re
from datetime import date
from decimal import Decimal

BASE = os.path.dirname(os.path.abspath(__file__))
READY = [
    "PDF-P03-BMR105",
    "PDF-P05-BMR107",
    "PDF-P07-BMR113",
    "PDF-P08-BMR114",
    "PDF-P09-BMR115",
    "PDF-P10-BMR126",
    "PDF-P11-BMR127",
    "PDF-P12-BMR147",
]
HELD = ["PDF-P01-BMR101", "PDF-P06-BMR111"]
CANCELLED = ["PDF-P13-BMR315-TMR1908", "PDF-P14-BMR155-TMR1912", "PDF-P15-BMR1929"]

BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def bn_num(value: str) -> str:
    return value.translate(BN_DIGITS)


def parse_date(raw: str):
    """Return (iso_date_or_None, interpretation_note)."""
    if not raw:
        return None, "no date printed"
    text = bn_num(raw.strip())
    m = re.match(r"^(\d{1,2})/(\d{1,2})/(\d{2,4})$", text)
    if not m:
        return None, f"unparsed date {raw!r}"
    day, month, year = (int(x) for x in m.groups())
    if year < 100:
        year += 2000
        note = f"{raw} read as {year:04d}-{month:02d}-{day:02d}; two-digit year expanded to 20{str(year)[2:]}"
    else:
        note = f"{raw} read as {year:04d}-{month:02d}-{day:02d}"
    try:
        return date(year, month, day).isoformat(), note
    except ValueError:
        return None, f"invalid calendar date {raw!r}"


def to_western_digits(value: str) -> str:
    """Operational convention: numeric parts use Western digits (0-9)."""
    return value.translate(BN_DIGITS)


def split_plot_units(raw: str, block: str):
    """Split a printed plot field into per-plot display strings.

    Convention (revision 2): numeric parts are stored with Western digits;
    the block letter is preserved exactly as printed (never transliterated).
    The untouched raw string is always kept alongside for auditing:
      এ/৪০২,৪০৩  -> এ/402, এ/403
      ৩৫৯,৩৬০/এ  -> 359/এ, 360/এ
      ৪৬/এ       -> 46/এ
    """
    raw = re.sub(r"\s+", "", raw)
    if "," not in raw:
        return [to_western_digits(raw)]
    if raw.startswith(block + "/"):
        rest = raw[len(block) + 1 :]
        if "," in rest and "/" not in rest:
            return [f"{block}/{to_western_digits(part)}" for part in rest.split(",") if part]
    m = re.match(r"^([^/]+)/([^/]+)$", raw)
    if m and "," in m.group(1) and m.group(2) == block:
        return [f"{to_western_digits(part)}/{block}" for part in m.group(1).split(",") if part]
    return [to_western_digits(raw)]


def katha_value(raw: str):
    if not raw:
        return None, "no katha printed"
    token = raw.strip().split()[0]
    digits = bn_num(token)
    m = re.match(r"^(\d+(?:\.\d+)?)$", digits)
    if not m:
        return None, f"unparsed katha {raw!r}"
    return float(m.group(1)), None


with open(os.path.join(BASE, "extraction-manifest.json"), encoding="utf-8") as fh:
    manifest = json.load(fh)

by_ref = {a["import_ref"]: a for a in manifest["accounts"]}
accounts = []
staged_rows = 0
staged_certain = 0
staged_uncertain = 0
booking_total = Decimal("0")
plot_units = 0
warnings = []

for ref in READY:
    a = by_ref[ref]
    booking_iso, booking_note = parse_date(a["booking"]["booking_date_raw"])
    katha, katha_note = katha_value(a["katha_raw"])
    units = []
    for prop in a["properties"]:
        for unit in split_plot_units(prop["plot_raw"], prop["block_raw"] or ""):
            units.append(
                {
                    "plot_display": unit,
                    "plot_raw": prop["plot_raw"],
                    "block_raw": prop["block_raw"],
                    "status_raw": prop["status_raw"],
                    "digit_convention": "WESTERN_DIGITS_BLOCK_PRESERVED",
                }
            )
    certain = sum(1 for r in a["payment_rows"] if not r["flags"])
    uncertain = sum(1 for r in a["payment_rows"] if r["flags"])
    staged_rows += len(a["payment_rows"])
    staged_certain += certain
    staged_uncertain += uncertain
    booking_total += Decimal(a["booking"]["booking_amount_bdt"])
    plot_units += len(units)
    accounts.append(
        {
            "import_ref": ref,
            "source_pages": a["source_pages"],
            "bmr_number": a["bmr"]["printed_combined_raw"] or a["bmr"]["printed_bmr"],
            "bmr_number_raw": a["bmr"],
            "customer": {
                "full_name_bn": a["customer"]["full_name_bn"],
                "relation_label_raw": a["customer"]["relation_label_raw"],
                "relation_name_bn": a["customer"]["relation_name_bn"],
                "address_bn": a["customer"]["address_bn"],
                "phone_raw": a["customer"]["phone_raw"],
            },
            "booking": {
                "date_raw": a["booking"]["booking_date_raw"],
                "date_iso": booking_iso,
                "date_interpretation": booking_note,
                "amount_bdt": a["booking"]["booking_amount_bdt"],
            },
            "katha_raw": a["katha_raw"],
            "katha_value": katha,
            "katha_note": katha_note,
            "plots": units,
            "payment_rows": {
                "total": len(a["payment_rows"]),
                "certain": certain,
                "uncertain": uncertain,
                "certain_amount_bdt": a["installment_amount_total_bdt"]
                if uncertain == 0
                else None,
                "total_amount_bdt": a["installment_amount_total_bdt"],
            },
            "printed_total_bdt": a["source_printed_total_bdt"],
            "flags": a["extra"],
        }
    )
    if booking_iso is None:
        warnings.append(f"{ref}: booking date needs review ({booking_note})")
    if katha is None:
        warnings.append(f"{ref}: katha needs review ({katha_note})")
    if a["source_printed_total_bdt"] is not None:
        warnings.append(f"{ref}: printed total {a['source_printed_total_bdt']} is not equal to extracted rows")

report = {
    "batch_id": "import-batch-20261028",
    "status": "OFFLINE_PREFLIGHT_NOT_APPROVED",
    "business_records_written": 0,
    "scope": {
        "ready_accounts": len(accounts),
        "customers": len(accounts),
        "projects": 1,
        "properties": plot_units,
        "bmr_headers": len(accounts),
        "booking_links": len(accounts),
        "official_payments": 0,
        "official_installments": 0,
        "staged_payment_rows": staged_rows,
        "staged_certain_rows": staged_certain,
        "staged_uncertain_rows": staged_uncertain,
    },
    "totals": {
        "booking_amount_bdt": str(booking_total),
        "staged_payment_rows_bdt": str(
            sum(Decimal(by_ref[r]["installment_amount_total_bdt"]) for r in READY)
        ),
    },
    "project": {
        "name": None,
        "status": "BLOCKED_PENDING_CLIENT_APPROVED_NAME",
        "note": "The PDF prints no project name. A single project is planned; its name must be approved before any write.",
    },
    "schedule_mode": {
        "value": "LEGACY_PENDING",
        "status": "BLOCKED_PENDING_APPROVAL",
        "note": "A BMR header cannot be created with the current schema without 50 installments. A header-only legacy mode is proposed; no installments or payments are created.",
    },
    "accounts": accounts,
    "header_holds": HELD,
    "held_accounts": CANCELLED,
    "warnings": warnings,
    "no_write_confirmation": {
        "database_writes": 0,
        "schema_changes": 0,
        "application_changes": 0,
    },
}

with open(os.path.join(BASE, "preflight-report.json"), "w", encoding="utf-8") as fh:
    json.dump(report, fh, ensure_ascii=False, indent=2)

lines = []
lines.append("# Preflight report — 8 header-ready accounts\n")
lines.append("**Status: OFFLINE PREFLIGHT / NOT APPROVED. Business records written: 0. Schema changes: 0. Application changes: 0.**\n")
lines.append("Batch: `import-batch-20261028`  ")
lines.append("Source: `CamScanner 10-27-2026 00.12.pdf` (pages 3–5, 7–12)  ")
lines.append("Manifest: `extraction-manifest.json`  ")
lines.append("Scope: only the 8 uncertainty-free BMR headers. BMR 101 and 111 remain on hold; the 3 cancelled/transferred accounts remain held.\n")
lines.append("## What this preflight would create\n")
lines.append("| Item | Count |")
lines.append("|---|---:|")
lines.append(f"| Customers | {len(accounts)} |")
lines.append("| Projects | 1 (name pending) |")
lines.append(f"| Properties / plots | {plot_units} |")
lines.append(f"| BMR headers | {len(accounts)} |")
lines.append(f"| Booking links (terms, not receipts) | {len(accounts)} |")
lines.append("| Official payments | 0 |")
lines.append("| Official installments | 0 |")
lines.append(f"| Staged payment-table rows | {staged_rows} |")
lines.append(f"| — certain rows | {staged_certain} |")
lines.append(f"| — uncertain rows | {staged_uncertain} |")
lines.append("")
lines.append(f"**Booking terms total:** {booking_total:,} BDT. This is a contractual booking amount, **not** confirmed cash received.")
lines.append("")
lines.append("## Account detail\n")
lines.append("| BMR | Customer | Plot(s) | Katha | Booking date | Booking BDT | Rows (certain / uncertain) | Source pages |")
lines.append("|---|---|---|---:|---|---:|---:|---|")
for a in accounts:
    plots = ", ".join(p["plot_display"] for p in a["plots"])
    rows = f"{a['payment_rows']['total']} ({a['payment_rows']['certain']} / {a['payment_rows']['uncertain']})"
    lines.append(
        f"| {a['bmr_number']} | {a['customer']['full_name_bn']} | {plots} | "
        f"{a['katha_value'] if a['katha_value'] is not None else 'REVIEW'} | "
        f"{a['booking']['date_iso'] or 'REVIEW'} | {int(a['booking']['amount_bdt']):,} | {rows} | "
        f"{', '.join(str(p) for p in a['source_pages'])} |"
    )
lines.append("")
lines.append("## Blocking decisions before any write\n")
lines.append("1. **Project name** — the PDF prints only the company name and document titles; no project name. A single project is planned, with the printed block kept in each plot number (e.g. `এ/412`).")
lines.append("2. **Header-only legacy BMR mode** — the current schema requires a fixed 50-installment schedule. Creating a header without inventing amounts needs a `LEGACY_PENDING` schedule mode (nullable terms, no installment rows, ledger clearly marked incomplete), or the headers must stay in staging.")
lines.append("3. **BMR number storage** — the printed numbers must be entered manually and preserved exactly (`315/1908`, `155/1912`, `1929`, and the 8 numeric numbers). The recommended migration is a single text `bmr_number` column; see `legacy-bmr-plan.md`.")
lines.append("4. **Plot number convention (revised)** — plot numbers use Western digits (`এ/412`, `359/এ`), with the block letter preserved exactly as printed and never transliterated. The untouched raw string (e.g. `এ/৪১২`) is kept in staging for audit. Multi-plot fields become one property row per plot. An optional Latin block mapping (`এ→A`) would be a documented convention, not a silent change, and needs separate approval if wanted.")
lines.append("5. **Property price** — the source states no plot price. `properties.price` is currently `not null default 0`; writing 0 would be a financial value not present in the source. The plan proposes making it nullable, or leaving properties in staging until a price policy is approved.")
lines.append("6. **BMR 101 and 111 header holds** — katha and plot ambiguity must be resolved before they can join the batch.")
lines.append("")
lines.append("## Conventions (revision 2, 2026-10-28)\n")
lines.append("- **Interface language:** REMS ships English + বাংলা with a visible selector. The PDF does not dictate UI language.")
lines.append("- **Stored business data:** customer names, relation names, addresses, and source remarks stay exactly as printed in Bengali; never transliterated or translated. English source values would be preserved as English.")
lines.append("- **Operational numbers:** Western digits for BMR numbers, customer IDs, plot numbers, installment numbers, amounts, dates, references, and totals in both languages (`Installment 1` / `কিস্তি 1`).")
lines.append("- **Scheduled vs received:** booking and installment amounts are terms. Nothing is presented as money received, and no balance is calculated from incomplete data.")
lines.append("- **Auditing:** every stored value keeps its raw source string and page reference in the import staging layer.")
lines.append("")
lines.append("## Data quality notes\n")
for w in warnings:
    lines.append(f"- {w}")
lines.append("- All 171 staged rows remain outside official payments/installments. No scheduled amount is treated as received.")
lines.append("- No customer, BMR, property, booking, payment, or installment record has been written.")
lines.append("")
lines.append("## Held / not in this preflight\n")
lines.append("- **BMR 101** — katha reads `8 (চার)`; phone box `৬৩৮৬৩৮` plus handwritten `০১৮১৯৭৩২৭৪১৭`; printed total 280,800 does not reconcile to 136,000 extracted rows.")
lines.append("- **BMR 111** — plot `এ/৩৯৮/৩৯৯/এ` has a trailing ambiguous `এ`; row `17-50` is 54,600 but only 13 × 4,200.")
lines.append("- **315/1908, 155/1912, 1929** — cancelled/transferred; see `held-accounts-report.md`. No active records will be created.")
lines.append("")
lines.append("## Next gate\n")
lines.append("This report is not an approval. After the project name and the two schema decisions are approved, a final import preview will be generated from the same batch with exact target IDs, then submitted for explicit approval before any write.")
lines.append("")

with open(os.path.join(BASE, "preflight-report.md"), "w", encoding="utf-8") as fh:
    fh.write("\n".join(lines))

print("wrote preflight-report.json / preflight-report.md")
print(f"accounts={len(accounts)} plots={plot_units} bookings={booking_total} staged={staged_rows} certain={staged_certain} uncertain={staged_uncertain}")
