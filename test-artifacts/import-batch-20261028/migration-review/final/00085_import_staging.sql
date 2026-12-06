-- ============================================================================
-- 00085: import staging tables — idempotency anchors, ADMIN-only enforcement,
-- audit, and the strictly read-only dry run.
--
-- Implements decision (i) of DECISIONS-20261028.md (approved).
-- Design: test-artifacts/import-batch-20261028/staging-import-plan.md §3–§7.
--
-- This migration writes NO business rows and stages NO PDF records. It only
-- creates the staging layer and its ADMIN-gated RPCs.
-- ============================================================================

-- ===========================================================================
-- A. Tables
-- ===========================================================================

create table public.import_batches (
  id uuid primary key default gen_random_uuid(),
  batch_id text not null unique,
  source_filename text not null,
  source_sha256 text not null,
  source_pages int not null check (source_pages > 0),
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
  updated_at timestamptz not null default now(),
  check (char_length(trim(batch_id)) > 0),
  check (char_length(trim(source_filename)) > 0)
);

create table public.import_records (
  id uuid primary key default gen_random_uuid(),
  batch_id text not null references public.import_batches (batch_id) on delete cascade,
  import_ref text not null,
  parent_ref text,
  entity_type text not null
    check (entity_type in ('CUSTOMER','PROJECT','PROPERTY','BMR_HEADER','BOOKING','SCHEDULE_ROW')),
  source_pages int[] not null check (cardinality(source_pages) > 0),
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
  check (char_length(trim(import_ref)) > 0),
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
  owner_id uuid not null,
  company_id uuid,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create index idx_import_records_batch on public.import_records (batch_id, entity_type, import_ref);
create index idx_import_records_parent on public.import_records (batch_id, parent_ref);
create index idx_import_runs_batch on public.import_runs (batch_id, started_at);

-- Company attachment + updated_at, using the existing fail-closed patterns.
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

drop trigger if exists trg_import_batches_updated_at on public.import_batches;
create trigger trg_import_batches_updated_at before update on public.import_batches
  for each row execute function public.set_updated_at();
drop trigger if exists trg_import_records_updated_at on public.import_records;
create trigger trg_import_records_updated_at before update on public.import_records
  for each row execute function public.set_updated_at();

-- ===========================================================================
-- B. RLS — reads scoped to the owning company/owner; direct writes are
--    revoked below. The reviewed RPCs are the only write path.
-- ===========================================================================

create policy import_batches_select_company on public.import_batches
  for select to authenticated
  using (owner_id = auth.uid() or company_id = public.current_company_id());
create policy import_records_select_company on public.import_records
  for select to authenticated
  using (owner_id = auth.uid() or company_id = public.current_company_id());
create policy import_runs_select_company on public.import_runs
  for select to authenticated
  using (owner_id = auth.uid() or company_id = public.current_company_id());

create policy import_batches_admin_write on public.import_batches
  for all to authenticated
  using (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()))
  with check (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()));
create policy import_records_admin_write on public.import_records
  for all to authenticated
  using (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()))
  with check (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()));
create policy import_runs_admin_write on public.import_runs
  for all to authenticated
  using (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()))
  with check (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()));

revoke insert, update, delete, truncate on public.import_batches, public.import_records, public.import_runs from authenticated;
revoke insert, update, delete, truncate on public.import_batches, public.import_records, public.import_runs from anon;
grant select on public.import_batches, public.import_records, public.import_runs to authenticated;

-- ===========================================================================
-- C. v_import_schedule_rows — typed review projection of SCHEDULE_ROW.
--    Never joined to official tables; no FK exists by design.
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
-- D. RPCs — batch creation, staging, bulk staging, dry run.
--    All ADMIN-only via require_admin() (decision i).
-- ===========================================================================

