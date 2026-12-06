#!/usr/bin/env python3
"""Read-only final verification for G2.

Re-evaluates the database checks against the already-staged batch and the
corrected offline canonical payload. It performs no database writes and never
calls approve_import_batch or apply_import_batch.
"""

from __future__ import annotations

import hashlib
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path

BASE = Path(__file__).resolve().parent
BATCH_ID = "import-batch-20261028"
ACTOR = "9bcc66d6-997a-4672-8f7a-0d0f55630472"
COMPANY = "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c"
SOURCE_FILENAME = "CamScanner 10-27-2026 00.12.pdf"
SOURCE_SHA256 = "e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2"
SOURCE_PAGES = 15
EXPECTED_HASH = "02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa"
INITIAL_OFFLINE_HASH = "1c9f1a52adc5b2cf2a06ef2e59549ec9dcedef95629b3c1c640947b25e705f20"

sys.path.insert(0, str(BASE))
from g2_build import pg_flag_sort  # noqa: E402


def read_json(name: str):
    return json.loads((BASE / name).read_text(encoding="utf-8"))


def read_text(name: str) -> str:
    return (BASE / name).read_text(encoding="utf-8")


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def sha256_file(name: str) -> str:
    return hashlib.sha256((BASE / name).read_bytes()).hexdigest()


def md(value) -> str:
    if value is None:
        return "—"
    return str(value).replace("|", "\\|").replace("\n", " ").replace("\r", " ")


HELD_REASON_SHORT = {
    "PDF-P01-BMR101": (
        "Katha `8 (চার)` conflicts (8 vs 4); boxed `638638` and handwritten "
        "`০১৮১৯৭৩২৭৪১৭` remain unassigned."
    ),
    "PDF-P06-BMR111": (
        "Plot `এ/৩৯৮/৩৯৯/এ` is ambiguous: two clear plots plus an unresolved "
        "trailing `এ`."
    ),
    "PDF-P13-BMR315-TMR1908": (
        "Transferred account with legacy `315/1908`; current owner, counterparty, "
        "and transfer date are not printed."
    ),
    "PDF-P14-BMR155-TMR1912": (
        "Cancelled/transferred account with a `বাতিল` stamp; katha `8 (চার)` and "
        "forfeiture/refund arithmetic remain unresolved."
    ),
    "PDF-P15-BMR1929": (
        "Transferred account; current owner, counterparty, and transfer date are "
        "not printed."
    ),
}


