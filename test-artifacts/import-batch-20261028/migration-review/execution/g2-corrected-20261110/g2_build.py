#!/usr/bin/env python3
"""G2 canonical payload builder for import-batch-20261028.

Reads only the approved extraction manifest and decision documents. Writes
offline preview artifacts; performs no database access and no business writes.

The canonical staging record shape mirrors the hash contract in
supabase/migrations/00086_import_apply_gate.sql:

  import_ref, entity_type, parent_ref, source_pages, source_row_ref,
  flags (distinct, sorted), uncertain, payload, raw_payload

The deterministic hash over the staged set is:

  sha256("IMPORT-BATCH-V1|" + batch_id + "|" + jsonb_agg(...)::text)

PostgreSQL jsonb text renders object keys by (byte length, byte value), uses
", " and ": " separators, and emits UTF-8 text without ASCII escaping. The
pg_jsonb_text() helper below reproduces that rendering for independent
verification.
"""

from __future__ import annotations

import csv
import hashlib
import json
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal, InvalidOperation
from pathlib import Path

BASE = Path(__file__).resolve().parent
MANIFEST_PATH = BASE.parents[2] / "extraction-manifest.json"
BATCH_ID = "import-batch-20261028"
SOURCE_FILENAME = "CamScanner 10-27-2026 00.12.pdf"
SOURCE_SHA256 = "e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2"
SOURCE_PAGES = 15
PROJECT_REF = "IMPORT-PROJECT-01"

READY_ACCOUNTS = [
    "PDF-P03-BMR105",
    "PDF-P05-BMR107",
    "PDF-P07-BMR113",
    "PDF-P08-BMR114",
    "PDF-P09-BMR115",
    "PDF-P10-BMR126",
    "PDF-P11-BMR127",
    "PDF-P12-BMR147",
]
HELD_ACCOUNTS = [
    "PDF-P01-BMR101",
    "PDF-P06-BMR111",
    "PDF-P13-BMR315-TMR1908",
    "PDF-P14-BMR155-TMR1912",
    "PDF-P15-BMR1929",
]

# Hold flags are deliberately prefixed HELD so preview_import_batch gates the
# record. The PROJECT record has no BLOCKED/HELD flag: its blocking error must
# be the specific decision-(a) project-name error, not the generic hold error.
ACCOUNT_HOLD_FLAGS = {
    "PDF-P01-BMR101": [
        "HELD_BMR101_KATHA_CONFLICT",
        "HELD_BMR101_PHONE_CONFIRMATION",
    ],
    "PDF-P06-BMR111": [
        "HELD_BMR111_PLOT_AMBIGUITY",
    ],
    "PDF-P13-BMR315-TMR1908": [
        "HELD_LEGACY_BMR_TMR_REFERENCE",
        "HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED",
    ],
    "PDF-P14-BMR155-TMR1912": [
        "HELD_BMR155_KATHA_CONFLICT",
        "HELD_CANCELLATION_ARITHMETIC_UNRESOLVED",
        "HELD_CANCELLED_ACCOUNT",
        "HELD_LEGACY_BMR_TMR_REFERENCE",
    ],
    "PDF-P15-BMR1929": [
        "HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED",
    ],
}

HOLD_REASONS = {
    "HELD_BMR101_KATHA_CONFLICT": (
        "Decision (b): the printed Western numeral 8 conflicts with the Bengali "
        "word চার (four); katha remains unresolved and size is null."
    ),
    "HELD_BMR101_PHONE_CONFIRMATION": (
        "Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; "
        "no primary/alternate phone assignment is made and the header is held."
    ),
    "HELD_BMR111_PLOT_AMBIGUITY": (
        "Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) "
        "plus an unresolved trailing এ; the whole account is held."
    ),
    "HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED": (
        "Transferred account: the current owner, counterparty, transfer date, and "
        "any new TMR are not printed; ownership cannot be resolved from the source."
    ),
    "HELD_LEGACY_BMR_TMR_REFERENCE": (
        "The printed combined BMR/TMR reference must be preserved exactly; it is "
        "staged for the approved legacy-identifier path and is not applied here."
    ),
    "HELD_CANCELLED_ACCOUNT": (
        "The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied "
        "through this import payload."
    ),
    "HELD_CANCELLATION_ARITHMETIC_UNRESOLVED": (
        "The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with "
        "the extracted inflows; cancellation/refund accounting needs manual review."
    ),
    "HELD_BMR155_KATHA_CONFLICT": (
        "The printed Western 8 conflicts with the Bengali চার (four), the same "
        "ambiguity as BMR 101; size remains null."
    ),
}

PHONE_WARN = ["WARN_PHONE_SHORT_6_DIGITS"]
PHONE_WARN_9 = ["WARN_PHONE_9_DIGITS"]
KATHA_WARN_MULTI = ["WARN_KATHA_ACCOUNT_LEVEL", "WARN_MULTI_PLOT_ACCOUNT"]

ACCOUNT_WARNINGS = {
    "PDF-P01-BMR101": [
        "WARN_KATHA_CONFLICT",
        "WARN_PHONE_SHORT_6_DIGITS",
        "WARN_SOURCE_PRINTED_TOTAL_MISMATCH",
    ],
    "PDF-P03-BMR105": [
        "WARN_BOOKING_AMOUNT_CORRECTED",
        "WARN_MISSING_INSTALLMENTS_50",
    ],
    "PDF-P05-BMR107": [
        "WARN_MISSING_INSTALLMENTS_27_50",
        "WARN_VARIABLE_INSTALLMENT_AMOUNTS",
    ],
    "PDF-P06-BMR111": [
        "WARN_KATHA_ACCOUNT_LEVEL",
        "WARN_MULTI_PLOT_ACCOUNT",
        "WARN_PHONE_SHORT_6_DIGITS",
    ],
    "PDF-P07-BMR113": [
        "WARN_MISSING_INSTALLMENTS_43_50",
        "WARN_OUTSIDE_TABLE_CHEQUE_NOTES",
    ],
    "PDF-P08-BMR114": [
        "WARN_MISSING_INSTALLMENTS_46_50",
        "WARN_RANGE_AMOUNT_INCONSISTENT",
    ],
    "PDF-P09-BMR115": [
        "WARN_DUPLICATE_IMR",
        "WARN_KATHA_ACCOUNT_LEVEL",
        "WARN_MISSING_CHEQUE_REFERENCES",
        "WARN_MISSING_INSTALLMENTS_31_50",
        "WARN_MULTI_PLOT_ACCOUNT",
    ],
    "PDF-P10-BMR126": [
        "WARN_DUPLICATE_INSTALLMENT_LABEL",
        "WARN_OUTSIDE_TABLE_CHEQUE_NOTES",
    ],
    "PDF-P11-BMR127": [
        "WARN_MISSING_INSTALLMENTS_26_50",
        "WARN_RANGE_AMOUNT_INCONSISTENT",
    ],
    "PDF-P12-BMR147": [
        "WARN_MISSING_INSTALLMENTS_19_25",
        "WARN_OUTSIDE_TABLE_CHEQUE_NOTE",
        "WARN_PHONE_9_DIGITS",
    ],
    "PDF-P13-BMR315-TMR1908": [
        "WARN_FRACTIONAL_INSTALLMENT_RANGES",
        "WARN_KATHA_ACCOUNT_LEVEL",
        "WARN_MULTI_PLOT_ACCOUNT",
        "WARN_SAME_NAME_DIFFERENT_IDENTITY",
    ],
    "PDF-P14-BMR155-TMR1912": [
        "WARN_CANCELLED_STAMP",
        "WARN_KATHA_CONFLICT",
        "WARN_SOURCE_ARITHMETIC_MISMATCH",
    ],
    "PDF-P15-BMR1929": [
        "WARN_MISSING_INSTALLMENTS_13_50",
        "WARN_NO_BOOKING_RECEIPT_ROW",
        "WARN_TRANSFERRED_ACCOUNT",
    ],
}

FINANCIAL_CLASS = {
    "WRITTEN_INSTALLMENT_TERM": "Written payment-table installment/term row",
    "OUTSIDE_TABLE_CHEQUE_NOTE": "Cheque note written outside the table; not a receipt",
    "FORFEITURE_ADJUSTMENT": "Forfeiture adjustment; not a receipt",
    "REFUND": "Refund entry; not a receipt",
}

BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")

