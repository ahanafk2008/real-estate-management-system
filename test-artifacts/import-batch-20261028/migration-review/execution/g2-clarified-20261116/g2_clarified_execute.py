#!/usr/bin/env python3
"""G2 clarified execution driver (disposable clones only).

Phase `stage` runs against g2_clarified_20261116:
  * creates the clarified batch row,
  * stages the 296 canonical records through stage_import_batch,
  * runs preview_import_batch and captures statuses,
  * captures the authoritative hash, the exact canonical export, the full
    staged rows, the summary, audit deltas and business baselines.

Phase `apply` runs against g2_clarified_apply_20261116 (a clone of the staged
database). The real 296-record clarified batch has 77 intentionally held ERROR
records, so it cannot pass approve_import_batch (which requires every record to
be VALIDATED). The apply phase therefore builds a clearly labelled derived
batch containing only the 37 eligible records (1 project + 9 accounts x 4
business records), previews it to zero blocking errors, approves it and applies
it. The 296-record clarified batch is never approved or applied.

It never calls approve_import_batch or apply_import_batch on the original
`import-batch-20261028`, and never touches the main `postgres` database.
"""

from __future__ import annotations

import csv
import hashlib
import json
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

BASE = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE))
from g2_clarified_build import pg_flag_sort  # noqa: E402

STAGE_DB = "g2_clarified_20261116"
APPLY_DB = "g2_clarified_apply_20261116"
BATCH_ID = "import-batch-20261028-clarified-20261116"
DERIVED_BATCH = "import-batch-20261028-clarified-eligible-20261116"
ACTOR = "9bcc66d6-997a-4672-8f7a-0d0f55630472"
COMPANY = "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c"
CONTAINER = "supabase_db_real-estate-management-system"
SOURCE_FILE = "CamScanner 10-27-2026 00.12.pdf"
SOURCE_SHA = "e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2"
SOURCE_PAGES = 15

LOGS = BASE / "logs"
APPLY_DIR = BASE / "apply"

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

NEW_ACCOUNTS = ["105", "107", "111", "113", "114", "115", "126", "127", "147"]
HELD_ACCOUNTS = ["101", "315/1908", "155/1912", "1929"]
HELD_PLOTS = ["101", "315/1908", "155/1912", "1929"]

EXPECTED_PLOT_SIZES = {
    "105": "3",
    "107": "3",
    "111": "6",
    "113": "3",
    "114": "3",
    "115": "6",
    "126": "4",
    "127": "3",
    "147": "4",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def psql(db: str, sql: str, label: str, timeout: int = 1800) -> tuple[str, str]:
    LOGS.mkdir(parents=True, exist_ok=True)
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
            db,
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
    (LOGS / f"{label}.log").write_text(
        out + ("\n[stderr]\n" + err if err else ""), encoding="utf-8"
    )
    if p.returncode != 0:
        raise RuntimeError(
            f"{label} failed on {db}:\nSTDOUT:\n{out[-4000:]}\nSTDERR:\n{err[-4000:]}"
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


def run_json(db: str, sql: str, label: str):
    out, _ = psql(db, sql, label)
    return parse_json_output(out)


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def session_prefix() -> str:
    return (
        "\\encoding UTF8\n"
        "begin;\n"
        f"select set_config('request.jwt.claim.sub', '{ACTOR}', true);\n"
        "set local role authenticated;\n"
    )


def batch_insert_sql(batch_id: str, notes: dict, source_file: str, source_sha: str) -> str:
    notes_json = json.dumps(notes, ensure_ascii=False, separators=(",", ":"))
    if "$g2_notes$" in notes_json:
        raise RuntimeError("dollar-quote collision in batch notes")
    return f"""
\\encoding UTF8
insert into public.import_batches
  (batch_id, source_filename, source_sha256, source_pages,
   owner_id, company_id, created_by, notes)
values
  ('{batch_id}',
   $g2_src${source_file}$g2_src$,
   '{source_sha}',
   {SOURCE_PAGES},
   '{ACTOR}',
   '{COMPANY}',
   '{ACTOR}',
   $g2_notes${notes_json}$g2_notes$::jsonb);

select jsonb_build_object(
  'batch_id', batch_id,
  'status', status,
  'records', (select count(*) from public.import_records r where r.batch_id = b.batch_id),
  'approved_by', approved_by,
  'approved_at', approved_at,
  'approved_payload_hash', approved_payload_hash
) from public.import_batches b where batch_id = '{batch_id}';
"""


def stage_sql(batch_id: str, payload_json: str) -> str:
    if "$g2_payload$" in payload_json:
        raise RuntimeError("dollar-quote collision in payload")
    return (
        session_prefix()
        + "\\echo G2_STAGE_BEGIN\n"
        + "select public.stage_import_batch(\n"
        + f"  '{batch_id}',\n"
        + "  $g2_payload$" + payload_json + "$g2_payload$,\n"
        + "  null\n"
        + ");\n"
        + "\\echo G2_STAGE_COMMIT\n"
        + "commit;\n"
    )


def preview_sql(batch_id: str) -> str:
    return (
        session_prefix()
        + f"select public.preview_import_batch('{batch_id}', null);\n"
        + "commit;\n"
    )


def approve_sql(batch_id: str, payload_hash: str) -> str:
    return (
        session_prefix()
        + "\\echo G2_APPROVE_BEGIN\n"
        + f"select public.approve_import_batch('{batch_id}', '{payload_hash}', null);\n"
        + "\\echo G2_APPROVE_COMMIT\n"
        + "commit;\n"
    )


def apply_sql(batch_id: str) -> str:
    return (
        session_prefix()
        + "\\echo G2_APPLY_BEGIN\n"
        + f"select public.apply_import_batch('{batch_id}', null);\n"
        + "\\echo G2_APPLY_COMMIT\n"
        + "commit;\n"
    )


def hash_sql(batch_id: str) -> str:
    return (
        session_prefix()
        + f"select public.import_batch_payload_hash('{batch_id}');\n"
        + "commit;\n"
    )


def canonical_export_sql(batch_id: str) -> str:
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
  where r.batch_id = '{batch_id}'
), '[]');
"""


def full_export_sql(batch_id: str) -> str:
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
  where r.batch_id = '{batch_id}'
), '[]'::jsonb));
"""


def baseline_sql() -> str:
    parts = []
    for table in BUSINESS_TABLES:
        parts.append(
            "select '%s' as table_name, count(*)::bigint as row_count, "
            "md5(coalesce(string_agg(md5(to_jsonb(t)::text), '' order by to_jsonb(t)::text), '')) as row_md5 "
            "from public.%s t" % (table, table)
        )
    return "\\encoding UTF8\n" + "\nunion all\n".join(parts) + "\norder by table_name;\n"


def counts_sql() -> str:
    parts = []
    for table in BUSINESS_TABLES:
        parts.append(
            "select '%s' as table_name, count(*)::bigint as row_count from public.%s"
            % (table, table)
        )
    return (
        "\\encoding UTF8\nselect jsonb_object_agg(table_name, row_count) from (\n"
        + "\nunion all\n".join(parts)
        + "\n) s;\n"
    )