-- D1. create_import_batch: ADMIN-only batch creation. The caller's owner and
--     active company are authoritative; the caller cannot forge either.
create or replace function public.create_import_batch(
  p_batch_id text,
  p_source_filename text,
  p_source_sha256 text,
  p_source_pages int,
  p_notes jsonb default '{}',
  p_actor_id uuid default null
)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_id uuid;
  v_company uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if btrim(coalesce(p_batch_id, '')) = '' then
    raise exception 'create_import_batch: batch_id is required';
  end if;
  if btrim(coalesce(p_source_filename, '')) = '' then
    raise exception 'create_import_batch: source_filename is required';
  end if;
  if btrim(coalesce(p_source_sha256, '')) = '' then
    raise exception 'create_import_batch: source_sha256 is required';
  end if;
  if p_source_pages is null or p_source_pages <= 0 then
    raise exception 'create_import_batch: source_pages must be positive';
  end if;
  if exists (select 1 from public.import_batches where batch_id = p_batch_id) then
    raise exception 'create_import_batch: batch % already exists', p_batch_id
      using errcode = '23505';
  end if;
  v_company := public.current_company_id();
  if v_company is null then
    raise exception 'create_import_batch: the acting ADMIN has no active company';
  end if;

  insert into public.import_batches
    (batch_id, source_filename, source_sha256, source_pages, owner_id, company_id, created_by, notes)
  values
    (btrim(p_batch_id), btrim(p_source_filename), btrim(p_source_sha256), p_source_pages,
     v_actor, v_company, v_actor, coalesce(p_notes, '{}'::jsonb))
  returning id into v_id;

  perform public.write_audit(
    v_actor, 'IMPORT_BATCH_CREATE', 'import_batches', v_id,
    format('import batch %s created', p_batch_id),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'source_pages', p_source_pages)
  );
  return v_id;
end $function$;

-- D2. stage_import_record: idempotent upsert on (batch_id, import_ref); only
--     a DRAFT batch and a still-STAGED record may be updated. Business text is
--     stored exactly as supplied; nothing is translated or normalized here.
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
  if btrim(coalesce(p_import_ref, '')) = '' then
    raise exception 'stage_import_record: import_ref is required';
  end if;
  if p_entity_type is null or p_entity_type not in
       ('CUSTOMER','PROJECT','PROPERTY','BMR_HEADER','BOOKING','SCHEDULE_ROW') then
    raise exception 'stage_import_record: unknown entity_type %', p_entity_type;
  end if;
  if p_source_pages is null or cardinality(p_source_pages) = 0 then
    raise exception 'stage_import_record: at least one source page is required';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'stage_import_record: payload must be a JSON object';
  end if;

  select id into v_id from public.import_records
   where batch_id = p_batch_id and import_ref = p_import_ref;

  if v_id is not null then
    update public.import_records set
      entity_type     = p_entity_type,
      parent_ref      = p_parent_ref,
      source_pages    = p_source_pages,
      source_row_ref  = p_source_row_ref,
      payload         = p_payload,
      raw_payload     = coalesce(p_raw_payload, '{}'::jsonb),
      flags           = coalesce(p_flags, '{}'::text[]),
      uncertain       = coalesce(p_uncertain, false)
    where id = v_id
      -- Re-staging is allowed only before approval: a corrected value may
      -- replace a previously staged/validated/errored payload. Approved and
      -- applied rows are frozen (their hash is the approval artifact).
      and status in ('STAGED', 'VALIDATED', 'ERROR');
    if not found then
      raise exception 'stage_import_record: % is % and can no longer be re-staged (only unapproved records may change)', p_import_ref,
        (select status from public.import_records where id = v_id);
    end if;
    update public.import_records
       set status = 'STAGED',
           error = null
     where id = v_id;
  else
    insert into public.import_records
      (batch_id, import_ref, parent_ref, entity_type, source_pages, source_row_ref,
       payload, raw_payload, flags, uncertain, owner_id, company_id)
    values
      (p_batch_id, btrim(p_import_ref), p_parent_ref, p_entity_type, p_source_pages, p_source_row_ref,
       p_payload, coalesce(p_raw_payload, '{}'::jsonb), coalesce(p_flags, '{}'::text[]),
       coalesce(p_uncertain, false), v_batch.owner_id, v_batch.company_id)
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