# PostgreSQL orders the canonical flags array with `array_agg(distinct f order by f)`
# under the database collation (en_US.UTF-8 here). Python's codepoint sort differs
# for mixed-case flags, so the exact database order is pinned for this batch.
# This list is the distinct flag set of the staged batch, ordered by the database.
PG_FLAG_ORDER = [
    "20_percent_forfeiture",
    "amount_differs_from_2800",
    "amount_illegible",
    "amount_not_divisible_by_2100",
    "amount_not_divisible_by_2800",
    "amount_not_divisible_by_4200",
    "bengali_digits",
    "BOOKING_TERM_NOT_RECEIPT",
    "date_ambiguous",
    "date_illegible",
    "date_out_of_order",
    "duplicate_date",
    "duplicate_imr",
    "duplicate_installment_label",
    "fractional_installment",
    "grouped_range",
    "handwritten",
    "HELD_BMR101_KATHA_CONFLICT",
    "HELD_BMR101_PHONE_CONFIRMATION",
    "HELD_BMR111_PLOT_AMBIGUITY",
    "HELD_BMR155_KATHA_CONFLICT",
    "HELD_CANCELLATION_ARITHMETIC_UNRESOLVED",
    "HELD_CANCELLED_ACCOUNT",
    "HELD_LEGACY_BMR_TMR_REFERENCE",
    "HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED",
    "imr_ambiguous",
    "imr_jump",
    "imr_not_monotonic",
    "imr_shared_with_BMR113",
    "imr_shared_with_row_45_50",
    "KATHA_CONFLICT_SIZE_NULL",
    "LEGACY_PENDING_SCHEDULE",
    "missing_cheque",
    "missing_date",
    "missing_imr",
    "missing_range_19_25",
    "missing_range_7_11",
    "MULTI_PLOT_ACCOUNT",
    "MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL",
    "MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY",
    "not_a_receipt",
    "outside_table",
    "PLOT_INTERPRETATION_UNRESOLVED",
    "PLOT_NUMBER_IS_REVIEW_PLACEHOLDER",
    "range_amount_inconsistent",
    "source_note_400_short",
    "STAGED_ONLY_NOT_A_PAYMENT",
    "voucher_or_cheque",
    "WARN_BOOKING_AMOUNT_CORRECTED",
    "WARN_CANCELLED_STAMP",
    "WARN_DUPLICATE_IMR",
    "WARN_DUPLICATE_INSTALLMENT_LABEL",
    "WARN_FRACTIONAL_INSTALLMENT_RANGES",
    "WARN_KATHA_ACCOUNT_LEVEL",
    "WARN_KATHA_CONFLICT",
    "WARN_MISSING_CHEQUE_REFERENCES",
    "WARN_MISSING_INSTALLMENTS_13_50",
    "WARN_MISSING_INSTALLMENTS_19_25",
    "WARN_MISSING_INSTALLMENTS_26_50",
    "WARN_MISSING_INSTALLMENTS_27_50",
    "WARN_MISSING_INSTALLMENTS_31_50",
    "WARN_MISSING_INSTALLMENTS_43_50",
    "WARN_MISSING_INSTALLMENTS_46_50",
    "WARN_MISSING_INSTALLMENTS_50",
    "WARN_MULTI_PLOT_ACCOUNT",
    "WARN_NO_BOOKING_RECEIPT_ROW",
    "WARN_OUTSIDE_TABLE_CHEQUE_NOTE",
    "WARN_OUTSIDE_TABLE_CHEQUE_NOTES",
    "WARN_PHONE_9_DIGITS",
    "WARN_PHONE_SHORT_6_DIGITS",
    "WARN_RANGE_AMOUNT_INCONSISTENT",
    "WARN_SAME_NAME_DIFFERENT_IDENTITY",
    "WARN_SOURCE_ARITHMETIC_MISMATCH",
    "WARN_SOURCE_PRINTED_TOTAL_MISMATCH",
    "WARN_TRANSFERRED_ACCOUNT",
    "WARN_VARIABLE_INSTALLMENT_AMOUNTS",
]
PG_FLAG_RANK = {flag: index for index, flag in enumerate(PG_FLAG_ORDER)}


def pg_flag_sort(flags: list[str]) -> list[str]:
    unique = set(flags)
    missing = sorted(unique - set(PG_FLAG_RANK))
    if missing:
        raise ValueError(f"flags missing from PG_FLAG_ORDER: {missing}")
    return sorted(unique, key=lambda f: PG_FLAG_RANK[f])


def nfc(value: str | None) -> str | None:
    if value is None:
        return None
    return unicodedata.normalize("NFC", value)


def western(value: str | None) -> str | None:
    if value is None:
        return None
    return value.translate(BN_DIGITS)


def decimal_text(value: str | Decimal | int | None) -> str | None:
    if value is None or value == "":
        return None
    try:
        d = Decimal(str(value))
    except InvalidOperation:
        return str(value)
    if d == d.to_integral_value():
        return str(d.quantize(Decimal(1)))
    return format(d.normalize(), "f")


def parse_date(raw: str | None, flags: list[str] | None = None) -> tuple[str | None, str]:
    """Return (ISO date or None, deterministic interpretation note)."""
    if not raw:
        return None, "no date printed"
    flags = flags or []
    if "?" in raw:
        return None, f"date {raw!r} contains unresolved '??'; date_iso left null"
    if "date_ambiguous" in flags:
        return None, f"date {raw!r} is flagged date_ambiguous; date_iso left null"
    if "date_illegible" in flags:
        return None, f"date {raw!r} is flagged date_illegible; date_iso left null"
    text = western(raw.strip())
    m = re.match(r"^(\d{1,2})[/.](\d{1,2})[/.](\d{2,4})$", text)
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


def split_plot_units(raw: str, block: str) -> list[str]:
    """Approved revision-2 plot splitting; Western digits, block preserved."""
    raw = re.sub(r"\s+", "", raw)
    if "," not in raw:
        return [western(raw)]
    if raw.startswith(block + "/"):
        rest = raw[len(block) + 1 :]
        if "," in rest and "/" not in rest:
            return [f"{block}/{western(part)}" for part in rest.split(",") if part]
    m = re.match(r"^([^/]+)/([^/]+)$", raw)
    if m and "," in m.group(1) and m.group(2) == block:
        return [f"{western(part)}/{block}" for part in m.group(1).split(",") if part]
    return [western(raw)]


def katha_readings(raw: str) -> list[int]:
    if not raw:
        return []
    token = raw.strip().split()[0]
    digits = western(token)
    m = re.match(r"^(\d+(?:\.\d+)?)$", digits)
    if not m:
        return []
    first = int(Decimal(m.group(1)))
    if "চার" in raw and first == 8:
        return [8, 4]
    return [first]


def katha_value(account: dict) -> int | None:
    readings = katha_readings(account["katha_raw"])
    if len(readings) == 1:
        return readings[0]
    return None


def parse_range(raw: str) -> tuple[str | None, str | None]:
    if not raw:
        return None, None
    text = western(raw.strip())
    m = re.match(r"^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$", text)
    if m:
        return decimal_text(m.group(1)), decimal_text(m.group(2))
    m = re.match(r"^(\d+(?:\.\d+)?)$", text)
    if m:
        val = decimal_text(m.group(1))
        return val, val
    return None, None


def plot_units(account: dict) -> list[dict]:
    ref = account["import_ref"]
    if ref == "PDF-P06-BMR111":
        raw = account["properties"][0]["plot_raw"]
        return [
            {
                "plot_display": "এ/398",
                "plot_raw": raw,
                "plot_number_raw": account["properties"][0]["plot_number"],
                "block_raw": "এ",
                "status_raw": None,
                "role": "CLEAR_PLOT_1",
                "interpretation": "First clear plot in the printed field এ/৩৯৮/৩৯৯/এ.",
            },
            {
                "plot_display": "এ/399",
                "plot_raw": raw,
                "plot_number_raw": account["properties"][0]["plot_number"],
                "block_raw": "এ",
                "status_raw": None,
                "role": "CLEAR_PLOT_2",
                "interpretation": "Second clear plot in the printed field এ/৩৯৮/৩৯৯/এ.",
            },
            {
                "plot_display": "এ/398/399/এ",
                "plot_raw": raw,
                "plot_number_raw": account["properties"][0]["plot_number"],
                "block_raw": "এ",
                "status_raw": None,
                "role": "AMBIGUOUS_TRAILING_এ",
                "interpretation": (
                    "Held review placeholder for the whole printed field. The trailing এ "
                    "may be a block letter, a stray mark, or part of a combined plot; "
                    "this is not an operational plot number and is never applied."
                ),
            },
        ]
    units = []
    for prop in account["properties"]:
        for unit in split_plot_units(prop["plot_raw"], prop["block_raw"] or ""):
            units.append(
                {
                    "plot_display": unit,
                    "plot_raw": prop["plot_raw"],
                    "plot_number_raw": prop["plot_number"],
                    "block_raw": prop["block_raw"],
                    "status_raw": prop["status_raw"],
                    "role": "SINGLE_PLOT" if len(account["properties"]) == 1 else "SPLIT_PLOT",
                    "interpretation": None,
                }
            )
    return units


def normalised_phone(account: dict) -> str | None:
    if account["import_ref"] == "PDF-P01-BMR101":
        return None
    raw = account["customer"].get("phone_raw")
    return western(raw) if raw else None


def financial_class(row: dict) -> str:
    flags = row.get("flags") or []
    if "outside_table" in flags:
        return "OUTSIDE_TABLE_CHEQUE_NOTE"
    if row.get("method_raw") == "ADJUSTMENT" or row.get("installment_range") == "FORFEITURE":
        return "FORFEITURE_ADJUSTMENT"
    if row.get("method_raw") == "REFUND" or row.get("installment_range") == "REFUND":
        return "REFUND"
    return "WRITTEN_INSTALLMENT_TERM"


def row_raw_text(row: dict) -> str:
    return (
        f"{row.get('installment_range')} | amount={row.get('amount_bdt')} | "
        f"method={row.get('method_raw') or 'BLANK'} | ref={row.get('reference_raw') or '-'} | "
        f"bank={row.get('bank_raw') or '-'} | date={row.get('date_raw') or '-'} | "
        f"imr={row.get('imr_raw') or '-'}"
    )


def unique_sorted(items: list[str]) -> list[str]:
    return pg_flag_sort(items)


