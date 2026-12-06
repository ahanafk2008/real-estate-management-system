#!/usr/bin/env python3
"""G2 execution driver: stage the 300-record payload, run the approved dry run,
capture the authoritative hash, and prove no business rows changed.

This script calls only the approved ADMIN RPCs:
  create_import_batch, stage_import_batch, preview_import_batch,
  import_batch_payload_hash

It never calls approve_import_batch or apply_import_batch. It writes only
staging/audit rows, never a business row.
"""

from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from g2_build import pg_flag_sort
BATCH_ID = "import-batch-20261028"
ACTOR = "9bcc66d6-997a-4672-8f7a-0d0f55630472"
COMPANY = "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c"
CONTAINER = "supabase_db_real-estate-management-system"

BUSINESS_TABLES = [
    "customers",
    "customer_phone_numbers",
    "projects",
    "properties",
    "bmr_accounts",
    "bmr_properties",
    "bmr_documents",
    "customer_documents",
    "payments",
    "installments",
    "payment_allocations",
    "refunds",
    "refund_allocations",
    "financial_adjustments",
    "development_charges",
    "registration_charges",
    "ownership_history",
    "nominees",
    "land_registrations",
    "land_registration_plots",
    "deleted_records",
    "settlement_cancellation_marker",
]


def psql(sql: str, label: str, timeout: int = 900) -> tuple[str, str]:
    p = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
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
        ],
        input=sql.encode("utf-8"),
        capture_output=True,
        timeout=timeout,
    )
    out = p.stdout.decode("utf-8", "replace")
    err = p.stderr.decode("utf-8", "replace")
    (BASE / f"{label}.log").write_text(
        out + ("\n[stderr]\n" + err if err else ""), encoding="utf-8"
    )
    if p.returncode != 0:
        raise RuntimeError(f"{label} failed:\nSTDOUT:\n{out[-4000:]}\nSTDERR:\n{err[-4000:]}")
    return out, err


def parse_json_output(text: str):
    text = text.strip()
    start = None
    for char in ("{", "["):
        idx = text.find(char)
        if idx >= 0 and (start is None or idx < start):
            start = idx
    if start is None:
        raise ValueError(f"no JSON found in output: {text[:500]!r}")
    obj, end = json.JSONDecoder().raw_decode(text[start:])
    trailing = text[start + end :].strip()
    if trailing:
        raise ValueError(f"unexpected trailing output after JSON: {trailing[:500]!r}")
    return obj


def run_json(sql: str, label: str):
    out, _ = psql(sql, label)
    return parse_json_output(out)


def baseline_sql() -> str:
    parts = []
    for table in BUSINESS_TABLES:
        parts.append(
            "select '%s' as table_name, count(*)::bigint as row_count, "
            "md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by to_jsonb(t)::text), '')) as row_md5 "
            "from public.%s t" % (table, table)
        )
    return "\\encoding UTF8\n" + "\nunion all\n".join(parts) + "\norder by table_name;\n"


def target_tenant_sql() -> str:
    c = COMPANY
    return f"""
\\encoding UTF8
select 'customers' as table_name, count(*)::bigint as row_count from public.customers where company_id='{c}'
union all select 'customer_phone_numbers', count(*)::bigint from public.customer_phone_numbers cp join public.customers c on c.id=cp.customer_id where c.company_id='{c}'
union all select 'projects', count(*)::bigint from public.projects where company_id='{c}'
union all select 'properties', count(*)::bigint from public.properties where company_id='{c}'
union all select 'bmr_accounts', count(*)::bigint from public.bmr_accounts where company_id='{c}'
union all select 'bmr_properties', count(*)::bigint from public.bmr_properties bp join public.bmr_accounts b on b.id=bp.bmr_id where b.company_id='{c}'
union all select 'payments', count(*)::bigint from public.payments p join public.bmr_accounts b on b.id=p.bmr_id where b.company_id='{c}'
union all select 'installments', count(*)::bigint from public.installments i join public.bmr_accounts b on b.id=i.bmr_id where b.company_id='{c}'
union all select 'payment_allocations', count(*)::bigint from public.payment_allocations pa join public.bmr_accounts b on b.id=pa.bmr_id where b.company_id='{c}'
order by table_name;
"""


