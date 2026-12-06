#!/usr/bin/env python3
"""Finalize the corrected G2 evidence after the successful re-stage.

The re-stage and dry run completed; one presentation-only check compared the
deep-diff path labels with an extra leading dot.  This script recomputes the
canonical diff with corrected path formatting, updates that one check, and
writes the final preview report.  It does not touch the database.
"""

from __future__ import annotations

import json
from pathlib import Path

from g2_corrected_execute import BASE, CORRECTED_REFS, deep_diff, write_report


def main() -> None:
    builder_preview = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
    builder_checks = json.loads((BASE / "g2-checks.json").read_text(encoding="utf-8"))
    builder_recon = json.loads((BASE / "g2-reconciliation.json").read_text(encoding="utf-8"))
    pre = json.loads((BASE / "db-pre-restage.json").read_text(encoding="utf-8"))
    db_summary = json.loads((BASE / "db-summary.json").read_text(encoding="utf-8"))
    db_checks = json.loads((BASE / "db-checks.json").read_text(encoding="utf-8"))
    preview_result = json.loads((BASE / "db-preview.json").read_text(encoding="utf-8"))

    old_canonical = (BASE / "db-canonical-payload-before.json").read_text(encoding="utf-8")
    new_canonical = (BASE / "db-canonical-payload.json").read_text(encoding="utf-8")
    old_rows = {r["import_ref"]: r for r in json.loads(old_canonical)}
    new_rows = {r["import_ref"]: r for r in json.loads(new_canonical)}

    changed = []
    for ref in sorted(old_rows):
        paths = deep_diff(old_rows[ref], new_rows[ref])
        if paths:
            changed.append(
                {
                    "import_ref": ref,
                    "entity_type": old_rows[ref]["entity_type"],
                    "changed_paths": paths,
                    "old_payload_amount": old_rows[ref]["payload"].get("amount"),
                    "new_payload_amount": new_rows[ref]["payload"].get("amount"),
                    "raw_amount_unchanged": old_rows[ref]["raw_payload"].get("amount_raw_bdt"),
                }
            )
    canonical_diff = {
        "batch_id": "import-batch-20261028",
        "old_hash": db_checks["old_authoritative_hash"],
        "new_hash": db_checks["authoritative_hash"],
        "records_compared": len(old_rows),
        "changed_record_count": len(changed),
        "changed_records": changed,
        "expected_changed_refs": CORRECTED_REFS,
        "all_other_records_byte_identical": len(changed) == len(CORRECTED_REFS),
    }
    (BASE / "g2-canonical-diff.json").write_text(
        json.dumps(canonical_diff, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    changed_refs = [c["import_ref"] for c in changed]
    changed_paths = {c["import_ref"]: c["changed_paths"] for c in changed}
    expected_paths = {r: ["payload.amount"] for r in CORRECTED_REFS}
    if changed_refs != CORRECTED_REFS or changed_paths != expected_paths:
        raise SystemExit(f"canonical diff is not the expected five-record delta: {changed}")

    by_id = {c["id"]: c for c in db_checks["checks"]}
    by_id["D14"]["expected"] = CORRECTED_REFS
    by_id["D14"]["actual"] = changed_refs
    by_id["D14"]["status"] = "PASS" if changed_refs == CORRECTED_REFS else "FAIL"
    by_id["D15"]["expected"] = expected_paths
    by_id["D15"]["actual"] = changed_paths
    by_id["D15"]["status"] = "PASS" if changed_paths == expected_paths else "FAIL"
    db_checks["canonical_diff"] = {
        "records_compared": canonical_diff["records_compared"],
        "changed_record_count": canonical_diff["changed_record_count"],
        "changed_refs": changed_refs,
        "changed_paths": changed_paths,
    }
    db_checks["summary"] = {
        "total": len(db_checks["checks"]),
        "passed": sum(1 for c in db_checks["checks"] if c["status"] == "PASS"),
        "failed": sum(1 for c in db_checks["checks"] if c["status"] == "FAIL"),
    }
    (BASE / "db-checks.json").write_text(
        json.dumps(db_checks, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    if db_checks["summary"]["failed"]:
        raise SystemExit(f"checks still failing: {db_checks['summary']}")

    write_report(
        builder_preview,
        builder_checks,
        builder_recon,
        db_summary,
        db_checks,
        preview_result,
        canonical_diff,
        pre,
    )
    print("checks:", db_checks["summary"])
    print("changed:", changed_refs)
    print("report:", BASE / "G2-PREVIEW-REPORT.md")


if __name__ == "__main__":
    main()