-- D3. stage_import_batch: bulk staging from the reviewed manifest. Each item
--     is passed to stage_import_record; partial failures abort the whole call
--     (all-or-nothing per manifest tranche).
create or replace function public.stage_import_batch(
  p_batch_id text,
  p_records jsonb,
  p_actor_id uuid default null
)
 returns int
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_item jsonb;
  v_count int := 0;
begin
  v_actor := public.require_admin(p_actor_id);
  if p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception 'stage_import_batch: p_records must be a JSON array';
  end if;
  for v_item in select * from jsonb_array_elements(p_records) loop
    perform public.stage_import_record(
      p_batch_id,
      v_item ->> 'import_ref',
      v_item ->> 'entity_type',
      coalesce(
        (select array_agg(x::int) from jsonb_array_elements_text(coalesce(v_item -> 'source_pages', '[]'::jsonb)) x),
        '{}'::int[]
      ),
      coalesce(v_item -> 'payload', '{}'::jsonb),
      coalesce(v_item -> 'raw_payload', '{}'::jsonb),
      coalesce(
        (select array_agg(x) from jsonb_array_elements_text(coalesce(v_item -> 'flags', '[]'::jsonb)) x),
        '{}'::text[]
      ),
      coalesce((v_item ->> 'uncertain')::boolean, false),
      v_item ->> 'parent_ref',
      v_item ->> 'source_row_ref',
      v_actor
    );
    v_count := v_count + 1;
  end loop;
  return v_count;
end $function$;

