-- ============================================================================
-- 00087: identity-safe customer reuse, customer-only holds, and multi-plot
--        booking amount distribution.
--
-- Corrects four defects found while re-running the G2 dry run:
--
--   1. 00086's apply_import_batch_customers_only() referenced an
--      import_records.eligibility column that does not exist, so the RPC
--      failed at runtime. Eligibility is now derived from the record flags.
--   2. Customer reuse matched on phone alone. A phone collision with a
--      different person could silently attach a BMR to the wrong customer.
--      classify_import_customer() now evaluates phone + identity, detects
--      conflicts/multiple candidates, and holds ambiguous records.
--   3. A BOOKING with property_refs linked the full account-level booking
--      amount to every plot, multiplying the contractual term (BMR 115:
--      30,000 became 60,000 across two plots). The total is now distributed
--      across the plots and the sum is preserved exactly.
--   4. Rollback soft-deleted every customer referenced by the batch,
--      including customers that already existed and were reused. A new
--      import_records.entity_origin column (CREATED/REUSED) makes rollback
--      delete only rows the import actually created. Multi-plot bookings
--      are also rolled back across every link, not just the first.
--
-- This migration does not approve, apply, or mutate import-batch-20261028.
-- It only replaces functions and adds one nullable provenance column.
-- ============================================================================

-- ===========================================================================
-- A. Schema: an explicit run mode for the customer-only path, and provenance
--    for every business entity created by an apply.
-- ===========================================================================

alter table public.import_runs
  drop constraint if exists import_runs_mode_check;
alter table public.import_runs
  add constraint import_runs_mode_check
  check (mode in ('DRY_RUN', 'APPLY', 'APPLY_CUSTOMERS_ONLY', 'ROLLBACK'));

alter table public.import_records
  add column if not exists entity_origin text;

alter table public.import_records
  drop constraint if exists import_records_entity_origin_check;
alter table public.import_records
  add constraint import_records_entity_origin_check
  check (entity_origin is null or entity_origin in ('CREATED', 'REUSED'));

comment on column public.import_records.entity_origin is
  'For applied business records: CREATED when this batch inserted the entity, REUSED when it attached to a pre-existing entity (customers only). Rollback soft-deletes CREATED customers and never REUSED customers.';

-- ===========================================================================
-- B. Identity normalization helpers.
-- ===========================================================================

-- Trim, collapse internal whitespace, and lower-case for comparison only.
-- The staged payload itself is never rewritten.
create or replace function public.import_normalize_identity_text(p_value text)
 returns text
 language sql
 immutable
 parallel safe
as $function$
  select nullif(
    lower(regexp_replace(btrim(coalesce(p_value, '')), '\s+', ' ', 'g')),
    ''
  );
$function$;

revoke all on function public.import_normalize_identity_text(text)
  from public, anon, authenticated;

-- Normalize a printed phone number to digits. Bangladesh numbers printed with
-- the 880 country code become the local 0-prefixed form; formatting dashes and
-- spaces are ignored. Non-phone short numbers (legacy landlines) are preserved.
create or replace function public.import_normalize_phone(p_value text)
 returns text
 language sql
 immutable
 parallel safe
as $function$
  with digits as (
    select regexp_replace(coalesce(p_value, ''), '[^0-9]', '', 'g') as d
  )
  select case
    when digits.d = '' then null
    when length(digits.d) = 13 and left(digits.d, 3) = '880'
      then substring(digits.d from 4)
    when length(digits.d) = 14 and left(digits.d, 4) = '8800'
      then substring(digits.d from 5)
    else digits.d
  end
  from digits;
$function$;

revoke all on function public.import_normalize_phone(text)
  from public, anon, authenticated;

-- ===========================================================================
-- C. classify_import_customer — the single identity decision point.
--
--    Returns one of:
--      CREATE  no existing live customer in the owner/company scope matches;
--      REUSE   exactly one customer matches and the identity does not conflict;
--      HOLD    ambiguous or conflicting: multiple candidates, a phone match
--              whose name/father/address conflicts, an identity match carrying
--              a different phone, or a name-only candidate when phone is absent.
--
--    Phone matching alone is never enough to reuse when identity details
--    conflict. HOLD is a decision, not an arbitrary row pick: the caller must
--    defer the record for manual review.
-- ===========================================================================
create or replace function public.classify_import_customer(
  p_owner_id uuid,
  p_company_id uuid,
  p_payload jsonb
)
 returns jsonb
 language plpgsql
 stable
 security definer
 set search_path to 'public'
as $function$
declare
  v_name text := public.import_normalize_identity_text(p_payload ->> 'full_name');
  v_father text := public.import_normalize_identity_text(p_payload ->> 'father_name');
  v_address text := public.import_normalize_identity_text(p_payload ->> 'address');
  v_phone text := public.import_normalize_phone(p_payload ->> 'phone');
  v_alt_phone text := public.import_normalize_phone(p_payload ->> 'alternate_phone');
  v_phone_keys text[];
  v_phone_ids uuid[] := '{}';
  v_identity_ids uuid[] := '{}';
  v_ids uuid[] := '{}';
  v_count int;
  v_id uuid;
  v_candidate public.customers%rowtype;
  v_cand_name text;
  v_cand_father text;
  v_cand_address text;
  v_cand_phones text[];
  v_candidates jsonb;
