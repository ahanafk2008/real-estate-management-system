-- ============================================================================
-- 00085 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):
-- import staging tables — idempotency anchors, ADMIN-only enforcement,
-- audit, dry-run validation. Apply/approval RPCs live in 00086.
--
-- Implements decision (i) of DECISIONS-20261028.md (approved).
-- Design: test-artifacts/import-batch-20261028/staging-import-plan.md sections
-- 3-7 and legacy-schedule-plan.md section 4.
-- ============================================================================

-- ===========================================================================
-- A. Tables (staging plan section 3, plus company_id per the 00067 pattern)
-- ===========================================================================

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  batch_id text not null unique,
  source_filename text not null,
  source_sha256 text not null,
  source_pages int not null,
  status text not null default 'DRAFT'
    check (status in ('DRAFT','DRY_RUN_OK','APPROVED','IMPORTING','IMPORTED','FAILED','ROLLED_BACK')),
  owner_id uuid not null,
  company_id uuid,
  created_by uuid not null references public.profiles (id),
  approved_by uuid references public.profiles (id),
  approved_at timestamptz,
  approved_payload_hash text,
  notes jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.import_records (
  id uuid primary key default gen_random_uuid(),
  batch_id text not null references public.import_batches (batch_id) on delete cascade,
  import_ref text not null,
  parent_ref text,
  entity_type text not null
    check (entity_type in ('CUSTOMER','PROJECT','PROPERTY','BMR_HEADER','BOOKING','SCHEDULE_ROW')),
  source_pages int[] not null,
  source_row_ref text,
  payload jsonb not null,
  raw_payload jsonb not null default '{}',
  flags text[] not null default '{}',
  uncertain boolean not null default false,
  status text not null default 'STAGED'
    check (status in ('STAGED','VALIDATED','APPROVED','DEFERRED','SKIPPED','IMPORTED','ERROR','REJECTED')),
  created_entity_id uuid,
  error text,
  owner_id uuid not null,
  company_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, import_ref)          -- THE idempotency anchor
);