-- D4. preview_import_batch: the DRY RUN. Validates without writing business
--     rows, records a PASSED/FAILED run, and returns the deterministic hash.
--     The batch reaches DRY_RUN_OK only with zero blocking errors.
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
  v_error_map jsonb;
  v_run_id uuid;
  v_count int;
  v_rec public.import_records;
  v_error text;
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

  -- Dry-run rule 7: schema prerequisites from 00082/00083/00084.
  if not exists (
      select 1 from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      where c.relname = 'bmr_accounts' and a.attname = 'schedule_source' and a.attisdropped = false)
  or (select format_type(a.atttypid, a.atttypmod)
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
       where c.relname = 'bmr_accounts' and a.attname = 'bmr_number' and a.attisdropped = false) <> 'text'
  or exists (
      select 1 from pg_catalog.pg_attribute a
      join pg_catalog.pg_class c on c.oid = a.attrelid
      where c.relname = 'properties' and a.attname = 'price' and a.attnotnull and a.attisdropped = false) then
    raise exception 'preview_import_batch: schema prerequisites missing (text bmr_number / schedule_source / nullable price)';
  end if;

  v_hash := public.import_batch_payload_hash(p_batch_id);

  insert into public.import_runs (batch_id, mode, status, actor_id, owner_id, company_id, summary, errors)
  values (p_batch_id, 'DRY_RUN', 'RUNNING', v_actor, v_batch.owner_id, v_batch.company_id, '{}', '[]')
  returning id into v_run_id;

  -- Per-record blocking validation (staging plan §7 rules 1-6, plus the
  -- unresolved-source gates expressed as HELD*/BLOCKED* flags).
  v_error_map := '{}'::jsonb;
  v_errors := 0;
  v_count := 0;
  for v_rec in
    select * from public.import_records
     where batch_id = p_batch_id
     order by import_ref
  loop
    v_count := v_count + 1;
    v_error := null;

    if exists (select 1 from unnest(v_rec.flags) f where f like 'HELD%' or f like 'BLOCKED%') then
      v_error := 'record is gated by an unresolved source decision';

    elsif v_rec.entity_type = 'PROJECT' then
      if btrim(coalesce(v_rec.payload ->> 'name', '')) = '' then
        v_error := 'project name is missing (decision a)';
      elsif exists (
        select 1 from public.projects p
        where lower(btrim(p.name)) = lower(btrim(v_rec.payload ->> 'name'))
          and p.deleted_at is null) then
        v_error := 'project name already exists; stop for review';
      end if;

    elsif v_rec.entity_type = 'PROPERTY' then
      if btrim(coalesce(v_rec.payload ->> 'plot_number', '')) = '' then
        v_error := 'plot number is missing';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') = ''
            and coalesce(v_rec.payload ->> 'project_id', '') = '' then
        v_error := 'property has neither project_ref nor project_id';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') <> ''
            and not exists (
              select 1 from public.import_records pr
              where pr.batch_id = v_rec.batch_id
                and pr.import_ref = v_rec.payload ->> 'project_ref'
                and pr.entity_type = 'PROJECT') then
        v_error := 'project_ref does not resolve to a staged PROJECT record';
      elsif exists (
        select 1 from public.properties p
        join public.import_records pr on pr.batch_id = v_rec.batch_id
          and pr.import_ref = v_rec.payload ->> 'project_ref'
          and pr.entity_type = 'PROJECT'
          and pr.created_entity_id = p.project_id
        where p.plot_number = btrim(v_rec.payload ->> 'plot_number')
          and p.deleted_at is null) then
        v_error := 'plot number duplicate within the target project';
      end if;

    elsif v_rec.entity_type = 'BMR_HEADER' then
      if btrim(coalesce(v_rec.payload ->> 'bmr_number', '')) = '' then
        v_error := 'BMR number is missing';
      elsif coalesce(v_rec.payload ->> 'customer_ref', '') = ''
            and coalesce(v_rec.payload ->> 'customer_id', '') = '' then
        v_error := 'BMR header has neither customer_ref nor customer_id';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') = ''
            and coalesce(v_rec.payload ->> 'project_id', '') = '' then
        v_error := 'BMR header has neither project_ref nor project_id';
      elsif exists (
        select 1 from public.bmr_accounts b
        where b.owner_id = v_rec.owner_id
          and b.bmr_number_key = upper(regexp_replace(btrim(v_rec.payload ->> 'bmr_number'), '\s+', '', 'g'))) then
        v_error := 'BMR number duplicate key within owner scope';
      elsif coalesce(v_rec.payload ->> 'customer_ref', '') <> ''
            and not exists (
              select 1 from public.import_records cr
              where cr.batch_id = v_rec.batch_id
                and cr.import_ref = v_rec.payload ->> 'customer_ref'
                and cr.entity_type = 'CUSTOMER') then
        v_error := 'customer_ref does not resolve to a staged CUSTOMER record';
      elsif coalesce(v_rec.payload ->> 'project_ref', '') <> ''
            and not exists (
              select 1 from public.import_records pr
              where pr.batch_id = v_rec.batch_id
                and pr.import_ref = v_rec.payload ->> 'project_ref'
                and pr.entity_type = 'PROJECT') then
        v_error := 'project_ref does not resolve to a staged PROJECT record';
      end if;

    elsif v_rec.entity_type = 'CUSTOMER' then
      if btrim(coalesce(v_rec.payload ->> 'full_name', '')) = '' then
        v_error := 'customer full_name is missing';
      elsif exists (
        select 1 from public.customers c
        where c.deleted_at is null
          and lower(btrim(c.full_name)) = lower(btrim(v_rec.payload ->> 'full_name'))
          and coalesce(lower(btrim(c.father_name)), '') = coalesce(lower(btrim(v_rec.payload ->> 'father_name')), '')
          and coalesce(btrim(c.phone), '') = coalesce(btrim(v_rec.payload ->> 'phone'), '')) then
        v_error := 'customer identity conflict: the same name/father/phone already exists (confirm it is the same person)';
      end if;

    elsif v_rec.entity_type = 'BOOKING' then
      if coalesce(v_rec.payload ->> 'booking_date_iso', '') = '' then
        v_error := 'booking date missing/unparseable';
      elsif coalesce((v_rec.payload ->> 'booking_amount')::numeric, 0) <= 0 then
        v_error := 'booking amount must be positive';
      elsif coalesce(v_rec.payload ->> 'bmr_ref', '') = ''
            and coalesce(v_rec.payload ->> 'bmr_id', '') = '' then
        v_error := 'booking has neither bmr_ref nor bmr_id';
      elsif coalesce(v_rec.payload ->> 'property_ref', '') = ''
            and coalesce(v_rec.payload ->> 'property_id', '') = '' then
        v_error := 'booking has neither property_ref nor property_id';
      elsif coalesce(v_rec.payload ->> 'bmr_ref', '') <> ''
            and not exists (
              select 1 from public.import_records br
              where br.batch_id = v_rec.batch_id
                and br.import_ref = v_rec.payload ->> 'bmr_ref'
                and br.entity_type = 'BMR_HEADER') then
        v_error := 'bmr_ref does not resolve to a staged BMR_HEADER record';
      elsif coalesce(v_rec.payload ->> 'property_ref', '') <> ''
            and not exists (
              select 1 from public.import_records pr
              where pr.batch_id = v_rec.batch_id
                and pr.import_ref = v_rec.payload ->> 'property_ref'
                and pr.entity_type = 'PROPERTY') then
        v_error := 'property_ref does not resolve to a staged PROPERTY record';
      end if;
    end if;

    update public.import_records
       set status = case when v_error is null then 'VALIDATED' else 'ERROR' end,
           error = v_error
     where id = v_rec.id;

    if v_error is not null then
      v_errors := v_errors + 1;
      v_error_map := v_error_map || jsonb_build_object(v_rec.import_ref, v_error);
    end if;
  end loop;

  if v_count = 0 then
    v_errors := v_errors + 1;
    v_error_map := v_error_map || jsonb_build_object('(batch)', 'no staged records');
  elsif not exists (
    select 1 from public.import_records
     where batch_id = p_batch_id and entity_type <> 'SCHEDULE_ROW') then
    v_errors := v_errors + 1;
    v_error_map := v_error_map || jsonb_build_object('(batch)', 'no business records (only schedule rows)');
  end if;

  update public.import_runs set
    status = case when v_errors = 0 then 'PASSED' else 'FAILED' end,
    summary = jsonb_build_object('hash', v_hash, 'blocking_errors', coalesce(v_error_map, '{}'::jsonb),
                                 'record_count', v_count),
    errors = coalesce((select jsonb_agg(jsonb_build_object('import_ref', key, 'error', value))
                         from jsonb_each(coalesce(v_error_map, '{}'::jsonb))), '[]'::jsonb),
    finished_at = now()
  where id = v_run_id;

  update public.import_batches set
    status = case when v_errors = 0 then 'DRY_RUN_OK' else 'DRAFT' end
  where batch_id = p_batch_id;

  perform public.write_audit(
    v_actor, 'IMPORT_DRY_RUN', 'import_batches', v_batch.id,
    format('dry run %s: %s blocking errors', p_batch_id, v_errors),
    null,
    jsonb_build_object('hash', v_hash, 'blocking_errors', coalesce(v_error_map, '{}'::jsonb))
  );

  return jsonb_build_object(
    'hash', v_hash,
    'blocking_errors', coalesce(v_error_map, '{}'::jsonb),
    'record_count', v_count
  );
end $function$;

revoke all on function public.create_import_batch(text, text, text, int, jsonb, uuid) from public, anon;
grant execute on function public.create_import_batch(text, text, text, int, jsonb, uuid) to authenticated;
revoke all on function public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid) from public, anon;
grant execute on function public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid) to authenticated;
revoke all on function public.stage_import_batch(text, jsonb, uuid) from public, anon;
grant execute on function public.stage_import_batch(text, jsonb, uuid) to authenticated;
revoke all on function public.preview_import_batch(text, uuid) from public, anon;
grant execute on function public.preview_import_batch(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: final/rollback/00085_rollback.sql (export staged provenance first —
-- dropping the tables loses it).
-- ---------------------------------------------------------------------------