begin
  if v_name is null then
    return jsonb_build_object(
      'action', 'HOLD',
      'customer_id', null,
      'reason', 'HOLD|customer full_name is missing; identity cannot be confirmed',
      'matched_by', null,
      'candidates', '[]'::jsonb
    );
  end if;

  v_phone_keys := array_remove(array[v_phone, v_alt_phone], null);

  -- Phone candidates: legacy customer columns plus the phone table.
  if cardinality(v_phone_keys) > 0 then
    select coalesce(array_agg(distinct c.id order by c.id), '{}'::uuid[])
      into v_phone_ids
      from public.customers c
     where c.deleted_at is null
       and c.owner_id = p_owner_id
       and c.company_id is not distinct from p_company_id
       and (
         public.import_normalize_phone(c.phone) = any(v_phone_keys)
         or public.import_normalize_phone(c.alternate_phone) = any(v_phone_keys)
         or exists (
           select 1
             from public.customer_phone_numbers pn
            where pn.customer_id = c.id
              and public.import_normalize_phone(pn.phone_number) = any(v_phone_keys)
         )
       );
  end if;

  -- Identity candidates require all three printed identity parts. Partial
  -- identity is never treated as a positive match.
  if v_father is not null and v_address is not null then
    select coalesce(array_agg(distinct c.id order by c.id), '{}'::uuid[])
      into v_identity_ids
      from public.customers c
     where c.deleted_at is null
       and c.owner_id = p_owner_id
       and c.company_id is not distinct from p_company_id
       and public.import_normalize_identity_text(c.full_name) = v_name
       and public.import_normalize_identity_text(c.father_name) = v_father
       and public.import_normalize_identity_text(c.address) = v_address;
  end if;

  select coalesce(array_agg(distinct x order by x), '{}'::uuid[])
    into v_ids
    from unnest(v_phone_ids || v_identity_ids) x;

  v_count := cardinality(v_ids);

  select coalesce(
           jsonb_agg(
             jsonb_build_object(
               'customer_id', c.id,
               'full_name', c.full_name,
               'father_name', c.father_name,
               'address', c.address,
               'phone', c.phone,
               'alternate_phone', c.alternate_phone,
               'matched_by_phone', c.id = any(v_phone_ids),
               'matched_by_identity', c.id = any(v_identity_ids)
             )
             order by c.id
           ),
           '[]'::jsonb
         )
    into v_candidates
    from public.customers c
   where c.id = any(v_ids);

  -- No candidate at all.
  if v_count = 0 then
    if cardinality(v_phone_keys) = 0 then
      select coalesce(
               jsonb_agg(
                 jsonb_build_object(
                   'customer_id', c.id,
                   'full_name', c.full_name,
                   'father_name', c.father_name,
                   'address', c.address,
                   'phone', c.phone,
                   'alternate_phone', c.alternate_phone,
                   'matched_by_phone', false,
                   'matched_by_identity', false
                 )
                 order by c.id
               ),
               '[]'::jsonb
             )
        into v_candidates
        from public.customers c
       where c.deleted_at is null
         and c.owner_id = p_owner_id
         and c.company_id is not distinct from p_company_id
         and public.import_normalize_identity_text(c.full_name) = v_name;

      if jsonb_array_length(v_candidates) > 0 then
        return jsonb_build_object(
          'action', 'HOLD',
          'customer_id', null,
          'reason', 'HOLD|no phone and only the name matches an existing customer; manual identity confirmation required',
          'matched_by', 'NAME_ONLY',
          'candidates', v_candidates
        );
      end if;
    end if;

    return jsonb_build_object(
      'action', 'CREATE',
      'customer_id', null,
      'reason', 'CREATE|no existing customer matches the identity',
      'matched_by', null,
      'candidates', '[]'::jsonb
    );
  end if;

  -- More than one candidate is never resolved automatically, even if one of
  -- them happens to match more fields.
  if v_count > 1 then
    return jsonb_build_object(
      'action', 'HOLD',
      'customer_id', null,
      'reason', format('HOLD|multiple matching customers (%s); manual review required', v_count),
      'matched_by', 'MULTIPLE',
      'candidates', v_candidates
    );
  end if;

  v_id := v_ids[1];
  select * into v_candidate from public.customers where id = v_id;

  v_cand_name := public.import_normalize_identity_text(v_candidate.full_name);
  v_cand_father := public.import_normalize_identity_text(v_candidate.father_name);
  v_cand_address := public.import_normalize_identity_text(v_candidate.address);

  select coalesce(array_agg(distinct p), '{}'::text[])
    into v_cand_phones
    from (
      select public.import_normalize_phone(v_candidate.phone) as p
      union all
      select public.import_normalize_phone(v_candidate.alternate_phone)
      union all
      select public.import_normalize_phone(pn.phone_number)
        from public.customer_phone_numbers pn
       where pn.customer_id = v_id
    ) s
   where p is not null;

  -- Identity-only match: the existing customer carries a different phone.
  if not (v_id = any(v_phone_ids))
     and cardinality(v_phone_keys) > 0
     and not (v_phone_keys && v_cand_phones) then
    return jsonb_build_object(
      'action', 'HOLD',
      'customer_id', null,
      'reason', 'HOLD|same identity but the existing customer carries a different phone; manual review required',
      'matched_by', 'IDENTITY',
      'candidates', v_candidates
    );
  end if;

  -- Phone-matched customer: the identity details must not contradict it.
  if v_id = any(v_phone_ids) then
    if v_cand_name is distinct from v_name then
      return jsonb_build_object(
        'action', 'HOLD',
        'customer_id', null,
        'reason', 'HOLD|phone number matches but full_name conflicts; manual review required',
        'matched_by', 'PHONE',
        'candidates', v_candidates
      );
    end if;
    if v_father is not null and v_cand_father is not null
       and v_cand_father <> v_father then
      return jsonb_build_object(
        'action', 'HOLD',
        'customer_id', null,
        'reason', 'HOLD|phone number matches but father_name conflicts; manual review required',
        'matched_by', 'PHONE',
        'candidates', v_candidates
      );
    end if;
    if v_address is not null and v_cand_address is not null
       and v_cand_address <> v_address then
      return jsonb_build_object(
        'action', 'HOLD',
        'customer_id', null,
        'reason', 'HOLD|phone number matches but address conflicts; manual review required',
        'matched_by', 'PHONE',
        'candidates', v_candidates
      );
    end if;

    return jsonb_build_object(
      'action', 'REUSE',
      'customer_id', v_id,
      'reason', 'REUSE|phone and identity match an existing customer',
      'matched_by', 'PHONE',
      'candidates', v_candidates
    );
  end if;

  return jsonb_build_object(
    'action', 'REUSE',
    'customer_id', v_id,
    'reason', 'REUSE|identity matches an existing customer and the phone is compatible',
    'matched_by', 'IDENTITY',
    'candidates', v_candidates
  );
