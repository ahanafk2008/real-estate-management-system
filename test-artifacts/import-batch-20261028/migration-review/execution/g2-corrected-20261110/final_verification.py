#!/usr/bin/env python3
"""Final read-only verification of the corrected G2 evidence and batch state.

Queries the local database for the hash, batch status, approval fields, record
counts, run modes, migration history, and audit actions.  Reads the evidence
files for their check summaries and BMR test result.  Never approves or applies
anything.
"""

from __future__ import annotations

import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
BATCH_ID = "import-batch-20261028"
TARGET_HASH = "fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a"


def psql_json(sql: str) -> dict:
    command = [
        "docker", "exec", "-i", "supabase_db_real-estate-management-system",
        "psql", "-U", "postgres", "-d", "postgres", "-Atq", "-P", "pager=off",
        "-v", "ON_ERROR_STOP=1", "-c", sql,
    ]
    result = subprocess.run(command, capture_output=True, text=True, encoding="utf-8")
    if result.returncode != 0:
        raise SystemExit(result.stderr.strip() or f"psql failed: {result.returncode}")
    return json.loads(result.stdout.strip())


def main() -> None:
    live = psql_json(
        f"""
        select jsonb_build_object(
          'database', current_database(),
          'hash', public.import_batch_payload_hash('{BATCH_ID}'),
          'batch', (
            select jsonb_build_object(
              'status', status,
              'approved_by', approved_by,
              'approved_at', approved_at,
              'approved_payload_hash', approved_payload_hash,
              'record_count', (select count(*) from public.import_records where batch_id = b.batch_id)
            )
            from public.import_batches b where batch_id = '{BATCH_ID}'
          ),
          'status_counts', (
            select coalesce(jsonb_object_agg(status, n), '{{}}'::jsonb)
            from (
              select status, count(*) n from public.import_records
              where batch_id = '{BATCH_ID}' group by status
            ) s
          ),
          'run_modes', (
            select coalesce(jsonb_object_agg(mode, n), '{{}}'::jsonb)
            from (
              select mode, count(*) n from public.import_runs
              where batch_id = '{BATCH_ID}' group by mode
            ) r
          ),
          'migrations', (
            select coalesce(jsonb_agg(version || ':' || name order by version), '[]'::jsonb)
            from supabase_migrations.schema_migrations
            where version in ('00086', '00087')
          ),
          'identity_function_exists', exists(
            select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname = 'classify_import_customer'
          ),
          'entity_origin_exists', exists(
            select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid
            where c.relname = 'import_records' and a.attname = 'entity_origin'
          ),
          'audit_actions', (
            select coalesce(jsonb_object_agg(action, n), '{{}}'::jsonb)
            from (
              select action, count(*) n from public.audit_logs
              where action in (
                'IMPORT_BATCH_CREATE', 'IMPORT_STAGE', 'IMPORT_DRY_RUN',
                'IMPORT_APPROVE', 'IMPORT_APPLY', 'IMPORT_APPLY_CUSTOMERS_ONLY',
                'IMPORT_ROLLBACK'
              )
              group by action
            ) a
          )
        );
        """
    )

    db_checks = json.loads((BASE / "db-checks.json").read_text(encoding="utf-8"))
    g2_checks = json.loads((BASE / "g2-checks.json").read_text(encoding="utf-8"))
    apply_tests = json.loads((BASE / "apply-tests/g2-apply-tests-output.json").read_text(encoding="utf-8"))
    old = json.loads((BASE / "old-evidence/OLD-EVIDENCE-INTEGRITY.json").read_text(encoding="utf-8"))

    bmr = apply_tests["bmr_after_apply"]
    old_hashes = old["old_db_evidence_hash"]

    checks = {
        "database_is_local_postgres": live["database"] == "postgres",
        "authoritative_hash_matches_target": live["hash"] == TARGET_HASH,
        "batch_is_draft": live["batch"]["status"] == "DRAFT",
        "approval_fields_are_null": (
            live["batch"]["approved_by"] is None
            and live["batch"]["approved_at"] is None
            and live["batch"]["approved_payload_hash"] is None
        ),
        "record_count_is_300": live["batch"]["record_count"] == 300,
        "status_counts_are_204_validated_96_error": (
            live["status_counts"].get("VALIDATED") == 204 and live["status_counts"].get("ERROR") == 96
        ),
        "no_apply_or_rollback_runs": set(live["run_modes"]).issubset({"DRY_RUN"}),
        "no_approve_apply_audit_actions": not any(
            action in live["audit_actions"]
            for action in ("IMPORT_APPROVE", "IMPORT_APPLY", "IMPORT_APPLY_CUSTOMERS_ONLY", "IMPORT_ROLLBACK")
        ),
        "migration_00086_present": any(m.startswith("00086:") for m in live["migrations"]),
        "migration_00087_present": any(m.startswith("00087:") for m in live["migrations"]),
        "classify_import_customer_exists": live["identity_function_exists"],
        "entity_origin_exists": live["entity_origin_exists"],
        "db_checks_41_of_41": db_checks["summary"] == {"total": 41, "passed": 41, "failed": 0},
        "offline_checks_48_of_48": g2_checks["summary"] == {"total": 48, "passed": 48, "failed": 0},
        "apply_checks_50_of_50": apply_tests["summary"] == {"total": 50, "passed": 50, "failed": 0},
        "apply_tests_used_disposable_db": apply_tests["database"] == "g2_disposable_20261110",
        "bmr_115_has_two_links": bmr["link_count"] == 2,
        "bmr_115_total_is_30000": bmr["amount_sum"] == 30000.0,
        "bmr_115_has_one_booking_record": bmr["booking_records"] == 1,
        "old_evidence_db_hash_unchanged": set(old_hashes.values()) == {
            "02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa"
        },
        "old_evidence_predates_corrected_work": old["all_files_older_than_corrected_work"] is True,
    }

    result = {
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "batch_id": BATCH_ID,
        "live_database": live,
        "evidence_summaries": {
            "db_checks": db_checks["summary"],
            "offline_checks": g2_checks["summary"],
            "apply_checks": apply_tests["summary"],
            "bmr_115": {
                "bmr_id": bmr["bmr"]["id"],
                "link_count": bmr["link_count"],
                "amount_sum": bmr["amount_sum"],
                "booking_records": bmr["booking_records"],
            },
            "old_evidence_db_hashes": old_hashes,
        },
        "checks": checks,
        "all_checks_pass": all(checks.values()),
    }
    (BASE / "FINAL-VERIFICATION.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    lines = [
        "G2 corrected final verification",
        "=" * 78,
        f"verified_at_utc: {result['verified_at_utc']}",
        f"database: {live['database']}",
        f"batch: {BATCH_ID}",
        "",
        f"authoritative_hash: {live['hash']}",
        f"batch_status: {live['batch']['status']}",
        f"approved_by: {live['batch']['approved_by']}",
        f"approved_at: {live['batch']['approved_at']}",
        f"approved_payload_hash: {live['batch']['approved_payload_hash']}",
        f"record_count: {live['batch']['record_count']}",
        f"status_counts: {json.dumps(live['status_counts'], sort_keys=True)}",
        f"run_modes: {json.dumps(live['run_modes'], sort_keys=True)}",
        f"audit_actions: {json.dumps(live['audit_actions'], sort_keys=True)}",
        f"migrations: {live['migrations']}",
        "",
        "Evidence summaries:",
        f"  db_checks: {db_checks['summary']}",
        f"  offline_checks: {g2_checks['summary']}",
        f"  apply_checks: {apply_tests['summary']}",
        f"  BMR 115: id={bmr['bmr']['id']} links={bmr['link_count']} "
        f"total={bmr['amount_sum']} booking_records={bmr['booking_records']}",
        "",
        "Checks:",
    ]
    for key, value in checks.items():
        lines.append(f"  {key}: {'PASS' if value else 'FAIL'}")
    lines += ["", f"all_checks_pass: {'PASS' if result['all_checks_pass'] else 'FAIL'}", ""]
    (BASE / "FINAL-VERIFICATION.txt").write_text("\n".join(lines), encoding="utf-8")

    print("\n".join(lines))
    if not result["all_checks_pass"]:
        raise SystemExit("final verification failed")


if __name__ == "__main__":
    main()
