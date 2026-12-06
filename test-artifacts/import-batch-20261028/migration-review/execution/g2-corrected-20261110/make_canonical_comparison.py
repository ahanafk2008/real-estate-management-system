#!/usr/bin/env python3
"""Create and verify the canonical payload hash comparison.

Reads the corrected database evidence, recomputes SHA-256 over the exact
canonical texts, and independently queries the live local database for the
authoritative import_batch_payload_hash value.  Writes a human-readable text
file and a machine-readable JSON file.  This script never approves, applies,
or mutates the batch.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
BATCH_ID = "import-batch-20261028"
CONTRACT_PREFIX = f"IMPORT-BATCH-V1|{BATCH_ID}|"
TARGET_HASH = "fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a"
OLD_HASH = "02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa"
TARGET_CANONICAL_SHA = "4bbc2fb395a41d76f7f1724d2046255bd508437fafd2b7ab551ac84dd53d7f63"
OLD_CANONICAL_SHA = "e2cf804b350347a10807e439821d309f6e02f5bd5f01a92c285c76ade7e646a6"


def sha256_text(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def payload_hash(text: str) -> str:
    return hashlib.sha256((CONTRACT_PREFIX + text).encode("utf-8")).hexdigest()


def psql(sql: str) -> str:
    command = [
        "docker",
        "exec",
        "-i",
        "supabase_db_real-estate-management-system",
        "psql",
        "-U",
        "postgres",
        "-d",
        "postgres",
        "-Atq",
        "-P",
        "pager=off",
        "-v",
        "ON_ERROR_STOP=1",
        "-c",
        sql,
    ]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        raise SystemExit(result.stderr.strip() or f"psql failed: {result.returncode}")
    return result.stdout.strip()


def main() -> None:
    db_checks = json.loads((BASE / "db-checks.json").read_text(encoding="utf-8"))
    db_preview = json.loads((BASE / "db-preview.json").read_text(encoding="utf-8"))

    db_canonical = (BASE / "db-canonical-payload.json").read_text(encoding="utf-8")
    offline_canonical = (BASE / "g2-canonical-payload.json").read_text(encoding="utf-8")
    old_canonical = (BASE / "db-canonical-payload-before.json").read_text(encoding="utf-8")

    live_hash = psql(f"select public.import_batch_payload_hash('{BATCH_ID}');")
    batch_row = psql(
        "select status || '|' || coalesce(approved_by::text, '') || '|' || "
        "coalesce(approved_at::text, '') || '|' || "
        "coalesce(approved_payload_hash, '') || '|' || "
        "(select count(*) from public.import_records where batch_id = "
        f"'{BATCH_ID}') from public.import_batches where batch_id = '{BATCH_ID}';"
    )
    status, approved_by, approved_at, approved_hash, record_count = batch_row.split("|")

    comparison = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "batch_id": BATCH_ID,
        "hash_contract": "SHA-256 over UTF-8 bytes of IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text",
        "corrected_expected_hash": TARGET_HASH,
        "old_staged_hash": OLD_HASH,
        "authoritative_db": {
            "source": "public.import_batch_payload_hash('import-batch-20261028') on local postgres",
            "value": live_hash,
            "recorded_in_db_hash_txt": (BASE / "db-hash.txt").read_text(encoding="utf-8").strip(),
            "recorded_in_db_preview_json": db_preview["hash"],
            "recorded_in_db_checks_json": db_checks["authoritative_hash"],
        },
        "independent_python": {
            "source": "db-canonical-payload.json (exact canonical text exported from import_records)",
            "value": payload_hash(db_canonical),
            "recorded_in_db_checks_json": db_checks["independent_python_hash"],
        },
        "offline_candidate": {
            "source": "g2-canonical-payload.json (corrected offline candidate)",
            "value": payload_hash(offline_canonical),
            "recorded_in_db_checks_json": db_checks["offline_candidate_hash"],
            "recorded_offline_recomputation": db_checks["offline_recomputed_hash"],
        },
        "canonical_files": {
            "db_canonical_sha256": sha256_text(db_canonical),
            "offline_candidate_sha256": sha256_text(offline_canonical),
            "old_canonical_sha256": sha256_text(old_canonical),
            "db_canonical_bytes": len(db_canonical.encode("utf-8")),
            "offline_candidate_bytes": len(offline_canonical.encode("utf-8")),
            "old_canonical_bytes": len(old_canonical.encode("utf-8")),
            "db_text_equals_offline_text": db_canonical == offline_canonical,
            "expected_corrected_canonical_sha256": TARGET_CANONICAL_SHA,
            "expected_old_canonical_sha256": OLD_CANONICAL_SHA,
        },
        "database_state_at_generation": {
            "status": status,
            "approved_by": approved_by or None,
            "approved_at": approved_at or None,
            "approved_payload_hash": approved_hash or None,
            "import_records": int(record_count),
        },
        "equalities": {
            "db_equals_python": live_hash == payload_hash(db_canonical),
            "db_equals_offline_candidate": live_hash == payload_hash(offline_canonical),
            "db_equals_expected": live_hash == TARGET_HASH,
            "python_equals_offline_candidate": payload_hash(db_canonical) == payload_hash(offline_canonical),
            "canonical_files_identical": db_canonical == offline_canonical,
            "canonical_file_sha_equals_expected": sha256_text(db_canonical) == TARGET_CANONICAL_SHA,
            "old_canonical_sha_equals_expected": sha256_text(old_canonical) == OLD_CANONICAL_SHA,
            "db_hash_txt_matches_live": (BASE / "db-hash.txt").read_text(encoding="utf-8").strip() == live_hash,
            "db_preview_matches_live": db_preview["hash"] == live_hash,
            "db_checks_matches_live": db_checks["authoritative_hash"] == live_hash,
            "batch_is_draft": status == "DRAFT",
            "approval_fields_are_null": not approved_by and not approved_at and not approved_hash,
            "record_count_is_300": int(record_count) == 300,
        },
    }
    comparison["all_checks_pass"] = all(comparison["equalities"].values())

    (BASE / "canonical-payload-hash-comparison.json").write_text(
        json.dumps(comparison, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    lines = [
        "G2 corrected canonical payload hash comparison",
        "=" * 78,
        f"generated_at_utc: {comparison['generated_at_utc']}",
        f"batch_id: {BATCH_ID}",
        f"hash_contract: {comparison['hash_contract']}",
        "",
        "Corrected target hash:",
        f"  {TARGET_HASH}",
        "",
        "Authoritative database:",
        f"  public.import_batch_payload_hash: {live_hash}",
        f"  db-hash.txt:                      {comparison['authoritative_db']['recorded_in_db_hash_txt']}",
        f"  db-preview.json hash:             {comparison['authoritative_db']['recorded_in_db_preview_json']}",
        f"  db-checks.json hash:              {comparison['authoritative_db']['recorded_in_db_checks_json']}",
        "",
        "Independent Python recomputation from the DB canonical export:",
        f"  {comparison['independent_python']['value']}",
        "",
        "Corrected offline candidate:",
        f"  {comparison['offline_candidate']['value']}",
        "",
        "Canonical payload files:",
        f"  db-canonical-payload.json         bytes={comparison['canonical_files']['db_canonical_bytes']} sha256={comparison['canonical_files']['db_canonical_sha256']}",
        f"  g2-canonical-payload.json         bytes={comparison['canonical_files']['offline_candidate_bytes']} sha256={comparison['canonical_files']['offline_candidate_sha256']}",
        f"  db-canonical-payload-before.json  bytes={comparison['canonical_files']['old_canonical_bytes']} sha256={comparison['canonical_files']['old_canonical_sha256']}",
        "",
        "Old staged hash (before correction):",
        f"  {OLD_HASH}",
        "",
        "Equalities:",
    ]
    for key, value in comparison["equalities"].items():
        lines.append(f"  {key}: {'PASS' if value else 'FAIL'}")
    lines += [
        "",
        f"all_checks_pass: {'PASS' if comparison['all_checks_pass'] else 'FAIL'}",
        "",
        "Database state at generation:",
        f"  status={status} approved_by={approved_by or 'null'} approved_at={approved_at or 'null'} "
        f"approved_payload_hash={approved_hash or 'null'} import_records={record_count}",
        "",
    ]
    (BASE / "canonical-payload-hash-comparison.txt").write_text("\n".join(lines), encoding="utf-8")

    print("\n".join(lines))
    if not comparison["all_checks_pass"]:
        raise SystemExit("canonical comparison failed")


if __name__ == "__main__":
    main()