end;
$function$;

revoke all on function public.classify_import_customer(uuid, uuid, jsonb)
  from public, anon, authenticated;

-- ===========================================================================
-- D. preview_import_batch — unchanged dry run except that customer validation
--    now asks the identity classifier. Exact reuse is not an error; a HOLD is
--    a blocking error with the reason.
-- ===========================================================================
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
  v_class jsonb;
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
      else
        v_class := public.classify_import_customer(
          v_rec.owner_id, v_rec.company_id, v_rec.payload
        );
        if v_class ->> 'action' = 'HOLD' then
          v_error := 'customer identity requires manual review: ' || (v_class ->> 'reason');
        end if;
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
            and coalesce(v_rec.payload ->> 'property_id', '') = ''
            and (
              not (v_rec.payload ? 'property_refs')
              or jsonb_typeof(v_rec.payload -> 'property_refs') <> 'array'
              or jsonb_array_length(v_rec.payload -> 'property_refs') = 0
            ) then
        v_error := 'booking has neither property_ref, property_id, nor property_refs';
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
      elsif v_rec.payload ? 'property_refs'
            and jsonb_typeof(v_rec.payload -> 'property_refs') = 'array'
            and exists (
              select 1
                from jsonb_array_elements_text(v_rec.payload -> 'property_refs') x(ref)
               where not exists (
                 select 1 from public.import_records pr
                  where pr.batch_id = v_rec.batch_id
                    and pr.import_ref = x.ref
                    and pr.entity_type = 'PROPERTY')) then
        v_error := 'property_refs contains a ref that does not resolve to a staged PROPERTY record';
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

