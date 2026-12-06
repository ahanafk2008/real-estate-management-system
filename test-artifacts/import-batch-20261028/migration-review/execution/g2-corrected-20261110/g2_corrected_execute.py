#!/usr/bin/env python3
"""Corrected G2 execution driver.

Re-stages the corrected 300-record payload into the existing DRAFT batch
`import-batch-20261028`, runs the dry run, and captures the authoritative DB
hash, the exact canonical export, the staged rows, the summary, and the
business-integrity baseline.

It calls only these approved ADMIN RPCs:
  stage_import_batch, preview_import_batch, import_batch_payload_hash

It never calls approve_import_batch, apply_import_batch, or
apply_import_batch_customers_only.  No business row is created or modified.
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

OLD_HASH = "02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa"
TARGET_HASH = "fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a"
CORRECTED_REFS = [
    "PDF-P04-R23",
    "PDF-P04-R24",
    "PDF-P04-R25",
    "PDF-P04-R26",
    "PDF-P04-R27",
]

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
        raise RuntimeError(
            f"{label} failed:\nSTDOUT:\n{out[-4000:]}\nSTDERR:\n{err[-4000:]}"
        )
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


def session_prefix() -> str:
    return (
        "\\encoding UTF8\n"
        "begin;\n"
        f"select set_config('request.jwt.claim.sub', '{ACTOR}', true) as jwt_sub \\gset\n"
        "set local role authenticated;\n"
    )


def stage_sql(payload_json: str) -> str:
    if "$g2_payload$" in payload_json:
        raise RuntimeError("dollar-quote collision in corrected payload")
    return (
        session_prefix()
        + "\\echo G2_RESTAGE_BATCH\n"
        + "select public.stage_import_batch(\n"
        + f"  '{BATCH_ID}',\n"
        + "  $g2_payload$" + payload_json + "$g2_payload$,\n"
        + "  null\n"
        + ");\n"
        + "\\echo G2_COMMIT\n"
        + "commit;\n"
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
             'entity_origin', r.entity_origin,
             'owner_id', r.owner_id,
             'company_id', r.company_id
           )
           order by r.import_ref, r.entity_type
         )
  from public.import_records r
  where r.batch_id = '{BATCH_ID}'
), '[]'::jsonb));
"""


def audit_counts_sql() -> str:
    return f"""
\\encoding UTF8
select coalesce(jsonb_object_agg(action, n), '{{}}'::jsonb) from (
  select action, count(*)::bigint as n
  from public.audit_logs
  where created_at >= (
    select created_at from public.import_batches where batch_id = '{BATCH_ID}'
  )
  group by action
) s;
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
  ), '{{}}'::jsonb),
  'corrected_records', (
    select jsonb_agg(jsonb_build_object(
      'import_ref', import_ref,
      'payload_amount', payload ->> 'amount',
      'raw_amount', raw_payload ->> 'amount_raw_bdt'
    ) order by import_ref)
    from public.import_records
    where batch_id = '{BATCH_ID}'
      and import_ref in ('PDF-P04-R23','PDF-P04-R24','PDF-P04-R25','PDF-P04-R26','PDF-P04-R27')
  )
));
"""