def build_checks(
    builder_preview: dict,
    builder_checks: dict,
    builder_recon: dict,
    db_summary: dict,
    db_preview: dict,
    db_staged: list,
    offline_canonical: str,
    db_canonical: str,
    db_hash: str,
    independent_hash: str,
    offline_hash: str,
) -> dict:
    checks = []

    def check(cid, name, expected, actual):
        checks.append(
            {
                "id": cid,
                "name": name,
                "expected": expected,
                "actual": actual,
                "status": "PASS" if expected == actual else "FAIL",
            }
        )

    before = read_text("db-baseline-before.txt").strip()
    after = read_text("db-baseline-after.txt").strip()
    target_before = read_text("db-target-tenant-before.txt").strip()
    target_after = read_text("db-target-tenant-after.txt").strip()

    staged_canonical = [
        {
            "import_ref": r["import_ref"],
            "entity_type": r["entity_type"],
            "parent_ref": r["parent_ref"],
            "source_pages": r["source_pages"],
            "source_row_ref": r["source_row_ref"],
            "flags": pg_flag_sort(r["flags"]),
            "uncertain": r["uncertain"],
            "payload": r["payload"],
            "raw_payload": r["raw_payload"],
        }
        for r in sorted(db_staged, key=lambda x: (x["import_ref"], x["entity_type"]))
    ]

    check(
        "D01",
        "whole-DB business baseline unchanged",
        "identical",
        "identical" if before == after else "CHANGED",
    )
    check(
        "D02",
        "target tenant business counts unchanged",
        target_before,
        target_after,
    )
    check(
        "D03",
        "created_entity_id is null on every staged record",
        0,
        db_summary["created_entity_nonnull"],
    )
    check("D04", "batch status remains DRAFT", "DRAFT", db_summary["batch"]["status"])
    check("D05", "batch approved_by is null", None, db_summary["batch"]["approved_by"])
    check("D06", "batch approved_at is null", None, db_summary["batch"]["approved_at"])
    check(
        "D07",
        "batch approved_payload_hash is null",
        None,
        db_summary["batch"]["approved_payload_hash"],
    )
    check(
        "D08",
        "staged record count",
        300,
        sum(db_summary["record_counts"].values()),
    )
    check(
        "D09",
        "VALIDATED records",
        204,
        db_summary["status_counts"].get("VALIDATED", 0),
    )
    check("D10", "ERROR records", 96, db_summary["status_counts"].get("ERROR", 0))
    check("D11", "held-flag records", 95, db_summary["held_flag_records"])
    check(
        "D12",
        "project record error",
        "project name is missing (decision a)",
        db_summary["project_record"]["error"],
    )
    check("D13", "one DRY_RUN run", 1, len(db_summary["runs"]))
    check("D14", "dry-run run status", "FAILED", db_summary["runs"][0]["status"])
    check(
        "D15",
        "dry-run blocking errors",
        96,
        len(db_summary["runs"][0]["errors"]),
    )
    check("D16", "schedule view rows", 243, db_summary["schedule_view"]["rows"])
    check(
        "D17",
        "schedule view amount sum",
        "1296785",
        str(db_summary["schedule_view"]["amount_sum"]).split(".")[0],
    )
    check(
        "D18",
        "DB hash equals independent Python recomputation",
        db_hash,
        independent_hash,
    )
    check(
        "D19",
        "DB canonical text equals corrected offline canonical text",
        True,
        db_canonical == offline_canonical,
    )
    check(
        "D20",
        "staged records equal approved preview records",
        True,
        builder_preview["canonical_staging_records"] == staged_canonical,
    )
    check("D21", "offline candidate equals DB hash", offline_hash, db_hash)
    check(
        "D22",
        "audit actions: batch create",
        1,
        db_summary["audit_counts"].get("IMPORT_BATCH_CREATE", 0),
    )
    check(
        "D23",
        "audit actions: staged records",
        300,
        db_summary["audit_counts"].get("IMPORT_STAGE", 0),
    )
    check(
        "D24",
        "audit actions: dry run",
        1,
        db_summary["audit_counts"].get("IMPORT_DRY_RUN", 0),
    )

    categories = dict(Counter(db_preview["blocking_errors"].values()))
    check(
        "D25",
        "blocking-error categories",
        {
            "project name is missing (decision a)": 1,
            "record is gated by an unresolved source decision": 95,
        },
        categories,
    )

    expected_entity_status = {
        "PROJECT": {"ERROR": 1},
        "CUSTOMER": {"VALIDATED": 8, "ERROR": 5},
        "PROPERTY": {"VALIDATED": 9, "ERROR": 8},
        "BMR_HEADER": {"VALIDATED": 8, "ERROR": 5},
        "BOOKING": {"VALIDATED": 8, "ERROR": 5},
        "SCHEDULE_ROW": {"VALIDATED": 171, "ERROR": 72},
    }
    check(
        "D26",
        "per-entity status split",
        expected_entity_status,
        db_summary["entity_status_counts"],
    )
    check(
        "D27",
        "audit rows total",
        302,
        sum(db_summary["audit_counts"].values()),
    )
    check(
        "D28",
        "only DRY_RUN runs (no APPROVE/APPLY run)",
        True,
        all(r["mode"] == "DRY_RUN" for r in db_summary["runs"]),
    )
    check(
        "D29",
        "batch source metadata matches approved source",
        {
            "source_filename": SOURCE_FILENAME,
            "source_sha256": SOURCE_SHA256,
            "source_pages": SOURCE_PAGES,
        },
        {
            "source_filename": db_summary["batch"]["source_filename"],
            "source_sha256": db_summary["batch"]["source_sha256"],
            "source_pages": db_summary["batch"]["source_pages"],
        },
    )
    check(
        "D30",
        "every staged record owner/company is the target",
        True,
        all(
            r["owner_id"] == ACTOR and r["company_id"] == COMPANY
            for r in db_staged
        ),
    )
    check(
        "D31",
        "every staged record has valid page/row provenance",
        True,
        all(
            r["source_pages"]
            and all(1 <= p <= SOURCE_PAGES for p in r["source_pages"])
            and (r["source_row_ref"] or "").strip()
            for r in db_staged
        ),
    )
    project_record = next(
        r for r in db_staged if r["import_ref"] == "IMPORT-PROJECT-01"
    )
    check(
        "D32",
        "project payload name is null (decision a)",
        True,
        project_record["payload"].get("name") is None,
    )
    check(
        "D33",
        "unique staged import_refs",
        300,
        len({r["import_ref"] for r in db_staged}),
    )

    summary = Counter(c["status"] for c in checks)
    return {
        "batch_id": BATCH_ID,
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "authoritative_hash": db_hash,
        "independent_python_hash": independent_hash,
        "offline_candidate_hash": offline_hash,
        "offline_recomputed_hash": offline_hash,
        "canonical_bytes": len(db_canonical.encode("utf-8")),
        "checks": checks,
        "summary": {
            "total": len(checks),
            "passed": summary.get("PASS", 0),
            "failed": summary.get("FAIL", 0),
        },
        "blocking_error_categories": categories,
        "blocking_error_refs": sorted(db_preview["blocking_errors"].keys()),
        "offline_checks": builder_checks["summary"],
        "reconciliation_checks": {
            "total": len(builder_recon["reconciliation_checks"]),
            "passed": sum(
                1
                for r in builder_recon["reconciliation_checks"]
                if r["status"] == "PASS"
            ),
            "failed": sum(
                1
                for r in builder_recon["reconciliation_checks"]
                if r["status"] != "PASS"
            ),
        },
        "hash_verification_note": (
            "The first staging run produced authoritative hash "
            f"{EXPECTED_HASH}. The initial offline candidate was "
            f"{INITIAL_OFFLINE_HASH} because it ordered the canonical flags "
            "array by Python codepoint, while PostgreSQL orders it under the "
            "en_US.UTF-8 database collation. The offline canonicalizer was "
            "corrected to the database's exact 76-flag order and rebuilt. The "
            "corrected canonical text is byte-identical to the database export, "
            "so all three hashes now match. No staged or business data changed."
        ),
        "initial_offline_candidate_hash": INITIAL_OFFLINE_HASH,
        "initial_checks_file": "db-checks-initial-offline-order.json",
    }


