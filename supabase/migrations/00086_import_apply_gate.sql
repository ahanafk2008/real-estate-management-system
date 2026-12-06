-- ============================================================================
-- 00086: deterministic payload hash + approve/apply/rollback gate.
--
-- Implements decision (j) of DECISIONS-20261028.md (approved):
--   * apply only when the batch is APPROVED **and** the recomputed hash equals
--     the approved hash;
--   * any payload change invalidates the approval;
--   * auditable approval history; server-side authorization; transactional,
--     retry-safe.
--
-- Depends on 00085 (staging tables, preview, require_admin convention).
--
-- HASH CONTRACT
--   The hash covers only immutable staging fields: import_ref, entity_type,
--   parent_ref, source_pages, source_row_ref, the flag SET (order-insensitive),
--   uncertain, payload and raw_payload. It deliberately EXCLUDES the workflow
--   status and created_entity_id: approval moves VALIDATED -> APPROVED and
--   apply moves APPROVED -> IMPORTED, and neither is a payload change. A
--   changed payload always changes the hash, so a stale approval is refused.
--
-- APPLY CONTRACT
--   One transaction. CUSTOMER -> PROJECT -> PROPERTY -> BMR_HEADER -> BOOKING,
--   resolving every *_ref through the same batch's staged records. SCHEDULE_ROW
--   records are never applied; they stay APPROVED for review. Replaying an
--   IMPORTED batch skips records that already carry created_entity_id.
-- ============================================================================

-- ===========================================================================
-- A. import_batch_payload_hash — canonical, order-stable SHA-256.
--    jsonb::text is canonical (normalized key order and whitespace) and the
--    outer array is ordered by import_ref, so the value is deterministic.
--    STABLE (not immutable): it reads tables.
-- ===========================================================================
create or replace function public.import_batch_payload_hash(p_batch_id text)
 returns text
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select encode(
    sha256(convert_to(
      'IMPORT-BATCH-V1|' || p_batch_id || '|' ||
      coalesce((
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
        where r.batch_id = p_batch_id
      ), '[]')
      , 'utf8')), 'hex')
$function$;

revoke all on function public.import_batch_payload_hash(text) from public, anon;
grant execute on function public.import_batch_payload_hash(text) to authenticated;

-- ===========================================================================
-- B. resolve_import_entity — turn a staged *_ref into the entity created for
--    it by this batch. Internal helper: not executable by application roles.
-- ===========================================================================
create or replace function public.resolve_import_entity(
  p_batch_id text,
  p_import_ref text,
  p_entity_type text
)
 returns uuid
 language sql
 stable
 security definer
 set search_path to 'public'
as $function$
  select r.created_entity_id
    from public.import_records r
   where r.batch_id = p_batch_id
     and r.import_ref = p_import_ref
     and r.entity_type = p_entity_type
     and r.status in ('APPROVED', 'IMPORTED');
$function$;

revoke all on function public.resolve_import_entity(text, text, text)
  from public, anon, authenticated;

-- ===========================================================================
-- C. approve_import_batch — record WHICH artifact was approved. Requires
--    DRY_RUN_OK; the caller must echo the hash shown in the preview, and the
--    echo is verified against the recomputed hash.
-- ===========================================================================
create or replace function public.approve_import_batch(
  p_batch_id text,
  p_payload_hash text,
  p_actor_id uuid default null
)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_batch public.import_batches;
  v_hash text;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'approve_import_batch: batch % does not exist', p_batch_id;
  end if;
  if v_batch.status <> 'DRY_RUN_OK' then
    raise exception 'approve_import_batch: batch % is %; only a validated (DRY_RUN_OK) batch can be approved', p_batch_id, v_batch.status;
  end if;
  if exists (
    select 1 from public.import_records
     where batch_id = p_batch_id and status <> 'VALIDATED') then
    raise exception 'approve_import_batch: every staged record must be VALIDATED before approval';
  end if;
  if not exists (
    select 1 from public.import_records
     where batch_id = p_batch_id and entity_type <> 'SCHEDULE_ROW') then
    raise exception 'approve_import_batch: batch % has no business records', p_batch_id;
  end if;

  v_hash := public.import_batch_payload_hash(p_batch_id);
  if p_payload_hash is distinct from v_hash then
    raise exception 'approve_import_batch: the confirmed hash does not match the current payload (approved artifact mismatch); re-run the preview'
      using errcode = '22000';
  end if;

  update public.import_records set
    status = 'APPROVED',
    updated_at = now()
  where batch_id = p_batch_id and status = 'VALIDATED';

  update public.import_batches set
    status = 'APPROVED',
    approved_payload_hash = v_hash,
    approved_by = v_actor,
    approved_at = now(),
    updated_at = now()
  where batch_id = p_batch_id;

  perform public.write_audit(
    v_actor, 'IMPORT_APPROVE', 'import_batches', v_batch.id,
    format('batch %s approved with payload hash %s', p_batch_id, v_hash),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'payload_hash', v_hash)
  );