create table public.import_runs (
  id uuid primary key default gen_random_uuid(),
  batch_id text not null references public.import_batches (batch_id) on delete cascade,
  mode text not null check (mode in ('DRY_RUN','APPLY','ROLLBACK')),
  status text not null check (status in ('RUNNING','PASSED','FAILED')),
  summary jsonb not null default '{}',
  errors jsonb not null default '[]',
  actor_id uuid not null references public.profiles (id),
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index idx_import_records_batch on public.import_records (batch_id, entity_type, import_ref);
create index idx_import_records_parent on public.import_records (batch_id, parent_ref);
create index idx_import_runs_batch on public.import_runs (batch_id, started_at);

-- Company attachment: reuse the existing fail-closed insert guard (00070:165).
alter table public.import_batches enable row level security;
alter table public.import_records enable row level security;
alter table public.import_runs enable row level security;

drop trigger if exists trg_import_batches_company_ins on public.import_batches;
create trigger trg_import_batches_company_ins before insert on public.import_batches
  for each row execute function public.company_id_insert_guard();
drop trigger if exists trg_import_records_company_ins on public.import_records;
create trigger trg_import_records_company_ins before insert on public.import_records
  for each row execute function public.company_id_insert_guard();
drop trigger if exists trg_import_runs_company_ins on public.import_runs;
create trigger trg_import_runs_company_ins before insert on public.import_runs
  for each row execute function public.company_id_insert_guard();

-- ===========================================================================
-- B. RLS — read: owning scope (00068 pattern); write: no policy grants direct
--    DML beyond ADMIN (and grants are revoked below, see B2).
-- ===========================================================================

create policy import_batches_select_company on public.import_batches
  for select to authenticated
  using (owner_id = auth.uid() or company_id = current_company_id());
create policy import_records_select_company on public.import_records
  for select to authenticated
  using (owner_id = auth.uid() or company_id = current_company_id());
create policy import_runs_select_company on public.import_runs
  for select to authenticated
  using (actor_id = auth.uid() or company_id = current_company_id());

-- Writes: ADMIN only, owning scope only. Normal operation goes through the
-- RPCs (which run as definer); these policies are the policy-layer backstop.
create policy import_batches_admin_write on public.import_batches
  for all to authenticated
  using (is_company_admin() and (owner_id = auth.uid() or company_id = current_company_id()))
  with check (is_company_admin() and (owner_id = auth.uid() or company_id = current_company_id()));
create policy import_records_admin_write on public.import_records
  for all to authenticated
  using (is_company_admin() and (owner_id = auth.uid() or company_id = current_company_id()))
  with check (is_company_admin() and (owner_id = auth.uid() or company_id = current_company_id()));
create policy import_runs_admin_write on public.import_runs
  for all to authenticated
  using (is_company_admin() and (actor_id = auth.uid() or company_id = current_company_id()))
  with check (is_company_admin() and (actor_id = auth.uid() or company_id = current_company_id()));

-- B2. Direct-write closure (00044/00046/00047 pattern): the app never writes
--     staging tables directly; every mutation is an RPC. SELECT stays granted.
revoke insert, update, delete, truncate on public.import_batches, public.import_records, public.import_runs from authenticated;
grant select on public.import_batches, public.import_records, public.import_runs to authenticated;

-- ===========================================================================
-- C. v_import_schedule_rows — typed review projection of SCHEDULE_ROW
--    (legacy-schedule-plan.md section 4). Never joined to official tables;
--    no FK exists between installments and staging by design.
-- ===========================================================================

create view public.v_import_schedule_rows
with (security_invoker = true)
as
select
  r.id,
  r.batch_id,
  r.import_ref,
  r.parent_ref                                as bmr_import_ref,
  r.created_entity_id                         as bmr_id,
  (r.payload ->> 'range_start')::numeric(8,2) as range_start,
  (r.payload ->> 'range_end')::numeric(8,2)   as range_end,
  (r.payload ->> 'amount')::numeric(14,2)     as amount,
  r.payload ->> 'range_text'                  as range_text,
  r.payload ->> 'method_raw'                  as method_raw,
  r.payload ->> 'reference_raw'               as reference_raw,
  r.payload ->> 'bank_raw'                    as bank_raw,
  r.payload ->> 'date_raw'                    as date_raw,
  (r.payload ->> 'date_iso')::date            as date_iso,
  r.payload ->> 'imr_raw'                     as imr_raw,
  r.payload ->> 'raw_text'                    as raw_text,
  r.source_pages,
  r.source_row_ref,
  r.flags,
  r.uncertain,
  r.status,
  r.created_at,
  r.updated_at
from public.import_records r
where r.entity_type = 'SCHEDULE_ROW';

grant select on public.v_import_schedule_rows to authenticated;

-- ===========================================================================
-- D. RPCs — staging + dry run. All ADMIN-only via require_admin() (decision i).
--    write_audit() per operation, same transaction (00071 contract).
-- ===========================================================================

-- D1. stage_import_record: idempotent upsert on (batch_id, import_ref); a
--     record may only be modified while the batch is DRAFT and the record is
--     STAGED. Payload/raw/flags are replaced wholesale (re-extraction); the
--     stored business text is never transformed here.
create or replace function public.stage_import_record(
  p_batch_id text,
  p_import_ref text,
  p_entity_type text,
  p_source_pages int[],
  p_payload jsonb,
  p_raw_payload jsonb default '{}',
  p_flags text[] default '{}',
  p_uncertain boolean default false,
  p_parent_ref text default null,
  p_source_row_ref text default null,
  p_actor_id uuid default null
)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_id uuid;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'stage_import_record: batch % does not exist (create it first)', p_batch_id;
  end if;
  if v_batch.status <> 'DRAFT' then
    raise exception 'stage_import_record: batch % is %, only DRAFT batches may be staged', p_batch_id, v_batch.status;
  end if;

  -- Idempotent: same ref -> in-place update while STAGED; else insert.
  select id into v_id from public.import_records
   where batch_id = p_batch_id and import_ref = p_import_ref;

  if v_id is not null then
    update public.import_records set
      entity_type     = p_entity_type,
      parent_ref      = p_parent_ref,
      source_pages    = p_source_pages,
      source_row_ref  = p_source_row_ref,
      payload         = p_payload,
      raw_payload     = p_raw_payload,
      flags           = p_flags,
      uncertain       = p_uncertain,
      updated_at      = now()
    where id = v_id
      and status = 'STAGED';
    if not found then
      raise exception 'stage_import_record: % is no longer STAGED and cannot be re-staged', p_import_ref;
    end if;
  else
    insert into public.import_records
      (batch_id, import_ref, parent_ref, entity_type, source_pages, source_row_ref,
       payload, raw_payload, flags, uncertain, owner_id, company_id)
    values
      (p_batch_id, p_import_ref, p_parent_ref, p_entity_type, p_source_pages, p_source_row_ref,
       p_payload, p_raw_payload, p_flags, p_uncertain, v_batch.owner_id, v_batch.company_id)
    returning id into v_id;
  end if;

  perform public.write_audit(
    v_actor, 'IMPORT_STAGE', 'import_records', v_id,
    format('staged %s as %s (batch %s)', p_import_ref, p_entity_type, p_batch_id),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'import_ref', p_import_ref,
                       'entity_type', p_entity_type, 'flags', p_flags, 'uncertain', p_uncertain)
  );
  return v_id;
end $function$;