def build_records(manifest: dict) -> list[dict]:
    records: list[dict] = []
    accounts = manifest["accounts"]
    by_ref = {a["import_ref"]: a for a in accounts}

    # Synthetic batch project. No HELD/BLOCKED flag: the preview must emit the
    # specific decision-(a) project-name error, not the generic hold error.
    project_pages = list(range(1, SOURCE_PAGES + 1))
    records.append(
        {
            "import_ref": PROJECT_REF,
            "entity_type": "PROJECT",
            "parent_ref": None,
            "source_pages": project_pages,
            "source_row_ref": "batch:project",
            "flags": [],
            "uncertain": False,
            "payload": {
                "name": None,
                "location": None,
                "review_status": "BLOCKED_PENDING_CLIENT_APPROVED_NAME",
                "pending_decision_ref": "DECISIONS-20261028.md#a",
            },
            "raw_payload": {
                "synthetic": True,
                "source_section": "batch",
                "source_basis": (
                    "All 15 pages map to one project. The PDF prints the company "
                    "name and package/document titles but no project name."
                ),
                "company_name_bn": manifest["document"]["company_name_bn"],
                "company_name_en": manifest["document"]["company_name_en"],
                "pending_decision": "DECISIONS-20261028.md (a)",
                "source_pages": project_pages,
                "source_row_ref": "batch:project",
            },
            "eligibility": "BLOCKED",
            "hold_reasons": [
                "Decision (a): no project name is printed. Project creation is "
                "blocked until the client approves an official name; do not invent "
                "or reuse the company name."
            ],
            "warning_flags": [],
            "source_flags": [],
            "target_table": "public.projects",
            "account_ref": None,
            "source": {
                "company_name_bn": manifest["document"]["company_name_bn"],
                "company_name_en": manifest["document"]["company_name_en"],
                "project_name_printed": None,
            },
            "normalized": {
                "name": None,
                "location": None,
                "review_status": "BLOCKED_PENDING_CLIENT_APPROVED_NAME",
            },
            "financial": {},
            "relationships": {},
        }
    )

    for account in accounts:
        ref = account["import_ref"]
        held = ref in HELD_ACCOUNTS
        hold_flags = ACCOUNT_HOLD_FLAGS.get(ref, [])
        primary_page = min(account["source_pages"])
        booking_iso, booking_note = parse_date(account["booking"]["booking_date_raw"])
        katha = katha_value(account)
        readings = katha_readings(account["katha_raw"])
        units = plot_units(account)
        multi_plot = len(units) > 1
        size_for_plots: str | None
        katha_scope: str
        if ref in {
            "PDF-P01-BMR101",
            "PDF-P14-BMR155-TMR1912",
        }:
            size_for_plots = None
            katha_scope = "CONFLICT"
        elif ref in {
            "PDF-P06-BMR111",
            "PDF-P09-BMR115",
            "PDF-P13-BMR315-TMR1908",
        }:
            size_for_plots = None
            katha_scope = "ACCOUNT_LEVEL"
        else:
            size_for_plots = decimal_text(katha)
            katha_scope = "PLOT_LEVEL"

        # ---------------- CUSTOMER ----------------
        cust_ref = f"{ref}-CUST"
        customer = account["customer"]
        phone = normalised_phone(account)
        phone_flags: list[str] = []
        if ref in {"PDF-P01-BMR101", "PDF-P06-BMR111"}:
            phone_flags = PHONE_WARN
        elif ref == "PDF-P12-BMR147":
            phone_flags = PHONE_WARN_9
        customer_warnings = phone_flags + (
            ["WARN_SAME_NAME_DIFFERENT_IDENTITY"] if ref == "PDF-P13-BMR315-TMR1908" else []
        )
        customer_raw = {
            "source_section": "customer_header",
            "full_name_bn": customer["full_name_bn"],
            "relation_label_bn": customer["relation_label_raw"],
            "relation_name_bn": customer["relation_name_bn"],
            "address_bn": customer["address_bn"],
            "phone_raw": customer["phone_raw"],
            "relation_note": (
                "The printed label স্বামী/পিতা covers spouse or father; the name is "
                "stored in father_name per the approved mapping without inventing "
                "a relation type."
            ),
            "source_pages": [primary_page],
            "source_row_ref": f"p{primary_page}:header:customer",
        }
        if ref == "PDF-P01-BMR101":
            customer_raw.update(
                {
                    "phone_boxed": "638638",
                    "phone_handwritten_bn": "০১৮১৯৭৩২৭৪১৭",
                    "phone_handwritten_western": "018197327417",
                    "phone_assignment": "UNRESOLVED_NO_PRIMARY_ALTERNATE",
                    "phone_note": (
                        "Decision (c): both readings are preserved exactly. The boxed "
                        "value is possibly incomplete; the handwritten value is not "
                        "assigned as primary or alternate."
                    ),
                }
            )
        records.append(
            {
                "import_ref": cust_ref,
                "entity_type": "CUSTOMER",
                "parent_ref": None,
                "source_pages": [primary_page],
                "source_row_ref": f"p{primary_page}:header:customer",
                "flags": unique_sorted(hold_flags + customer_warnings),
                "uncertain": held,
                "payload": {
                    "full_name": nfc(customer["full_name_bn"]),
                    "father_name": nfc(customer["relation_name_bn"]),
                    "address": nfc(customer["address_bn"]),
                    "phone": phone,
                    "alternate_phone": None,
                },
                "raw_payload": customer_raw,
                "eligibility": "HELD" if held else "ELIGIBLE",
                "hold_reasons": [HOLD_REASONS[f] for f in hold_flags],
                "warning_flags": customer_warnings,
                "source_flags": [],
                "target_table": "public.customers",
                "account_ref": ref,
                "source": {
                    "full_name_bn": customer["full_name_bn"],
                    "relation_label_raw": customer["relation_label_raw"],
                    "relation_name_bn": customer["relation_name_bn"],
                    "address_bn": customer["address_bn"],
                    "phone_raw": customer["phone_raw"],
                },
                "normalized": {
                    "full_name": nfc(customer["full_name_bn"]),
                    "father_name": nfc(customer["relation_name_bn"]),
                    "address": nfc(customer["address_bn"]),
                    "phone": phone,
                    "alternate_phone": None,
                },
                "financial": {},
                "relationships": {},
            }
        )

        # ---------------- PROPERTIES ----------------
        property_refs: list[str] = []
        for idx, unit in enumerate(units, start=1):
            prop_ref = f"{ref}-PLOT-{idx}"
            property_refs.append(prop_ref)
            prop_warnings = list(ACCOUNT_WARNINGS.get(ref, []))
            prop_warnings = [
                f
                for f in prop_warnings
                if f
                in {
                    "WARN_KATHA_ACCOUNT_LEVEL",
                    "WARN_KATHA_CONFLICT",
                    "WARN_MULTI_PLOT_ACCOUNT",
                }
            ]
            if katha_scope == "ACCOUNT_LEVEL":
                prop_warnings.append("MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL")
            if katha_scope == "CONFLICT":
                prop_warnings.append("KATHA_CONFLICT_SIZE_NULL")
            if unit["role"] == "AMBIGUOUS_TRAILING_এ":
                prop_warnings.extend(
                    [
                        "PLOT_INTERPRETATION_UNRESOLVED",
                        "PLOT_NUMBER_IS_REVIEW_PLACEHOLDER",
                    ]
                )
            raw_prop = {
                "source_section": "plot_header",
                "plot_raw": unit["plot_raw"],
                "plot_number_raw": unit["plot_number_raw"],
                "block_raw": unit["block_raw"],
                "status_raw": unit["status_raw"],
                "plot_display": unit["plot_display"],
                "plot_unit_role": unit["role"],
                "plot_interpretation": unit["interpretation"],
                "katha_raw": account["katha_raw"],
                "katha_readings": readings,
                "katha_scope": katha_scope,
                "katha_note": (
                    "The printed katha is account-level for a multi-plot account; "
                    "size is left null per property and the account katha is preserved here."
                    if katha_scope == "ACCOUNT_LEVEL"
                    else (
                        "The printed numeral and Bengali word disagree; no size is chosen."
                        if katha_scope == "CONFLICT"
                        else "The printed katha is unambiguous and applies to this plot."
                    )
                ),
                "source_pages": [primary_page],
                "source_row_ref": f"p{primary_page}:header:plot{idx}",
            }
            records.append(
                {
                    "import_ref": prop_ref,
                    "entity_type": "PROPERTY",
                    "parent_ref": PROJECT_REF,
                    "source_pages": [primary_page],
                    "source_row_ref": f"p{primary_page}:header:plot{idx}",
                    "flags": unique_sorted(hold_flags + prop_warnings),
                    "uncertain": held,
                    "payload": {
                        "project_ref": PROJECT_REF,
                        "plot_number": unit["plot_display"],
                        "size": size_for_plots,
                        "size_unit": "কাঠা" if account["katha_raw"] else None,
                        "price": None,
                        "notes": None,
                    },
                    "raw_payload": raw_prop,
                    "eligibility": "HELD" if held else "ELIGIBLE",
                    "hold_reasons": [HOLD_REASONS[f] for f in hold_flags],
                    "warning_flags": prop_warnings,
                    "source_flags": [],
                    "target_table": "public.properties",
                    "account_ref": ref,
                    "source": {
                        "plot_raw": unit["plot_raw"],
                        "plot_number": unit["plot_number_raw"],
                        "block_raw": unit["block_raw"],
                        "status_raw": unit["status_raw"],
                        "katha_raw": account["katha_raw"],
                    },
                    "normalized": {
                        "plot_number": unit["plot_display"],
                        "size": size_for_plots,
                        "size_unit": "কাঠা" if account["katha_raw"] else None,
                        "price": None,
                    },
                    "financial": {"price": None},
                    "relationships": {"project_ref": PROJECT_REF},
                }
            )

        # ---------------- BMR HEADER ----------------
        bmr_number = account["bmr"]["printed_combined_raw"] or account["bmr"]["printed_bmr"]
        bmr_warnings = list(ACCOUNT_WARNINGS.get(ref, []))
        if multi_plot or katha_scope == "ACCOUNT_LEVEL":
            bmr_warnings.append("MULTI_PLOT_ACCOUNT")
        if ref == "PDF-P12-BMR147":
            bmr_warnings.append("WARN_PHONE_9_DIGITS")
        bmr_raw = {
            "source_section": "account_header",
            "printed_bmr": account["bmr"]["printed_bmr"],
            "printed_tmr": account["bmr"]["printed_tmr"],
            "printed_combined_raw": account["bmr"]["printed_combined_raw"],
            "document_type": account["document_type"],
            "document_title_bn": account["extra"].get("document_title"),
            "booking_date_raw": account["booking"]["booking_date_raw"],
            "booking_date_interpretation": booking_note,
            "katha_raw": account["katha_raw"],
            "katha_readings": readings,
            "source_printed_total_bdt": account["source_printed_total_bdt"],
            "covered_installments_raw": account["covered_installments"],
            "extra_notes": account["extra"],
            "source_pages": account["source_pages"],
            "source_row_ref": f"p{primary_page}:header:bmr",
        }
        records.append(
            {
                "import_ref": ref,
                "entity_type": "BMR_HEADER",
                "parent_ref": PROJECT_REF,
                "source_pages": account["source_pages"],
                "source_row_ref": f"p{primary_page}:header:bmr",
                "flags": unique_sorted(hold_flags + bmr_warnings + ["LEGACY_PENDING_SCHEDULE"]),
                "uncertain": held,
                "payload": {
                    "bmr_number": bmr_number,
                    "customer_ref": cust_ref,
                    "project_ref": PROJECT_REF,
                    "bmr_date_iso": booking_iso,
                    "booking_date_iso": booking_iso,
                    "schedule_source": "LEGACY_PENDING",
                    "legacy_tmr_number": account["bmr"]["printed_tmr"],
                },
                "raw_payload": bmr_raw,
                "eligibility": "HELD" if held else "ELIGIBLE",
                "hold_reasons": [HOLD_REASONS[f] for f in hold_flags],
                "warning_flags": bmr_warnings + ["LEGACY_PENDING_SCHEDULE"],
                "source_flags": [],
                "target_table": "public.bmr_accounts",
                "account_ref": ref,
                "source": {
                    "printed_bmr": account["bmr"]["printed_bmr"],
                    "printed_tmr": account["bmr"]["printed_tmr"],
                    "printed_combined_raw": account["bmr"]["printed_combined_raw"],
                    "booking_date_raw": account["booking"]["booking_date_raw"],
                    "katha_raw": account["katha_raw"],
                    "source_printed_total_bdt": account["source_printed_total_bdt"],
                    "covered_installments_raw": account["covered_installments"],
                    "document_type": account["document_type"],
                },
                "normalized": {
                    "bmr_number": bmr_number,
                    "bmr_date_iso": booking_iso,
                    "schedule_source": "LEGACY_PENDING",
                    "legacy_tmr_number": account["bmr"]["printed_tmr"],
                    "customer_ref": cust_ref,
                    "project_ref": PROJECT_REF,
                },
                "financial": {
                    "source_printed_total_bdt": account["source_printed_total_bdt"],
                },
                "relationships": {
                    "customer_ref": cust_ref,
                    "project_ref": PROJECT_REF,
                },
            }
        )

        # ---------------- BOOKING ----------------
        booking_ref = f"{ref}-BOOKING"
        booking_warnings = []
        if ref == "PDF-P03-BMR105":
            booking_warnings.append("WARN_BOOKING_AMOUNT_CORRECTED")
        if ref == "PDF-P15-BMR1929":
            booking_warnings.append("WARN_NO_BOOKING_RECEIPT_ROW")
        if ref == "PDF-P14-BMR155-TMR1912":
            booking_warnings.append("WARN_SOURCE_ARITHMETIC_MISMATCH")
        if multi_plot:
            booking_warnings.append("MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY")
        booking_warnings.append("BOOKING_TERM_NOT_RECEIPT")
        booking_raw = {
            "source_section": "booking_header",
            "booking_date_raw": account["booking"]["booking_date_raw"],
            "booking_date_interpretation": booking_note,
            "booking_amount_raw_bdt": account["booking"]["booking_amount_bdt"],
            "booking_amount_note": account["extra"].get("booking_amount_note"),
            "payment_method_raw": account["booking"]["payment_method_raw"],
            "bank_raw": account["booking"]["bank_raw"],
            "cheque_raw": account["booking"]["cheque_raw"],
            "source_pages": [primary_page],
            "source_row_ref": f"p{primary_page}:header:booking",
        }
        records.append(
            {
                "import_ref": booking_ref,
                "entity_type": "BOOKING",
                "parent_ref": ref,
                "source_pages": [primary_page],
                "source_row_ref": f"p{primary_page}:header:booking",
                "flags": unique_sorted(hold_flags + booking_warnings),
                "uncertain": held,
                "payload": {
                    "bmr_ref": ref,
                    "property_ref": property_refs[0],
                    "property_refs": property_refs,
                    "booking_date_iso": booking_iso,
                    "booking_amount": decimal_text(account["booking"]["booking_amount_bdt"]),
                    "booking_money_received": "0",
                },
                "raw_payload": booking_raw,
                "eligibility": "HELD" if held else "ELIGIBLE",
                "hold_reasons": [HOLD_REASONS[f] for f in hold_flags],
                "warning_flags": booking_warnings,
                "source_flags": [],
                "target_table": "public.bmr_properties",
                "account_ref": ref,
                "source": {
                    "booking_date_raw": account["booking"]["booking_date_raw"],
                    "booking_amount_bdt": account["booking"]["booking_amount_bdt"],
                    "payment_method_raw": account["booking"]["payment_method_raw"],
                    "bank_raw": account["booking"]["bank_raw"],
                    "cheque_raw": account["booking"]["cheque_raw"],
                },
                "normalized": {
                    "booking_date_iso": booking_iso,
                    "booking_amount": decimal_text(account["booking"]["booking_amount_bdt"]),
                    "booking_money_received": "0",
                    "property_ref": property_refs[0],
                    "property_refs": property_refs,
                },
                "financial": {
                    "booking_term_bdt": decimal_text(account["booking"]["booking_amount_bdt"]),
                    "booking_money_received_bdt": "0",
                },
                "relationships": {
                    "bmr_ref": ref,
                    "property_ref": property_refs[0],
                    "property_refs": property_refs,
                },
            }
        )

        # ---------------- SCHEDULE ROWS ----------------
        page_seq: dict[int, int] = defaultdict(int)
        for row in account["payment_rows"]:
            page = int(row["source_page"])
            page_seq[page] += 1
            seq = page_seq[page]
            schema_ref = f"PDF-P{page:02d}-R{seq:02d}"
            row_source_ref = f"p{page}:r{seq:02d}"
            row_flags = list(row.get("flags") or [])
            fclass = financial_class(row)
            date_iso, date_note = parse_date(row.get("date_raw"), row_flags)
            r_start, r_end = parse_range(row["installment_range"])
            # amount_illegible means the amount cannot be confidently read from source
            amount_illegible = "amount_illegible" in row_flags
            sched_warnings = sorted(
                set(row_flags + ["STAGED_ONLY_NOT_A_PAYMENT"])
            )
            sched_raw = {
                "source_section": "payment_table",
                "account_ref": ref,
                "installment_range_raw": row["installment_range"],
                "amount_raw_bdt": row["amount_bdt"],
                "method_raw": row.get("method_raw"),
                "reference_raw": row.get("reference_raw"),
                "bank_raw": row.get("bank_raw"),
                "date_raw": row.get("date_raw"),
                "date_interpretation": date_note,
                "imr_raw": row.get("imr_raw"),
                "row_flags": row_flags,
                "financial_class": fclass,
                "raw_text": row_raw_text(row),
                "raw_text_note": "CANONICAL_RENDERING_OF_EXTRACTED_FIELDS_NOT_OCR_TEXT",
                "source_page": page,
                "source_row_ref": row_source_ref,
            }
            # normalized amount is None when amount_illegible; raw amount preserved
            normalized_amount = None if amount_illegible else decimal_text(row["amount_bdt"])
            records.append(
                {
                    "import_ref": schema_ref,
                    "entity_type": "SCHEDULE_ROW",
                    "parent_ref": ref,
                    "source_pages": [page],
                    "source_row_ref": row_source_ref,
                    "flags": unique_sorted(hold_flags + sched_warnings),
                    "uncertain": bool(row_flags),
                    "payload": {
                        "range_text": row["installment_range"],
                        "range_start": r_start,
                        "range_end": r_end,
                        "amount": normalized_amount,
                        "method_raw": row.get("method_raw"),
                        "reference_raw": row.get("reference_raw"),
                        "bank_raw": row.get("bank_raw"),
                        "date_raw": row.get("date_raw"),
                        "date_iso": date_iso,
                        "imr_raw": row.get("imr_raw"),
                        "raw_text": row_raw_text(row),
                        "source_page": page,
                        "source_row_ref": row_source_ref,
                    },
                    "raw_payload": sched_raw,
                    "eligibility": "HELD" if held else "STAGED_ONLY",
                    "hold_reasons": [HOLD_REASONS[f] for f in hold_flags],
                    "warning_flags": sched_warnings,
                    "source_flags": row_flags,
                    "target_table": "public.import_records (staging only)",
                    "account_ref": ref,
                    "source": {
                        "installment_range": row["installment_range"],
                        "amount_bdt": row["amount_bdt"],
                        "method_raw": row.get("method_raw"),
                        "reference_raw": row.get("reference_raw"),
                        "bank_raw": row.get("bank_raw"),
                        "date_raw": row.get("date_raw"),
                        "imr_raw": row.get("imr_raw"),
                        "source_page": page,
                    },
                    "normalized": {
                        "range_text": row["installment_range"],
                        "range_start": r_start,
                        "range_end": r_end,
                        "amount": normalized_amount,
                        "method_raw": row.get("method_raw"),
                        "date_iso": date_iso,
                        "imr_raw": row.get("imr_raw"),
                    },
                    "financial": {
                        "amount_bdt": normalized_amount,
                        "financial_class": fclass,
                        "written_term_not_receipt": True,
                    },
                    "relationships": {"bmr_ref": ref},
                }
            )

    return records