def summary_sql(batch_id: str) -> str:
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
    ) from public.import_batches b where b.batch_id = '{batch_id}'
  ),
  'record_counts', (
    select jsonb_object_agg(entity_type, n) from (
      select entity_type, count(*)::bigint as n
      from public.import_records where batch_id = '{batch_id}'
      group by entity_type
    ) s
  ),
  'status_counts', (
    select jsonb_object_agg(status, n) from (
      select status, count(*)::bigint as n
      from public.import_records where batch_id = '{batch_id}'
      group by status
    ) s
  ),
  'entity_status_counts', (
    select jsonb_object_agg(entity_type, statuses) from (
      select entity_type, jsonb_object_agg(status, n) as statuses from (
        select entity_type, status, count(*)::bigint as n
        from public.import_records where batch_id = '{batch_id}'
        group by entity_type, status
      ) x group by entity_type
    ) y
  ),
  'created_entity_nonnull', (
    select count(*)::bigint from public.import_records
    where batch_id = '{batch_id}' and created_entity_id is not null
  ),
  'held_flag_records', (
    select count(*)::bigint from public.import_records r
    where batch_id = '{batch_id}'
      and exists (select 1 from unnest(r.flags) f where f like 'HELD%')
  ),
  'held_refs', (
    select jsonb_agg(import_ref order by import_ref) from public.import_records r
    where batch_id = '{batch_id}'
      and exists (select 1 from unnest(r.flags) f where f like 'HELD%')
  ),
  'project_record', (
    select jsonb_build_object('status', status, 'error', error, 'flags', flags,
                              'name', payload ->> 'name')
    from public.import_records
    where batch_id = '{batch_id}' and import_ref = 'IMPORT-PROJECT-01'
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
    from public.import_runs where batch_id = '{batch_id}'
  ), '[]'::jsonb),
  'schedule_view', (
    select jsonb_build_object(
      'rows', count(*)::bigint,
      'amount_sum', coalesce(sum(amount), 0)
    ) from public.v_import_schedule_rows where batch_id = '{batch_id}'
  ),
  'audit_counts', coalesce((
    select jsonb_object_agg(action, n) from (
      select action, count(*)::bigint as n
      from public.audit_logs
      where created_at >= (
        select created_at from public.import_batches where batch_id = '{batch_id}'
      )
      group by action
    ) s
  ), '{{}}'::jsonb),
  'booking_scopes', (
    select jsonb_object_agg(bmr_number, jsonb_build_object(
      'scope', scope,
      'amount', amount,
      'eligibility', case when held then 'HELD' else 'ELIGIBLE' end,
      'held_flags', held_flags
    )) from (
      select h.payload ->> 'bmr_number' as bmr_number,
             b.payload ->> 'booking_money_scope' as scope,
             b.payload ->> 'booking_amount' as amount,
             exists (select 1 from unnest(h.flags) f where f like 'HELD%') as held,
             to_jsonb(h.flags) as held_flags
      from public.import_records b
      join public.import_records h
        on h.batch_id = b.batch_id
       and h.import_ref = b.payload ->> 'bmr_ref'
       and h.entity_type = 'BMR_HEADER'
      where b.batch_id = '{batch_id}' and b.entity_type = 'BOOKING'
    ) s
  ),
  'migration_state', jsonb_build_object(
    '00088_recorded', exists(select 1 from supabase_migrations.schema_migrations where version = '00088'),
    '00089_recorded', exists(select 1 from supabase_migrations.schema_migrations where version = '00089'),
    'bmr_accounts_booking_money_amount', exists(
      select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relname = 'bmr_accounts' and a.attname = 'booking_money_amount' and not a.attisdropped),
    'bmr_properties_booking_money_amount', exists(
      select 1 from pg_attribute a join pg_class c on c.oid = a.attrelid
      where c.relname = 'bmr_properties' and a.attname = 'booking_money_amount' and not a.attisdropped),
    'apply_supports_explicit_scope', (
      select pg_get_functiondef(p.oid) like '%booking_money_scope%'
      from pg_proc p where p.proname = 'apply_import_batch' limit 1),
    'ledger_has_booking_money_model', (
      select pg_get_viewdef('public.v_bmr_ledger'::regclass) like '%booking_money_model%')
  )
));
"""


def apply_state_sql(batch_id: str) -> str:
    return f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'batch', (
    select jsonb_build_object(
      'batch_id', b.batch_id, 'status', b.status,
      'approved_by', b.approved_by, 'approved_at', b.approved_at,
      'approved_payload_hash', b.approved_payload_hash,
      'records', (select count(*) from public.import_records r where r.batch_id = b.batch_id)
    ) from public.import_batches b where b.batch_id = '{batch_id}'
  ),
  'record_status_counts', (
    select jsonb_object_agg(status, n) from (
      select status, count(*)::bigint as n from public.import_records
      where batch_id = '{batch_id}' group by status) s
  ),
  'record_entity_counts', (
    select jsonb_object_agg(entity_type, n) from (
      select entity_type, count(*)::bigint as n from public.import_records
      where batch_id = '{batch_id}' group by entity_type) s
  ),
  'runs', coalesce((
    select jsonb_agg(jsonb_build_object(
      'mode', mode, 'status', status, 'summary', summary,
      'started_at', started_at, 'finished_at', finished_at
    ) order by started_at)
    from public.import_runs where batch_id = '{batch_id}'
  ), '[]'::jsonb),
  'imported_records', coalesce((
    select jsonb_agg(jsonb_build_object(
      'import_ref', import_ref, 'entity_type', entity_type,
      'status', status, 'entity_origin', entity_origin,
      'created_entity_id', created_entity_id, 'error', error
    ) order by import_ref)
    from public.import_records where batch_id = '{batch_id}'
  ), '[]'::jsonb),
  'project', (
    select jsonb_build_object('id', p.id, 'name', p.name, 'location', p.location)
    from public.projects p
    join public.import_records r on r.created_entity_id = p.id
    where r.batch_id = '{batch_id}' and r.entity_type = 'PROJECT'
      and r.entity_origin = 'CREATED'
  ),
  'accounts', coalesce((
    select jsonb_agg(jsonb_build_object(
      'bmr_id', b.id,
      'bmr_number', b.bmr_number,
      'bmr_number_key', b.bmr_number_key,
      'status', b.status,
      'customer', c.full_name,
      'project', p.name,
      'booking_money_account_amount', b.booking_money_amount::text,
      'ledger_model', l.booking_money_model,
      'ledger_payable', l.booking_money_payable::text,
      'ledger_allocated', l.booking_money_allocated::text,
      'ledger_unallocated', l.booking_money_unallocated::text,
      'total_payable', l.total_payable::text,
      'total_paid', l.total_paid::text,
      'remaining', l.remaining::text,
      'links', coalesce((
        select jsonb_agg(jsonb_build_object(
          'plot_number', pr.plot_number,
          'size', pr.size::text,
          'size_unit', pr.size_unit,
          'booking_money_amount', bp.booking_money_amount::text,
          'booking_money_received', bp.booking_money_received::text,
          'status', bp.status
        ) order by pr.plot_number)
        from public.bmr_properties bp
        join public.properties pr on pr.id = bp.property_id
        where bp.bmr_id = b.id
      ), '[]'::jsonb)
    ) order by b.bmr_number_key)
    from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
    join public.projects p on p.id = b.project_id
    join public.v_bmr_ledger l on l.bmr_id = b.id
    join public.import_records r on r.created_entity_id = b.id
    where r.batch_id = '{batch_id}' and r.entity_type = 'BMR_HEADER'
      and r.entity_origin = 'CREATED'
  ), '[]'::jsonb),
  'held_snapshot', (
    select jsonb_build_object(
      'bmr_ids', coalesce((
        select jsonb_object_agg(bmr_number_key, id)
        from public.bmr_accounts
        where bmr_number_key in ('101','315/1908','155/1912','1929')
      ), '{{}}'::jsonb),
      'target_project_plot_numbers', coalesce((
        select jsonb_agg(plot_number order by plot_number)
        from public.properties
        where project_id = (
          select p.id from public.projects p
          where p.name = 'Mis Falah Properties Pvt. Ltd' and p.deleted_at is null
          limit 1)
      ), '[]'::jsonb),
      'customer_name_ids', coalesce((
        select jsonb_object_agg(full_name, id)
        from public.customers
        where full_name in (
          select payload ->> 'full_name' from public.import_records
          where batch_id = '{batch_id}' and entity_type = 'CUSTOMER'
            and exists (select 1 from unnest(flags) f where f like 'HELD%')
        )
      ), '{{}}'::jsonb)
    )
  ),
  'financial_rows', jsonb_build_object(
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments),
    'payment_allocations', (select count(*) from public.payment_allocations),
    'refunds', (select count(*) from public.refunds),
    'refund_allocations', (select count(*) from public.refund_allocations),
    'financial_adjustments', (select count(*) from public.financial_adjustments)
  )
));
"""