def write_report(
    builder_preview: dict,
    builder_checks: dict,
    builder_recon: dict,
    db_summary: dict,
    db_preview: dict,
    final_checks: dict,
) -> None:
    records = builder_preview["records"]
    by_account: dict[str, list[dict]] = {}
    for record in records:
        if record.get("account_ref"):
            by_account.setdefault(record["account_ref"], []).append(record)
    recon_by_account = {a["account_ref"]: a for a in builder_recon["per_account"]}
    b = builder_recon["booking_terms"]
    s = builder_recon["schedule_rows"]

    lines: list[str] = []
    lines.append("# G2 import preview — complete dry-run report")
    lines.append("")
    lines.append(
        "**Status: STAGED AND DRY-RUN ONLY. NOT APPROVED. NOT APPLIED. "
        "No business record has been created or modified.**"
    )
    lines.append("")
    lines.append(f"- Batch: `{BATCH_ID}`")
    lines.append(f"- Source: `{SOURCE_FILENAME}` (15 pages)")
    lines.append(f"- Source SHA-256: `{SOURCE_SHA256}`")
    lines.append(
        "- Target: Ahanaf Kabir `9bcc66d6-997a-4672-8f7a-0d0f55630472` (ADMIN), "
        "company `bbb0618c-60f7-4f16-8d1d-66c7b1e0008c` "
        "(Shaheda Begum's Workspace)"
    )
    lines.append("")
    lines.append("## 1. Exact deterministic hash")
    lines.append("")
    lines.append("```text")
    lines.append(f"Batch ID:                          {BATCH_ID}")
    lines.append(f"Authoritative SHA-256:             {final_checks['authoritative_hash']}")
    lines.append(f"Independent Python recomputation:  {final_checks['independent_python_hash']}")
    lines.append(f"Corrected offline candidate:       {final_checks['offline_candidate_hash']}")
    lines.append(f"Canonical payload bytes (UTF-8):   {final_checks['canonical_bytes']}")
    lines.append("Hash contract:                     IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text")
    lines.append("```")
    lines.append("")
    lines.append(
        "The authoritative value is returned by `import_batch_payload_hash`. "
        "The independent value is SHA-256 over the exact canonical text exported "
        "from `import_records`. The corrected offline candidate is SHA-256 over "
        "the byte-identical preview text. All three match."
    )
    lines.append("")
    lines.append(
        "The first staging run produced this same authoritative hash, but the "
        f"initial offline candidate was `{INITIAL_OFFLINE_HASH}` because it "
        "ordered the canonical `flags` array by Python codepoint while PostgreSQL "
        "uses the `en_US.UTF-8` database collation. The offline canonicalizer was "
        "corrected to the database's exact 76-flag order and rebuilt; the "
        "corrected canonical text is byte-identical to the DB export. The initial "
        "24/26 checks are preserved in `db-checks-initial-offline-order.json`. "
        "No staged or business data was changed by this correction."
    )
    lines.append("")
    lines.append("## 2. Record counts and eligibility")
    lines.append("")
    lines.append("| Entity | Records | Eligible | Staged-only | Held | Blocked |")
    lines.append("|---|---:|---:|---:|---:|---:|")
    for entity in [
        "PROJECT",
        "CUSTOMER",
        "PROPERTY",
        "BMR_HEADER",
        "BOOKING",
        "SCHEDULE_ROW",
    ]:
        subset = [r for r in records if r["entity_type"] == entity]
        lines.append(
            f"| {entity} | {len(subset)} | "
            f"{sum(1 for r in subset if r['eligibility']=='ELIGIBLE')} | "
            f"{sum(1 for r in subset if r['eligibility']=='STAGED_ONLY')} | "
            f"{sum(1 for r in subset if r['eligibility']=='HELD')} | "
            f"{sum(1 for r in subset if r['eligibility']=='BLOCKED')} |"
        )
    lines.append("| **Total** | **300** | **33** | **171** | **95** | **1** |")
    lines.append("")
    lines.append(
        "**33 eligible business records** = 8 customers + 9 properties + 8 BMR "
        "headers + 8 bookings. **23 held business records** + **72 held schedule "
        "rows** = **95 held records**. **171 schedule rows** are staged for review "
        "only. The single synthetic project is blocked. **0 source records were "
        "excluded or dropped.**"
    )
    lines.append("")
    lines.append(
        "The 8 eligible accounts are BMR 105, 107, 113, 114, 115, 126, 127, and "
        "147. The 5 held accounts are BMR 101, BMR 111, BMR/TMR 315/1908, "
        "BMR/TMR 155/1912, and BMR 1929."
    )
    lines.append("")
    lines.append("## 3. Account-level preview")
    lines.append("")
    lines.append(
        "| Account | Customer | BMR | Plots | Disposition | Booking term (BDT) | Schedule rows | Row amount (BDT) | Hold / reason |"
    )
    lines.append("|---|---|---|---|---|---:|---:|---:|---|")
    for account, subset in by_account.items():
        business = [r for r in subset if r["entity_type"] != "SCHEDULE_ROW"]
        customer = next(
            (r for r in business if r["entity_type"] == "CUSTOMER"), None
        )
        bmr = next((r for r in business if r["entity_type"] == "BMR_HEADER"), None)
        props = [r for r in business if r["entity_type"] == "PROPERTY"]
        disp = "HELD" if any(r["eligibility"] == "HELD" for r in business) else "ELIGIBLE"
        reason = HELD_REASON_SHORT.get(
            account, "Eligible under the approved mapping; project name remains blocked (decision a)."
        )
        rec = recon_by_account[account]
        lines.append(
            f"| `{account}` | {md(customer['payload']['full_name']) if customer else '—'} | "
            f"`{md(bmr['payload']['bmr_number']) if bmr else '—'}` | "
            f"{', '.join('`'+md(p['payload']['plot_number'])+'`' for p in props)} | "
            f"{disp} | {rec['booking_term_bdt']} | {rec['schedule_rows']} | "
            f"{rec['schedule_amount_bdt']} | {md(reason)} |"
        )
    lines.append("")
    lines.append("## 4. What is eligible, held, or blocked")
    lines.append("")
    lines.append("### Eligible subset (33 business records)")
    lines.append("")
    lines.append(
        "These records validate structurally under the approved mapping. They are "
        "**not applyable yet** because every one of them depends on the blocked "
        "project. No property or BMR header is created while the project name is "
        "unresolved."
    )
    lines.append("")
    lines.append(
        "| Account | Customer | Plots | Booking date | Booking term (BDT) | Staged schedule rows |"
    )
    lines.append("|---|---|---|---|---:|---:|")
    for account in [
        "PDF-P03-BMR105",
        "PDF-P05-BMR107",
        "PDF-P07-BMR113",
        "PDF-P08-BMR114",
        "PDF-P09-BMR115",
        "PDF-P10-BMR126",
        "PDF-P11-BMR127",
        "PDF-P12-BMR147",
    ]:
        subset = by_account[account]
        customer = next(r for r in subset if r["entity_type"] == "CUSTOMER")
        props = [r for r in subset if r["entity_type"] == "PROPERTY"]
        booking = next(r for r in subset if r["entity_type"] == "BOOKING")
        sched = [r for r in subset if r["entity_type"] == "SCHEDULE_ROW"]
        lines.append(
            f"| `{account}` | {md(customer['payload']['full_name'])} | "
            f"{', '.join('`'+md(p['payload']['plot_number'])+'`' for p in props)} | "
            f"{booking['payload']['booking_date_iso']} | "
            f"{booking['payload']['booking_amount']} | {len(sched)} |"
        )
    lines.append("")
    lines.append("### Held subset (23 business records + 72 schedule rows)")
    lines.append("")
    lines.append(
        "All held records are preserved in staging with full provenance and "
        "`HELD_*` flags. The dry run reports them as blocking, as intended. No held "
        "customer, property, header, booking, payment, or installment is created."
    )
    lines.append("")
    lines.append(
        "| Account | BMR | Held business records | Held schedule rows | Reason |"
    )
    lines.append("|---|---|---:|---:|---|")
    for account in [
        "PDF-P01-BMR101",
        "PDF-P06-BMR111",
        "PDF-P13-BMR315-TMR1908",
        "PDF-P14-BMR155-TMR1912",
        "PDF-P15-BMR1929",
    ]:
        subset = by_account[account]
        business = [r for r in subset if r["entity_type"] != "SCHEDULE_ROW"]
        sched = [r for r in subset if r["entity_type"] == "SCHEDULE_ROW"]
        bmr = next(r for r in business if r["entity_type"] == "BMR_HEADER")
        lines.append(
            f"| `{account}` | `{md(bmr['payload']['bmr_number'])}` | "
            f"{len(business)} | {len(sched)} | {md(HELD_REASON_SHORT[account])} |"
        )
    lines.append("")
    lines.append("### Specific review notes")
    lines.append("")
    lines.append(
        "- BMR 147's phone `011212167` is a 9-digit warning. It is non-blocking; "
        "the account remains eligible under the approved manifest."
    )
    lines.append(
        "- BMR 127 and BMR/TMR 315/1908 both print the customer name "
        "`আব্দুল মালেক`, but their father, address, phone, and plot differ. They "
        "remain two separate customers; the identifier-conflict check passed."
    )
    lines.append(
        "- BMR 111, 115, and 315 are multi-plot accounts. Each keeps one "
        "account-level BOOKING whose `property_refs` lists every plot and whose "
        "`property_ref` points to the primary plot. The current apply RPC links "
        "one property per booking, so the extra-plot relationship is flagged "
        "`MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY` and remains an apply-path gap; "
        "it is not silently split."
    )
    lines.append(
        "- BMR 101 preserves both phone readings (`638638`, `০১৮১৯৭৩২৭৪১৭`) and "
        "both katha readings (`8`, `4`) with phone and size null. BMR 155 "
        "preserves the same katha conflict. Both accounts remain held."
    )
    lines.append(
        "- All 243 schedule rows are written terms, not official payments, "
        "installments, allocations, or receipts. `booking_money_received` is 0 "
        "on every booking."
    )
    lines.append("")
    lines.append("### Blocked project (1 record)")
    lines.append("")
    lines.append(
        "The synthetic project `IMPORT-PROJECT-01` has `name: null`. The dry run's "
        "specific error is **`project name is missing (decision a)`**. The project "
        "record deliberately carries no `HELD`/`BLOCKED` flag so the error "
        "identifies the exact unresolved decision rather than a generic hold."
    )
    lines.append("")
    lines.append("## 5. Financial reconciliation")
    lines.append("")
    lines.append("| Item | All 13 accounts | Eligible 8 accounts | Held 5 accounts |")
    lines.append("|---|---:|---:|---:|")
    lines.append(
        f"| Booking terms (BDT) | {b['all_bdt']} | {b['eligible_bdt']} | {b['held_bdt']} |"
    )
    lines.append(
        f"| Booking money received (BDT) | {b['booking_money_received_bdt']} | "
        f"{b['booking_money_received_bdt']} | {b['booking_money_received_bdt']} |"
    )
    lines.append(
        f"| Schedule rows | {s['all_rows']} | {s['eligible_rows']} | {s['held_rows']} |"
    )
    lines.append(
        f"| Schedule row amounts (BDT) | {s['all_staged_amount_bdt']} | "
        f"{s['eligible_amount_bdt']} | {s['held_amount_bdt']} |"
    )
    written_all = int(s["eligible_written_installment_terms_bdt"]) + int(
        s["held_written_installment_terms_bdt"]
    )
    lines.append(
        f"| — written installment terms (BDT) | {written_all} | "
        f"{s['eligible_written_installment_terms_bdt']} | "
        f"{s['held_written_installment_terms_bdt']} |"
    )
    lines.append(
        f"| — outside-table cheque notes (BDT) | {s['outside_table_cheque_notes_bdt']} | "
        f"{s['outside_table_cheque_notes_bdt']} | 0 |"
    )
    lines.append(
        f"| — forfeiture adjustment (BDT) | {s['forfeiture_bdt']} | 0 | {s['forfeiture_bdt']} |"
    )
    lines.append(f"| — refund (BDT) | {s['refund_bdt']} | 0 | {s['refund_bdt']} |")
    lines.append("")
    lines.append(
        "**Every schedule row is a written term, not a receipt.** No official "
        "payment, installment, allocation, refund, or receipt is created. "
        "`booking_money_received` is 0 on every booking. The 94,000 BDT of "
        "outside-table cheque notes are preserved as staged notes only. The 2,350 "
        "BDT forfeiture and 23,080 BDT refund are held inside the cancelled "
        "155/1912 account and are not reconciled or posted."
    )
    lines.append("")
    lines.append("## 6. Checks and dry-run result")
    lines.append("")
    lines.append(
        f"- Offline checks: **{builder_checks['summary']['passed']}/"
        f"{builder_checks['summary']['total']} passed**, "
        f"{builder_checks['summary']['failed']} failed."
    )
    lines.append(
        f"- Reconciliation checks: **{final_checks['reconciliation_checks']['passed']}/"
        f"{final_checks['reconciliation_checks']['total']} passed**, "
        f"{final_checks['reconciliation_checks']['failed']} failed."
    )
    lines.append(
        f"- Database checks: **{final_checks['summary']['passed']}/"
        f"{final_checks['summary']['total']} passed**, "
        f"{final_checks['summary']['failed']} failed."
    )
    lines.append(
        "- Dry run: **300 records**, **204 VALIDATED**, **96 ERROR**; batch "
        f"status **{db_summary['batch']['status']}**."
    )
    lines.append(
        "- Blocking errors: **1** specific project-name error and **95** held-record "
        "errors. The complete ref/error map is in `db-preview.json` and "
        "`db-checks.json`."
    )
    lines.append("")
    lines.append("### Per-entity status split")
    lines.append("")
    lines.append("| Entity | VALIDATED | ERROR |")
    lines.append("|---|---:|---:|")
    for entity in [
        "PROJECT",
        "CUSTOMER",
        "PROPERTY",
        "BMR_HEADER",
        "BOOKING",
        "SCHEDULE_ROW",
    ]:
        row = db_summary["entity_status_counts"].get(entity, {})
        lines.append(
            f"| {entity} | {row.get('VALIDATED', 0)} | {row.get('ERROR', 0)} |"
        )
    lines.append("")
    lines.append("### Duplicate-reference groups (kept as separate rows)")
    lines.append("")
    lines.append("| Account | Type | Value | Rows | Kept separate |")
    lines.append("|---|---|---|---|---|")
    for group in builder_checks["duplicate_reference_detail"]:
        lines.append(
            f"| `{group['account']}` | {group['type']} | `{group['value']}` | "
            f"{', '.join(group['expected_rows'])} | "
            f"{'YES' if group['kept_separate'] else 'NO'} |"
        )
    lines.append("")
    lines.append("### Shared IMR values (kept account-scoped)")
    lines.append("")
    lines.append("| IMR | Accounts | Staged rows per account | Kept separate |")
    lines.append("|---|---|---|---|")
    for group in builder_checks["shared_imr_detail"]:
        detail = ", ".join(
            f"{p['account']}={p['staged_rows']}" for p in group["present"]
        )
        lines.append(
            f"| `{group['imr']}` | {', '.join(group['accounts'])} | {detail} | "
            f"{'YES' if group['kept_separate'] else 'NO'} |"
        )
    lines.append("")
    lines.append("## 7. Business-integrity proof")
    lines.append("")
    lines.append(
        "The whole-database business baseline covers 22 tables: customers, phone "
        "numbers, projects, properties, BMR accounts/links/documents, payments, "
        "installments, allocations, refunds, adjustments, charges, ownership "
        "history, nominees, land registrations/plots, deleted records, and the "
        "cancellation marker."
    )
    lines.append("")
    lines.append(
        "- Whole-DB business baseline before vs after: **unchanged** (counts and "
        "row MD5s identical)."
    )
    lines.append("- Target tenant business counts: **all zero before and after**.")
    lines.append("- `created_entity_id` non-null on staged records: **0**.")
    lines.append("- Batch approval fields: **all null**; status **DRAFT**.")
    lines.append(
        "- Only `import_batches`, `import_records`, `import_runs`, and "
        "`audit_logs` changed. Audit delta: 1 batch-create + 300 stage + 1 "
        "dry-run = **302 rows**."
    )
    lines.append("")
    lines.append("## 8. What was not done")
    lines.append("")
    lines.append("- `approve_import_batch` was **not** called.")
    lines.append("- `apply_import_batch` was **not** called.")
    lines.append(
        "- No customer, project, property, BMR header, booking, payment, "
        "installment, or allocation was created or modified."
    )
    lines.append(
        "- No project name was invented; the project remains `name: null` under "
        "decision (a)."
    )
    lines.append(
        "- No held account or held schedule row was promoted into the eligible "
        "subset."
    )
    lines.append(
        "- No localization change was mixed into the import payload. The Bengali "
        "`Schedule pending` label and property-detail localization remain "
        "separate Phase 1 gaps."
    )
    lines.append("")
    lines.append("## 9. Review and approval gate")
    lines.append("")
    lines.append("The complete record-level preview is in:")
    lines.append("")
    lines.append(
        "- `g2-preview.json` — full preview object with all 300 records and "
        "canonical staging records."
    )
    lines.append(
        "- `g2-records.csv` — one row per record with source, normalized, "
        "financial, relationship, payload, and raw payload values."
    )
    lines.append("- `G2-RECORD-PREVIEW.md` — human-readable record-level register.")
    lines.append(
        "- `db-preview.json` — the authoritative dry-run result and "
        "blocking-error map."
    )
    lines.append(
        "- `db-staged-records.json` — the exact staged rows exported from the "
        "database."
    )
    lines.append(
        "- `g2-checks.json`, `db-checks.json`, `g2-reconciliation.json` — "
        "machine-readable checks and reconciliation."
    )
    lines.append(
        "- `db-baseline-before.txt`, `db-baseline-after.txt` — integrity proof."
    )
    lines.append("")
    lines.append(
        f"**Actual import requires separate explicit approval of this complete "
        f"payload and the matching SHA-256 "
        f"`{final_checks['authoritative_hash']}`.** Until that approval is given, "
        f"the batch stays in DRAFT and nothing is applied."
    )
    lines.append("")
    (BASE / "G2-PREVIEW-REPORT.md").write_text("\n".join(lines), encoding="utf-8")


