-- ============================================================================
-- 00086 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):
-- deterministic payload hash + approve/apply/rollback gate.
--
-- Implements decision (j) of DECISIONS-20261028.md (approved):
--   * apply only when the batch is APPROVED **and** the recomputed hash equals
--     the approved hash;
--   * any payload change invalidates the approval;
--   * auditable approval history; server-side authorization; transactional,
--     retry-safe.
-- Depends on 00085 (staging tables + require_admin RPC convention).
-- ============================================================================

-- ===========================================================================
-- A. import_batch_payload_hash — the canonical, order-stable hash.
--    jsonb::text is canonical (normalized key order/whitespace); the version
--    prefix and separators make serialization unambiguous.
--    STABLE (not immutable): reads a table; deterministic for a given state.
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
      'IMPORT-BATCH-V1|' || p_batch_id || E'\n'
      || coalesce(string_agg(
           r.import_ref || '|' || r.entity_type || '|' || coalesce(r.parent_ref, '')
           || '|' || array_to_string(r.source_pages, ',')
           || '|' || array_to_string(array(select distinct f from unnest(r.flags) f order by f), ',')
           || '|' || r.uncertain::text || '|' || r.status
           || '|' || r.payload::text
           || '|' || r.raw_payload::text,
           E'\n' order by r.import_ref, r.entity_type), '')
      , 'utf8')), 'hex')
  from public.import_records r
  where r.batch_id = p_batch_id
$function$;

revoke all on function public.import_batch_payload_hash(text) from public, anon;
grant execute on function public.import_batch_payload_hash(text) to authenticated;

-- ===========================================================================
-- B. approve_import_batch — record WHICH artifact was approved. Requires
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

  v_hash := public.import_batch_payload_hash(p_batch_id);
  if p_payload_hash is distinct from v_hash then
    raise exception 'approve_import_batch: the confirmed hash does not match the current payload (approved-of artifact mismatch); re-run the preview'
      using errcode = '22000';
  end if;

  update public.import_batches set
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
-- C. apply_import_batch — the single-transaction apply (staging plan section
--    6). Hash re-verified INSIDE the transaction; any mismatch aborts
--    everything (approval invalidation on any payload change).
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
  v_bmr_id uuid;
  r public.import_records;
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

  -- Concurrency: one apply per batch at a time (released at commit/rollback).
  perform pg_advisory_xact_lock(hashtext('import-batch:' || p_batch_id));

  insert into public.import_runs (batch_id, mode, status, actor_id)
  values (p_batch_id, 'APPLY', 'RUNNING', v_actor)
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
        insert into public.customers (full_name, father_name, address, owner_id, company_id)
          values (r.payload ->> 'full_name', r.payload ->> 'father_name', r.payload ->> 'address', r.owner_id, r.company_id)
          returning id into r.created_entity_id;
      when 'PROJECT' then
        -- Name collision stops the batch for review; never silently reuse
        -- (decision a / blocking rule 1).
        if exists (select 1 from public.projects p
                    where p.name = r.payload ->> 'name' and p.deleted_at is null) then
          raise exception 'apply_import_batch: project name % already exists; resolve before apply', r.payload ->> 'name';
        end if;
        insert into public.projects (name, location, owner_id, company_id)
          values (r.payload ->> 'name', r.payload ->> 'location', r.owner_id, r.company_id)
          returning id into r.created_entity_id;
      when 'PROPERTY' then
        insert into public.properties (project_id, plot_number, size, size_unit, price, owner_id, company_id)
          values ((r.payload ->> 'project_id')::uuid,
                  r.payload ->> 'plot_number',
                  (r.payload ->> 'size')::numeric,
                  r.payload ->> 'size_unit',
                  null,  -- NULL = not stated (00084); never 0
                  r.owner_id, r.company_id)
          returning id into r.created_entity_id;
      when 'BMR_HEADER' then
        select public.create_legacy_bmr_header(
                 (r.payload ->> 'customer_id')::uuid,
                 (r.payload ->> 'project_id')::uuid,
                 r.payload ->> 'bmr_number',
                 (r.payload ->> 'bmr_date_iso')::date,
                 v_actor)
          into v_bmr_id;
        r.created_entity_id := v_bmr_id;
      when 'BOOKING' then
        select public.link_plot_to_bmr(
                 (r.payload ->> 'bmr_id')::uuid,
                 (r.payload ->> 'property_id')::uuid,
                 (r.payload ->> 'booking_date_iso')::date,
                 (r.payload ->> 'booking_amount')::numeric,
                 v_actor)
          into r.created_entity_id;
      else
        raise exception 'apply_import_batch: unexpected entity_type %', r.entity_type;
    end case;

    update public.import_records set
      created_entity_id = r.created_entity_id,
      status = 'IMPORTED',
      updated_at = now()
    where id = r.id;
  end loop;
  -- NOTE: SCHEDULE_ROW records are never applied — they stay staged forever
  -- (staging plan section 6 step 7).

  update public.import_batches set status = 'IMPORTED', updated_at = now()
   where batch_id = p_batch_id;

  update public.import_runs set
    status = 'PASSED',
    summary = jsonb_build_object('hash', v_hash,
                                 'applied', (select count(*) from public.import_records
                                              where batch_id = p_batch_id and status = 'IMPORTED')),
    finished_at = now()
  where id = v_run_id;

  perform public.write_audit(
    v_actor, 'IMPORT_APPLY', 'import_batches', v_batch.id,
    format('batch %s applied (hash %s)', p_batch_id, v_hash),
    null,
    jsonb_build_object('batch_id', p_batch_id, 'payload_hash', v_hash, 'run_id', v_run_id)
  );

  return v_batch.id;