-- ===========================================================================
-- E. apply_import_batch — full apply, now identity-safe and multi-plot safe.
-- ===========================================================================
create or replace function public.apply_import_batch(p_batch_id text, p_actor_id uuid default null)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_run_id uuid;
  v_hash text;
  v_customer uuid;
  v_project uuid;
  v_property uuid;
  v_bmr uuid;
  v_property_id uuid;
  v_bp_id uuid;
  v_price numeric(14, 2);
  v_booking_date date;
  v_booking_amount numeric(14, 2);
  v_count int := 0;
  v_origin text;
  v_class jsonb;
  v_prop_ref text;
  v_prop_refs jsonb;
  v_property_ids uuid[];
  v_link_count int;
  v_link_index int;
  v_link_amount numeric(14, 2);
  v_link_allocated numeric(14, 2);
  r record;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'apply_import_batch: batch % does not exist', p_batch_id;
  end if;

  -- GATE 1: state.
  if v_batch.status not in ('APPROVED', 'IMPORTED') then
    raise exception 'apply_import_batch: batch % is %; only an APPROVED batch can be applied', p_batch_id, v_batch.status;
  end if;

  -- GATE 2: the approval must still match the data. IMPORTED batches may
  -- re-enter (idempotent skips) only if nothing changed either.
  v_hash := public.import_batch_payload_hash(p_batch_id);
  if v_batch.approved_payload_hash is null or v_hash is distinct from v_batch.approved_payload_hash then
    raise exception 'apply_import_batch: stale approval — recomputed hash % does not match approved hash %; the payload changed after approval and must be re-approved', v_hash, coalesce(v_batch.approved_payload_hash, '(none)')
      using errcode = '22000';
  end if;

  -- Concurrency: one apply/rollback per batch at a time (released at commit).
  perform pg_advisory_xact_lock(hashtext('import-batch:' || p_batch_id));

  insert into public.import_runs
    (batch_id, mode, status, actor_id, owner_id, company_id)
  values
    (p_batch_id, 'APPLY', 'RUNNING', v_actor, v_batch.owner_id, v_batch.company_id)
  returning id into v_run_id;

  if v_batch.status = 'APPROVED' then
    update public.import_batches set status = 'IMPORTING', updated_at = now()
     where batch_id = p_batch_id;
  end if;

  -- ---- the apply itself; ANY failure aborts the whole transaction --------
  for r in
    select * from public.import_records
     where batch_id = p_batch_id
       and status = 'APPROVED'      -- only approved records are eligible
       and entity_type in ('CUSTOMER','PROJECT','PROPERTY','BMR_HEADER','BOOKING')
     order by
       case entity_type when 'CUSTOMER' then 1 when 'PROJECT' then 2
                        when 'PROPERTY' then 3 when 'BMR_HEADER' then 4
                        when 'BOOKING' then 5 end,
       import_ref
  loop
    if r.created_entity_id is not null then
      continue;  -- idempotent skip (already created by a previous run)
    end if;

    v_origin := null;

    case r.entity_type
      when 'CUSTOMER' then
        v_class := public.classify_import_customer(
          r.owner_id, r.company_id, r.payload
        );
        if v_class ->> 'action' = 'HOLD' then
          raise exception 'apply_import_batch: customer % requires manual review: %',
            r.import_ref, v_class ->> 'reason';
        end if;

        if v_class ->> 'action' = 'REUSE' then
          v_customer := (v_class ->> 'customer_id')::uuid;
          v_origin := 'REUSED';
        else
          insert into public.customers
            (full_name, father_name, address, phone, alternate_phone, owner_id, company_id)
          values
            (nullif(r.payload ->> 'full_name', ''),
             nullif(r.payload ->> 'father_name', ''),
             nullif(r.payload ->> 'address', ''),
             nullif(r.payload ->> 'phone', ''),
             nullif(r.payload ->> 'alternate_phone', ''),
             r.owner_id, r.company_id)
          returning id into v_customer;

          if nullif(btrim(coalesce(r.payload ->> 'phone', '')), '') is not null then
            insert into public.customer_phone_numbers
              (customer_id, phone_number, label, is_primary)
            values
              (v_customer, r.payload ->> 'phone', 'Primary', true);
          end if;
          if nullif(btrim(coalesce(r.payload ->> 'alternate_phone', '')), '') is not null then
            insert into public.customer_phone_numbers
              (customer_id, phone_number, label, is_primary)
            values
              (v_customer, r.payload ->> 'alternate_phone', 'Alternate', false);
          end if;
          v_origin := 'CREATED';
        end if;
        r.created_entity_id := v_customer;

      when 'PROJECT' then
        -- Name collision stops the batch for review; never silently reuse
        -- (decision a / blocking rule 1). Mirrors the preview comparison.
        if exists (
          select 1 from public.projects p
           where lower(btrim(p.name)) = lower(btrim(r.payload ->> 'name'))
             and p.deleted_at is null) then
          raise exception 'apply_import_batch: project name % already exists; resolve before apply', r.payload ->> 'name';
        end if;
        insert into public.projects (name, location, owner_id, company_id)
        values
          (nullif(r.payload ->> 'name', ''),
           nullif(r.payload ->> 'location', ''),
           r.owner_id, r.company_id)
        returning id into v_project;
        r.created_entity_id := v_project;
        v_origin := 'CREATED';

      when 'PROPERTY' then
        v_project := coalesce(
          nullif(r.payload ->> 'project_id', '')::uuid,
          public.resolve_import_entity(p_batch_id, r.payload ->> 'project_ref', 'PROJECT')
        );
        if v_project is null then
          raise exception 'apply_import_batch: property % has no resolvable project', r.import_ref;
        end if;
        if exists (
          select 1 from public.properties p
           where p.project_id = v_project
             and p.plot_number = btrim(r.payload ->> 'plot_number')
             and p.deleted_at is null) then
          raise exception 'apply_import_batch: plot % already exists in the target project', r.payload ->> 'plot_number';
        end if;

        v_price := nullif(btrim(coalesce(r.payload ->> 'price', '')), '')::numeric(14, 2);
        if v_price is not null and v_price < 0 then
          raise exception 'apply_import_batch: property % has a negative price', r.import_ref;
        end if;

        insert into public.properties
          (project_id, plot_number, size, size_unit, price, notes, owner_id, company_id)
        values
          (v_project,
           btrim(r.payload ->> 'plot_number'),
           nullif(btrim(coalesce(r.payload ->> 'size', '')), '')::numeric(14, 2),
           nullif(r.payload ->> 'size_unit', ''),
           v_price,                          -- NULL = not stated (00084), never 0
           nullif(r.payload ->> 'notes', ''),
           r.owner_id, r.company_id)
        returning id into v_property;
        r.created_entity_id := v_property;
        v_origin := 'CREATED';

      when 'BMR_HEADER' then
        v_customer := coalesce(
          nullif(r.payload ->> 'customer_id', '')::uuid,
          public.resolve_import_entity(p_batch_id, r.payload ->> 'customer_ref', 'CUSTOMER')
        );
        v_project := coalesce(
          nullif(r.payload ->> 'project_id', '')::uuid,
          public.resolve_import_entity(p_batch_id, r.payload ->> 'project_ref', 'PROJECT')
        );
        if v_customer is null or v_project is null then
          raise exception 'apply_import_batch: BMR header % has no resolvable customer/project', r.import_ref;
        end if;

        v_bmr := public.create_legacy_bmr_header(
          v_customer,
          v_project,
          r.payload ->> 'bmr_number',
          coalesce(
            nullif(btrim(coalesce(r.payload ->> 'bmr_date_iso', '')), '')::date,
            nullif(btrim(coalesce(r.payload ->> 'booking_date_iso', '')), '')::date
          ),
          v_actor
        );
        r.created_entity_id := v_bmr;
        v_origin := 'CREATED';

      when 'BOOKING' then
        v_bmr := coalesce(
          nullif(r.payload ->> 'bmr_id', '')::uuid,
          public.resolve_import_entity(p_batch_id, r.payload ->> 'bmr_ref', 'BMR_HEADER')
        );
        if v_bmr is null then
          raise exception 'apply_import_batch: booking % has no resolvable BMR', r.import_ref;
        end if;

        v_booking_date := nullif(btrim(coalesce(r.payload ->> 'booking_date_iso', '')), '')::date;
        v_booking_amount := nullif(btrim(coalesce(r.payload ->> 'booking_amount', '')), '')::numeric(14, 2);
        if v_booking_date is null or v_booking_amount is null or v_booking_amount <= 0 then
          raise exception 'apply_import_batch: booking % requires a date and a positive amount', r.import_ref;
        end if;

        v_prop_refs := r.payload -> 'property_refs';

        if v_prop_refs is not null
           and jsonb_typeof(v_prop_refs) = 'array'
           and jsonb_array_length(v_prop_refs) > 0 then
          -- One BOOKING record and one BMR account. The printed booking amount
          -- is an account-level total: split it across the linked plots so
          -- sum(bmr_properties.booking_money_amount) equals the source total.
          v_link_count := jsonb_array_length(v_prop_refs);
          v_link_allocated := 0;
          v_property_ids := '{}'::uuid[];

          for v_link_index in 0 .. v_link_count - 1 loop
            v_prop_ref := v_prop_refs ->> v_link_index;
            v_property_id := public.resolve_import_entity(
              p_batch_id, v_prop_ref, 'PROPERTY'
            );
            if v_property_id is null then
              raise exception 'apply_import_batch: booking % has no resolvable property %',
                r.import_ref, v_prop_ref;
            end if;
            if v_property_id = any(v_property_ids) then
              raise exception 'apply_import_batch: booking % repeats property_ref %',
                r.import_ref, v_prop_ref;
            end if;
            v_property_ids := array_append(v_property_ids, v_property_id);

            if v_link_index < v_link_count - 1 then
              v_link_amount := round(v_booking_amount / v_link_count, 2);
            else
              -- Last link receives the remainder so the total is exact to paisa.
              v_link_amount := v_booking_amount - v_link_allocated;
            end if;

            if v_link_amount <= 0 then
              raise exception 'apply_import_batch: booking % total % cannot be distributed across % plots as positive amounts',
                r.import_ref, v_booking_amount, v_link_count;
            end if;

            v_bp_id := public.link_plot_to_bmr(
              v_bmr, v_property_id, v_booking_date, v_link_amount, v_actor
            );
            v_link_allocated := v_link_allocated + v_link_amount;

            if r.created_entity_id is null then
              r.created_entity_id := v_bp_id;  -- first link anchors idempotency
            end if;
          end loop;
        else
          -- Fallback: single property_ref (legacy).
          v_property_id := coalesce(
            nullif(r.payload ->> 'property_id', '')::uuid,
            public.resolve_import_entity(p_batch_id, r.payload ->> 'property_ref', 'PROPERTY')
          );
          if v_property_id is null then
            raise exception 'apply_import_batch: booking % has no resolvable property', r.import_ref;
          end if;
          r.created_entity_id := public.link_plot_to_bmr(
            v_bmr, v_property_id, v_booking_date, v_booking_amount, v_actor
          );
        end if;
        v_origin := 'CREATED';

      else
        raise exception 'apply_import_batch: unexpected entity_type %', r.entity_type;
    end case;

    update public.import_records set
      created_entity_id = r.created_entity_id,
      entity_origin = v_origin,
      status = 'IMPORTED',
      error = null,
      updated_at = now()
    where id = r.id;
    v_count := v_count + 1;
  end loop;

  -- Safety: no approved business record may be left behind.
  if exists (
    select 1 from public.import_records
     where batch_id = p_batch_id
       and status = 'APPROVED'
       and entity_type <> 'SCHEDULE_ROW') then
    raise exception 'apply_import_batch: approved business records remain unapplied';
  end if;

  -- NOTE: SCHEDULE_ROW records are never applied — they stay APPROVED for
  -- review (staging plan §6 step 7).

  update public.import_batches set status = 'IMPORTED', updated_at = now()
   where batch_id = p_batch_id;

  update public.import_runs set
    status = 'PASSED',
    summary = jsonb_build_object(
      'hash', v_hash,
      'applied_this_run', v_count,
      'imported_total', (select count(*) from public.import_records
                          where batch_id = p_batch_id and status = 'IMPORTED')),
    finished_at = now()
  where id = v_run_id;

  perform public.write_audit(
    v_actor, 'IMPORT_APPLY', 'import_batches', v_batch.id,
    format('batch %s applied (hash %s)', p_batch_id, v_hash),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'payload_hash', v_hash,
                       'run_id', v_run_id, 'applied_this_run', v_count)
  );

  return v_batch.id;