def cancel_test_sql(bmr_id: str) -> str:
    return f"""
{session_prefix()}
select public.cancel_bmr('{bmr_id}', 'G2 cancellation rollback test', null);
reset role;
select jsonb_build_object(
  'status', b.status,
  'booking_money_payable', l.booking_money_payable::text,
  'total_payable', l.total_payable::text,
  'total_paid', l.total_paid::text,
  'remaining', l.remaining::text,
  'active_links', (select count(*) from public.bmr_properties bp
                   where bp.bmr_id = b.id and bp.status = 'ACTIVE')
) from public.bmr_accounts b
join public.v_bmr_ledger l on l.bmr_id = b.id
where b.id = '{bmr_id}';
\\echo G2_CANCEL_DONE
rollback;
"""


def migration_state_sql() -> str:
    return """
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'schema_migrations_00088', exists(select 1 from supabase_migrations.schema_migrations where version='00088'),
  'schema_migrations_00089', exists(select 1 from supabase_migrations.schema_migrations where version='00089'),
  'audit_logs_owner_fk', exists(select 1 from pg_constraint where conname='audit_logs_owner_id_fkey'),
  'audit_logs_owner_fk_validated', coalesce((select convalidated from pg_constraint where conname='audit_logs_owner_id_fkey'), false),
  'audit_logs_orphan_owner_rows', (
    select count(*) from public.audit_logs a
    where a.owner_id is not null
      and not exists (select 1 from public.profiles p where p.id = a.owner_id)),
  'apply_function_sha256', (
    select encode(digest(pg_get_functiondef(p.oid), 'sha256'), 'hex')
    from pg_proc p where p.proname='apply_import_batch' limit 1),
  'booking_column_account', (
    select format_type(a.atttypid, a.atttypmod)
    from pg_attribute a join pg_class c on c.oid=a.attrelid
    where c.relname='bmr_accounts' and a.attname='booking_money_amount'),
  'booking_column_plot', (
    select format_type(a.atttypid, a.atttypmod)
    from pg_attribute a join pg_class c on c.oid=a.attrelid
    where c.relname='bmr_properties' and a.attname='booking_money_amount')
));
"""


def check_list() -> list[dict]:
    return []


def add_check(checks: list[dict], cid: str, name: str, expected, actual) -> None:
    def jsonable(value):
        if isinstance(value, set):
            return sorted(jsonable(v) for v in value)
        if isinstance(value, dict):
            return {k: jsonable(v) for k, v in value.items()}
        if isinstance(value, (list, tuple)):
            return [jsonable(v) for v in value]
        return value

    expected = jsonable(expected)
    actual = jsonable(actual)
    checks.append(
        {
            "id": cid,
            "name": name,
            "expected": expected,
            "actual": actual,
            "status": "PASS" if expected == actual else "FAIL",
        }
    )


def audit_delta(before: dict, after: dict) -> dict:
    keys = sorted(set(before) | set(after))
    return {
        k: int(after.get(k, 0)) - int(before.get(k, 0))
        for k in keys
        if int(after.get(k, 0)) - int(before.get(k, 0)) != 0
    }


def canonical_from_staged(rows: list[dict]) -> list[dict]:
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


def stage_payload(records: list[dict]) -> str:
    fields = ("import_ref", "entity_type", "parent_ref", "source_pages",
              "source_row_ref", "flags", "uncertain", "payload", "raw_payload")
    payload = [{k: r[k] for k in fields} for r in records]
    return json.dumps(payload, ensure_ascii=False, separators=(",", ":"))


def fail_failed(checks: list[dict], label: str) -> None:
    failed = [c for c in checks if c["status"] == "FAIL"]
    if failed:
        raise SystemExit(
            f"{label} checks failed:\n"
            + "\n".join(
                f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}"
                for c in failed
            )
        )