def write_postrun_note(final_checks: dict, db_summary: dict) -> None:
    lines = [
        "# G2 post-run verification note",
        "",
        "**Read-only post-run verification. No approval, no apply, no business write.**",
        "",
        "## Result",
        "",
        f"- Authoritative SHA-256: `{final_checks['authoritative_hash']}`",
        f"- Independent Python hash: `{final_checks['independent_python_hash']}`",
        f"- Corrected offline candidate: `{final_checks['offline_candidate_hash']}`",
        f"- Canonical bytes: {final_checks['canonical_bytes']}",
        f"- Database checks: {final_checks['summary']['passed']}/{final_checks['summary']['total']} passed",
        f"- Batch status: `{db_summary['batch']['status']}`",
        "- Dry run: 300 records, 204 VALIDATED, 96 ERROR",
        "- Blocking errors: 1 project-name error, 95 held-record errors",
        "",
        "## Initial mismatch and correction",
        "",
        f"The first staging run produced the authoritative hash "
        f"`{EXPECTED_HASH}`. The initial offline candidate was "
        f"`{INITIAL_OFFLINE_HASH}` and the initial database checks were 24/26.",
        "",
        "Root cause: the approved hash function builds the canonical `flags` "
        "array with `array_agg(distinct f order by f)`. PostgreSQL orders that "
        "text under the database collation, which is `en_US.UTF-8` here. The "
        "offline builder initially used Python's codepoint sort, which places "
        "uppercase flags before lowercase flags. The staged records were correct; "
        "only the offline prediction text differed.",
        "",
        "Correction: the exact database flag order (76 distinct flags) was "
        "embedded in `g2_build.py`, the offline artifacts were rebuilt, and the "
        "corrected canonical text was compared to the database export "
        "byte-for-byte. It matches. The corrected offline candidate now equals "
        "the authoritative hash. No staged row and no business row was changed.",
        "",
        "The initial 24/26 checks file is preserved as "
        "`db-checks-initial-offline-order.json`. The final 33/33 checks are in "
        "`db-checks.json`.",
        "",
        "The `g2-stage.sql` artifact was regenerated with the corrected flag order "
        "after the initial staging. It stages the same 300 semantic records; the "
        "exact executed flag arrays are preserved in `db-staged-records.json`.",
        "",
        "The `flags` column is an unordered set. The database stores the stage "
        "input order, while the canonical hash and the final reports render it in "
        "the database collation order. No flag membership changed.",
        "",
    ]
    (BASE / "G2-POSTRUN-VERIFICATION.md").write_text(
        "\n".join(lines), encoding="utf-8"
    )