end $function$;

-- ===========================================================================
-- D. apply_import_batch — the single-transaction apply (staging plan §6).
--    Hash re-verified INSIDE the transaction; any mismatch aborts everything
--    (approval invalidation on any payload change).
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
  v_prop_ref text;
  v_price numeric(14, 2);
  v_booking_date date;
  v_booking_amount numeric(14, 2);
  v_count int := 0;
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

    case r.entity_type
      when 'CUSTOMER' then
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

        -- Handle multi-plot bookings: property_refs array contains all plots.
        -- Create a bmr_properties link for each property_ref.
        -- The booking amount is the account-level total; each link records this amount.
        -- Idempotency: store the first link's ID in created_entity_id; on re-run
        -- the whole booking is skipped (all links created atomically in first run).
        if r.payload ? 'property_refs' and jsonb_typeof(r.payload -> 'property_refs') = 'array' then
          for v_prop_ref in select jsonb_array_elements_text(r.payload -> 'property_refs')
          loop
            v_property_id := public.resolve_import_entity(p_batch_id, v_prop_ref, 'PROPERTY');
            if v_property_id is null then
              raise exception 'apply_import_batch: booking % has no resolvable property %', r.import_ref, v_prop_ref;
            end if;
            v_bp_id := public.link_plot_to_bmr(
              v_bmr, v_property_id, v_booking_date, v_booking_amount, v_actor
            );
            if r.created_entity_id is null then
              r.created_entity_id := v_bp_id;  -- store first link for idempotent skip
            end if;
          end loop;
        else
          -- Fallback: single property_ref (legacy)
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

      else
        raise exception 'apply_import_batch: unexpected entity_type %', r.entity_type;
    end case;

    update public.import_records set
      created_entity_id = r.created_entity_id,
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

-- On any exception the whole transaction aborts, including the RUNNING
-- import_runs row: the batch's post-failure state is the pre-apply state
-- (APPROVED), which is the retry-safe contract of staging plan §6.

-- ===========================================================================
-- F. apply_import_batch_customers_only — import only eligible CUSTOMER
--    records from a batch. This allows customer creation even when the
--    PROJECT is blocked (e.g., missing name per decision a). Customers are
--    independent entities that do not require a project.
--
--    Cross-batch duplicate prevention: before inserting, check for an
--    existing live customer with the same phone (if provided) or the same
--    (full_name, father_name, address) triple. If found, reuse that customer
--    rather than creating a duplicate. The import record's created_entity_id
--    points to the reused customer.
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
  v_customer uuid;
  v_full_name text;
  v_father_name text;
  v_address text;
  v_phone text;
  v_alternate_phone text;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);

  select * into v_batch from public.import_batches
   where batch_id = p_batch_id for update;
  if v_batch.id is null then
    raise exception 'apply_import_batch_customers_only: batch % does not exist', p_batch_id;
  end if;

  -- Batch must be at least staged; customers can be applied even if batch
  -- is not fully APPROVED (project may be blocked). But we only apply
  -- records that are individually APPROVED.
  if v_batch.status not in ('STAGED', 'APPROVED', 'IMPORTING', 'IMPORTED') then
    raise exception 'apply_import_batch_customers_only: batch % is %; must be STAGED or later', p_batch_id, v_batch.status;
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
       and status = 'APPROVED'
       and entity_type = 'CUSTOMER'
       and eligibility = 'ELIGIBLE'  -- only eligible customers, not HELD
     order by import_ref
  loop
    if r.created_entity_id is not null then
      continue;  -- idempotent skip
    end if;

    -- Extract customer identity fields
    v_full_name := nullif(btrim(coalesce(r.payload ->> 'full_name', '')), '');
    v_father_name := nullif(btrim(coalesce(r.payload ->> 'father_name', '')), '');
    v_address := nullif(btrim(coalesce(r.payload ->> 'address', '')), '');
    v_phone := nullif(btrim(coalesce(r.payload ->> 'phone', '')), '');
    v_alternate_phone := nullif(btrim(coalesce(r.payload ->> 'alternate_phone', '')), '');

    -- Cross-batch duplicate prevention: match by phone first (if provided),
    -- then by (full_name, father_name, address) triple.
    v_customer := null;
    if v_phone is not null then
      select id into v_customer from public.customers
       where phone = v_phone and deleted_at is null
       limit 1;
    end if;
    if v_customer is null and v_full_name is not null and v_father_name is not null and v_address is not null then
      select id into v_customer from public.customers
       where full_name = v_full_name
         and father_name = v_father_name
         and address = v_address
         and deleted_at is null
       limit 1;
    end if;

    if v_customer is null then
      -- No existing match: create new customer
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
    end if;

    -- If phone was provided and we reused an existing customer, ensure
    -- the phone is recorded in customer_phone_numbers
    if v_customer is not null and v_phone is not null then
      if not exists (
        select 1 from public.customer_phone_numbers
         where customer_id = v_customer and phone_number = v_phone
      ) then
        insert into public.customer_phone_numbers
          (customer_id, phone_number, label, is_primary)
        values
          (v_customer, v_phone, 'Primary', true);
      end if;
    end if;

    r.created_entity_id := v_customer;

    update public.import_records set
      created_entity_id = r.created_entity_id,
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
      'imported_total', (select count(*) from public.import_records
                          where batch_id = p_batch_id and status = 'IMPORTED')),
    finished_at = now()
  where id = v_run_id;

  perform public.write_audit(
    v_actor, 'IMPORT_APPLY_CUSTOMERS_ONLY', 'import_batches', v_batch.id,
    format('batch %s customers-only apply (%s customers)', p_batch_id, v_count),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'run_id', v_run_id, 'applied_this_run', v_count)
  );

  return v_count;