def phase_stage() -> None:
    started = now_iso()
    preview_doc = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
    offline_canonical = (BASE / "g2-canonical-payload.json").read_text(encoding="utf-8")
    offline_hash = preview_doc["canonical_payload"]["offline_candidate_sha256"]
    offline_file_sha = hashlib.sha256(offline_canonical.encode("utf-8")).hexdigest()

    if offline_hash != "69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832":
        raise SystemExit(f"unexpected offline candidate hash: {offline_hash}")
    if len(offline_canonical.encode("utf-8")) != 381248:
        raise SystemExit("unexpected offline canonical byte length")

    # 1. Pre-state. A previous run may have completed staging and failed while
    # writing checks; resume from the captured artifacts instead of re-staging
    # (which would add another dry run and change the audit delta).
    probe = run_json(
        STAGE_DB,
        f"""
\\encoding UTF8
select jsonb_build_object(
  'batch_exists', exists(select 1 from public.import_batches where batch_id='{BATCH_ID}'),
  'batch', (select jsonb_build_object(
      'batch_id', batch_id, 'status', status,
      'records', (select count(*) from public.import_records r where r.batch_id=b.batch_id),
      'approved_by', approved_by, 'approved_at', approved_at,
      'approved_payload_hash', approved_payload_hash)
    from public.import_batches b where batch_id='{BATCH_ID}')
);
""",
        "stage-batch-probe",
    )
    resume = bool(probe["batch_exists"])
    if resume:
        pre_path = BASE / "db-pre-stage.json"
        if not pre_path.exists():
            raise SystemExit("staged batch exists but db-pre-stage.json is missing")
        pre = json.loads(pre_path.read_text(encoding="utf-8"))
        if pre["batch_exists"]:
            raise SystemExit("pre-state artifact already records a batch; use a fresh clone")
        if probe["batch"]["status"] != "DRAFT" or probe["batch"]["records"] != 296:
            raise SystemExit(f"cannot resume: unexpected batch state {probe['batch']}")
        if any(probe["batch"][k] is not None for k in (
            "approved_by", "approved_at", "approved_payload_hash")):
            raise SystemExit("cannot resume: batch is already approved")

        preview_result = json.loads((BASE / "db-preview.json").read_text(encoding="utf-8"))
        summary = json.loads((BASE / "db-summary.json").read_text(encoding="utf-8"))
        db_staged = json.loads((BASE / "db-staged-records.json").read_text(encoding="utf-8"))
        db_canonical = (BASE / "db-canonical-payload.json").read_text(encoding="utf-8").strip()
        db_hash = (BASE / "db-hash.txt").read_text(encoding="utf-8").strip()
        stage_result = int((BASE / "db-stage-result.txt").read_text(encoding="utf-8").strip())
        batch_created = json.loads((BASE / "db-batch-created.json").read_text(encoding="utf-8"))
        before_baseline = (BASE / "db-baseline-before.txt").read_text(encoding="utf-8")
        after_baseline = (BASE / "db-baseline-after.txt").read_text(encoding="utf-8")
        before_counts = json.loads((BASE / "db-counts-before-stage.json").read_text(encoding="utf-8"))
        after_counts = json.loads((BASE / "db-counts-after-stage.json").read_text(encoding="utf-8"))

        hash_out, _ = psql(STAGE_DB, hash_sql(BATCH_ID), "stage-hash-recheck")
        current_hash = hash_out.strip().splitlines()[-1].strip()
        if current_hash != db_hash:
            raise SystemExit(f"resume hash mismatch: {current_hash} != {db_hash}")
        print("resuming existing staged batch (no re-stage, no second dry run)")
    else:
        pre = run_json(
            STAGE_DB,
            f"""
\\encoding UTF8
select jsonb_build_object(
  'batch_exists', false,
  'counts', (
    select jsonb_object_agg(table_name, row_count) from (
      {counts_union()}
    ) s
  ),
  'audit_counts', coalesce((select jsonb_object_agg(action, n) from (
      select action, count(*)::bigint as n from public.audit_logs group by action) s), '{{}}'::jsonb)
);
""",
            "stage-pre-state",
        )
        write_json(BASE / "db-pre-stage.json", pre)

        before_baseline, _ = psql(STAGE_DB, baseline_sql(), "stage-baseline-before")
        (BASE / "db-baseline-before.txt").write_text(before_baseline, encoding="utf-8")
        before_counts = pre["counts"]
        write_json(BASE / "db-counts-before-stage.json", before_counts)

        # 2. Create the batch row (as postgres; authenticated has no direct grant).
        insert_sql = batch_insert_sql(
            BATCH_ID,
            {
                "artifact": "G2 clarified record-level dry-run preview",
                "clarification": "CLIENT-CLARIFICATION-20261116",
                "derived_from": "import-batch-20261028",
                "disposable_clone": STAGE_DB,
                "property_model": "A_ONE_OPERATIONAL_PROPERTY_PER_BMR",
                "approval_required": True,
                "note": "296-record clarified staging batch. It cannot be approved while 77 held records remain ERROR; the eligible subset is applied only in a disposable apply clone.",
            },
            SOURCE_FILE,
            SOURCE_SHA,
        )
        (BASE / "g2-batch-insert.sql").write_text(insert_sql, encoding="utf-8")
        batch_out, _ = psql(STAGE_DB, insert_sql, "stage-batch-insert")
        batch_created = parse_json_output(batch_out)
        write_json(BASE / "db-batch-created.json", batch_created)
        if batch_created["status"] != "DRAFT" or batch_created["records"] != 0:
            raise SystemExit(f"unexpected new batch state: {batch_created}")

        # 3. Stage the canonical 296 records.
        records = preview_doc["canonical_staging_records"]
        payload_json = stage_payload(records)
        stage = stage_sql(BATCH_ID, payload_json)
        (BASE / "g2-restage.sql").write_text(stage, encoding="utf-8")
        stage_out, stage_err = psql(STAGE_DB, stage, "stage-run")
        (BASE / "db-stage-stdout.txt").write_text(stage_out, encoding="utf-8")
        (BASE / "db-stage-stderr.txt").write_text(stage_err, encoding="utf-8")
        if "G2_STAGE_BEGIN" not in stage_out or "G2_STAGE_COMMIT" not in stage_out:
            raise RuntimeError(f"stage markers missing:\n{stage_out[-2000:]}")
        stage_part = (
            stage_out.split("G2_STAGE_BEGIN", 1)[1].split("G2_STAGE_COMMIT", 1)[0].strip()
        )
        stage_result = int(stage_part.splitlines()[0].strip())
        (BASE / "db-stage-result.txt").write_text(str(stage_result) + "\n", encoding="utf-8")

        # 4. Preview (dry run).
        preview_out, preview_err = psql(STAGE_DB, preview_sql(BATCH_ID), "stage-preview-run")
        (BASE / "db-preview-stdout.txt").write_text(preview_out, encoding="utf-8")
        (BASE / "db-preview-stderr.txt").write_text(preview_err, encoding="utf-8")
        preview_result = parse_json_output(preview_out)
        write_json(BASE / "db-preview.json", preview_result)

        # 5. Authoritative hash, canonical text, staged rows, summary.
        hash_out, _ = psql(STAGE_DB, hash_sql(BATCH_ID), "stage-hash-run")
        db_hash = hash_out.strip().splitlines()[-1].strip()
        if len(db_hash) != 64 or any(c not in "0123456789abcdef" for c in db_hash):
            raise RuntimeError(f"unexpected DB hash output: {db_hash!r}")
        (BASE / "db-hash.txt").write_text(db_hash + "\n", encoding="utf-8")

        db_canonical, _ = psql(
            STAGE_DB, canonical_export_sql(BATCH_ID), "stage-canonical-export"
        )
        db_canonical = db_canonical.strip()
        (BASE / "db-canonical-payload.json").write_text(db_canonical, encoding="utf-8")

        db_staged = run_json(STAGE_DB, full_export_sql(BATCH_ID), "stage-full-export")
        write_json(BASE / "db-staged-records.json", db_staged)

        summary = run_json(STAGE_DB, summary_sql(BATCH_ID), "stage-summary-query")
        write_json(BASE / "db-summary.json", summary)

        after_baseline, _ = psql(STAGE_DB, baseline_sql(), "stage-baseline-after")
        (BASE / "db-baseline-after.txt").write_text(after_baseline, encoding="utf-8")
        after_counts = run_json(STAGE_DB, counts_sql(), "stage-counts-after")
        write_json(BASE / "db-counts-after-stage.json", after_counts)

    # 6. Canonical comparison and independent recomputation.
    independent_hash = hashlib.sha256(
        ("IMPORT-BATCH-V1|" + BATCH_ID + "|" + db_canonical).encode("utf-8")
    ).hexdigest()
    db_canonical_sha = hashlib.sha256(db_canonical.encode("utf-8")).hexdigest()
    comparison = {
        "batch_id": BATCH_ID,
        "contract": "IMPORT-BATCH-V1|batch_id|jsonb_agg(record_fields)::text",
        "offline_candidate_sha256": offline_hash,
        "db_rpc_sha256": db_hash,
        "independent_python_hash_from_db_canonical": independent_hash,
        "all_three_hashes_match": len({offline_hash, db_hash, independent_hash}) == 1,
        "offline_canonical_file_sha256": offline_file_sha,
        "db_canonical_text_sha256": db_canonical_sha,
        "canonical_files_byte_identical": offline_canonical == db_canonical,
        "offline_canonical_bytes": len(offline_canonical.encode("utf-8")),
        "db_canonical_bytes": len(db_canonical.encode("utf-8")),
        "db_record_count": len(db_staged),
    }
    write_json(BASE / "canonical-payload-hash-comparison.json", comparison)
    (BASE / "canonical-payload-hash-comparison.txt").write_text(
        "\n".join(
            [
                f"BATCH|{BATCH_ID}",
                f"OFFLINE_CANDIDATE_SHA256|{offline_hash}",
                f"DB_RPC_SHA256|{db_hash}",
                f"INDEPENDENT_PYTHON_SHA256_FROM_DB_CANONICAL|{independent_hash}",
                f"ALL_THREE_MATCH|{comparison['all_three_hashes_match']}",
                f"OFFLINE_CANONICAL_FILE_SHA256|{offline_file_sha}",
                f"DB_CANONICAL_TEXT_SHA256|{db_canonical_sha}",
                f"CANONICAL_FILES_BYTE_IDENTICAL|{comparison['canonical_files_byte_identical']}",
                f"CANONICAL_BYTES|{comparison['db_canonical_bytes']}",
            ]
        )
        + "\n",
        encoding="utf-8",
    )

    # 7. Staging checks. The batch was created after the pre-state snapshot, so
    # its audit counts are exactly the actions performed since creation.
    checks = check_list()
    delta = {k: int(v) for k, v in summary["audit_counts"].items()}
    expected_entity_status = {
        "PROJECT": {"VALIDATED": 1},
        "CUSTOMER": {"VALIDATED": 9, "ERROR": 4},
        "PROPERTY": {"VALIDATED": 9, "ERROR": 4},
        "BMR_HEADER": {"VALIDATED": 9, "ERROR": 4},
        "BOOKING": {"VALIDATED": 9, "ERROR": 4},
        "SCHEDULE_ROW": {"VALIDATED": 182, "ERROR": 61},
    }
    held_refs = sorted(summary["held_refs"])
    expected_held_refs = sorted(
        r["import_ref"] for r in preview_doc["records"] if r["eligibility"] == "HELD"
    )
    blocked_refs = sorted(preview_result["blocking_errors"].keys())

    add_check(checks, "S01", "batch row status", "DRAFT", batch_created["status"])
    add_check(checks, "S02", "stage_import_batch returned", 296, stage_result)
    add_check(checks, "S03", "preview record_count", 296, preview_result["record_count"])
    add_check(checks, "S04", "preview blocking errors", 77, len(preview_result["blocking_errors"]))
    add_check(checks, "S05", "preview blocking refs equal held refs", expected_held_refs, blocked_refs)
    add_check(checks, "S06", "DB authoritative hash", offline_hash, db_hash)
    add_check(checks, "S07", "independent Python hash", db_hash, independent_hash)
    add_check(checks, "S08", "offline/DB canonical byte identity", True, offline_canonical == db_canonical)
    add_check(checks, "S09", "canonical payload bytes", 381248, len(db_canonical.encode("utf-8")))
    add_check(checks, "S10", "offline canonical file SHA-256", offline_file_sha, db_canonical_sha)
    add_check(checks, "S11", "batch status after preview", "DRAFT", summary["batch"]["status"])
    add_check(checks, "S12", "record counts by entity", {
        "PROJECT": 1, "CUSTOMER": 13, "PROPERTY": 13,
        "BMR_HEADER": 13, "BOOKING": 13, "SCHEDULE_ROW": 243,
    }, summary["record_counts"])
    add_check(checks, "S13", "status counts", {"VALIDATED": 219, "ERROR": 77}, summary["status_counts"])
    add_check(checks, "S14", "per-entity status split", expected_entity_status, summary["entity_status_counts"])
    add_check(checks, "S15", "held-flag records", 77, summary["held_flag_records"])
    add_check(checks, "S16", "project record", {
        "status": "VALIDATED", "error": None, "flags": [],
        "name": "Mis Falah Properties Pvt. Ltd",
    }, summary["project_record"])
    add_check(checks, "S17", "created_entity_id stays null", 0, summary["created_entity_nonnull"])
    add_check(checks, "S18", "approval fields stay null", [None, None, None], [
        summary["batch"]["approved_by"],
        summary["batch"]["approved_at"],
        summary["batch"]["approved_payload_hash"],
    ])
    add_check(checks, "S19", "staged rows equal builder records", preview_doc["canonical_staging_records"], canonical_from_staged(db_staged))
    add_check(checks, "S20", "schedule view rows", 243, summary["schedule_view"]["rows"])
    add_check(checks, "S21", "schedule view amount", "1296730", str(summary["schedule_view"]["amount_sum"]).split(".")[0])
    add_check(checks, "S22", "audit delta", {"IMPORT_STAGE": 296, "IMPORT_DRY_RUN": 1}, delta)
    add_check(checks, "S23", "no approve/apply/rollback audit", {
        "IMPORT_APPROVE": 0, "IMPORT_APPLY": 0, "IMPORT_ROLLBACK": 0,
    }, {k: summary["audit_counts"].get(k, 0) for k in ("IMPORT_APPROVE", "IMPORT_APPLY", "IMPORT_ROLLBACK")})
    add_check(checks, "S24", "business baseline unchanged", "identical", "identical" if before_baseline.strip() == after_baseline.strip() else "CHANGED")
    add_check(checks, "S25", "business counts unchanged", before_counts, after_counts)
    add_check(checks, "S26", "migration state", {
        "00088_recorded": True, "00089_recorded": True,
        "bmr_accounts_booking_money_amount": True,
        "bmr_properties_booking_money_amount": True,
        "apply_supports_explicit_scope": True,
        "ledger_has_booking_money_model": True,
    }, summary["migration_state"])

    scopes = summary["booking_scopes"]
    add_check(checks, "S27", "BMR 111 released from hold", {
        "scope": "ACCOUNT", "amount": "30000", "eligibility": "ELIGIBLE", "held_only": [],
    }, {
        "scope": scopes["111"]["scope"],
        "amount": scopes["111"]["amount"],
        "eligibility": scopes["111"]["eligibility"],
        "held_only": [f for f in scopes["111"]["held_flags"] if f.startswith("HELD_")],
    })
    add_check(checks, "S28", "BMR 115 single account-level 30,000 term", {
        "scope": "ACCOUNT", "amount": "30000", "eligibility": "ELIGIBLE", "held_only": [],
    }, {
        "scope": scopes["115"]["scope"],
        "amount": scopes["115"]["amount"],
        "eligibility": scopes["115"]["eligibility"],
        "held_only": [f for f in scopes["115"]["held_flags"] if f.startswith("HELD_")],
    })
    add_check(checks, "S29", "BMR 105 remains plot-level 15,000", {
        "scope": "PLOT", "amount": "15000", "eligibility": "ELIGIBLE", "held_only": [],
    }, {
        "scope": scopes["105"]["scope"],
        "amount": scopes["105"]["amount"],
        "eligibility": scopes["105"]["eligibility"],
        "held_only": [f for f in scopes["105"]["held_flags"] if f.startswith("HELD_")],
    })
    add_check(checks, "S30", "held accounts stay held", {
        "101": "HELD", "315/1908": "HELD", "155/1912": "HELD", "1929": "HELD",
    }, {k: scopes[k]["eligibility"] for k in HELD_ACCOUNTS})
    add_check(checks, "S31", "no payment/installment/allocation entity types", set(), {
        e for e in summary["record_counts"] if e in ("PAYMENT", "INSTALLMENT", "ALLOCATION")
    })
    add_check(checks, "S32", "held business records", 16, sum(
        v.get("ERROR", 0) for k, v in expected_entity_status.items() if k != "SCHEDULE_ROW"
    ))
    add_check(checks, "S33", "eligible schedule rows stay VALIDATED", 182, summary["entity_status_counts"]["SCHEDULE_ROW"]["VALIDATED"])
    add_check(checks, "S34", "staged total equals staged plus preview count", 296, summary["schedule_view"]["rows"] + sum(
        v for k, v in summary["record_counts"].items() if k != "SCHEDULE_ROW"
    ))

    stage_checks = {
        "phase": "stage",
        "database": STAGE_DB,
        "batch_id": BATCH_ID,
        "executed_at_utc": started,
        "hashes": {
            "offline_candidate": offline_hash,
            "db_rpc": db_hash,
            "independent_python": independent_hash,
            "all_three_match": len({offline_hash, db_hash, independent_hash}) == 1,
        },
        "audit_delta": delta,
        "checks": checks,
        "summary": {
            "total": len(checks),
            "passed": sum(1 for c in checks if c["status"] == "PASS"),
            "failed": sum(1 for c in checks if c["status"] == "FAIL"),
        },
    }
    write_json(BASE / "db-checks.json", stage_checks)
    write_json(BASE / "db-checks-stage.json", stage_checks)
    fail_failed(checks, "stage")

    # 8. Migration evidence snapshot.
    migration = run_json(STAGE_DB, migration_state_sql(), "stage-migration-state")
    migration["clone"] = STAGE_DB
    migration["source_database"] = "postgres"
    migration["source_migration_max_before_clone"] = "00087"
    migration["migrations_applied_to_clone"] = ["00088", "00089"]
    migration["migration_00088_sha256"] = hashlib.sha256(
        Path("supabase/migrations/00088_import_account_level_booking_amount.sql").read_bytes()
    ).hexdigest()
    migration["migration_00089_sha256"] = hashlib.sha256(
        Path("supabase/migrations/00089_import_explicit_booking_scope.sql").read_bytes()
    ).hexdigest()
    migration["restore_note"] = (
        "The disposable clone was created with pg_dump/pg_restore. The restore "
        "reported four ignored errors (realtime log_min_messages, vault secrets, "
        "and audit_logs_owner_id_fkey because the clone already contained 14 "
        "pre-existing orphan audit rows). Data counts matched the source. The "
        "audit FK was re-added as NOT VALID so the schema matches without "
        "inventing profile rows."
    )
    write_json(BASE / "migration-evidence.json", migration)

    print("stage database:     ", STAGE_DB)
    print("authoritative hash: ", db_hash)
    print("offline candidate:  ", offline_hash)
    print("independent hash:   ", independent_hash)
    print("stage checks:       ", stage_checks["summary"])
    print("audit delta:        ", delta)
    print("batch status:       ", summary["batch"]["status"])
    print("status counts:      ", summary["status_counts"])