end $function$;

-- On any exception the RPC has already failed the run rows implicitly (the
-- whole transaction aborts, including the RUNNING import_runs row) — the
-- batch's post-failure state is the pre-apply state (APPROVED), which is the
-- retry-safe contract of staging plan section 6.

-- ===========================================================================
-- D. rollback_import_batch — refusal-safe reverse-order deletion via
--    created_entity_id; refused once any created row has downstream activity.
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
  r public.import_records;
  v_activity int;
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

  -- Refuse if ANY created entity has downstream activity (money movement,
  -- documents, registrations). Conservative check on the money tables:
  select count(*) into v_activity
    from public.payments p
    join public.import_records ir on ir.created_entity_id = p.bmr_id
                                 and ir.batch_id = p_batch_id
  union all
  select count(*)
    from public.documents d
    join public.import_records ir on ir.created_entity_id = d.customer_id
                                 and ir.batch_id = p_batch_id;
  if v_activity > 0 then
    raise exception 'rollback_import_batch: created rows of batch % have downstream activity; corrections go through normal workflows', p_batch_id;
  end if;

  -- Reverse dependency order: BOOKING -> BMR_HEADER -> PROPERTY -> PROJECT -> CUSTOMER.
  for r in
    select * from public.import_records
     where batch_id = p_batch_id and created_entity_id is not null
       and entity_type in ('BOOKING','BMR_HEADER','PROPERTY','PROJECT','CUSTOMER')
     order by
       case entity_type when 'BOOKING' then 1 when 'BMR_HEADER' then 2
                        when 'PROPERTY' then 3 when 'PROJECT' then 4
                        when 'CUSTOMER' then 5 end desc,
       import_ref desc
  loop
    case r.entity_type
      when 'BOOKING' then
        update public.bmr_properties set status = 'CANCELLED', updated_at = now()
         where id = r.created_entity_id;  -- soft: keep the audit trail
      when 'BMR_HEADER' then
        update public.bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
      when 'PROPERTY' then
        update public.properties set deleted_at = now(), deleted_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
      when 'PROJECT' then
        update public.projects set deleted_at = now(), deleted_by = v_actor, updated_at = now()
         where id = r.created_entity_id;
      when 'CUSTOMER' then
        update public.customers set deleted_at = now(), updated_at = now()
         where id = r.created_entity_id;
    end case;

    update public.import_records set status = 'REJECTED', created_entity_id = null, updated_at = now()
     where id = r.id;
  end loop;

  update public.import_batches set status = 'ROLLED_BACK', updated_at = now()
   where batch_id = p_batch_id;

  perform public.write_audit(
    v_actor, 'IMPORT_ROLLBACK', 'import_batches', v_batch.id,
    format('batch %s rolled back', p_batch_id),
    null,
    jsonb_build_object('batch_id', p_batch_id)
  );
end $function$;

-- Privileges (uniform convention):
revoke all on function public.apply_import_batch(text, uuid) from public, anon;
grant execute on function public.apply_import_batch(text, uuid) to authenticated;
revoke all on function public.approve_import_batch(text, text, uuid) from public, anon;
grant execute on function public.approve_import_batch(text, text, uuid) to authenticated;
revoke all on function public.rollback_import_batch(text, uuid) from public, anon;
grant execute on function public.rollback_import_batch(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: drafts/rollback/00086_rollback.sql (drop RPCs + the two gate
-- columns; always structurally safe).
-- ---------------------------------------------------------------------------
