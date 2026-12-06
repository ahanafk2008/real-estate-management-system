-- ============================================================================
-- 00089: explicit booking-money scope for the import apply path.
--
-- Problem
-- -------
-- 00088 stored a BOOKING amount at account level only when the record linked
-- more than one property. The corrected G2 clarification (2026-11-16) uses one
-- operational property per BMR, with the BMR number as the property identifier
-- and the source plot references preserved only as provenance. BMR 111 and 115
-- therefore link one property each, while the printed amount is still one
-- account-level term, not a plot-level price. Under 00088 that shape would
-- silently fall into the legacy plot path.
--
-- Fix
-- ---
-- A BOOKING payload may declare:
--   * booking_money_scope = 'ACCOUNT' -> store the printed amount once on
--     bmr_accounts.booking_money_amount and link every property with NULL
--     (not allocated), even when there is only one link.
--   * booking_money_scope = 'PLOT'    -> require exactly one link and keep the
--     legacy plot-level term.
--   * omitted                          -> preserve the 00088 behavior exactly
--     (multi-link = ACCOUNT, single-link = PLOT).
--
-- This migration changes only public.apply_import_batch. It does not edit
-- 00080-00088, does not touch staged data, and does not approve or apply any
-- batch.
-- ============================================================================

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
  v_account_amount numeric(14, 2);
  v_booking_scope text;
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
    v_account_amount := null;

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
           and jsonb_typeof(v_prop_refs) = 'array' then
          v_link_count := jsonb_array_length(v_prop_refs);
        else
          v_link_count := 0;
        end if;

        -- 00089: an explicit booking_money_scope lets the payload say how
        -- the printed amount is held. ACCOUNT means the amount is one term for
        -- the BMR and may not be split across links, even when the corrected
        -- model stores only one operational property (the BMR itself) for a
        -- source document that referenced multiple plots. PLOT preserves the
        -- legacy per-link term. A missing scope keeps the 00088 behavior.
        v_booking_scope := upper(btrim(coalesce(r.payload ->> 'booking_money_scope', '')));
        if v_booking_scope = '' then
          v_booking_scope := null;
        elsif v_booking_scope not in ('ACCOUNT', 'PLOT') then
          raise exception 'apply_import_batch: booking % has invalid booking_money_scope %; expected ACCOUNT or PLOT',
            r.import_ref, r.payload ->> 'booking_money_scope';
        end if;

        if v_booking_scope = 'PLOT' and v_link_count > 1 then
          raise exception 'apply_import_batch: booking % declares PLOT scope but links % properties; a single printed amount cannot be split across plots',
            r.import_ref, v_link_count;
        end if;
        if v_booking_scope = 'ACCOUNT' and v_link_count = 0 then
          raise exception 'apply_import_batch: booking % declares ACCOUNT scope but has no property_refs', r.import_ref;
        end if;

        if v_link_count > 1 or v_booking_scope = 'ACCOUNT' then
          -- One BOOKING record and one BMR account. The printed amount covers
          -- the account, not each plot, so it is stored once at account level.
          -- Every linked property carries NULL ("not allocated"), never an
          -- invented equal share.
          select b.booking_money_amount into v_account_amount
            from public.bmr_accounts b
           where b.id = v_bmr
             for update;

          if v_account_amount is null then
            update public.bmr_accounts
               set booking_money_amount = v_booking_amount,
                   updated_at = now()
             where id = v_bmr;
          elsif v_account_amount <> v_booking_amount then
            raise exception 'apply_import_batch: booking % would set account-level booking money to % but BMR % already carries %',
              r.import_ref, v_booking_amount, v_bmr, v_account_amount;
          end if;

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

            v_bp_id := public.link_plot_to_bmr(
              v_bmr, v_property_id, v_booking_date, null, v_actor
            );

            if r.created_entity_id is null then
              r.created_entity_id := v_bp_id;  -- first link anchors idempotency
            end if;
          end loop;
        elsif v_link_count = 1 then
          -- Single-plot association with no account-level declaration: keep
          -- the legacy plot-level term.
          v_prop_ref := v_prop_refs ->> 0;
          v_property_id := public.resolve_import_entity(
            p_batch_id, v_prop_ref, 'PROPERTY'
          );
          if v_property_id is null then
            raise exception 'apply_import_batch: booking % has no resolvable property %',
              r.import_ref, v_prop_ref;
          end if;
          r.created_entity_id := public.link_plot_to_bmr(
            v_bmr, v_property_id, v_booking_date, v_booking_amount, v_actor
          );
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