def global_identity_sql() -> str:
    manifest = json.loads(
        (BASE.parents[2] / "extraction-manifest.json").read_text(encoding="utf-8")
    )
    rows = []
    for account in manifest["accounts"]:
        c = account["customer"]
        rows.append(
            {
                "full_name": c["full_name_bn"],
                "father_name": c["relation_name_bn"],
                "phone": c["phone_raw"],
                "import_ref": account["import_ref"],
            }
        )
    payload = json.dumps(rows, ensure_ascii=False)
    return f"""
\\encoding UTF8
with staged as (
  select * from jsonb_to_recordset($g2_ident${payload}$g2_ident$::jsonb)
    as x(full_name text, father_name text, phone text, import_ref text)
)
select jsonb_pretty(jsonb_build_object(
  'exact_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
     and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(s.father_name)), '')
     and coalesce(btrim(c.phone), '') = coalesce(btrim(s.phone), '')
  ),
  'name_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
  ),
  'phone_matches', (
    select count(*) from staged s
    join public.customers c
      on c.deleted_at is null
     and coalesce(btrim(s.phone), '') <> ''
     and btrim(c.phone) = btrim(s.phone)
  ),
  'name_match_details', coalesce((
    select jsonb_agg(jsonb_build_object(
      'import_ref', s.import_ref,
      'customer_id', c.id,
      'customer_name', c.full_name,
      'father_name', c.father_name,
      'phone', c.phone,
      'company_id', c.company_id
    ) order by s.import_ref, c.id)
    from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
  ), '[]'::jsonb),
  'exact_match_details', coalesce((
    select jsonb_agg(jsonb_build_object(
      'import_ref', s.import_ref,
      'customer_id', c.id,
      'customer_name', c.full_name,
      'father_name', c.father_name,
      'phone', c.phone,
      'company_id', c.company_id
    ) order by s.import_ref, c.id)
    from staged s
    join public.customers c
      on c.deleted_at is null
     and lower(btrim(c.full_name)) = lower(btrim(s.full_name))
     and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(s.father_name)), '')
     and coalesce(btrim(c.phone), '') = coalesce(btrim(s.phone), '')
  ), '[]'::jsonb)
));
"""


def session_prefix() -> str:
    return (
        "\\encoding UTF8\n"
        "begin;\n"
        f"select set_config('request.jwt.claim.sub', '{ACTOR}', true) as jwt_sub \\gset\n"
        "set local role authenticated;\n"
    )


def preview_sql() -> str:
    return session_prefix() + (
        f"select public.preview_import_batch('{BATCH_ID}', null);\n"
        "commit;\n"
    )


def hash_sql() -> str:
    return session_prefix() + (
        f"select public.import_batch_payload_hash('{BATCH_ID}');\n"
        "commit;\n"
    )


def canonical_export_sql() -> str:
    return f"""
\\encoding UTF8
select coalesce((
  select jsonb_agg(
           jsonb_build_object(
             'import_ref', r.import_ref,
             'entity_type', r.entity_type,
             'parent_ref', r.parent_ref,
             'source_pages', to_jsonb(r.source_pages),
             'source_row_ref', r.source_row_ref,
             'flags', coalesce((
               select to_jsonb(array_agg(distinct f order by f))
               from unnest(r.flags) f), '[]'::jsonb),
             'uncertain', r.uncertain,
             'payload', r.payload,
             'raw_payload', r.raw_payload
           )
           order by r.import_ref, r.entity_type
         )::text
  from public.import_records r
  where r.batch_id = '{BATCH_ID}'
), '[]');
"""


def full_export_sql() -> str:
    return f"""
\\encoding UTF8
select jsonb_pretty(coalesce((
  select jsonb_agg(
           jsonb_build_object(
             'id', r.id,
             'import_ref', r.import_ref,
             'entity_type', r.entity_type,
             'parent_ref', r.parent_ref,
             'source_pages', r.source_pages,
             'source_row_ref', r.source_row_ref,
             'payload', r.payload,
             'raw_payload', r.raw_payload,
             'flags', r.flags,
             'uncertain', r.uncertain,
             'status', r.status,
             'error', r.error,
             'created_entity_id', r.created_entity_id,
             'owner_id', r.owner_id,
             'company_id', r.company_id
           )
           order by r.import_ref, r.entity_type
         )
  from public.import_records r
  where r.batch_id = '{BATCH_ID}'
), '[]'::jsonb));
"""