def pre_state_sql() -> str:
    return f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'batch', (
    select jsonb_build_object(
      'id', b.id,
      'batch_id', b.batch_id,
      'status', b.status,
      'records', (select count(*) from public.import_records r where r.batch_id = b.batch_id),
      'approved_by', b.approved_by,
      'approved_at', b.approved_at,
      'approved_payload_hash', b.approved_payload_hash,
      'created_at', b.created_at,
      'updated_at', b.updated_at
    ) from public.import_batches b where b.batch_id = '{BATCH_ID}'
  ),
  'status_counts', (
    select jsonb_object_agg(status, n) from (
      select status, count(*)::bigint as n
      from public.import_records where batch_id = '{BATCH_ID}'
      group by status
    ) s
  ),
  'runs', coalesce((
    select jsonb_agg(jsonb_build_object(
      'mode', mode, 'status', status, 'summary', summary,
      'started_at', started_at, 'finished_at', finished_at
    ) order by started_at)
    from public.import_runs where batch_id = '{BATCH_ID}'
  ), '[]'::jsonb),
  'audit_counts', coalesce((
    select jsonb_object_agg(action, n) from (
      select action, count(*)::bigint as n
      from public.audit_logs
      where created_at >= (
        select created_at from public.import_batches where batch_id = '{BATCH_ID}'
      )
      group by action
    ) s
  ), '{{}}'::jsonb),
  'hash', public.import_batch_payload_hash('{BATCH_ID}'),
  'migration_state', jsonb_build_object(
    'classify_import_customer', exists(
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'classify_import_customer'),
    'import_normalize_identity_text', exists(
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'import_normalize_identity_text'),
    'import_normalize_phone', exists(
      select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname = 'import_normalize_phone'),
    'entity_origin_column', exists(
      select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relname = 'import_records' and a.attname = 'entity_origin' and not a.attisdropped),
    'run_mode_check_has_customers_only', (
      select pg_get_constraintdef(con.oid) like '%APPLY_CUSTOMERS_ONLY%'
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      where c.relname = 'import_runs' and con.conname = 'import_runs_mode_check'
    ),
    '00087_applied', exists(
      select 1 from supabase_migrations.schema_migrations where version = '00087'),
    '00086_applied', exists(
      select 1 from supabase_migrations.schema_migrations where version = '00086')
  )
));
"""


def deep_diff(a, b, prefix: str = "") -> list[str]:
    paths: list[str] = []
    if isinstance(a, dict) and isinstance(b, dict):
        for key in sorted(set(a) | set(b)):
            child = f"{prefix}.{key}" if prefix else key
            if key not in a or key not in b:
                paths.append(child)
            else:
                paths.extend(deep_diff(a[key], b[key], child))
    elif isinstance(a, list) and isinstance(b, list):
        if len(a) != len(b):
            paths.append(f"{prefix}.length")
        else:
            for idx, (x, y) in enumerate(zip(a, b)):
                paths.extend(deep_diff(x, y, f"{prefix}[{idx}]"))
    elif a != b:
        paths.append(prefix)
    return paths


def main() -> None:
    started = datetime.now(timezone.utc).isoformat()
    builder_preview = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
    builder_checks = json.loads((BASE / "g2-checks.json").read_text(encoding="utf-8"))
    builder_recon = json.loads((BASE / "g2-reconciliation.json").read_text(encoding="utf-8"))
    offline_canonical = (BASE / "g2-canonical-payload.json").read_text(encoding="utf-8")
    offline_hash = builder_preview["canonical_payload"]["offline_candidate_sha256"]
    offline_canonical_sha = hashlib.sha256(offline_canonical.encode("utf-8")).hexdigest()

    if offline_hash != TARGET_HASH:
        raise SystemExit(f"offline candidate hash {offline_hash} != {TARGET_HASH}")
    if offline_canonical_sha != "4bbc2fb395a41d76f7f1724d2046255bd508437fafd2b7ab551ac84dd53d7f63":
        raise SystemExit(f"offline canonical file SHA-256 {offline_canonical_sha} unexpected")

    # ------------------------------------------------------------------
    # 1. Pre-restage state, old hash/canonical, and business baseline
    # ------------------------------------------------------------------
    pre = run_json(pre_state_sql(), "db-pre-restage")
    pre["captured_at_utc"] = started
    (BASE / "db-pre-restage.json").write_text(
        json.dumps(pre, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    if pre["batch"]["status"] != "DRAFT":
        raise SystemExit(f"batch status is {pre['batch']['status']}, expected DRAFT")
    if pre["batch"]["records"] != 300:
        raise SystemExit(f"batch has {pre['batch']['records']} records, expected 300")
    if pre["hash"] != OLD_HASH:
        raise SystemExit(f"pre-restage hash {pre['hash']} != {OLD_HASH}")
    if len(pre["runs"]) != 1 or pre["runs"][0]["mode"] != "DRY_RUN":
        raise SystemExit(f"unexpected pre-restage run history: {pre['runs']}")
    for field in ("approved_by", "approved_at", "approved_payload_hash"):
        if pre["batch"][field] is not None:
            raise SystemExit(f"batch {field} is not null before re-staging")

    old_canonical, _ = psql(canonical_export_sql(), "db-canonical-export-before")
    old_canonical = old_canonical.strip()
    (BASE / "db-canonical-payload-before.json").write_text(old_canonical, encoding="utf-8")
    old_canonical_sha = hashlib.sha256(old_canonical.encode("utf-8")).hexdigest()
    old_recomputed = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + old_canonical).encode("utf-8")
    ).hexdigest()
    (BASE / "db-hash-before.txt").write_text(pre["hash"] + "\n", encoding="utf-8")
    old_rows = {r["import_ref"]: r for r in json.loads(old_canonical)}
    for ref in CORRECTED_REFS:
        amount = old_rows[ref]["payload"].get("amount")
        if amount != "11":
            raise SystemExit(f"old staged {ref} amount is {amount!r}, expected '11'")
    if old_recomputed != OLD_HASH:
        raise SystemExit(f"old canonical recomputes to {old_recomputed}, expected {OLD_HASH}")

    before_text, _ = psql(baseline_sql(), "db-baseline-before")
    (BASE / "db-baseline-before.txt").write_text(before_text, encoding="utf-8")
    target_before, _ = psql(target_tenant_sql(), "db-target-tenant-before")
    (BASE / "db-target-tenant-before.txt").write_text(target_before, encoding="utf-8")

    # ------------------------------------------------------------------
    # 2. Re-stage the corrected payload through stage_import_batch
    # ------------------------------------------------------------------
    records = json.loads(offline_canonical)
    payload_json = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
    restage = stage_sql(payload_json)
    (BASE / "g2-restage.sql").write_text(restage, encoding="utf-8")
    stage_out, stage_err = psql(restage, "db-stage-run")
    (BASE / "db-stage-stdout.txt").write_text(stage_out, encoding="utf-8")
    (BASE / "db-stage-stderr.txt").write_text(stage_err, encoding="utf-8")
    if "G2_RESTAGE_BATCH" not in stage_out or "G2_COMMIT" not in stage_out:
        raise RuntimeError(f"re-stage markers missing:\n{stage_out[-2000:]}")
    stage_part = stage_out.split("G2_RESTAGE_BATCH", 1)[1].split("G2_COMMIT", 1)[0].strip()
    if stage_part.splitlines()[0].strip() != "300":
        raise RuntimeError(f"stage_import_batch returned {stage_part!r}, expected 300")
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
    if preview_result["hash"] != TARGET_HASH:
        raise RuntimeError(f"preview hash={preview_result['hash']}, expected {TARGET_HASH}")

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

    independent_hash = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + db_canonical).encode("utf-8")
    ).hexdigest()
    offline_recomputed = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + offline_canonical).encode("utf-8")
    ).hexdigest()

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

    # Exact canonical delta between the old staged payload and the corrected one.
    new_rows = {r["import_ref"]: r for r in json.loads(db_canonical)}
    if set(old_rows) != set(new_rows):
        raise SystemExit("re-staged record refs differ from the old staged refs")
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
        "batch_id": BATCH_ID,
        "old_hash": OLD_HASH,
        "new_hash": TARGET_HASH,
        "records_compared": len(old_rows),
        "changed_record_count": len(changed),
        "changed_records": changed,
        "expected_changed_refs": CORRECTED_REFS,
        "all_other_records_byte_identical": len(changed) == len(CORRECTED_REFS),
    }
    (BASE / "g2-canonical-diff.json").write_text(
        json.dumps(canonical_diff, ensure_ascii=False, indent=2), encoding="utf-8"
    )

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

    def audit_delta(before, after):
        keys = sorted(set(before) | set(after))
        return {k: int(after.get(k, 0)) - int(before.get(k, 0)) for k in keys if int(after.get(k, 0)) - int(before.get(k, 0)) != 0}

    delta = audit_delta(pre["audit_counts"], db_summary["audit_counts"])
    changed_refs = [c["import_ref"] for c in changed]
    changed_paths = {c["import_ref"]: c["changed_paths"] for c in changed}

    check("D01", "pre-restage authoritative hash", OLD_HASH, pre["hash"])
    check("D02", "pre-restage canonical text recomputes to the old hash", OLD_HASH, old_recomputed)
    check("D03", "pre-restage batch status", "DRAFT", pre["batch"]["status"])
    check("D04", "pre-restage staged record count", 300, pre["batch"]["records"])
    check("D05", "pre-restage approval fields are null", [None, None, None], [pre["batch"]["approved_by"], pre["batch"]["approved_at"], pre["batch"]["approved_payload_hash"]])
    check("D06", "old staged rows carry the five literal 11 amounts", ["11"] * 5, [old_rows[r]["payload"]["amount"] for r in CORRECTED_REFS])

    check("D07", "corrected authoritative hash", TARGET_HASH, db_hash)
    check("D08", "independent Python recomputation from DB canonical text", db_hash, independent_hash)
    check("D09", "offline candidate hash", db_hash, offline_hash)
    check("D10", "offline candidate recomputed from offline canonical text", db_hash, offline_recomputed)
    check("D11", "canonical payload bytes (UTF-8)", 369534, len(db_canonical.encode("utf-8")))
    check("D12", "DB canonical text equals corrected offline canonical text", offline_canonical, db_canonical)
    check("D13", "staged records equal corrected preview records", builder_preview["canonical_staging_records"], staged_canonical)
    check("D14", "canonical diff contains exactly the five corrected records", CORRECTED_REFS, changed_refs)
    check("D15", "every changed record differs only at payload.amount", {r: ["payload.amount"] for r in CORRECTED_REFS}, changed_paths)
    check("D16", "five corrected payload amounts are null", [None] * 5, [new_rows[r]["payload"]["amount"] for r in CORRECTED_REFS])
    check("D17", "five raw amount readings remain 11", ["11"] * 5, [new_rows[r]["raw_payload"]["amount_raw_bdt"] for r in CORRECTED_REFS])

    check("D18", "whole-DB business baseline unchanged", "identical", "identical" if before_text.strip() == after_text.strip() else "CHANGED")
    check("D19", "target tenant business counts unchanged", target_before.strip(), target_after.strip())
    check("D20", "created_entity_id is null on every staged record", 0, db_summary["created_entity_nonnull"])
    check("D21", "batch status remains DRAFT", "DRAFT", db_summary["batch"]["status"])
    check("D22", "batch approved_by is null", None, db_summary["batch"]["approved_by"])
    check("D23", "batch approved_at is null", None, db_summary["batch"]["approved_at"])
    check("D24", "batch approved_payload_hash is null", None, db_summary["batch"]["approved_payload_hash"])
    check("D25", "staged record count", 300, sum(db_summary["record_counts"].values()))
    check("D26", "VALIDATED records", 204, db_summary["status_counts"].get("VALIDATED", 0))
    check("D27", "ERROR records", 96, db_summary["status_counts"].get("ERROR", 0))
    check("D28", "held-flag records", 95, db_summary["held_flag_records"])
    check("D29", "project record error", "project name is missing (decision a)", db_summary["project_record"]["error"])
    check("D30", "two DRY_RUN runs are retained", ["FAILED", "FAILED"], [r["status"] for r in db_summary["runs"]])
    check("D31", "new dry-run blocking errors", 96, len(db_summary["runs"][-1]["errors"]))
    check("D32", "new dry-run hash", TARGET_HASH, db_summary["runs"][-1]["summary"]["hash"])
    check("D33", "schedule view rows", 243, db_summary["schedule_view"]["rows"])
    check("D34", "schedule view amount sum", "1296730", str(db_summary["schedule_view"]["amount_sum"]).split(".")[0])
    check("D35", "audit delta is exactly 300 re-stage rows and one dry run", {"IMPORT_DRY_RUN": 1, "IMPORT_STAGE": 300}, delta)
    check("D36", "no approve/apply/rollback audit action", {"IMPORT_APPROVE": 0, "IMPORT_APPLY": 0, "IMPORT_ROLLBACK": 0}, {k: db_summary["audit_counts"].get(k, 0) for k in ("IMPORT_APPROVE", "IMPORT_APPLY", "IMPORT_ROLLBACK")})
    check("D37", "00087 objects are present before re-staging", {"classify_import_customer": True, "import_normalize_identity_text": True, "import_normalize_phone": True, "entity_origin_column": True, "run_mode_check_has_customers_only": True, "00087_applied": True, "00086_applied": True}, pre["migration_state"])

    errors = preview_result["blocking_errors"]
    category = Counter(errors.values())
    check("D38", "blocking-error categories", {"project name is missing (decision a)": 1, "record is gated by an unresolved source decision": 95}, dict(category))

    expected_entity_status = {
        "PROJECT": {"ERROR": 1},
        "CUSTOMER": {"VALIDATED": 8, "ERROR": 5},
        "PROPERTY": {"VALIDATED": 9, "ERROR": 8},
        "BMR_HEADER": {"VALIDATED": 8, "ERROR": 5},
        "BOOKING": {"VALIDATED": 8, "ERROR": 5},
        "SCHEDULE_ROW": {"VALIDATED": 171, "ERROR": 72},
    }
    check("D39", "per-entity status split", expected_entity_status, db_summary["entity_status_counts"])
    check("D40", "five corrected records are still VALIDATED", ["VALIDATED"] * 5, [next(r["status"] for r in db_staged if r["import_ref"] == ref) for ref in CORRECTED_REFS])
    check("D41", "corrected raw source readings are preserved in staging", [{"import_ref": r, "payload_amount": None, "raw_amount": "11"} for r in CORRECTED_REFS], db_summary["corrected_records"])

    db_checks = {
        "batch_id": BATCH_ID,
        "executed_at_utc": started,
        "old_authoritative_hash": OLD_HASH,
        "authoritative_hash": db_hash,
        "independent_python_hash": independent_hash,
        "offline_candidate_hash": offline_hash,
        "offline_recomputed_hash": offline_recomputed,
        "offline_canonical_file_sha256": offline_canonical_sha,
        "old_canonical_file_sha256": old_canonical_sha,
        "canonical_bytes": len(db_canonical.encode("utf-8")),
        "audit_delta": delta,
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
            + "\n".join(
                f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}"
                for c in failed
            )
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
        canonical_diff,
        pre,
    )

    print("old authoritative hash:", pre["hash"])
    print("authoritative hash:    ", db_hash)
    print("independent hash:      ", independent_hash)
    print("offline candidate:     ", offline_hash)
    print("db checks:", db_checks["summary"])
    print("audit delta:", delta)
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
    canonical_diff: dict,
    pre: dict,
) -> None:
    records = builder_preview["records"]
    by_account: dict[str, list[dict]] = {}
    for record in records:
        if record.get("account_ref"):
            by_account.setdefault(record["account_ref"], []).append(record)

    lines: list[str] = []
    lines.append("# G2 corrected import preview - complete dry-run report")
    lines.append("")
    lines.append(
        "**Status: RE-STAGED AND DRY-RUN ONLY. NOT APPROVED. NOT APPLIED. "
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
    lines.append(f"Old staged SHA-256:               {pre['hash']}")
    lines.append(f"Corrected authoritative SHA-256:  {db_checks['authoritative_hash']}")
    lines.append(f"Independent Python recomputation: {db_checks['independent_python_hash']}")
    lines.append(f"Corrected offline candidate:      {db_checks['offline_candidate_hash']}")
    lines.append(f"Canonical payload bytes (UTF-8):  {db_checks['canonical_bytes']}")
    lines.append(f"Old canonical file SHA-256:       {db_checks['old_canonical_file_sha256']}")
    lines.append(f"Corrected canonical file SHA-256: {db_checks['offline_canonical_file_sha256']}")
    lines.append("Hash contract:                    IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text")
    lines.append("```")
    lines.append("")
    lines.append(
        "The authoritative value is returned by `import_batch_payload_hash`. "
        "The independent value is SHA-256 over the exact canonical text exported "
        "from `import_records`; the corrected offline candidate is SHA-256 over the "
        "byte-identical preview text. All three corrected values match."
    )
    lines.append("")
    lines.append(
        "The old staged payload hashed to `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`. "
        "Re-staging the corrected payload replaced only the five values described in section 7."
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
        "**95 held records**. **171 schedule rows** are staged for review only. The "
        "single synthetic project is blocked. **0 source records were excluded or dropped.**"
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
            f"| `{account}` | {customer['payload']['full_name'] if customer else '-'} | "
            f"`{bmr['payload']['bmr_number'] if bmr else '-'}` | "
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
        "specific error is **`project name is missing (decision a)`**."
    )
    lines.append("")
    lines.append("## 5. Financial reconciliation")
    lines.append("")
    b = builder_recon["booking_terms"]
    s = builder_recon["schedule_rows"]
    lines.append("| Item | All 13 accounts | Eligible 8 accounts | Held 5 accounts |")
    lines.append("|---|---:|---:|---:|")
    lines.append(f"| Booking terms (BDT) | {b['all_bdt']} | {b['eligible_bdt']} | {b['held_bdt']} |")
    lines.append(f"| Schedule rows | {s['all_rows']} | {s['eligible_rows']} | {s['held_rows']} |")
    lines.append(f"| Schedule row amounts (BDT) | {s['all_staged_amount_bdt']} | {s['eligible_amount_bdt']} | {s['held_amount_bdt']} |")
    lines.append(f"| - written installment terms (BDT) | {str(int(s['eligible_written_installment_terms_bdt'])+int(s['held_written_installment_terms_bdt']))} | {s['eligible_written_installment_terms_bdt']} | {s['held_written_installment_terms_bdt']} |")
    lines.append(f"| - outside-table cheque notes (BDT) | {s['outside_table_cheque_notes_bdt']} | {s['outside_table_cheque_notes_bdt']} | 0 |")
    lines.append(f"| - forfeiture adjustment (BDT) | {s['forfeiture_bdt']} | 0 | {s['forfeiture_bdt']} |")
    lines.append(f"| - refund (BDT) | {s['refund_bdt']} | 0 | {s['refund_bdt']} |")
    lines.append("")
    lines.append(
        "**Every schedule row is a written term, not a receipt.** No official payment, "
        "installment, allocation, refund, or receipt is created. `booking_money_received` "
        "is 0 on every booking. The 94,000 BDT of outside-table cheque notes are preserved "
        "as staged notes only. The 2,350 BDT forfeiture and 23,080 BDT refund are held "
        "inside the cancelled 155/1912 account and are not reconciled or posted. The five "
        "`11` readings are illegible amounts, not eleven-taka installments, so their staged "
        "`payload.amount` is null while `raw_payload.amount_raw_bdt` remains `11`."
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
        "- Blocking errors: **1** specific project-name error and **95** held-record "
        "errors. The complete ref/error map is in `db-preview.json` and `db-checks.json`."
    )
    lines.append("")
    lines.append("## 7. Corrected payload delta versus the old staged payload")
    lines.append("")
    lines.append(
        f"The corrected canonical payload has **{canonical_diff['changed_record_count']} changed records** "
        f"out of **{canonical_diff['records_compared']}**. Every other record is identical."
    )
    lines.append("")
    lines.append("| Import ref | Entity | Changed path | Old payload amount | Corrected payload amount | Raw reading |")
    lines.append("|---|---|---|---|---|---|")
    for item in canonical_diff["changed_records"]:
        lines.append(
            f"| `{item['import_ref']}` | {item['entity_type']} | "
            f"{', '.join(item['changed_paths'])} | {item['old_payload_amount']!r} | "
            f"{item['new_payload_amount']!r} | `{item['raw_amount_unchanged']}` |"
        )
    lines.append("")
    lines.append(
        "The five source readings are `amount=11` on handwritten rows whose amount and "
        "date are illegible. The old payload treated the reading as a real amount; the "
        "corrected payload leaves `payload.amount` null and preserves the literal reading "
        "in `raw_payload.amount_raw_bdt`."
    )
    lines.append("")
    lines.append("## 8. Business-integrity proof")
    lines.append("")
    lines.append(
        "The whole-database business baseline covers 22 tables: customers, phone numbers, "
        "projects, properties, BMR accounts/links/documents, payments, installments, "
        "allocations, refunds, adjustments, charges, ownership history, nominees, land "
        "registrations/plots, deleted records, and the cancellation marker."
    )
    lines.append("")
    lines.append("- Whole-DB business baseline before vs after: **unchanged** (counts and row MD5s identical).")
    lines.append("- Target tenant business counts: **all zero before and after**.")
    lines.append("- `created_entity_id` non-null on staged records: **0**.")
    lines.append("- Batch approval fields: **all null**; status **DRAFT**.")
    lines.append(
        f"- Audit delta: **+{db_checks['audit_delta'].get('IMPORT_STAGE', 0)} stage rows** and "
        f"**+{db_checks['audit_delta'].get('IMPORT_DRY_RUN', 0)} dry run**; no approve, apply, or rollback action."
    )
    lines.append("")
    lines.append("## 9. Identity-safe apply behavior and migration 00087")
    lines.append("")
    lines.append(
        "Migration `00087_import_identity_and_booking_safety.sql` is a new forward migration; "
        "`00086` was not edited. It adds identity normalization, `classify_import_customer` "
        "(`CREATE` / `REUSE` / `HOLD`), `entity_origin`, the `APPLY_CUSTOMERS_ONLY` run mode, "
        "and repairs multi-plot booking amount distribution and rollback."
    )
    lines.append("")
    lines.append(
        "The separate disposable-database test suite proves the apply behavior for reuse, "
        "conflicting identity, same-name/different-identity, missing phone, multiple candidates, "
        "and BMR 115. See `apply-tests/G2-APPLY-TESTS.md` and `apply-tests/g2-apply-tests-output.json`."
    )
    lines.append("")
    lines.append("## 10. What was not done")
    lines.append("")
    lines.append("- `approve_import_batch` was **not** called on `import-batch-20261028`.")
    lines.append("- `apply_import_batch` was **not** called on `import-batch-20261028`.")
    lines.append("- `apply_import_batch_customers_only` was **not** called on `import-batch-20261028`.")
    lines.append("- No customer, project, property, BMR header, booking, payment, installment, or allocation was created or modified on the main database.")
    lines.append("- No project name was invented; the project remains `name: null` under decision (a).")
    lines.append("- No held account or held schedule row was promoted into the eligible subset.")
    lines.append("")
    lines.append("## 11. Review and approval gate")
    lines.append("")
    lines.append("The complete record-level preview is in:")
    lines.append("")
    lines.append("- `g2-preview.json` - full preview object with all 300 records and canonical staging records.")
    lines.append("- `g2-records.csv` - one row per record with source, normalized, financial, relationship, payload, and raw payload values.")
    lines.append("- `G2-RECORD-PREVIEW.md` - human-readable record-level register.")
    lines.append("- `db-preview.json` - the authoritative dry-run result and blocking-error map.")
    lines.append("- `db-staged-records.json` - the exact staged rows exported from the database.")
    lines.append("- `g2-checks.json`, `db-checks.json`, `g2-reconciliation.json` - machine-readable checks and reconciliation.")
    lines.append("- `db-canonical-payload-before.json`, `db-canonical-payload.json`, `g2-canonical-diff.json` - exact before/after canonical payloads and the five-record delta.")
    lines.append("- `db-baseline-before.txt`, `db-baseline-after.txt` - integrity proof.")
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
        print(f"G2 CORRECTED EXECUTION FAILED: {exc}", file=sys.stderr)
        raise