EVIDENCE_ROLES = [
    ("G2-PREVIEW-REPORT.md", "Final human-readable dry-run report"),
    ("G2-POSTRUN-VERIFICATION.md", "Hash mismatch root-cause and correction note"),
    ("g2-preview.json", "Full 300-record preview and canonical staging records"),
    ("g2-records.json", "Machine-readable record array"),
    ("g2-records.csv", "Flat record-level register"),
    ("G2-RECORD-PREVIEW.md", "Human-readable record register"),
    ("g2-canonical-payload.json", "Corrected offline canonical payload text"),
    ("db-canonical-payload.json", "Canonical payload text exported from the DB"),
    ("g2-checks.json", "48 offline duplicate/relationship/financial checks"),
    ("g2-reconciliation.json", "Financial reconciliation and 5 checks"),
    ("db-checks.json", "Final 33 database checks"),
    ("db-checks-initial-offline-order.json", "Initial 24/26 checks before flag-order correction"),
    ("db-preview.json", "Authoritative dry-run result and error map"),
    ("db-summary.json", "Batch, status, run, view, and audit summary"),
    ("db-staged-records.json", "Exact 300 staged records exported from the DB"),
    ("db-hash.txt", "Authoritative database SHA-256"),
    ("g2-offline-hash.txt", "Corrected offline candidate and canonical byte count"),
    ("db-flag-order.json", "Database collation order for the 76 flags"),
    ("db-baseline-before.txt", "Whole-DB business baseline before staging"),
    ("db-baseline-after.txt", "Whole-DB business baseline after staging"),
    ("db-target-tenant-before.txt", "Target tenant counts before staging"),
    ("db-target-tenant-after.txt", "Target tenant counts after staging"),
    ("db-prechecks.json", "Actor, company, schema, staging, and identity prechecks"),
    ("db-identity-payload-check.json", "Exact normalized-payload customer identity check"),
    ("g2-stage.sql", "Create + stage script built from the 300 records"),
    ("g2_build.py", "Deterministic offline builder"),
    ("g2_execute.py", "Single staging/dry-run/hash/integrity driver"),
    ("g2_verify.py", "Read-only final verification"),
    ("db-stage-run.log", "Stage RPC execution log"),
    ("db-preview-run.log", "Dry-run RPC execution log"),
    ("db-hash-run.log", "Authoritative hash query log"),
    ("db-canonical-export.log", "Canonical payload export log"),
    ("db-full-export.log", "Full staged-record export log"),
    ("db-summary-query.log", "Summary query log"),
]