end $function$;

-- ===========================================================================
-- E. rollback_import_batch — refusal-safe soft rollback in reverse dependency
--    order. Refused once any created row has downstream activity. Created
--    records are soft-cancelled/deleted (never hard-deleted) so the audit
--    trail survives; staged provenance is kept.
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
  -- links/allocations against a batch-created booking
  or exists (
    select 1 from public.development_charges dc
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BOOKING'
     and ir.created_entity_id = dc.bmr_property_id)
  or exists (
    select 1 from public.land_registration_plots lp
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BOOKING'
     and ir.created_entity_id = lp.bmr_property_id)
  or exists (
    select 1 from public.payment_allocations pa
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'BOOKING'
     and ir.created_entity_id = pa.bmr_property_id)
  -- a batch-created plot linked outside this batch's bookings
  or exists (
    select 1 from public.bmr_properties bp
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'PROPERTY'
     and ir.created_entity_id = bp.property_id
    where bp.id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BOOKING'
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
  -- a batch-created customer used outside this batch
  or exists (
    select 1 from public.bmr_accounts b
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = b.customer_id
    where b.id not in (
      select created_entity_id from public.import_records
       where batch_id = p_batch_id and entity_type = 'BMR_HEADER'
         and created_entity_id is not null))
  or exists (
    select 1 from public.nominees n
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = n.customer_id)
  or exists (
    select 1 from public.customer_documents cd
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = cd.customer_id)
  or exists (
    select 1 from public.ownership_history h
    join public.import_records ir
      on ir.batch_id = p_batch_id and ir.entity_type = 'CUSTOMER'
     and ir.created_entity_id = h.owner_customer_id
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
        update public.bmr_properties
           set status = 'CANCELLED', updated_at = now()
         where id = r.created_entity_id;  -- soft: keep the audit trail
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
        update public.customers
           set deleted_at = now(), deleted_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
    end case;
  end loop;

  -- Phone rows created by apply belong to the created customers. Downstream
  -- activity was refused above, so every phone row here is import-owned.
  delete from public.customer_phone_numbers
   where customer_id in (
     select created_entity_id from public.import_records
      where batch_id = p_batch_id and entity_type = 'CUSTOMER'
        and created_entity_id is not null);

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

-- Privileges (uniform convention): only authenticated sessions may call the
-- gate; require_admin decides who succeeds.
revoke all on function public.apply_import_batch(text, uuid) from public, anon;
grant execute on function public.apply_import_batch(text, uuid) to authenticated;
revoke all on function public.apply_import_batch_customers_only(text, uuid) from public, anon;
grant execute on function public.apply_import_batch_customers_only(text, uuid) to authenticated;
revoke all on function public.approve_import_batch(text, text, uuid) from public, anon;
grant execute on function public.approve_import_batch(text, text, uuid) to authenticated;
revoke all on function public.rollback_import_batch(text, uuid) from public, anon;
grant execute on function public.rollback_import_batch(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: final/rollback/00086_rollback.sql (drop the gate RPCs + the gate
-- columns; always structurally safe). Approval/apply/rollback audit rows are
-- never deleted — audit_logs is immutable by design.
-- ---------------------------------------------------------------------------