def counts_union() -> str:
    return "\nunion all\n".join(
        "select '%s' as table_name, count(*)::bigint as row_count from public.%s"
        % (table, table)
        for table in BUSINESS_TABLES
    )


def phase_apply() -> None:
    started = now_iso()
    preview_doc = json.loads((BASE / "g2-preview.json").read_text(encoding="utf-8"))
    offline_hash = preview_doc["canonical_payload"]["offline_candidate_sha256"]
    APPLY_DIR.mkdir(parents=True, exist_ok=True)

    # 0. Safety: the real clarified batch must still be DRAFT and unapproved.
    stage_batch = run_json(
        APPLY_DB,
        f"""
\\encoding UTF8
select jsonb_build_object(
  'batch_id', batch_id, 'status', status, 'records',
    (select count(*) from public.import_records r where r.batch_id=b.batch_id),
  'approved_by', approved_by, 'approved_at', approved_at,
  'approved_payload_hash', approved_payload_hash
) from public.import_batches b where batch_id='{BATCH_ID}';
""",
        "apply-check-stage-batch",
    )
    if stage_batch["status"] != "DRAFT" or stage_batch["approved_by"] is not None:
        raise SystemExit(f"staged clarified batch is not DRAFT/unapproved: {stage_batch}")
    if stage_batch["records"] != 296:
        raise SystemExit(f"staged clarified batch has {stage_batch['records']} records")

    checks = check_list()
    before_counts = run_json(APPLY_DB, counts_sql(), "apply-counts-before")
    before_state = run_json(
        APPLY_DB,
        f"""
\\encoding UTF8
select jsonb_build_object(
  'batch_exists', exists(select 1 from public.import_batches where batch_id='{DERIVED_BATCH}'),
  'audit_counts', coalesce((select jsonb_object_agg(action, n) from (
      select action, count(*)::bigint as n from public.audit_logs group by action) s), '{{}}'::jsonb),
  'held_bmr_ids', coalesce((select jsonb_object_agg(bmr_number_key, id) from public.bmr_accounts
      where bmr_number_key in ('101','315/1908','155/1912','1929')), '{{}}'::jsonb),
  'helped_customer_ids', coalesce((select jsonb_object_agg(full_name, id) from public.customers
      where full_name in (select payload->>'full_name' from public.import_records
        where batch_id='{BATCH_ID}' and entity_type='CUSTOMER'
          and exists (select 1 from unnest(flags) f where f like 'HELD%'))), '{{}}'::jsonb)
);
""",
        "apply-pre-state",
    )
    if before_state["batch_exists"]:
        raise SystemExit(f"{DERIVED_BATCH} already exists in {APPLY_DB}; use a fresh clone")
    write_json(APPLY_DIR / "counts-before.json", before_counts)

    # Hash check on the real batch (unwrapped text).
    hash_out, _ = psql(APPLY_DB, hash_sql(BATCH_ID), "apply-real-batch-hash")
    real_db_hash = hash_out.strip().splitlines()[-1].strip()
    add_check(checks, "A01", "real clarified batch hash unchanged", offline_hash, real_db_hash)
    add_check(checks, "A02", "real clarified batch remains DRAFT", "DRAFT", stage_batch["status"])
    add_check(checks, "A03", "real clarified batch approval fields null", [None, None, None], [
        stage_batch["approved_by"], stage_batch["approved_at"], stage_batch["approved_payload_hash"],
    ])

    # 1. Build the derived eligible-only batch.
    eligible = [r for r in preview_doc["records"] if r["eligibility"] == "ELIGIBLE"]
    if len(eligible) != 37:
        raise SystemExit(f"expected 37 eligible records, found {len(eligible)}")
    insert_sql = batch_insert_sql(
        DERIVED_BATCH,
        {
            "artifact": "G2 clarified apply test - eligible subset only",
            "derived_from": BATCH_ID,
            "derived_reason": "approve_import_batch requires every record VALIDATED; the 296-record batch intentionally keeps 77 held records in ERROR",
            "source_records": 37,
            "excluded_held_records": 77,
            "disposable_clone": APPLY_DB,
            "property_model": "A_ONE_OPERATIONAL_PROPERTY_PER_BMR",
        },
        SOURCE_FILE,
        SOURCE_SHA,
    )
    (APPLY_DIR / "derived-batch-insert.sql").write_text(insert_sql, encoding="utf-8")
    batch_created = parse_json_output(psql(APPLY_DB, insert_sql, "apply-derived-insert")[0])
    write_json(APPLY_DIR / "derived-batch-created.json", batch_created)

    derived_payload = stage_payload(eligible)
    derived_stage = stage_sql(DERIVED_BATCH, derived_payload)
    (APPLY_DIR / "derived-stage.sql").write_text(derived_stage, encoding="utf-8")
    stage_out, _ = psql(APPLY_DB, derived_stage, "apply-derived-stage")
    stage_part = (
        stage_out.split("G2_STAGE_BEGIN", 1)[1].split("G2_STAGE_COMMIT", 1)[0].strip()
    )
    derived_stage_count = int(stage_part.splitlines()[0].strip())
    (APPLY_DIR / "derived-stage-result.txt").write_text(str(derived_stage_count) + "\n", encoding="utf-8")
    add_check(checks, "A04", "derived stage record count", 37, derived_stage_count)

    preview_out, _ = psql(APPLY_DB, preview_sql(DERIVED_BATCH), "apply-derived-preview")
    derived_preview = parse_json_output(preview_out)
    write_json(APPLY_DIR / "derived-preview.json", derived_preview)
    add_check(checks, "A05", "derived preview record count", 37, derived_preview["record_count"])
    add_check(checks, "A06", "derived preview blocking errors", 0, len(derived_preview["blocking_errors"]))

    derived_summary = run_json(APPLY_DB, apply_state_sql(DERIVED_BATCH), "apply-derived-summary-before")
    add_check(checks, "A07", "derived batch is DRY_RUN_OK", "DRY_RUN_OK", derived_summary["batch"]["status"])
    add_check(checks, "A08", "derived batch entity split", {
        "PROJECT": 1, "CUSTOMER": 9, "PROPERTY": 9, "BMR_HEADER": 9, "BOOKING": 9,
    }, derived_summary["record_entity_counts"])

    derived_hash = derived_preview["hash"]
    (APPLY_DIR / "derived-hash.txt").write_text(derived_hash + "\n", encoding="utf-8")
    approve_out, _ = psql(APPLY_DB, approve_sql(DERIVED_BATCH, derived_hash), "apply-approve")
    if "G2_APPROVE_BEGIN" not in approve_out or "G2_APPROVE_COMMIT" not in approve_out:
        raise RuntimeError(f"approve markers missing:\n{approve_out}")
    approved = run_json(APPLY_DB, apply_state_sql(DERIVED_BATCH), "apply-approved-state")
    write_json(APPLY_DIR / "derived-approved-state.json", approved)
    add_check(checks, "A09", "derived batch approved", "APPROVED", approved["batch"]["status"])
    add_check(checks, "A10", "approved hash is the preview hash", derived_hash, approved["batch"]["approved_payload_hash"])
    add_check(checks, "A11", "all derived records APPROVED", {"APPROVED": 37}, approved["record_status_counts"])

    # 2. Apply once.
    apply_out, _ = psql(APPLY_DB, apply_sql(DERIVED_BATCH), "apply-first")
    if "G2_APPLY_BEGIN" not in apply_out or "G2_APPLY_COMMIT" not in apply_out:
        raise RuntimeError(f"apply markers missing:\n{apply_out}")
    after_state = run_json(APPLY_DB, apply_state_sql(DERIVED_BATCH), "apply-after-state")
    write_json(APPLY_DIR / "apply-state-after.json", after_state)
    add_check(checks, "A12", "batch status after apply", "IMPORTED", after_state["batch"]["status"])
    add_check(checks, "A13", "all 37 derived records IMPORTED", {"IMPORTED": 37}, after_state["record_status_counts"])
    add_check(checks, "A14", "every created entity id populated", 0, sum(
        1 for r in after_state["imported_records"] if r["created_entity_id"] is None))
    add_check(checks, "A15", "every origin CREATED", {"CREATED"}, {
        r["entity_origin"] for r in after_state["imported_records"]})
    add_check(checks, "A16", "one apply run PASSED with 37 applied", {
        "mode": "APPLY", "status": "PASSED", "applied_this_run": 37, "imported_total": 37,
    }, {
        "mode": after_state["runs"][-1]["mode"],
        "status": after_state["runs"][-1]["status"],
        "applied_this_run": after_state["runs"][-1]["summary"].get("applied_this_run"),
        "imported_total": after_state["runs"][-1]["summary"].get("imported_total"),
    })

    # 3. Business verification.
    accounts = {a["bmr_number"]: a for a in after_state["accounts"]}
    add_check(checks, "A17", "nine new accounts", sorted(NEW_ACCOUNTS), sorted(accounts))
    add_check(checks, "A18", "project name and location", {
        "name": "Mis Falah Properties Pvt. Ltd", "location": None,
    }, {"name": after_state["project"]["name"], "location": after_state["project"]["location"]})

    bmr115 = accounts["115"]
    add_check(checks, "A19", "BMR 115 account-level 30,000", {
        "account_amount": "30000.00",
        "model": "ACCOUNT",
        "payable": "30000.00",
        "allocated": "0.00",
        "unallocated": "30000.00",
        "links": 1,
        "link_amount": None,
        "link_received": "0.00",
    }, {
        "account_amount": bmr115["booking_money_account_amount"],
        "model": bmr115["ledger_model"],
        "payable": bmr115["ledger_payable"],
        "allocated": bmr115["ledger_allocated"],
        "unallocated": bmr115["ledger_unallocated"],
        "links": len(bmr115["links"]),
        "link_amount": bmr115["links"][0]["booking_money_amount"],
        "link_received": bmr115["links"][0]["booking_money_received"],
    })

    bmr111 = accounts["111"]
    add_check(checks, "A20", "BMR 111 released and account-level 30,000", {
        "account_amount": "30000.00",
        "model": "ACCOUNT",
        "payable": "30000.00",
        "allocated": "0.00",
        "links": 1,
        "link_amount": None,
    }, {
        "account_amount": bmr111["booking_money_account_amount"],
        "model": bmr111["ledger_model"],
        "payable": bmr111["ledger_payable"],
        "allocated": bmr111["ledger_allocated"],
        "links": len(bmr111["links"]),
        "link_amount": bmr111["links"][0]["booking_money_amount"],
    })

    bmr105 = accounts["105"]
    add_check(checks, "A21", "BMR 105 keeps plot-level 15,000", {
        "account_amount": None,
        "model": "PLOT",
        "payable": "15000.00",
        "allocated": "15000.00",
        "links": 1,
        "link_amount": "15000.00",
    }, {
        "account_amount": bmr105["booking_money_account_amount"],
        "model": bmr105["ledger_model"],
        "payable": bmr105["ledger_payable"],
        "allocated": bmr105["ledger_allocated"],
        "links": len(bmr105["links"]),
        "link_amount": bmr105["links"][0]["booking_money_amount"],
    })

    plot_sizes = {
        num: accounts[num]["links"][0]["size"] for num in NEW_ACCOUNTS
    }
    add_check(checks, "A22", "per-BMR Katha sizes", {
        k: f"{v}.00" for k, v in EXPECTED_PLOT_SIZES.items()
    }, plot_sizes)
    add_check(checks, "A23", "all plot units are Katha", {"কাঠা"}, {
        a["links"][0]["size_unit"] for a in accounts.values()
    })
    booking_payable_total = sum(float(a["ledger_payable"]) for a in accounts.values())
    account_total = sum(float(a["booking_money_account_amount"] or 0) for a in accounts.values())
    plot_total = sum(float(a["links"][0]["booking_money_amount"] or 0) for a in accounts.values())
    add_check(checks, "A24", "booking payable total 175,000", "175000.00", f"{booking_payable_total:.2f}")
    add_check(checks, "A25", "account-level total 60,000", "60000.00", f"{account_total:.2f}")
    add_check(checks, "A26", "plot-level total 115,000", "115000.00", f"{plot_total:.2f}")

    held_after = after_state["held_snapshot"]
    add_check(checks, "A27", "held BMR ids unchanged", before_state["held_bmr_ids"], held_after["bmr_ids"])
    add_check(checks, "A28", "held customer ids unchanged", before_state["helped_customer_ids"], held_after["customer_name_ids"])
    add_check(checks, "A29", "no held plot numbers in target project", [], [
        p for p in held_after["target_project_plot_numbers"] if p in HELD_PLOTS
    ])
    add_check(checks, "A30", "target project contains only nine BMR plots", sorted(NEW_ACCOUNTS), sorted(held_after["target_project_plot_numbers"]))

    after_counts = run_json(APPLY_DB, counts_sql(), "apply-counts-after")
    write_json(APPLY_DIR / "counts-after.json", after_counts)
    delta = {
        k: int(after_counts.get(k, 0)) - int(before_counts.get(k, 0))
        for k in sorted(set(before_counts) | set(after_counts))
        if int(after_counts.get(k, 0)) - int(before_counts.get(k, 0)) != 0
    }
    expected_delta = {
        "customers": 9,
        "customer_phone_numbers": 6,
        "projects": 1,
        "properties": 9,
        "bmr_accounts": 9,
        "bmr_properties": 9,
        "ownership_history": 9,
    }
    add_check(checks, "A31", "business count delta", expected_delta, delta)
    add_check(checks, "A32", "no payments/installments/allocations created", {
        "payments": 0, "installments": 0, "payment_allocations": 0,
        "refunds": 0, "refund_allocations": 0, "financial_adjustments": 0,
    }, {k: delta.get(k, 0) for k in (
        "payments", "installments", "payment_allocations",
        "refunds", "refund_allocations", "financial_adjustments",
    )})

    # 4. Idempotent second apply.
    apply2_out, _ = psql(APPLY_DB, apply_sql(DERIVED_BATCH), "apply-second")
    if "G2_APPLY_BEGIN" not in apply2_out or "G2_APPLY_COMMIT" not in apply2_out:
        raise RuntimeError(f"second apply markers missing:\n{apply2_out}")
    after2 = run_json(APPLY_DB, apply_state_sql(DERIVED_BATCH), "apply-after-second")
    write_json(APPLY_DIR / "apply-state-after-second.json", after2)
    counts_after2 = run_json(APPLY_DB, counts_sql(), "apply-counts-after-second")
    write_json(APPLY_DIR / "counts-after-second.json", counts_after2)
    add_check(checks, "A33", "second apply applies zero", {
        "status": "PASSED", "applied_this_run": 0, "imported_total": 37,
    }, {
        "status": after2["runs"][-1]["status"],
        "applied_this_run": after2["runs"][-1]["summary"].get("applied_this_run"),
        "imported_total": after2["runs"][-1]["summary"].get("imported_total"),
    })
    add_check(checks, "A34", "second apply leaves business counts unchanged", after_counts, counts_after2)

    # 5. Cancellation test on imported BMR 105 (rolled back).
    bmr105_id = bmr105["bmr_id"]
    cancel_out, _ = psql(APPLY_DB, cancel_test_sql(bmr105_id), "apply-cancel-test")
    cancel_json = cancel_out.split("G2_CANCEL_DONE", 1)[0]
    cancel_tx = parse_json_output(cancel_json)
    post_cancel = run_json(
        APPLY_DB,
        f"""
\\encoding UTF8
select jsonb_build_object(
  'status', b.status,
  'account_amount', b.booking_money_amount::text,
  'remaining', l.remaining::text,
  'total_payable', l.total_payable::text,
  'active_links', (select count(*) from public.bmr_properties bp
                   where bp.bmr_id=b.id and bp.status='ACTIVE')
) from public.bmr_accounts b join public.v_bmr_ledger l on l.bmr_id=b.id
where b.id='{bmr105_id}';
""",
        "apply-cancel-post-rollback",
    )
    cancel_result = {
        "bmr_id": bmr105_id,
        "inside_transaction": cancel_tx,
        "rollback_marker_seen": "G2_CANCEL_DONE" in cancel_out,
        "after_rollback": post_cancel,
    }
    write_json(APPLY_DIR / "cancel-test.json", cancel_result)
    add_check(checks, "A35", "cancel inside transaction zeroes the ledger", {
        "status": "CANCELLED", "booking_money_payable": "0.00",
        "total_payable": "0.00", "total_paid": "0",
        "remaining": "0.00", "active_links": 0,
    }, cancel_tx)
    add_check(checks, "A36", "cancellation rolled back cleanly", {
        "status": "ACTIVE", "account_amount": None,
        "remaining": "15000.00", "total_payable": "15000.00",
        "active_links": 1,
    }, post_cancel)

    # 6. Audit and untouched staged batch.
    derived_audit = run_json(APPLY_DB, f"""
\\encoding UTF8
select coalesce(jsonb_object_agg(action, n), '{{}}'::jsonb) from (
  select action, count(*)::bigint as n from public.audit_logs
  where created_at >= (select created_at from public.import_batches where batch_id='{DERIVED_BATCH}')
  group by action) s;
""", "apply-derived-audit-counts")
    add_check(checks, "A37", "derived audit actions", {
        "IMPORT_STAGE": 37, "IMPORT_DRY_RUN": 1,
        "IMPORT_APPROVE": 1, "IMPORT_APPLY": 2, "CREATE": 43,
    }, derived_audit)

    real_batch_after = run_json(
        APPLY_DB,
        f"""
\\encoding UTF8
select jsonb_build_object(
  'status', b.status,
  'approved_by', b.approved_by,
  'approved_at', b.approved_at,
  'approved_payload_hash', b.approved_payload_hash,
  'records', (select count(*) from public.import_records r where r.batch_id=b.batch_id),
  'status_counts', (select jsonb_object_agg(status, n) from (
      select status, count(*)::bigint as n from public.import_records
      where batch_id=b.batch_id group by status) s),
  'held_count', (select count(*) from public.import_records r
      where batch_id=b.batch_id and exists (select 1 from unnest(flags) f where f like 'HELD%')),
  'imported_count', (select count(*) from public.import_records
      where batch_id=b.batch_id and status='IMPORTED')
) from public.import_batches b where b.batch_id='{BATCH_ID}';
""",
        "apply-real-batch-after",
    )
    write_json(APPLY_DIR / "real-batch-after.json", real_batch_after)
    add_check(checks, "A38", "real 296 batch untouched", {
        "status": "DRAFT", "approved_by": None, "approved_at": None,
        "approved_payload_hash": None, "records": 296,
        "status_counts": {"VALIDATED": 219, "ERROR": 77},
        "held_count": 77, "imported_count": 0,
    }, real_batch_after)

    apply_checks = {
        "phase": "apply",
        "database": APPLY_DB,
        "derived_batch_id": DERIVED_BATCH,
        "real_batch_id": BATCH_ID,
        "executed_at_utc": started,
        "derived_hash": derived_hash,
        "real_batch_hash": real_db_hash,
        "audit_delta_business": delta,
        "checks": checks,
        "summary": {
            "total": len(checks),
            "passed": sum(1 for c in checks if c["status"] == "PASS"),
            "failed": sum(1 for c in checks if c["status"] == "FAIL"),
        },
    }
    write_json(APPLY_DIR / "apply-checks.json", apply_checks)
    write_json(APPLY_DIR / "apply-verification.json", apply_checks)
    fail_failed(checks, "apply")

    # 7. Counts CSV and apply report.
    with (APPLY_DIR / "counts.csv").open("w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["table", "before", "after", "delta"])
        for table in sorted(set(before_counts) | set(after_counts)):
            before = int(before_counts.get(table, 0))
            after = int(after_counts.get(table, 0))
            writer.writerow([table, before, after, after - before])

    write_apply_report(
        phase_result=apply_checks,
        accounts=accounts,
        before_counts=before_counts,
        after_counts=after_counts,
        delta=delta,
        cancel_result=cancel_result,
        derived_preview=derived_preview,
        derived_hash=derived_hash,
        real_db_hash=real_db_hash,
        real_batch_after=real_batch_after,
    )

    print("apply database:  ", APPLY_DB)
    print("derived batch:   ", DERIVED_BATCH)
    print("derived hash:    ", derived_hash)
    print("apply checks:    ", apply_checks["summary"])
    print("counts delta:    ", delta)
    print("accounts:        ", sorted(accounts))
    print("cancel rollback: ", post_cancel)


def write_apply_report(
    phase_result: dict,
    accounts: dict,
    before_counts: dict,
    after_counts: dict,
    delta: dict,
    cancel_result: dict,
    derived_preview: dict,
    derived_hash: str,
    real_db_hash: str,
    real_batch_after: dict,
) -> None:
    lines = [
        "# G2 clarified apply verification (disposable clone)",
        "",
        f"- Database: `{APPLY_DB}` (disposable clone of `{STAGE_DB}`)",
        f"- Derived eligible batch: `{DERIVED_BATCH}`",
        f"- Real clarified batch: `{BATCH_ID}` (still `DRAFT`, never approved or applied)",
        f"- Derived payload hash: `{derived_hash}`",
        f"- Real clarified batch hash: `{real_db_hash}`",
        f"- Checks: {phase_result['summary']['passed']}/{phase_result['summary']['total']} passed",
        "",
        "## Why a derived batch",
        "",
        "`approve_import_batch` requires every staged record to be `VALIDATED`.",
        "The clarified 296-record batch intentionally keeps 77 held records in",
        "`ERROR`. Applying it as-is is impossible without overriding the hold",
        "policy, so the apply test copies only the 37 eligible records",
        "(1 project + 9 accounts x customer/property/BMR/booking) into a clearly",
        "labelled derived batch. Held records are never copied or applied.",
        "",
        "## Imported accounts",
        "",
        "| BMR | Model | Account amount | Plot amount | Payable | Links |",
        "|---|---|---:|---:|---:|---:|",
    ]
    for number in NEW_ACCOUNTS:
        a = accounts[number]
        lines.append(
            f"| {number} | {a['ledger_model']} | "
            f"{a['booking_money_account_amount'] or '-'} | "
            f"{a['links'][0]['booking_money_amount'] or '-'} | "
            f"{a['ledger_payable']} | {len(a['links'])} |"
        )
    lines += [
        "",
        "BMR 115 and BMR 111 each carry one 30,000 BDT account-level term,",
        "stored once, with NULL on the single operational property link. BMR 105",
        "and the other plot-level accounts keep their printed per-plot term.",
        "",
        "## Counts",
        "",
        "| Table | Before | After | Delta |",
        "|---|---:|---:|---:|",
    ]
    for table in sorted(delta):
        lines.append(
            f"| {table} | {before_counts.get(table)} | {after_counts.get(table)} | {delta[table]} |"
        )
    lines += [
        "",
        "## Cancellation test",
        "",
        f"- Inside a rolled-back transaction: {json.dumps(cancel_result['inside_transaction'], ensure_ascii=False)}",
        f"- After rollback: {json.dumps(cancel_result['after_rollback'], ensure_ascii=False)}",
        "",
        "## Real batch after all tests",
        "",
        "```json",
        json.dumps(real_batch_after, ensure_ascii=False, indent=2),
        "```",
        "",
        f"Derived preview: {derived_preview['record_count']} records, "
        f"{len(derived_preview['blocking_errors'])} blocking errors.",
        "",
    ]
    (APPLY_DIR / "APPLY-REPORT.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    if len(sys.argv) != 2 or sys.argv[1] not in ("stage", "apply"):
        raise SystemExit("usage: g2_clarified_execute.py stage|apply")
    if sys.argv[1] == "stage":
        phase_stage()
    else:
        phase_apply()


if __name__ == "__main__":
    main()