def write_evidence_index() -> None:
    lines = [
        "# G2 evidence index",
        "",
        "All paths are relative to "
        "`test-artifacts/import-batch-20261028/migration-review/execution/g2-20261109/`.",
        "",
        "| File | Role | Bytes | SHA-256 |",
        "|---|---|---:|---|",
    ]
    for name, role in EVIDENCE_ROLES:
        path = BASE / name
        if not path.exists():
            continue
        lines.append(
            f"| `{name}` | {role} | {path.stat().st_size} | `{sha256_file(name)}` |"
        )
    lines.append("")
    (BASE / "G2-EVIDENCE-INDEX.md").write_text(
        "\n".join(lines), encoding="utf-8"
    )


def write_sha256sums() -> None:
    curated = [
        name for name, _ in EVIDENCE_ROLES
    ] + [
        "G2-EVIDENCE-INDEX.md",
        "SHA256SUMS.txt",
    ]
    db_files = sorted(
        p.name for p in BASE.glob("db-*") if p.is_file()
    )
    names = sorted(set(curated + db_files))
    lines = []
    for name in names:
        if name == "SHA256SUMS.txt":
            continue
        path = BASE / name
        if not path.exists():
            continue
        lines.append(f"{sha256_file(name)}  {name}")
    (BASE / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")


def main() -> None:
    checks_path = BASE / "db-checks.json"
    initial_path = BASE / "db-checks-initial-offline-order.json"
    if checks_path.exists() and not initial_path.exists():
        initial_path.write_text(checks_path.read_text(encoding="utf-8"), encoding="utf-8")

    builder_preview = read_json("g2-preview.json")
    builder_checks = read_json("g2-checks.json")
    builder_recon = read_json("g2-reconciliation.json")
    db_summary = read_json("db-summary.json")
    db_preview = read_json("db-preview.json")
    db_staged = read_json("db-staged-records.json")
    offline_canonical = read_text("g2-canonical-payload.json")
    db_canonical = read_text("db-canonical-payload.json")
    db_hash = read_text("db-hash.txt").strip()

    independent_hash = sha256_text(
        "IMPORT-BATCH-V1|" + BATCH_ID + "|" + db_canonical
    )
    offline_hash = sha256_text(
        "IMPORT-BATCH-V1|" + BATCH_ID + "|" + offline_canonical
    )

    final_checks = build_checks(
        builder_preview,
        builder_checks,
        builder_recon,
        db_summary,
        db_preview,
        db_staged,
        offline_canonical,
        db_canonical,
        db_hash,
        independent_hash,
        offline_hash,
    )
    (BASE / "db-checks.json").write_text(
        json.dumps(final_checks, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    write_report(
        builder_preview,
        builder_checks,
        builder_recon,
        db_summary,
        db_preview,
        final_checks,
    )
    write_postrun_note(final_checks, db_summary)
    write_evidence_index()
    write_sha256sums()

    print("authoritative hash:", db_hash)
    print("independent hash:  ", independent_hash)
    print("offline hash:      ", offline_hash)
    print("db checks:", final_checks["summary"])
    print("offline checks:", builder_checks["summary"])
    print("reconciliation:", final_checks["reconciliation_checks"])
    print("batch status:", db_summary["batch"]["status"])
    print("status counts:", db_summary["status_counts"])
    print("blocking categories:", final_checks["blocking_error_categories"])
    if final_checks["summary"]["failed"]:
        failures = [
            c for c in final_checks["checks"] if c["status"] != "PASS"
        ]
        raise SystemExit(
            "Final verification failed:\n"
            + "\n".join(
                f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}"
                for c in failures
            )
        )


if __name__ == "__main__":
    main()