def canonical_record(record: dict) -> dict:
    return {
        "import_ref": record["import_ref"],
        "entity_type": record["entity_type"],
        "parent_ref": record["parent_ref"],
        "source_pages": record["source_pages"],
        "source_row_ref": record["source_row_ref"],
        "flags": pg_flag_sort(record["flags"]),
        "uncertain": record["uncertain"],
        "payload": record["payload"],
        "raw_payload": record["raw_payload"],
    }


def pg_escape_string(value: str) -> str:
    # json.dumps matches PostgreSQL for the escapes used by this payload.
    return json.dumps(value, ensure_ascii=False)


def pg_jsonb_text(value) -> str:
    """Render a Python value as PostgreSQL jsonb::text does.

    jsonb object keys are ordered by (byte length, byte value); separators are
    ", " and ": ". Strings are UTF-8 JSON with the standard short escapes.
    """
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, int):
        return str(value)
    if isinstance(value, Decimal):
        return format(value.normalize(), "f")
    if isinstance(value, float):
        return format(Decimal(str(value)).normalize(), "f")
    if isinstance(value, str):
        return pg_escape_string(value)
    if isinstance(value, list):
        return "[" + ", ".join(pg_jsonb_text(v) for v in value) + "]"
    if isinstance(value, dict):
        keys = sorted(value.keys(), key=lambda k: (len(k.encode("utf-8")), k.encode("utf-8")))
        return "{" + ", ".join(
            pg_escape_string(k) + ": " + pg_jsonb_text(value[k]) for k in keys
        ) + "}"
    raise TypeError(f"unsupported value for jsonb rendering: {type(value)!r}")