end $function$;

-- ===========================================================================
-- F. apply_import_batch_customers_only — import CUSTOMER records without
--    requiring the whole batch (a blocked project, for example). Ambiguous
--    identities are DEFERRED for manual review, never guessed.
-- ===========================================================================
create or replace function public.apply_import_batch_customers_only(
  p_batch_id text,
  p_actor_id uuid default null
)
returns int
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_run_id uuid;
  v_count int := 0;
  v_created int := 0;
  v_reused int := 0;
  v_held int := 0;
  v_customer uuid;
  v_full_name text;
  v_father_name text;
  v_address text;
  v_phone text;
  v_alternate_phone text;
  v_class jsonb;
  v_origin text;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'apply_import_batch_customers_only: batch % does not exist', p_batch_id;
  end if;

  -- Customers can be applied after validation even when the full batch is not
  -- approvable (a blocked project must not block safe customers). Records are
  -- still only taken from VALIDATED/APPROVED status; STAGED is never applied.
  if v_batch.status not in ('DRAFT', 'DRY_RUN_OK', 'APPROVED', 'IMPORTING', 'IMPORTED') then
    raise exception 'apply_import_batch_customers_only: batch % is %; must be DRAFT or later', p_batch_id, v_batch.status;
  end if;

  perform pg_advisory_xact_lock(hashtext('import-batch:' || p_batch_id));

  insert into public.import_runs
    (batch_id, mode, status, actor_id, owner_id, company_id)
  values
    (p_batch_id, 'APPLY_CUSTOMERS_ONLY', 'RUNNING', v_actor, v_batch.owner_id, v_batch.company_id)
  returning id into v_run_id;

  for r in
    select * from public.import_records
     where batch_id = p_batch_id
       and status in ('VALIDATED', 'APPROVED')
       and entity_type = 'CUSTOMER'
       and not exists (
         select 1 from unnest(flags) f
          where f like 'HELD%' or f like 'BLOCKED%'
       )
     order by import_ref
  loop
    if r.created_entity_id is not null then
      continue;  -- idempotent skip
    end if;

    v_full_name := nullif(btrim(coalesce(r.payload ->> 'full_name', '')), '');
    v_father_name := nullif(btrim(coalesce(r.payload ->> 'father_name', '')), '');
    v_address := nullif(btrim(coalesce(r.payload ->> 'address', '')), '');
    v_phone := nullif(btrim(coalesce(r.payload ->> 'phone', '')), '');
    v_alternate_phone := nullif(btrim(coalesce(r.payload ->> 'alternate_phone', '')), '');

    v_class := public.classify_import_customer(
      r.owner_id, r.company_id, r.payload
    );

    if v_class ->> 'action' = 'HOLD' then
      update public.import_records set
        status = 'DEFERRED',
        created_entity_id = null,
        entity_origin = null,
        error = v_class ->> 'reason',
        updated_at = now()
      where id = r.id;
      v_held := v_held + 1;
      continue;
    end if;

    if v_class ->> 'action' = 'REUSE' then
      v_customer := (v_class ->> 'customer_id')::uuid;
      v_origin := 'REUSED';
      v_reused := v_reused + 1;
    else
      insert into public.customers
        (full_name, father_name, address, phone, alternate_phone, owner_id, company_id)
      values
        (v_full_name, v_father_name, v_address, v_phone, v_alternate_phone, r.owner_id, r.company_id)
      returning id into v_customer;

      if v_phone is not null then
        insert into public.customer_phone_numbers
          (customer_id, phone_number, label, is_primary)
        values
          (v_customer, v_phone, 'Primary', true);
      end if;
      if v_alternate_phone is not null then
        insert into public.customer_phone_numbers
          (customer_id, phone_number, label, is_primary)
        values
          (v_customer, v_alternate_phone, 'Alternate', false);
      end if;

      v_origin := 'CREATED';
      v_created := v_created + 1;
    end if;

    update public.import_records set
      created_entity_id = v_customer,
      entity_origin = v_origin,
      status = 'IMPORTED',
      error = null,
      updated_at = now()
    where id = r.id;
    v_count := v_count + 1;
  end loop;

  update public.import_runs set
    status = 'PASSED',
    summary = jsonb_build_object(
      'applied_this_run', v_count,
      'created_this_run', v_created,
      'reused_this_run', v_reused,
      'held_this_run', v_held,
      'imported_total', (select count(*) from public.import_records
                          where batch_id = p_batch_id and status = 'IMPORTED')),
    finished_at = now()
  where id = v_run_id;

  perform public.write_audit(
    v_actor, 'IMPORT_APPLY_CUSTOMERS_ONLY', 'import_batches', v_batch.id,
    format('batch %s customers-only apply (%s processed, %s created, %s reused, %s held)',
           p_batch_id, v_count, v_created, v_reused, v_held),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'run_id', v_run_id,
                       'applied_this_run', v_count, 'created_this_run', v_created,
                       'reused_this_run', v_reused, 'held_this_run', v_held)
  );

  return v_count;