-- D2. preview_import_batch: the DRY_RUN. Computes per-record validation and
--     the deterministic batch hash (00086's canonical serialization shared via
--     import_batch_payload_hash), writes an import_runs row, writes NO
--     business rows, and moves the batch to DRY_RUN_OK only when zero
--     blocking errors remain. Returns the hash + summary as jsonb.
create or replace function public.preview_import_batch(p_batch_id text, p_actor_id uuid default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_hash text;
  v_errors int;
  v_summary jsonb;
  v_run_id uuid;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'preview_import_batch: batch % does not exist', p_batch_id;
  end if;
  if v_batch.status not in ('DRAFT', 'DRY_RUN_OK') then
    raise exception 'preview_import_batch: batch % is %; only DRAFT/DRY_RUN_OK may be validated', p_batch_id, v_batch.status;
  end if;

  -- Dry-run rule 7 (staging plan section 7): schema prerequisites.
  if not exists (select 1 from pg_catalog.pg_attribute a
                  join pg_catalog.pg_class c on c.oid = a.attrelid
                 where c.relname = 'bmr_accounts' and a.attname = 'schedule_source' and a.attisdropped = false)
  or (select format_type(a.atttypid, a.atttypmod) from pg_catalog.pg_attribute a
       join pg_catalog.pg_class c on c.oid = a.attrelid
      where c.relname = 'bmr_accounts' and a.attname = 'bmr_number' and a.attisdropped = false) <> 'text'
  or exists (select 1 from pg_catalog.pg_attribute a
              join pg_catalog.pg_class c on c.oid = a.attrelid
             where c.relname = 'properties' and a.attname = 'price' and a.attnotnull and a.attisdropped = false) then
    raise exception 'preview_import_batch: schema prerequisites missing (text bmr_number / schedule_source / nullable price)';
  end if;

  -- Deterministic hash over the complete staged payload set.
  v_hash := public.import_batch_payload_hash(p_batch_id);

  insert into public.import_runs (batch_id, mode, status, actor_id, summary, errors)
  values (p_batch_id, 'DRY_RUN', 'RUNNING', v_actor, '{}', '[]')
  returning id into v_run_id;

  -- Per-record validation (blocking rules 1-6 of staging plan section 7).
  with checked as (
    select
      r.import_ref,
      case
        when r.entity_type = 'PROJECT'
             and coalesce(r.payload ->> 'name', '') = ''
          then 'project name is missing (decision a)'                 -- blocking rule 1
        when r.entity_type = 'PROJECT'
             and exists (select 1 from public.projects p
                          where p.name = r.payload ->> 'name' and p.deleted_at is null)
          then 'project name already exists; stop for review'          -- blocking rule 1
        when r.entity_type = 'BMR_HEADER'
             and exists (select 1 from public.bmr_accounts b
                          where b.owner_id = r.owner_id
                            and b.bmr_number_key = upper(regexp_replace(btrim(coalesce(r.payload ->> 'bmr_number', '')), '\s+', '', 'g')))
          then 'BMR number duplicate key within owner scope'           -- blocking rule 2
        when r.entity_type = 'PROPERTY'
             and exists (select 1 from public.properties p
                          where p.project_id = (r.payload ->> 'project_id')::uuid
                            and p.plot_number = r.payload ->> 'plot_number'
                            and p.deleted_at is null)
          then 'plot number duplicate within project'                  -- blocking rule 3
        when r.entity_type = 'BOOKING'
             and coalesce(r.payload ->> 'booking_date_iso', '') = ''
          then 'booking date missing/unparseable'                      -- blocking rule 5
        when r.entity_type = 'BOOKING'
             and coalesce((r.payload ->> 'booking_amount')::numeric, 0) <= 0
          then 'booking amount must be positive'                       -- blocking rule 6
        else null
      end as blocking_error
    from public.import_records r
    where r.batch_id = p_batch_id
  )
  select count(*) filter (where blocking_error is not null),
         jsonb_object_agg(import_ref, blocking_error) filter (where blocking_error is not null)
    into v_errors, v_summary
    from checked;

  update public.import_records set
    status = case when blocking_error is null then 'VALIDATED' else 'ERROR' end,
    error  = blocking_error,
    updated_at = now()
  from checked
  where checked.import_ref = import_records.import_ref
    and import_records.batch_id = p_batch_id;

  update public.import_runs set
    status = case when v_errors = 0 then 'PASSED' else 'FAILED' end,
    summary = jsonb_build_object('hash', v_hash, 'blocking_errors', coalesce(v_summary, '{}'::jsonb)),
    finished_at = now()
  where id = v_run_id;

  update public.import_batches set
    status = case when v_errors = 0 then 'DRY_RUN_OK' else 'DRAFT' end,
    updated_at = now()
  where batch_id = p_batch_id;

  perform public.write_audit(
    v_actor, 'IMPORT_DRY_RUN', 'import_batches', v_batch.id,
    format('dry run %s: %s blocking errors', p_batch_id, v_errors),
    null,
    jsonb_build_object('hash', v_hash, 'blocking_errors', coalesce(v_summary, '{}'::jsonb))
  );

  return jsonb_build_object('hash', v_hash, 'blocking_errors', coalesce(v_summary, '{}'::jsonb),
                            'record_count', (select count(*) from public.import_records where batch_id = p_batch_id));
end $function$;

revoke all on function public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid) from public, anon;
grant execute on function public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid) to authenticated;
revoke all on function public.preview_import_batch(text, uuid) from public, anon;
grant execute on function public.preview_import_batch(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: drafts/rollback/00085_rollback.sql (export staged provenance
-- first — dropping the tables loses it).
-- ---------------------------------------------------------------------------