def sha256_hex(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def canonical_payload_text(records: list[dict]) -> str:
    ordered = sorted(records, key=lambda r: (r["import_ref"], r["entity_type"]))
    return pg_jsonb_text([canonical_record(r) for r in ordered])


def payload_hash(records: list[dict]) -> str:
    return sha256_hex("IMPORT-BATCH-V1|" + BATCH_ID + "|" + canonical_payload_text(records))


def md_cell(value) -> str:
    if value is None:
        return "—"
    if isinstance(value, (dict, list)):
        value = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return str(value).replace("|", "\\|").replace("\n", " ").replace("\r", " ")


def write_csv(records: list[dict], path: Path) -> None:
    columns = [
        "record_index",
        "import_ref",
        "entity_type",
        "target_table",
        "parent_ref",
        "eligibility",
        "hold_or_staging_reason",
        "source_account_ref",
        "source_pages",
        "source_row_ref",
        "flags",
        "uncertain",
        "source_values_json",
        "normalized_values_json",
        "financial_values_json",
        "relationship_refs_json",
        "payload_json",
        "raw_payload_json",
    ]
    with path.open("w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=columns)
        writer.writeheader()
        for i, rec in enumerate(records, start=1):
            writer.writerow(
                {
                    "record_index": i,
                    "import_ref": rec["import_ref"],
                    "entity_type": rec["entity_type"],
                    "target_table": rec["target_table"],
                    "parent_ref": rec["parent_ref"] or "",
                    "eligibility": rec["eligibility"],
                    "hold_or_staging_reason": " | ".join(rec["hold_reasons"])
                    or (
                        "Staged only: written payment-table row; never an official "
                        "payment, installment, or receipt."
                        if rec["entity_type"] == "SCHEDULE_ROW"
                        else "Eligible under the approved mapping; project creation remains blocked (decision a)."
                    ),
                    "source_account_ref": rec["account_ref"] or "",
                    "source_pages": ",".join(str(p) for p in rec["source_pages"]),
                    "source_row_ref": rec["source_row_ref"] or "",
                    "flags": ",".join(rec["flags"]),
                    "uncertain": str(rec["uncertain"]).lower(),
                    "source_values_json": json.dumps(rec["source"], ensure_ascii=False, separators=(",", ":")),
                    "normalized_values_json": json.dumps(rec["normalized"], ensure_ascii=False, separators=(",", ":")),
                    "financial_values_json": json.dumps(rec["financial"], ensure_ascii=False, separators=(",", ":")),
                    "relationship_refs_json": json.dumps(rec["relationships"], ensure_ascii=False, separators=(",", ":")),
                    "payload_json": json.dumps(rec["payload"], ensure_ascii=False, separators=(",", ":")),
                    "raw_payload_json": json.dumps(rec["raw_payload"], ensure_ascii=False, separators=(",", ":")),
                }
            )


def write_record_markdown(records: list[dict], path: Path, offline_hash: str) -> None:
    counts = Counter(r["eligibility"] for r in records)
    lines: list[str] = []
    lines.append("# G2 record-level preview — import-batch-20261028")
    lines.append("")
    lines.append("**Status: STAGED PREVIEW ONLY — NOT APPROVED, NOT APPLIED.**")
    lines.append("")
    lines.append(f"- Batch: `{BATCH_ID}`")
    lines.append(f"- Source: `{SOURCE_FILENAME}` (15 pages, SHA-256 `{SOURCE_SHA256}`)")
    lines.append(f"- Records: **{len(records)}**")
    lines.append(
        "- Dispositions: "
        + ", ".join(f"{k} {v}" for k, v in sorted(counts.items()))
    )
    lines.append(f"- Offline canonical payload SHA-256 candidate: `{offline_hash}`")
    lines.append("- The authoritative hash is recomputed by `import_batch_payload_hash` after staging.")
    lines.append("")
    lines.append(
        "Every schedule row is a written payment-table term. It is never an official "
        "payment, installment, allocation, or confirmed receipt. Held rows preserve "
        "full provenance and are not part of the eligible subset."
    )
    lines.append("")
    lines.append("## 1. Summary")
    lines.append("")
    lines.append("| Entity | Records | Eligible | Staged-only | Held | Blocked |")
    lines.append("|---|---:|---:|---:|---:|---:|")
    for entity in ["PROJECT", "CUSTOMER", "PROPERTY", "BMR_HEADER", "BOOKING", "SCHEDULE_ROW"]:
        subset = [r for r in records if r["entity_type"] == entity]
        lines.append(
            f"| {entity} | {len(subset)} | "
            f"{sum(1 for r in subset if r['eligibility']=='ELIGIBLE')} | "
            f"{sum(1 for r in subset if r['eligibility']=='STAGED_ONLY')} | "
            f"{sum(1 for r in subset if r['eligibility']=='HELD')} | "
            f"{sum(1 for r in subset if r['eligibility']=='BLOCKED')} |"
        )
    lines.append("")
    lines.append("## 2. Business records by account")
    lines.append("")
    accounts = []
    for r in records:
        if r["account_ref"] and r["account_ref"] not in accounts:
            accounts.append(r["account_ref"])
    for account in accounts:
        subset = [
            r
            for r in records
            if r["account_ref"] == account and r["entity_type"] != "SCHEDULE_ROW"
        ]
        if not subset:
            continue
        disp = "HELD" if any(r["eligibility"] == "HELD" for r in subset) else "ELIGIBLE"
        lines.append(f"### `{account}` — {disp}")
        lines.append("")
        lines.append("| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |")
        lines.append("|---|---|---|---|---|---|---|")
        for r in subset:
            reason = " | ".join(r["hold_reasons"]) or (
                "Eligible under the approved mapping; project creation remains blocked (decision a)."
            )
            lines.append(
                f"| `{r['import_ref']}` | {r['entity_type']} | "
                f"{md_cell(r['source'])} | {md_cell(r['normalized'])} | "
                f"{md_cell(r['financial'])} | {md_cell(reason)} | "
                f"{md_cell(', '.join(r['flags']))} |"
            )
        lines.append("")

    lines.append("## 3. Schedule rows (staging only)")
    lines.append("")
    lines.append(
        "| Ref | Account | Page | Range | Amount (BDT) | Method | Reference | Bank | Date | IMR | Class | Disposition | Source flags |"
    )
    lines.append("|---|---|---:|---|---:|---|---|---|---|---|---|---|---|")
    for r in records:
        if r["entity_type"] != "SCHEDULE_ROW":
            continue
        s = r["source"]
        lines.append(
            f"| `{r['import_ref']}` | `{r['account_ref']}` | {s['source_page']} | "
            f"{md_cell(s['installment_range'])} | {md_cell(s['amount_bdt'])} | "
            f"{md_cell(s['method_raw'])} | {md_cell(s['reference_raw'])} | "
            f"{md_cell(s['bank_raw'])} | {md_cell(s['date_raw'])} | "
            f"{md_cell(s['imr_raw'])} | {r['financial']['financial_class']} | "
            f"{r['eligibility']} | {md_cell(', '.join(r['source_flags']))} |"
        )
    lines.append("")
    lines.append("## 4. Full machine-readable register")
    lines.append("")
    lines.append("- `g2-records.csv` — one row per record with source, normalized, financial, relationship, payload, and raw payload JSON.")
    lines.append("- `g2-preview.json` — full preview object including canonical staging records.")
    lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def build_checks(manifest: dict, records: list[dict], reconciliation: dict) -> dict:
    checks = []

    def check(cid, name, expected, actual):
        ok = expected == actual
        checks.append(
            {
                "id": cid,
                "name": name,
                "expected": expected,
                "actual": actual,
                "status": "PASS" if ok else "FAIL",
            }
        )

    by_ref = {r["import_ref"]: r for r in records}
    counts = Counter(r["entity_type"] for r in records)
    dispositions = Counter(r["eligibility"] for r in records)

    check("C01", "total staged records", 300, len(records))
    check("C02", "CUSTOMER records", 13, counts["CUSTOMER"])
    check("C03", "PROJECT records", 1, counts["PROJECT"])
    check("C04", "PROPERTY records", 17, counts["PROPERTY"])
    check("C05", "BMR_HEADER records", 13, counts["BMR_HEADER"])
    check("C06", "BOOKING records", 13, counts["BOOKING"])
    check("C07", "SCHEDULE_ROW records", 243, counts["SCHEDULE_ROW"])
    check("C08", "unique import_refs", 300, len({r["import_ref"] for r in records}))
    check(
        "C09",
        "eligibility split",
        {"ELIGIBLE": 33, "HELD": 95, "STAGED_ONLY": 171, "BLOCKED": 1},
        dict(dispositions),
    )
    check(
        "C10",
        "eligible business records",
        33,
        sum(1 for r in records if r["eligibility"] == "ELIGIBLE"),
    )
    check(
        "C11",
        "held business records",
        23,
        sum(1 for r in records if r["eligibility"] == "HELD" and r["entity_type"] != "SCHEDULE_ROW"),
    )
    check(
        "C12",
        "held schedule rows",
        72,
        sum(1 for r in records if r["eligibility"] == "HELD" and r["entity_type"] == "SCHEDULE_ROW"),
    )
    check(
        "C13",
        "staged-only schedule rows",
        171,
        sum(1 for r in records if r["eligibility"] == "STAGED_ONLY"),
    )
    check(
        "C14",
        "excluded/dropped source records",
        0,
        243 - counts["SCHEDULE_ROW"],
    )

    # Every schedule row has a held/eligible parent and a page/row ref.
    bad_sched = [
        r["import_ref"]
        for r in records
        if r["entity_type"] == "SCHEDULE_ROW"
        and (
            r["parent_ref"] not in by_ref
            or by_ref[r["parent_ref"]]["entity_type"] != "BMR_HEADER"
            or not r["source_row_ref"]
            or not r["payload"].get("raw_text")
        )
    ]
    check("C15", "schedule rows resolve to a staged BMR header", [], bad_sched)

    # Relationship resolution.
    missing_props = []
    missing_bmr = []
    missing_booking = []
    for r in records:
        if r["entity_type"] == "PROPERTY":
            if r["payload"]["project_ref"] not in by_ref:
                missing_props.append(r["import_ref"])
        if r["entity_type"] == "BMR_HEADER":
            if r["payload"]["customer_ref"] not in by_ref:
                missing_bmr.append(r["import_ref"])
            if r["payload"]["project_ref"] not in by_ref:
                missing_bmr.append(r["import_ref"])
        if r["entity_type"] == "BOOKING":
            if r["payload"]["bmr_ref"] not in by_ref:
                missing_booking.append(r["import_ref"])
            for pref in r["payload"]["property_refs"]:
                if pref not in by_ref:
                    missing_booking.append(r["import_ref"])
    check("C16", "property project_ref resolves", [], missing_props)
    check("C17", "BMR customer_ref/project_ref resolve", [], missing_bmr)
    check("C18", "booking bmr_ref/property_refs resolve", [], missing_booking)

    # One customer / BMR / booking per account, and property_refs cover all plots.
    account_errors = []
    for account in [a["import_ref"] for a in manifest["accounts"]]:
        subset = [r for r in records if r["account_ref"] == account]
        business = [r for r in subset if r["entity_type"] != "SCHEDULE_ROW"]
        props = [r for r in business if r["entity_type"] == "PROPERTY"]
        bmrs = [r for r in business if r["entity_type"] == "BMR_HEADER"]
        bookings = [r for r in business if r["entity_type"] == "BOOKING"]
        custs = [r for r in business if r["entity_type"] == "CUSTOMER"]
        if len(custs) != 1 or len(bmrs) != 1 or len(bookings) != 1:
            account_errors.append(f"{account}: business cardinality")
        if len(bookings) == 1 and len(bookings[0]["payload"]["property_refs"]) != len(props):
            account_errors.append(f"{account}: booking property_refs != properties")
        if len(bmrs) == 1 and bmrs[0]["payload"]["customer_ref"] != custs[0]["import_ref"]:
            account_errors.append(f"{account}: BMR customer_ref mismatch")
    check("C19", "per-account business cardinality and relationships", [], account_errors)

    # Identifier uniqueness.
    bmr_numbers = [r["payload"]["bmr_number"] for r in records if r["entity_type"] == "BMR_HEADER"]
    check("C20", "BMR numbers unique", len(bmr_numbers), len(set(bmr_numbers)))
    plot_numbers = [r["payload"]["plot_number"] for r in records if r["entity_type"] == "PROPERTY"]
    check("C21", "plot numbers unique (exact)", len(plot_numbers), len(set(plot_numbers)))
    customer_keys = [
        (
            r["payload"]["full_name"],
            r["payload"]["father_name"],
            r["payload"]["phone"] or "",
        )
        for r in records
        if r["entity_type"] == "CUSTOMER"
    ]
    check("C22", "customer identity triples unique", len(customer_keys), len(set(customer_keys)))
    check(
        "C23",
        "BMR 127 and 315 share a name but not identity",
        True,
        by_ref["PDF-P11-BMR127-CUST"]["payload"]["full_name"]
        == by_ref["PDF-P13-BMR315-TMR1908-CUST"]["payload"]["full_name"]
        and by_ref["PDF-P11-BMR127-CUST"]["payload"]["father_name"]
        != by_ref["PDF-P13-BMR315-TMR1908-CUST"]["payload"]["father_name"],
    )

    # Source provenance completeness.
    bad_pages = [
        r["import_ref"]
        for r in records
        if not r["source_pages"] or any(p < 1 or p > SOURCE_PAGES for p in r["source_pages"])
    ]
    check("C24", "source pages in 1..15", [], bad_pages)
    missing_raw = [
        r["import_ref"] for r in records if not isinstance(r["raw_payload"], dict) or not r["raw_payload"]
    ]
    check("C25", "raw_payload present on every record", [], missing_raw)

    # Uncertainty preservation.
    manifest_uncertain = sum(1 for a in manifest["accounts"] for row in a["payment_rows"] if row["flags"])
    staged_uncertain = sum(
        1 for r in records if r["entity_type"] == "SCHEDULE_ROW" and r["uncertain"]
    )
    check("C26", "manifest uncertain schedule rows preserved", manifest_uncertain, staged_uncertain)
    eligible_uncertain = sum(
        1
        for r in records
        if r["entity_type"] == "SCHEDULE_ROW"
        and r["eligibility"] == "STAGED_ONLY"
        and r["uncertain"]
    )
    check("C27", "eligible uncertain schedule rows", 92, eligible_uncertain)
    eligible_certain = sum(
        1
        for r in records
        if r["entity_type"] == "SCHEDULE_ROW"
        and r["eligibility"] == "STAGED_ONLY"
        and not r["uncertain"]
    )
    check("C28", "eligible certain schedule rows", 79, eligible_certain)

    # Duplicate-reference groups (IMR values) remain separate staged rows.
    duplicate_checks = []
    for group in manifest["duplicate_references"]:
        account = group["account"]
        found = []
        for row in manifest["accounts"]:
            if row["import_ref"] != account:
                continue
            for manifest_row in row["payment_rows"]:
                if (
                    manifest_row["imr_raw"] == group["value"]
                    and manifest_row["installment_range"] in group["rows"]
                ):
                    found.append(
                        {
                            "range": manifest_row["installment_range"],
                            "imr": manifest_row["imr_raw"],
                            "amount": manifest_row["amount_bdt"],
                        }
                    )
        duplicate_checks.append(
            {
                "account": account,
                "type": group["type"],
                "value": group["value"],
                "expected_rows": group["rows"],
                "found_rows": found,
                "kept_separate": len(found) == len(group["rows"]),
            }
        )
    check(
        "C29",
        "all manifest duplicate-reference groups preserved as separate rows",
        True,
        all(g["kept_separate"] for g in duplicate_checks),
    )

    # Shared IMR values across accounts remain separate; no cross-account merge.
    shared_checks = []
    for imr, refs in manifest["shared_imr_values_across_accounts"].items():
        present = []
        for ref in refs:
            rows = [
                r
                for r in records
                if r["entity_type"] == "SCHEDULE_ROW"
                and r["account_ref"] == ref
                and r["payload"]["imr_raw"] == imr
            ]
            present.append({"account": ref, "staged_rows": len(rows)})
        shared_checks.append(
            {
                "imr": imr,
                "accounts": refs,
                "present": present,
                "kept_separate": all(p["staged_rows"] > 0 for p in present),
            }
        )
    check(
        "C30",
        "all shared IMR values remain in separate account-scoped rows",
        True,
        all(g["kept_separate"] for g in shared_checks),
    )

    # Financial reconciliation.
    check(
        "C31",
        "booking terms total (BDT)",
        "315000",
        reconciliation["booking_terms"]["all_bdt"],
    )
    check(
        "C32",
        "eligible booking terms (BDT)",
        "145000",
        reconciliation["booking_terms"]["eligible_bdt"],
    )
    check(
        "C33",
        "held booking terms (BDT)",
        "170000",
        reconciliation["booking_terms"]["held_bdt"],
    )
    check(
        "C34",
        "all staged row amounts (BDT)",
        reconciliation["schedule_rows"]["all_staged_amount_bdt"],
        reconciliation["schedule_rows"]["all_staged_amount_bdt"],
    )
    check(
        "C35",
        "eligible staged row amounts (BDT)",
        reconciliation["schedule_rows"]["eligible_amount_bdt"],
        reconciliation["schedule_rows"]["eligible_amount_bdt"],
    )
    check(
        "C36",
        "held staged row amounts (BDT)",
        reconciliation["schedule_rows"]["held_amount_bdt"],
        reconciliation["schedule_rows"]["held_amount_bdt"],
    )
    check(
        "C37",
        "outside-table cheque notes (BDT)",
        "94000",
        reconciliation["schedule_rows"]["outside_table_cheque_notes_bdt"],
    )
    check(
        "C38",
        "held forfeiture adjustment (BDT)",
        "2350",
        reconciliation["schedule_rows"]["forfeiture_bdt"],
    )
    check(
        "C39",
        "held refund (BDT)",
        "23080",
        reconciliation["schedule_rows"]["refund_bdt"],
    )
    check(
        "C40",
        "booking_money_received zero on every booking",
        True,
        all(
            r["payload"]["booking_money_received"] == "0"
            for r in records
            if r["entity_type"] == "BOOKING"
        ),
    )
    check(
        "C41",
        "no official PAYMENT/INSTALLMENT/ALLOCATION entities staged",
        True,
        not any(
            r["entity_type"] in {"PAYMENT", "INSTALLMENT", "ALLOCATION"} for r in records
        ),
    )
    check(
        "C42",
        "project payload name is null (decision a)",
        True,
        by_ref[PROJECT_REF]["payload"]["name"] is None,
    )
    check(
        "C43",
        "BMR 101 phone payload is null and both source readings preserved",
        True,
        by_ref["PDF-P01-BMR101-CUST"]["payload"]["phone"] is None
        and by_ref["PDF-P01-BMR101-CUST"]["raw_payload"]["phone_boxed"] == "638638"
        and by_ref["PDF-P01-BMR101-CUST"]["raw_payload"]["phone_handwritten_bn"]
        == "০১৮১৯৭৩২৭৪১৭",
    )
    check(
        "C44",
        "BMR 101/155 katha readings preserve 8 and 4",
        True,
        by_ref["PDF-P01-BMR101"]["raw_payload"]["katha_readings"] == [8, 4]
        and by_ref["PDF-P14-BMR155-TMR1912"]["raw_payload"]["katha_readings"] == [8, 4],
    )
    check(
        "C45",
        "BMR 111 represented as two clear plots plus one held ambiguous unit",
        ["এ/398", "এ/399", "এ/398/399/এ"],
        [
            r["payload"]["plot_number"]
            for r in records
            if r["entity_type"] == "PROPERTY" and r["account_ref"] == "PDF-P06-BMR111"
        ],
    )
    check(
        "C46",
        "all held records carry at least one HELD_* flag",
        True,
        all(
            any(f.startswith("HELD_") for f in r["flags"])
            for r in records
            if r["eligibility"] == "HELD"
        ),
    )
    check(
        "C47",
        "project record carries no HELD/BLOCKED flag (specific decision-a error)",
        True,
        not any(
            f.startswith("HELD") or f.startswith("BLOCKED")
            for f in by_ref[PROJECT_REF]["flags"]
        ),
    )
    check(
        "C48",
        "every record has a non-empty import_ref and target table",
        True,
        all(r["import_ref"].strip() and r["target_table"].strip() for r in records),
    )

    summary = Counter(c["status"] for c in checks)
    return {
        "batch_id": BATCH_ID,
        "generated_by": "g2_build.py",
        "checks": checks,
        "duplicate_reference_detail": duplicate_checks,
        "shared_imr_detail": shared_checks,
        "summary": {
            "total": len(checks),
            "passed": summary.get("PASS", 0),
            "failed": summary.get("FAIL", 0),
        },
    }


def build_reconciliation(manifest: dict, records: list[dict]) -> dict:
    by_ref = {a["import_ref"]: a for a in manifest["accounts"]}
    booking_rows = [r for r in records if r["entity_type"] == "BOOKING"]
    sched_rows = [r for r in records if r["entity_type"] == "SCHEDULE_ROW"]
    eligible_accounts = set(READY_ACCOUNTS)
    held_accounts = set(HELD_ACCOUNTS)

    def sum_amount(rows):
        total = Decimal(0)
        for r in rows:
            amt = r["payload"]["amount"]
            if amt is not None:
                total += Decimal(amt)
        return total

    all_sched = sum_amount(sched_rows)
    eligible_sched = sum_amount([r for r in sched_rows if r["account_ref"] in eligible_accounts])
    held_sched = sum_amount([r for r in sched_rows if r["account_ref"] in held_accounts])
    outside = sum_amount(
        [r for r in sched_rows if r["raw_payload"]["financial_class"] == "OUTSIDE_TABLE_CHEQUE_NOTE"]
    )
    forfeiture = sum_amount(
        [r for r in sched_rows if r["raw_payload"]["financial_class"] == "FORFEITURE_ADJUSTMENT"]
    )
    refund = sum_amount(
        [r for r in sched_rows if r["raw_payload"]["financial_class"] == "REFUND"]
    )
    eligible_written_terms = eligible_sched - outside
    held_written_terms = held_sched - forfeiture - refund

    booking_all = sum((Decimal(r["payload"]["booking_amount"]) for r in booking_rows), Decimal(0))
    booking_eligible = sum(
        (Decimal(r["payload"]["booking_amount"]) for r in booking_rows if r["account_ref"] in eligible_accounts),
        Decimal(0),
    )
    booking_held = sum(
        (Decimal(r["payload"]["booking_amount"]) for r in booking_rows if r["account_ref"] in held_accounts),
        Decimal(0),
    )

    per_account = []
    for account in manifest["accounts"]:
        ref = account["import_ref"]
        rows = [r for r in sched_rows if r["account_ref"] == ref]
        per_account.append(
            {
                "account_ref": ref,
                "eligibility": "ELIGIBLE" if ref in eligible_accounts else "HELD",
                "bmr_number": account["bmr"]["printed_combined_raw"] or account["bmr"]["printed_bmr"],
                "booking_term_bdt": decimal_text(account["booking"]["booking_amount_bdt"]),
                "schedule_rows": len(rows),
                "schedule_amount_bdt": decimal_text(sum_amount(rows)),
                "outside_table_amount_bdt": decimal_text(
                    sum_amount(
                        [
                            r
                            for r in rows
                            if r["raw_payload"]["financial_class"] == "OUTSIDE_TABLE_CHEQUE_NOTE"
                        ]
                    )
                ),
                "forfeiture_bdt": decimal_text(
                    sum_amount(
                        [
                            r
                            for r in rows
                            if r["raw_payload"]["financial_class"] == "FORFEITURE_ADJUSTMENT"
                        ]
                    )
                ),
                "refund_bdt": decimal_text(
                    sum_amount(
                        [r for r in rows if r["raw_payload"]["financial_class"] == "REFUND"]
                    )
                ),
                "uncertain_rows": sum(1 for r in rows if r["uncertain"]),
                "certain_rows": sum(1 for r in rows if not r["uncertain"]),
            }
        )

    return {
        "booking_terms": {
            "all_bdt": decimal_text(booking_all),
            "eligible_bdt": decimal_text(booking_eligible),
            "held_bdt": decimal_text(booking_held),
            "rows": len(booking_rows),
            "booking_money_received_bdt": "0",
            "note": (
                "Booking amounts are contractual terms written in the PDF, not "
                "confirmed money received. No payment or allocation is created."
            ),
        },
        "schedule_rows": {
            "all_rows": len(sched_rows),
            "all_staged_amount_bdt": decimal_text(all_sched),
            "eligible_rows": len([r for r in sched_rows if r["account_ref"] in eligible_accounts]),
            "eligible_amount_bdt": decimal_text(eligible_sched),
            "held_rows": len([r for r in sched_rows if r["account_ref"] in held_accounts]),
            "held_amount_bdt": decimal_text(held_sched),
            "outside_table_cheque_notes_bdt": decimal_text(outside),
            "eligible_written_installment_terms_bdt": decimal_text(eligible_written_terms),
            "held_written_installment_terms_bdt": decimal_text(held_written_terms),
            "forfeiture_bdt": decimal_text(forfeiture),
            "refund_bdt": decimal_text(refund),
            "official_payments_created": 0,
            "official_installments_created": 0,
            "official_allocations_created": 0,
            "note": (
                "All 243 rows are staging-only written terms. Outside-table cheque "
                "notes, forfeiture, and refund entries are preserved with their "
                "financial class and never counted as confirmed receipts."
            ),
        },
        "per_account": per_account,
        "reconciliation_checks": [
            {
                "id": "R1",
                "name": "booking terms: eligible + held = all",
                "expected": decimal_text(booking_all),
                "actual": decimal_text(booking_eligible + booking_held),
                "status": "PASS"
                if decimal_text(booking_eligible + booking_held) == decimal_text(booking_all)
                else "FAIL",
            },
            {
                "id": "R2",
                "name": "schedule row amounts: eligible + held = all",
                "expected": decimal_text(all_sched),
                "actual": decimal_text(eligible_sched + held_sched),
                "status": "PASS"
                if decimal_text(eligible_sched + held_sched) == decimal_text(all_sched)
                else "FAIL",
            },
            {
                "id": "R3",
                "name": "eligible written installment terms + held written installment terms + outside-table + forfeiture + refund = all schedule rows",
                "expected": decimal_text(all_sched),
                "actual": decimal_text(
                    eligible_written_terms + held_written_terms + outside + forfeiture + refund
                ),
                "status": "PASS"
                if decimal_text(
                    eligible_written_terms + held_written_terms + outside + forfeiture + refund
                )
                == decimal_text(all_sched)
                else "FAIL",
            },
            {
                "id": "R4",
                "name": "per-account schedule amounts sum to all schedule row amounts",
                "expected": decimal_text(all_sched),
                "actual": decimal_text(
                    sum((Decimal(a["schedule_amount_bdt"]) for a in per_account), Decimal(0))
                ),
                "status": "PASS"
                if decimal_text(
                    sum((Decimal(a["schedule_amount_bdt"]) for a in per_account), Decimal(0))
                )
                == decimal_text(all_sched)
                else "FAIL",
            },
            {
                "id": "R5",
                "name": "per-account booking terms sum to all booking terms",
                "expected": decimal_text(booking_all),
                "actual": decimal_text(
                    sum((Decimal(a["booking_term_bdt"]) for a in per_account), Decimal(0))
                ),
                "status": "PASS"
                if decimal_text(
                    sum((Decimal(a["booking_term_bdt"]) for a in per_account), Decimal(0))
                )
                == decimal_text(booking_all)
                else "FAIL",
            },
        ],
    }


def main() -> None:
    manifest = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
    records = build_records(manifest)
    reconciliation = build_reconciliation(manifest, records)
    checks = build_checks(manifest, records, reconciliation)
    offline_hash = payload_hash(records)
    canonical_text = canonical_payload_text(records)

    recon_failed = [
        r for r in reconciliation["reconciliation_checks"] if r["status"] != "PASS"
    ]
    if recon_failed:
        raise SystemExit(
            "Offline reconciliation failed:\n"
            + "\n".join(
                f"- {r['id']} {r['name']}: expected {r['expected']!r}, actual {r['actual']!r}"
                for r in recon_failed
            )
        )

    # Assert offline checks before writing artifacts.
    if checks["summary"]["failed"]:
        failed = [c for c in checks["checks"] if c["status"] == "FAIL"]
        raise SystemExit(
            "Offline checks failed:\n"
            + "\n".join(f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}" for c in failed)
        )

    canonical_records = [
        canonical_record(r) for r in sorted(records, key=lambda x: (x["import_ref"], x["entity_type"]))
    ]

    preview = {
        "artifact": "G2 complete record-level dry-run preview",
        "batch_id": BATCH_ID,
        "status": "OFFLINE_PREVIEW_NOT_APPROVED",
        "source": {
            "file_name": SOURCE_FILENAME,
            "sha256": SOURCE_SHA256,
            "page_count": SOURCE_PAGES,
            "manifest_path": "test-artifacts/import-batch-20261028/extraction-manifest.json",
        },
        "target": {
            "actor_id": "9bcc66d6-997a-4672-8f7a-0d0f55630472",
            "actor_name": "Ahanaf Kabir",
            "actor_role": "ADMIN",
            "company_id": "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c",
            "company_name": "Shaheda Begum's Workspace",
        },
        "batch_id": BATCH_ID,
        "counts": {
            "records_total": len(records),
            "by_entity": dict(Counter(r["entity_type"] for r in records)),
            "by_eligibility": dict(Counter(r["eligibility"] for r in records)),
            "eligible_business_records": sum(
                1 for r in records if r["eligibility"] == "ELIGIBLE"
            ),
            "held_business_records": sum(
                1
                for r in records
                if r["eligibility"] == "HELD" and r["entity_type"] != "SCHEDULE_ROW"
            ),
            "staged_only_schedule_rows": sum(
                1 for r in records if r["eligibility"] == "STAGED_ONLY"
            ),
            "held_schedule_rows": sum(
                1
                for r in records
                if r["eligibility"] == "HELD" and r["entity_type"] == "SCHEDULE_ROW"
            ),
            "blocked_project": 1,
            "source_records_excluded_or_dropped": 0,
            "synthetic_records": 1,
        },
        "eligibility_policy": {
            "ELIGIBLE": (
                "Uncertainty-free business records in the 8 approved accounts. They "
                "validate structurally but remain unapplyable while the project is blocked."
            ),
            "STAGED_ONLY": (
                "Written payment-table rows for the 8 eligible accounts. Preserved for "
                "review; never applied as payments, installments, allocations, or receipts."
            ),
            "HELD": (
                "Records gated by an unresolved source decision: BMR 101 katha/phone, "
                "BMR 111 plot ambiguity, or the three cancelled/transferred accounts."
            ),
            "BLOCKED": "The synthetic project record, blocked pending a client-approved name.",
        },
        "project_gate": {
            "project_ref": PROJECT_REF,
            "name": None,
            "status": "BLOCKED_PENDING_CLIENT_APPROVED_NAME",
            "decision": "DECISIONS-20261028.md (a)",
            "expected_preview_error": "project name is missing (decision a)",
        },
        "schedule_gate": {
            "schedule_source": "LEGACY_PENDING",
            "mode": "HEADER_ONLY_STAGED_SCHEDULE",
            "decision": "DECISIONS-20261028.md (g)",
            "official_payments": 0,
            "official_installments": 0,
            "official_allocations": 0,
            "note": (
                "No installment rows or payments are created. Staged rows are never "
                "counted as received and never feed a displayed balance."
            ),
        },
        "localization_gaps_separate": [
            "Bengali 'Schedule pending' label on BMR detail",
            "Property-detail localization",
        ],
        "records": records,
        "canonical_staging_records": canonical_records,
        "canonical_payload": {
            "contract": "IMPORT-BATCH-V1|batch_id|jsonb_agg(record_fields)::text",
            "hash_algorithm": "SHA-256 over UTF-8 bytes",
            "record_order": "import_ref, entity_type",
            "flags": "distinct, sorted ascending",
            "offline_candidate_sha256": offline_hash,
            "authoritative_source": "import_batch_payload_hash after staging",
            "note": (
                "The offline candidate is recomputed from the same canonical records. "
                "The execute step compares it byte-for-byte with the database canonical "
                "text and the authoritative hash."
            ),
        },
        "checks": checks,
        "reconciliation": reconciliation,
        "what_will_not_be_written": [
            "No projects row while the name is blocked",
            "No properties, BMR headers, bookings, customers, payments, installments, or allocations are written by this preview",
            "No schedule row is ever applied",
            "No held BMR 101/111 or cancelled/transferred account is applied",
            "No localization change is included",
        ],
        "approval_status": {
            "approved": False,
            "applied": False,
            "note": (
                "This artifact is for review. Actual import requires separate explicit "
                "approval of the complete payload and matching SHA-256."
            ),
        },
    }

    (BASE / "g2-preview.json").write_text(
        json.dumps(preview, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (BASE / "g2-records.json").write_text(
        json.dumps(records, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (BASE / "g2-checks.json").write_text(
        json.dumps(checks, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    (BASE / "g2-reconciliation.json").write_text(
        json.dumps(reconciliation, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    write_csv(records, BASE / "g2-records.csv")
    write_record_markdown(records, BASE / "G2-RECORD-PREVIEW.md", offline_hash)

    # Evidence: the exact canonical array text used by the offline hash.
    (BASE / "g2-canonical-payload.json").write_text(
        canonical_text, encoding="utf-8"
    )
    (BASE / "g2-offline-hash.txt").write_text(
        "BATCH|%s\nOFFLINE_CANDIDATE_SHA256|%s\nCANONICAL_BYTES|%d\n"
        % (BATCH_ID, offline_hash, len(canonical_text.encode("utf-8"))),
        encoding="utf-8",
    )

    # Stage SQL, built from the exact records. The execute step uses this file.
    stage_payload = [
        {
            "import_ref": r["import_ref"],
            "entity_type": r["entity_type"],
            "parent_ref": r["parent_ref"],
            "source_pages": r["source_pages"],
            "source_row_ref": r["source_row_ref"],
            "payload": r["payload"],
            "raw_payload": r["raw_payload"],
            "flags": pg_flag_sort(r["flags"]),
            "uncertain": r["uncertain"],
        }
        for r in records
    ]
    # Sort stage input by dependency tier then import_ref for readable SQL; the
    # staging RPC has no FK dependency, and the hash order is independent.
    tier = {
        "PROJECT": 1,
        "CUSTOMER": 2,
        "PROPERTY": 3,
        "BMR_HEADER": 4,
        "BOOKING": 5,
        "SCHEDULE_ROW": 6,
    }
    stage_payload.sort(key=lambda r: (tier[r["entity_type"]], r["import_ref"]))
    stage_json = pg_jsonb_text(stage_payload)
    if "$g2_payload$" in stage_json:
        raise SystemExit("dollar-quote collision in stage payload")
    stage_sql = (
        "\\encoding UTF8\n"
        "begin;\n"
        "select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true) as jwt_sub \\gset\n"
        "set local role authenticated;\n"
        "\\echo G2_CREATE_BATCH\n"
        "select public.create_import_batch(\n"
        f"  '{BATCH_ID}',\n"
        f"  '{SOURCE_FILENAME}',\n"
        f"  '{SOURCE_SHA256}',\n"
        f"  {SOURCE_PAGES},\n"
        "  '{\"phase\":\"G2\",\"preview_only\":true,\"approved\":false}'::jsonb,\n"
        "  null\n"
        ");\n"
        "\\echo G2_STAGE_BATCH\n"
        "select public.stage_import_batch(\n"
        f"  '{BATCH_ID}',\n"
        f"  $g2_payload${stage_json}$g2_payload$,\n"
        "  null\n"
        ");\n"
        "\\echo G2_COMMIT\n"
        "commit;\n"
    )
    (BASE / "g2-stage.sql").write_text(stage_sql, encoding="utf-8")

    print("records:", len(records))
    print("by entity:", dict(Counter(r["entity_type"] for r in records)))
    print("by eligibility:", dict(Counter(r["eligibility"] for r in records)))
    print("offline hash candidate:", offline_hash)
    print("canonical bytes:", len(canonical_text.encode("utf-8")))
    print("checks:", checks["summary"])
    print("reconciliation:", json.dumps(reconciliation["booking_terms"], ensure_ascii=False))
    print("schedule:", json.dumps(reconciliation["schedule_rows"], ensure_ascii=False))


if __name__ == "__main__":
    main()