end $function$;

-- ===========================================================================
-- G. rollback_import_batch — refuse-safe soft rollback. Only CREATED
--    customers are soft-deleted; REUSED customers survive. Multi-plot links
--    of batch-created BMRs are all cancelled.
-- ===========================================================================
create or replace function public.rollback_import_batch(p_batch_id text, p_actor_id uuid default null)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_run_id uuid;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'rollback_import_batch: batch % does not exist', p_batch_id;
  end if;
  if v_batch.status <> 'IMPORTED' then
    raise exception 'rollback_import_batch: batch % is %; only an IMPORTED batch can be rolled back', p_batch_id, v_batch.status;
  end if;

  perform pg_advisory_xact_lock(hashtext('import-batch:' || p_batch_id));

  -- ---- downstream activity: refuse, never force -------------------------
  if exists (
    select 1 from public.payments p
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = p.bmr_id)
  or exists (
    select 1 from public.payment_allocations pa
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = pa.bmr_id)
  or exists (
    select 1 from public.installments i
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = i.bmr_id)
  or exists (
    select 1 from public.development_charges dc
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = dc.bmr_id)
  or exists (
    select 1 from public.registration_charges rc
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = rc.bmr_id)
  or exists (
    select 1 from public.land_registrations lr
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = lr.bmr_id)
  or exists (
    select 1 from public.bmr_documents bd
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = bd.bmr_id)
  or exists (
    select 1 from public.refunds rf
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = rf.bmr_id)
  or exists (
    select 1 from public.financial_adjustments fa
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = fa.bmr_id)
  -- a second ownership period means the account was already worked on
  or exists (
    select 1 from public.ownership_history h
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = h.bmr_id
    group by h.bmr_id
    having count(*) > 1)
  -- links/allocations against any plot of a batch-created BMR
  or exists (
    select 1 from public.development_charges dc
    join public.bmr_properties bp on bp.id = dc.bmr_property_id
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = bp.bmr_id)
  or exists (
    select 1 from public.land_registration_plots lp
    join public.bmr_properties bp on bp.id = lp.bmr_property_id
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = bp.bmr_id)
  or exists (
    select 1 from public.payment_allocations pa
    join public.bmr_properties bp on bp.id = pa.bmr_property_id
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BMR_HEADER'
     and ir.created_entity_id = bp.bmr_id)
  -- a batch-created plot linked outside this batch's BMRs. Multi-plot
  -- bookings create several links but only the first is stored in
  -- created_entity_id, so the link's bmr_id is the correct ownership test.
  or exists (
    select 1 from public.bmr_properties bp
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'PROPERTY'
     and ir.created_entity_id = bp.property_id
    where bp.bmr_id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BMR_HEADER'
         and created_entity_id is not null))
  -- a batch-created project used outside this batch
  or exists (
    select 1 from public.bmr_accounts b
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'PROJECT'
     and ir.created_entity_id = b.project_id
    where b.id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BMR_HEADER'
         and created_entity_id is not null))
  or exists (
    select 1 from public.properties p
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'PROJECT'
     and ir.created_entity_id = p.project_id
    where p.id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'PROPERTY'
         and created_entity_id is not null))
  -- a batch-created customer used outside this batch. Reused customers are
  -- excluded: this batch did not create them and must not delete them.
  or exists (
    select 1 from public.bmr_accounts b
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = b.customer_id
     and coalesce(ir.entity_origin, 'CREATED') = 'CREATED'
    where b.id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BMR_HEADER'
         and created_entity_id is not null))
  or exists (
    select 1 from public.nominees n
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = n.customer_id
     and coalesce(ir.entity_origin, 'CREATED') = 'CREATED')
  or exists (
    select 1 from public.customer_documents cd
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = cd.customer_id
     and coalesce(ir.entity_origin, 'CREATED') = 'CREATED')
  or exists (
    select 1 from public.ownership_history h
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = h.owner_customer_id
     and coalesce(ir.entity_origin, 'CREATED') = 'CREATED'
    where h.bmr_id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BMR_HEADER'
         and created_entity_id is not null))
  then
    raise exception 'rollback_import_batch: created rows of batch % have downstream activity; corrections go through normal workflows', p_batch_id;
  end if;

  insert into public.import_runs
    (batch_id, mode, status, actor_id, owner_id, company_id)
  values
    (p_batch_id, 'ROLLBACK', 'RUNNING', v_actor, v_batch.owner_id, v_batch.company_id)
  returning id into v_run_id;

  -- Reverse dependency order: BOOKING -> BMR_HEADER -> PROPERTY -> PROJECT ->
  -- CUSTOMER. Soft state changes only.
  for r in
    select * from public.import_records
     where batch_id = p_batch_id and created_entity_id is not null
       and entity_type in ('BOOKING','BMR_HEADER','PROPERTY','PROJECT','CUSTOMER')
     order by
       case entity_type when 'BOOKING' then 1 when 'BMR_HEADER' then 2
                        when 'PROPERTY' then 3 when 'PROJECT' then 4
                        when 'CUSTOMER' then 5 end,
       import_ref desc
  loop
    case r.entity_type
      when 'BOOKING' then
        -- Cancel every link of the batch-created BMR(s), not just the first.
        update public.bmr_properties bp
           set status = 'CANCELLED', updated_at = now()
         where bp.id = r.created_entity_id
            or bp.bmr_id in (
              select ir.created_entity_id
                from public.import_records ir
               where ir.batch_id = p_batch_id
                 and ir.entity_type = 'BMR_HEADER'
                 and ir.created_entity_id is not null);
      when 'BMR_HEADER' then
        update public.bmr_accounts
           set status = 'CANCELLED',
               cancelled_at = now(),
               cancelled_by = v_actor,
               updated_at = now()
         where id = r.created_entity_id;
      when 'PROPERTY' then
        update public.properties
           set deleted_at = now(), deleted_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
      when 'PROJECT' then
        update public.projects
           set deleted_at = now(), deleted_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
      when 'CUSTOMER' then
        if coalesce(r.entity_origin, 'CREATED') = 'CREATED' then
          update public.customers
             set deleted_at = now(), deleted_by = v_actor, updated_at = now()
           where id = r.created_entity_id;
        end if;
    end case;
  end loop;

  -- Phone rows created by apply belong to created customers. Reused customers
  -- keep every phone row they already had; apply never adds rows for them.
  delete from public.customer_phone_numbers
   where customer_id in (
     select created_entity_id from public.import_records
      where batch_id = p_batch_id and entity_type = 'CUSTOMER'
        and created_entity_id is not null
        and coalesce(entity_origin, 'CREATED') = 'CREATED');

  -- Workflow status: applied records become REJECTED (created_entity_id and
  -- provenance kept for audit); never-applied schedule rows become SKIPPED.
  update public.import_records set
    status = 'REJECTED',
    error = 'rolled back by rollback_import_batch',
    updated_at = now()
  where batch_id = p_batch_id and status = 'IMPORTED';
  update public.import_records set
    status = 'SKIPPED',
    error = 'batch rolled back before apply',
    updated_at = now()
  where batch_id = p_batch_id and entity_type = 'SCHEDULE_ROW'
    and status in ('APPROVED', 'VALIDATED');

  update public.import_batches set status = 'ROLLED_BACK', updated_at = now()
   where batch_id = p_batch_id;

  update public.import_runs set
    status = 'PASSED',
    summary = jsonb_build_object(
      'rolled_back', (select count(*) from public.import_records
                       where batch_id = p_batch_id and status = 'REJECTED'),
      'schedule_rows_skipped', (select count(*) from public.import_records
                                 where batch_id = p_batch_id and status = 'SKIPPED')),
    finished_at = now()
  where id = v_run_id;

  perform public.write_audit(
    v_actor, 'IMPORT_ROLLBACK', 'import_batches', v_batch.id,
    format('batch %s rolled back', p_batch_id),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'run_id', v_run_id)
  );
end $function$;

-- ===========================================================================
-- H. Privileges (uniform convention). Internal helpers are not executable by
--    application roles; the reviewed RPCs remain ADMIN-gated via require_admin.
-- ===========================================================================
revoke all on function public.apply_import_batch(text, uuid) from public, anon;
grant execute on function public.apply_import_batch(text, uuid) to authenticated;
revoke all on function public.apply_import_batch_customers_only(text, uuid) from public, anon;
grant execute on function public.apply_import_batch_customers_only(text, uuid) to authenticated;
revoke all on function public.rollback_import_batch(text, uuid) from public, anon;
grant execute on function public.rollback_import_batch(text, uuid) to authenticated;
revoke all on function public.preview_import_batch(text, uuid) from public, anon;
grant execute on function public.preview_import_batch(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: drop the three helpers and the entity_origin column; restore the
-- 00086 run-mode constraint. Replacing the RPC bodies back to 00086 is
-- intentionally out of scope: doing so would reintroduce the defects fixed
-- here. No business row is touched by this migration.
-- ---------------------------------------------------------------------------