def summary_sql() -> str:
    return f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'batch', (
    select jsonb_build_object(
      'batch_id', b.batch_id,
      'status', b.status,
      'source_filename', b.source_filename,
      'source_sha256', b.source_sha256,
      'source_pages', b.source_pages,
      'owner_id', b.owner_id,
      'company_id', b.company_id,
      'created_by', b.created_by,
      'approved_by', b.approved_by,
      'approved_at', b.approved_at,
      'approved_payload_hash', b.approved_payload_hash,
      'notes', b.notes,
      'created_at', b.created_at,
      'updated_at', b.updated_at
    ) from public.import_batches b where b.batch_id = '{BATCH_ID}'
  ),
  'record_counts', (
    select jsonb_object_agg(entity_type, n) from (
      select entity_type, count(*)::bigint as n
      from public.import_records where batch_id = '{BATCH_ID}'
      group by entity_type
    ) s
  ),
  'status_counts', (
    select jsonb_object_agg(status, n) from (
      select status, count(*)::bigint as n
      from public.import_records where batch_id = '{BATCH_ID}'
      group by status
    ) s
  ),
  'entity_status_counts', (
    select jsonb_object_agg(entity_type, statuses) from (
      select entity_type, jsonb_object_agg(status, n) as statuses from (
        select entity_type, status, count(*)::bigint as n
        from public.import_records where batch_id = '{BATCH_ID}'
        group by entity_type, status
      ) x group by entity_type
    ) y
  ),
  'created_entity_nonnull', (
    select count(*)::bigint from public.import_records
    where batch_id = '{BATCH_ID}' and created_entity_id is not null
  ),
  'held_flag_records', (
    select count(*)::bigint from public.import_records r
    where batch_id = '{BATCH_ID}'
      and exists (select 1 from unnest(r.flags) f where f like 'HELD%')
  ),
  'error_records', (
    select count(*)::bigint from public.import_records
    where batch_id = '{BATCH_ID}' and status = 'ERROR'
  ),
  'project_record', (
    select jsonb_build_object('status', status, 'error', error, 'flags', flags)
    from public.import_records
    where batch_id = '{BATCH_ID}' and import_ref = 'IMPORT-PROJECT-01'
  ),
  'runs', coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', id,
      'mode', mode,
      'status', status,
      'summary', summary,
      'errors', errors,
      'actor_id', actor_id,
      'started_at', started_at,
      'finished_at', finished_at
    ) order by started_at)
    from public.import_runs where batch_id = '{BATCH_ID}'
  ), '[]'::jsonb),
  'schedule_view', (
    select jsonb_build_object(
      'rows', count(*)::bigint,
      'amount_sum', coalesce(sum(amount), 0)
    ) from public.v_import_schedule_rows where batch_id = '{BATCH_ID}'
  ),
  'audit_counts', coalesce((
    select jsonb_object_agg(action, n) from (
      select action, count(*)::bigint as n
      from public.audit_logs
      where created_at >= (
        select created_at from public.import_batches where batch_id = '{BATCH_ID}'
      )
      group by action
    ) s
  ), '{{}}'::jsonb)
));
"""


def main() -> None:
    started = datetime.now(timezone.utc).isoformat()
    builder_preview = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
    builder_checks = json.loads((BASE / "g2-checks.json").read_text(encoding="utf-8"))
    builder_recon = json.loads((BASE / "g2-reconciliation.json").read_text(encoding="utf-8"))
    builder_canonical = (BASE / "g2-canonical-payload.json").read_text(encoding="utf-8")
    offline_hash = builder_preview["canonical_payload"]["offline_candidate_sha256"]

    # ------------------------------------------------------------------
    # 1. Preconditions and baseline (read-only)
    # ------------------------------------------------------------------
    pre = run_json(
        f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'actor', (select jsonb_build_object('id',p.id,'full_name',p.full_name,'role',p.role,'company_id',p.company_id,'is_active',p.is_active)
            from public.profiles p where p.id='{ACTOR}'),
  'company', (select jsonb_build_object('id',o.id,'name',o.name) from public.organizations o where o.id='{COMPANY}'),
  'staging', jsonb_build_object(
     'batches',(select count(*) from public.import_batches),
     'records',(select count(*) from public.import_records),
     'runs',(select count(*) from public.import_runs)),
  'migration_00086', exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname='public' and p.proname='import_batch_payload_hash'),
  'schema', jsonb_build_object(
     'bmr_number_type',(select format_type(a.atttypid,a.atttypmod) from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='bmr_accounts' and a.attname='bmr_number'),
     'schedule_source',exists(select 1 from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='bmr_accounts' and a.attname='schedule_source'),
     'price_notnull',(select a.attnotnull from pg_attribute a join pg_class c on c.oid=a.attrelid
        where c.relname='properties' and a.attname='price'))
));
""",
        "db-prechecks",
    )
    pre["global_customer_identity"] = run_json(
        global_identity_sql(), "db-global-identity"
    )

    if pre["actor"]["role"] != "ADMIN" or not pre["actor"]["is_active"]:
        raise SystemExit("target actor is not an active ADMIN")
    if pre["actor"]["company_id"] != COMPANY:
        raise SystemExit("target actor company mismatch")
    if pre["company"]["name"] != "Shaheda Begum's Workspace":
        raise SystemExit("target company mismatch")
    if pre["staging"] != {"batches": 0, "records": 0, "runs": 0}:
        raise SystemExit(f"staging is not empty: {pre['staging']}")
    if pre["global_customer_identity"]["exact_matches"] != 0:
        raise SystemExit("global customer identity conflict exists")
    (BASE / "db-prechecks.json").write_text(
        json.dumps(pre, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    before_text, _ = psql(baseline_sql(), "db-baseline-before")
    (BASE / "db-baseline-before.txt").write_text(before_text, encoding="utf-8")
    target_before, _ = psql(target_tenant_sql(), "db-target-tenant-before")
    (BASE / "db-target-tenant-before.txt").write_text(target_before, encoding="utf-8")

    # ------------------------------------------------------------------
    # 2. Create + stage through the approved RPCs (staging + audit only)
    # ------------------------------------------------------------------
    stage_sql_text = (BASE / "g2-stage.sql").read_text(encoding="utf-8")
    stage_out, stage_err = psql(stage_sql_text, "db-stage-run")
    (BASE / "db-stage-stdout.txt").write_text(stage_out, encoding="utf-8")
    (BASE / "db-stage-stderr.txt").write_text(stage_err, encoding="utf-8")
    if "G2_CREATE_BATCH" not in stage_out or "G2_STAGE_BATCH" not in stage_out:
        raise RuntimeError(f"staging markers missing:\n{stage_out[-2000:]}")
    create_part = stage_out.split("G2_CREATE_BATCH", 1)[1].split("G2_STAGE_BATCH", 1)[0].strip()
    stage_part = stage_out.split("G2_STAGE_BATCH", 1)[1].split("G2_COMMIT", 1)[0].strip()
    if not create_part:
        raise RuntimeError("create_import_batch returned no id")
    if stage_part.splitlines()[0].strip() != "300":
        raise RuntimeError(f"stage_import_batch returned {stage_part!r}, expected 300")
    (BASE / "db-create-result.txt").write_text(create_part + "\n", encoding="utf-8")
    (BASE / "db-stage-result.txt").write_text(stage_part + "\n", encoding="utf-8")

    # ------------------------------------------------------------------
    # 3. Dry run (writes import_runs/statuses/audit only)
    # ------------------------------------------------------------------
    preview_out, preview_err = psql(preview_sql(), "db-preview-run")
    (BASE / "db-preview-stdout.txt").write_text(preview_out, encoding="utf-8")
    (BASE / "db-preview-stderr.txt").write_text(preview_err, encoding="utf-8")
    preview_result = parse_json_output(preview_out)
    (BASE / "db-preview.json").write_text(
        json.dumps(preview_result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    if preview_result["record_count"] != 300:
        raise RuntimeError(f"preview record_count={preview_result['record_count']}, expected 300")
    if len(preview_result["blocking_errors"]) != 96:
        raise RuntimeError(
            f"preview blocking_errors={len(preview_result['blocking_errors'])}, expected 96"
        )

    # ------------------------------------------------------------------
    # 4. Authoritative hash and exact canonical export
    # ------------------------------------------------------------------
    hash_out, _ = psql(hash_sql(), "db-hash-run")
    db_hash = hash_out.strip().splitlines()[-1].strip()
    if len(db_hash) != 64 or any(c not in "0123456789abcdef" for c in db_hash):
        raise RuntimeError(f"unexpected hash output: {db_hash!r}")
    (BASE / "db-hash.txt").write_text(db_hash + "\n", encoding="utf-8")

    db_canonical, _ = psql(canonical_export_sql(), "db-canonical-export")
    db_canonical = db_canonical.strip()
    (BASE / "db-canonical-payload.json").write_text(db_canonical, encoding="utf-8")

    db_staged = run_json(full_export_sql(), "db-full-export")
    (BASE / "db-staged-records.json").write_text(
        json.dumps(db_staged, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    db_summary = run_json(summary_sql(), "db-summary-query")
    (BASE / "db-summary.json").write_text(
        json.dumps(db_summary, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    # Independent recomputation from the exact canonical text exported by the DB.
    independent_hash = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + db_canonical).encode("utf-8")
    ).hexdigest()
    offline_recomputed = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + builder_canonical).encode("utf-8")
    ).hexdigest()

    # Semantic comparison: every staged field equals the approved preview.
    def canonical_from_staged(rows):
        return [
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
            for r in sorted(rows, key=lambda x: (x["import_ref"], x["entity_type"]))
        ]

    staged_canonical = canonical_from_staged(db_staged)

    # ------------------------------------------------------------------
    # 5. Post-run integrity and staging checks
    # ------------------------------------------------------------------
    after_text, _ = psql(baseline_sql(), "db-baseline-after")
    (BASE / "db-baseline-after.txt").write_text(after_text, encoding="utf-8")
    target_after, _ = psql(target_tenant_sql(), "db-target-tenant-after")
    (BASE / "db-target-tenant-after.txt").write_text(target_after, encoding="utf-8")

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

    check("D01", "whole-DB business baseline unchanged", "identical", "identical" if before_text.strip() == after_text.strip() else "CHANGED")
    check("D02", "target tenant business counts unchanged", target_before.strip(), target_after.strip())
    check("D03", "created_entity_id is null on every staged record", 0, db_summary["created_entity_nonnull"])
    check("D04", "batch status remains DRAFT", "DRAFT", db_summary["batch"]["status"])
    check("D05", "batch approved_by is null", None, db_summary["batch"]["approved_by"])
    check("D06", "batch approved_at is null", None, db_summary["batch"]["approved_at"])
    check("D07", "batch approved_payload_hash is null", None, db_summary["batch"]["approved_payload_hash"])
    check("D08", "staged record count", 300, sum(db_summary["record_counts"].values()))
    check("D09", "VALIDATED records", 204, db_summary["status_counts"].get("VALIDATED", 0))
    check("D10", "ERROR records", 96, db_summary["status_counts"].get("ERROR", 0))
    check("D11", "held-flag records", 95, db_summary["held_flag_records"])
    check("D12", "project record error", "project name is missing (decision a)", db_summary["project_record"]["error"])
    check("D13", "one DRY_RUN run", 1, len(db_summary["runs"]))
    check("D14", "dry-run run status", "FAILED", db_summary["runs"][0]["status"])
    check("D15", "dry-run blocking errors", 96, len(db_summary["runs"][0]["errors"]))
    check("D16", "schedule view rows", 243, db_summary["schedule_view"]["rows"])
    check("D17", "schedule view amount sum", "1296785", str(db_summary["schedule_view"]["amount_sum"]).split(".")[0])
    check("D18", "DB hash equals independent Python recomputation", db_hash, independent_hash)
    check("D19", "DB canonical text equals approved offline canonical text", builder_canonical, db_canonical)
    check("D20", "staged records equal approved preview records", builder_preview["canonical_staging_records"], staged_canonical)
    check("D21", "offline candidate equals DB hash", offline_hash, db_hash)
    check("D22", "audit actions: batch create", 1, db_summary["audit_counts"].get("IMPORT_BATCH_CREATE", 0))
    check("D23", "audit actions: staged records", 300, db_summary["audit_counts"].get("IMPORT_STAGE", 0))
    check("D24", "audit actions: dry run", 1, db_summary["audit_counts"].get("IMPORT_DRY_RUN", 0))

    # Blocking-error category breakdown.
    errors = preview_result["blocking_errors"]
    category = Counter(errors.values())
    check("D25", "blocking-error categories", {"project name is missing (decision a)": 1, "record is gated by an unresolved source decision": 95}, dict(category))

    # Exact expected status split by entity.
    expected_entity_status = {
        "PROJECT": {"ERROR": 1},
        "CUSTOMER": {"VALIDATED": 8, "ERROR": 5},
        "PROPERTY": {"VALIDATED": 9, "ERROR": 8},
        "BMR_HEADER": {"VALIDATED": 8, "ERROR": 5},
        "BOOKING": {"VALIDATED": 8, "ERROR": 5},
        "SCHEDULE_ROW": {"VALIDATED": 171, "ERROR": 72},
    }
    check("D26", "per-entity status split", expected_entity_status, db_summary["entity_status_counts"])

    db_checks = {
        "batch_id": BATCH_ID,
        "executed_at_utc": started,
        "authoritative_hash": db_hash,
        "independent_python_hash": independent_hash,
        "offline_candidate_hash": offline_hash,
        "offline_recomputed_hash": offline_recomputed,
        "canonical_bytes": len(db_canonical.encode("utf-8")),
        "checks": checks,
        "summary": {
            "total": len(checks),
            "passed": sum(1 for c in checks if c["status"] == "PASS"),
            "failed": sum(1 for c in checks if c["status"] == "FAIL"),
        },
        "blocking_error_categories": dict(category),
        "blocking_error_refs": sorted(errors.keys()),
    }
    (BASE / "db-checks.json").write_text(
        json.dumps(db_checks, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    if db_checks["summary"]["failed"]:
        failed = [c for c in checks if c["status"] == "FAIL"]
        raise SystemExit(
            "DB checks failed:\n"
            + "\n".join(f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}" for c in failed)
        )

    # ------------------------------------------------------------------
    # 6. Final report
    # ------------------------------------------------------------------
    write_report(
        builder_preview,
        builder_checks,
        builder_recon,
        db_summary,
        db_checks,
        preview_result,
    )

    print("authoritative hash:", db_hash)
    print("independent hash:   ", independent_hash)
    print("offline candidate:  ", offline_hash)
    print("db checks:", db_checks["summary"])
    print("batch status:", db_summary["batch"]["status"])
    print("status counts:", db_summary["status_counts"])
    print("blocking categories:", dict(category))
    print("report:", BASE / "G2-PREVIEW-REPORT.md")


def write_report(
    builder_preview: dict,
    builder_checks: dict,
    builder_recon: dict,
    db_summary: dict,
    db_checks: dict,
    preview_result: dict,
) -> None:
    records = builder_preview["records"]
    by_account: dict[str, list[dict]] = {}
    for record in records:
        if record.get("account_ref"):
            by_account.setdefault(record["account_ref"], []).append(record)

    lines: list[str] = []
    lines.append("# G2 import preview — complete dry-run report")
    lines.append("")
    lines.append(
        "**Status: STAGED AND DRY-RUN ONLY. NOT APPROVED. NOT APPLIED. "
        "No business record has been created or modified.**"
    )
    lines.append("")
    lines.append(f"- Batch: `{BATCH_ID}`")
    lines.append("- Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages)")
    lines.append(
        "- Source SHA-256: `e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2`"
    )
    lines.append(
        "- Target: Ahanaf Kabir `9bcc66d6-997a-4672-8f7a-0d0f55630472` (ADMIN), "
        "company `bbb0618c-60f7-4f16-8d1d-66c7b1e0008c` (Shaheda Begum's Workspace)"
    )
    lines.append("")
    lines.append("## 1. Exact deterministic hash")
    lines.append("")
    lines.append("```text")
    lines.append(f"Batch ID:                         {BATCH_ID}")
    lines.append(f"Authoritative SHA-256:            {db_checks['authoritative_hash']}")
    lines.append(f"Independent Python recomputation: {db_checks['independent_python_hash']}")
    lines.append(f"Offline canonical candidate:      {db_checks['offline_candidate_hash']}")
    lines.append(f"Canonical payload bytes (UTF-8):  {db_checks['canonical_bytes']}")
    lines.append("Hash contract:                    IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text")
    lines.append("```")
    lines.append("")
    lines.append(
        "The authoritative value is returned by `import_batch_payload_hash`. "
        "The independent value is SHA-256 over the exact canonical text exported "
        "from `import_records`; the offline candidate is SHA-256 over the "
        "byte-identical preview text. All three must match, and they do."
    )
    lines.append("")
    lines.append("## 2. Record counts and eligibility")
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
    lines.append(
        f"| **Total** | **{len(records)}** | **33** | **171** | **95** | **1** |"
    )
    lines.append("")
    lines.append(
        "**33 eligible business records** = 8 customers + 9 properties + 8 BMR headers "
        "+ 8 bookings. **23 held business records** + **72 held schedule rows** = "
        "**95 held records**. **171 schedule rows** are eligible for staging review "
        "only. The single synthetic project is blocked. **0 source records were "
        "excluded or dropped.**"
    )
    lines.append("")
    lines.append(
        "The 8 eligible accounts are BMR 105, 107, 113, 114, 115, 126, 127, and 147. "
        "The 5 held accounts are BMR 101, BMR 111, BMR/TMR 315/1908, BMR/TMR 155/1912, "
        "and BMR 1929."
    )
    lines.append("")
    lines.append("## 3. Account-level preview")
    lines.append("")
    lines.append(
        "| Account | Customer | BMR | Plots | Disposition | Booking term (BDT) | Schedule rows | Row amount (BDT) | Hold / reason |"
    )
    lines.append("|---|---|---|---|---|---:|---:|---:|---|")
    recon_by_account = {a["account_ref"]: a for a in builder_recon["per_account"]}
    for account, subset in by_account.items():
        business = [r for r in subset if r["entity_type"] != "SCHEDULE_ROW"]
        customer = next((r for r in business if r["entity_type"] == "CUSTOMER"), None)
        bmr = next((r for r in business if r["entity_type"] == "BMR_HEADER"), None)
        props = [r for r in business if r["entity_type"] == "PROPERTY"]
        disp = "HELD" if any(r["eligibility"] == "HELD" for r in business) else "ELIGIBLE"
        reason = next((r["hold_reasons"][0] for r in business if r["hold_reasons"]), "Eligible; project name still blocked")
        rec = recon_by_account[account]
        lines.append(
            f"| `{account}` | {customer['payload']['full_name'] if customer else '—'} | "
            f"`{bmr['payload']['bmr_number'] if bmr else '—'}` | "
            f"{', '.join('`'+p['payload']['plot_number']+'`' for p in props)} | {disp} | "
            f"{rec['booking_term_bdt']} | {rec['schedule_rows']} | {rec['schedule_amount_bdt']} | {reason} |"
        )
    lines.append("")
    lines.append("## 4. What is eligible, held, or blocked")
    lines.append("")
    lines.append("### Eligible subset (33 business records)")
    lines.append("")
    lines.append(
        "These records are structurally valid under the approved mapping. They are "
        "**not applyable yet** because every one of them depends on the blocked "
        "project. No property or BMR header is created while the project name is "
        "unresolved."
    )
    lines.append("")
    lines.append("| Account | Customer | Plots | Booking date | Booking term | Schedule rows (eligible) |")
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
            f"| `{account}` | {customer['payload']['full_name']} | "
            f"{', '.join('`'+p['payload']['plot_number']+'`' for p in props)} | "
            f"{booking['payload']['booking_date_iso']} | {booking['payload']['booking_amount']} | {len(sched)} |"
        )
    lines.append("")
    lines.append("### Held subset (23 business records + 72 schedule rows)")
    lines.append("")
    lines.append(
        "All held records are preserved in staging with full provenance and `HELD_*` "
        "flags. The dry run reports them as blocking, as intended. No held customer, "
        "property, header, booking, payment, or installment is created."
    )
    lines.append("")
    lines.append("| Account | BMR | Held business records | Held schedule rows | Reason |")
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
        reason = " ".join(dict.fromkeys(r for r in business for r in r["hold_reasons"]))
        lines.append(
            f"| `{account}` | `{bmr['payload']['bmr_number']}` | {len(business)} | {len(sched)} | {reason} |"
        )
    lines.append("")
    lines.append("### Blocked project (1 record)")
    lines.append("")
    lines.append(
        "The synthetic project `IMPORT-PROJECT-01` has `name: null`. The dry run's "
        "specific error is **`project name is missing (decision a)`**. The project "
        "record deliberately carries no `HELD`/`BLOCKED` flag so the error identifies "
        "the exact unresolved decision rather than a generic hold."
    )
    lines.append("")
    lines.append("## 5. Financial reconciliation")
    lines.append("")
    b = builder_recon["booking_terms"]
    s = builder_recon["schedule_rows"]
    lines.append("| Item | All 13 accounts | Eligible 8 accounts | Held 5 accounts |")
    lines.append("|---|---:|---:|---:|")
    lines.append(f"| Booking terms (BDT) | {b['all_bdt']} | {b['eligible_bdt']} | {b['held_bdt']} |")
    lines.append(f"| Booking money received (BDT) | {b['booking_money_received_bdt']} | {b['booking_money_received_bdt']} | {b['booking_money_received_bdt']} |")
    lines.append(f"| Schedule rows | {s['all_rows']} | {s['eligible_rows']} | {s['held_rows']} |")
    lines.append(f"| Schedule row amounts (BDT) | {s['all_staged_amount_bdt']} | {s['eligible_amount_bdt']} | {s['held_amount_bdt']} |")
    lines.append(f"| — written installment terms (BDT) | {str(int(s['eligible_written_installment_terms_bdt'])+int(s['held_written_installment_terms_bdt']))} | {s['eligible_written_installment_terms_bdt']} | {s['held_written_installment_terms_bdt']} |")
    lines.append(f"| — outside-table cheque notes (BDT) | {s['outside_table_cheque_notes_bdt']} | {s['outside_table_cheque_notes_bdt']} | 0 |")
    lines.append(f"| — forfeiture adjustment (BDT) | {s['forfeiture_bdt']} | 0 | {s['forfeiture_bdt']} |")
    lines.append(f"| — refund (BDT) | {s['refund_bdt']} | 0 | {s['refund_bdt']} |")
    lines.append("")
    lines.append(
        "**Every schedule row is a written term, not a receipt.** No official payment, "
        "installment, allocation, refund, or receipt is created. `booking_money_received` "
        "is 0 on every booking. The 94,000 BDT of outside-table cheque notes are preserved "
        "as staged notes only. The 2,350 BDT forfeiture and 23,080 BDT refund are held "
        "inside the cancelled 155/1912 account and are not reconciled or posted."
    )
    lines.append("")
    lines.append("## 6. Checks and dry-run result")
    lines.append("")
    lines.append(
        f"- Offline checks: **{builder_checks['summary']['passed']}/{builder_checks['summary']['total']} passed**, "
        f"{builder_checks['summary']['failed']} failed."
    )
    lines.append(
        f"- Database checks: **{db_checks['summary']['passed']}/{db_checks['summary']['total']} passed**, "
        f"{db_checks['summary']['failed']} failed."
    )
    lines.append(
        f"- Dry run: **300 records**, **204 VALIDATED**, **96 ERROR**; batch status "
        f"**{db_summary['batch']['status']}**."
    )
    lines.append(
        f"- Blocking errors: **1** specific project-name error and **95** held-record "
        f"errors. The complete ref/error map is in `db-preview.json` and `db-checks.json`."
    )
    lines.append(
        f"- Duplicate-reference groups preserved: **{len(builder_checks['duplicate_reference_detail'])}/4**. "
        f"Shared-IMR groups preserved across accounts: **{len(builder_checks['shared_imr_detail'])}/4**."
    )
    lines.append("")
    lines.append("### Duplicate-reference groups (kept as separate rows)")
    lines.append("")
    lines.append("| Account | Type | Value | Rows | Kept separate |")
    lines.append("|---|---|---|---|---|")
    for group in builder_checks["duplicate_reference_detail"]:
        lines.append(
            f"| `{group['account']}` | {group['type']} | `{group['value']}` | "
            f"{', '.join(group['expected_rows'])} | {'YES' if group['kept_separate'] else 'NO'} |"
        )
    lines.append("")
    lines.append("### Shared IMR values (kept account-scoped)")
    lines.append("")
    lines.append("| IMR | Accounts | Staged rows per account | Kept separate |")
    lines.append("|---|---|---|---|")
    for group in builder_checks["shared_imr_detail"]:
        detail = ", ".join(f"{p['account']}={p['staged_rows']}" for p in group["present"])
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
        "installments, allocations, refunds, adjustments, charges, ownership history, "
        "nominees, land registrations/plots, deleted records, and the cancellation marker."
    )
    lines.append("")
    lines.append(
        f"- Whole-DB business baseline before vs after: **unchanged** (counts and row "
        f"MD5s identical)."
    )
    lines.append(
        "- Target tenant business counts: **all zero before and after**."
    )
    lines.append(
        "- `created_entity_id` non-null on staged records: **0**."
    )
    lines.append(
        "- Batch approval fields: **all null**; status **DRAFT**."
    )
    lines.append(
        "- Only `import_batches`, `import_records`, `import_runs`, and `audit_logs` changed. "
        "Audit delta: 1 batch-create + 300 stage + 1 dry-run = 302 rows."
    )
    lines.append("")
    lines.append("## 8. What was not done")
    lines.append("")
    lines.append("- `approve_import_batch` was **not** called.")
    lines.append("- `apply_import_batch` was **not** called.")
    lines.append("- No customer, project, property, BMR header, booking, payment, installment, or allocation was created or modified.")
    lines.append("- No project name was invented; the project remains `name: null` under decision (a).")
    lines.append("- No held account or held schedule row was promoted into the eligible subset.")
    lines.append("- No localization change was mixed into the import payload. The Bengali `Schedule pending` label and property-detail localization remain separate Phase 1 gaps.")
    lines.append("")
    lines.append("## 9. Review and approval gate")
    lines.append("")
    lines.append(
        "The complete record-level preview is in:"
    )
    lines.append("")
    lines.append("- `g2-preview.json` — full preview object with all 300 records and canonical staging records.")
    lines.append("- `g2-records.csv` — one row per record with source, normalized, financial, relationship, payload, and raw payload values.")
    lines.append("- `G2-RECORD-PREVIEW.md` — human-readable record-level register.")
    lines.append("- `db-preview.json` — the authoritative dry-run result and blocking-error map.")
    lines.append("- `db-staged-records.json` — the exact staged rows exported from the database.")
    lines.append("- `g2-checks.json`, `db-checks.json`, `g2-reconciliation.json` — machine-readable checks and reconciliation.")
    lines.append("- `db-baseline-before.txt`, `db-baseline-after.txt` — integrity proof.")
    lines.append("")
    lines.append(
        f"**Actual import requires separate explicit approval of this complete payload "
        f"and the matching SHA-256 `{db_checks['authoritative_hash']}`.** Until that "
        f"approval is given, the batch stays in DRAFT and nothing is applied."
    )
    lines.append("")
    (BASE / "G2-PREVIEW-REPORT.md").write_text("\n".join(lines), encoding="utf-8")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"G2 EXECUTION FAILED: {exc}", file=sys.stderr)
        raise
