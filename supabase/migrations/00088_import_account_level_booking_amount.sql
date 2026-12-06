-- ============================================================================
-- 00088: account-level booking money for multi-plot BMRs.
--
-- Problem
-- -------
-- 00087 distributed a single printed booking amount evenly across every linked
-- plot. For BMR 115 that turned one contractual 30,000 booking into two
-- 15,000 plot terms. The printed BMR states one amount for the account and two
-- plot associations; no per-plot split was ever agreed, so inventing one is
-- wrong even when the arithmetic adds up.
--
-- Model
-- -----
--   * bmr_accounts.booking_money_amount is the authoritative account-level
--     booking term when it is not null.
--   * bmr_properties.booking_money_amount is an optional plot-level allocation
--     of that account term. NULL means "not allocated to this plot yet".
--   * Legacy BMRs keep bmr_accounts.booking_money_amount NULL; their payable
--     term is the sum of the non-cancelled plot amounts.
--
-- The two models never sum together: public.bmr_booking_money_payable()
-- returns the account amount when present, otherwise the plot sum. Financial
-- reports continue to read v_bmr_ledger.booking_money_payable and therefore
-- count BMR 115's 30,000 exactly once.
--
-- This migration does not approve, apply, or mutate import-batch-20261028.
-- ============================================================================

-- ===========================================================================
-- A. Schema: account total, nullable plot allocation.
-- ===========================================================================

alter table public.bmr_accounts
  add column if not exists booking_money_amount numeric(14, 2);

comment on column public.bmr_accounts.booking_money_amount is
  'Authoritative account-level booking term for multi-plot BMRs. When set, plot links may carry NULL booking_money_amount until an allocation is agreed; the account amount is counted once. Legacy BMRs leave this NULL and keep the plot-level term.';

alter table public.bmr_accounts
  drop constraint if exists bmr_accounts_booking_money_amount_check;
alter table public.bmr_accounts
  add constraint bmr_accounts_booking_money_amount_check
  check (booking_money_amount is null or booking_money_amount > 0);

alter table public.bmr_properties
  alter column booking_money_amount drop not null;

alter table public.bmr_properties
  drop constraint if exists bmr_properties_booking_money_amount_check;
alter table public.bmr_properties
  add constraint bmr_properties_booking_money_amount_check
  check (booking_money_amount is null or booking_money_amount > 0);

-- A NULL plot amount is unresolved, not zero. The legacy per-plot ceiling only
-- applies when a plot amount exists; the account-level guard below enforces the
-- aggregate ceiling.
alter table public.bmr_properties
  drop constraint if exists bmr_properties_check;
alter table public.bmr_properties
  add constraint bmr_properties_check
  check (booking_money_amount is null
         or booking_money_received <= booking_money_amount);

comment on column public.bmr_properties.booking_money_amount is
  'Optional allocation of bmr_accounts.booking_money_amount to this plot. NULL = the account total is not allocated to this plot; it is not a zero amount. Legacy BMRs (account amount NULL) must carry a plot amount.';

-- ===========================================================================
-- B. Read helpers — one place decides how booking money is counted.
-- ===========================================================================

create or replace function public.bmr_booking_money_payable(p_bmr_id uuid)
 returns numeric(14, 2)
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
    when b.id is null then null
    when b.status = 'CANCELLED' then 0::numeric(14, 2)
    when b.booking_money_amount is not null then b.booking_money_amount
    else coalesce((
      select sum(bp.booking_money_amount)
        from public.bmr_properties bp
       where bp.bmr_id = b.id
         and bp.status <> 'CANCELLED'
    ), 0)::numeric(14, 2)
  end
  from public.bmr_accounts b
  where b.id = p_bmr_id;
$function$;

create or replace function public.bmr_booking_money_allocated(p_bmr_id uuid)
 returns numeric(14, 2)
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
    when b.id is null or b.status = 'CANCELLED' then 0::numeric(14, 2)
    else coalesce((
      select sum(bp.booking_money_amount)
        from public.bmr_properties bp
       where bp.bmr_id = b.id
         and bp.status <> 'CANCELLED'
         and bp.booking_money_amount is not null
    ), 0)::numeric(14, 2)
  end
  from public.bmr_accounts b
  where b.id = p_bmr_id;
$function$;

create or replace function public.bmr_booking_money_unallocated(p_bmr_id uuid)
 returns numeric(14, 2)
 language sql
 stable
 set search_path to 'public'
as $function$
  select case
    when b.id is null or b.status = 'CANCELLED' or b.booking_money_amount is null
      then 0::numeric(14, 2)
    else greatest(
      b.booking_money_amount - coalesce((
        select sum(bp.booking_money_amount)
          from public.bmr_properties bp
         where bp.bmr_id = b.id
           and bp.status <> 'CANCELLED'
           and bp.booking_money_amount is not null
      ), 0)::numeric(14, 2),
      0::numeric(14, 2)
    )
  end
  from public.bmr_accounts b
  where b.id = p_bmr_id;
$function$;

revoke all on function public.bmr_booking_money_payable(uuid) from public, anon;
revoke all on function public.bmr_booking_money_allocated(uuid) from public, anon;
revoke all on function public.bmr_booking_money_unallocated(uuid) from public, anon;
grant execute on function public.bmr_booking_money_payable(uuid) to authenticated;
grant execute on function public.bmr_booking_money_allocated(uuid) to authenticated;
grant execute on function public.bmr_booking_money_unallocated(uuid) to authenticated;

-- ===========================================================================
-- C. Guards: the two models may not mix, and no path may exceed the account
--    total.
-- ===========================================================================

-- On a plot link: a legacy BMR (account amount NULL) requires a plot amount;
-- an account-level BMR may carry NULL (unresolved) or an allocated amount, but
-- all allocations plus received money must stay inside the account total.
create or replace function public.bmr_property_booking_model_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_account numeric(14, 2);
  v_allocated numeric(14, 2);
  v_received numeric(14, 2);
begin
  select b.booking_money_amount into v_account
    from public.bmr_accounts b
   where b.id = new.bmr_id;

  if not found then
    raise exception 'bmr_properties: BMR % does not exist', new.bmr_id;
  end if;

  if v_account is null then
    if new.booking_money_amount is null then
      raise exception 'bmr_properties: BMR % uses the legacy plot-level model and requires a positive booking_money_amount on every plot link', new.bmr_id;
    end if;
    return new;
  end if;

  if new.status <> 'CANCELLED' then
    if new.booking_money_amount is not null then
      select coalesce(sum(bp.booking_money_amount), 0)
        into v_allocated
        from public.bmr_properties bp
       where bp.bmr_id = new.bmr_id
         and bp.id <> new.id
         and bp.status <> 'CANCELLED'
         and bp.booking_money_amount is not null;

      if v_allocated + new.booking_money_amount > v_account then
        raise exception 'bmr_properties: plot allocations for BMR % would total % but the account-level booking amount is %',
          new.bmr_id, v_allocated + new.booking_money_amount, v_account;
      end if;
    end if;

    select coalesce(sum(bp.booking_money_received), 0)
      into v_received
      from public.bmr_properties bp
     where bp.bmr_id = new.bmr_id
       and bp.id <> new.id
       and bp.status <> 'CANCELLED';

    if v_received + new.booking_money_received > v_account then
      raise exception 'bmr_properties: booking money received for BMR % would total % but the account-level booking amount is %',
        new.bmr_id, v_received + new.booking_money_received, v_account;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_bmr_properties_booking_model on public.bmr_properties;
create trigger trg_bmr_properties_booking_model
before insert or update of booking_money_amount, booking_money_received, status
on public.bmr_properties
for each row execute function public.bmr_property_booking_model_guard();

-- On the account: an account total may not fall below the sum of the plot
-- allocations or the money already received. Clearing it is only legal when no
-- unresolved (NULL) plot links remain, because those links would become
-- invalid under the legacy model.
create or replace function public.bmr_account_booking_amount_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_allocated numeric(14, 2);
  v_received numeric(14, 2);
  v_unresolved int;
begin
  if new.booking_money_amount is null then
    select count(*) into v_unresolved
      from public.bmr_properties bp
     where bp.bmr_id = new.id
       and bp.status <> 'CANCELLED'
       and bp.booking_money_amount is null;

    if v_unresolved > 0 then
      raise exception 'bmr_accounts: BMR % still has % unresolved plot link(s); allocate or cancel them before clearing the account-level booking amount', new.id, v_unresolved;
    end if;
    return new;
  end if;

  select coalesce(sum(bp.booking_money_amount), 0),
         coalesce(sum(bp.booking_money_received), 0)
    into v_allocated, v_received
    from public.bmr_properties bp
   where bp.bmr_id = new.id
     and bp.status <> 'CANCELLED';

  if v_allocated > new.booking_money_amount then
    raise exception 'bmr_accounts: plot allocations for BMR % total % which exceeds the account-level booking amount %',
      new.id, v_allocated, new.booking_money_amount;
  end if;

  if v_received > new.booking_money_amount then
    raise exception 'bmr_accounts: booking money already received for BMR % (%) exceeds the account-level booking amount %',
      new.id, v_received, new.booking_money_amount;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_bmr_accounts_booking_amount on public.bmr_accounts;
create trigger trg_bmr_accounts_booking_amount
before insert or update of booking_money_amount
on public.bmr_accounts
for each row execute function public.bmr_account_booking_amount_guard();

-- Backstop for any BOOKING allocation path: the aggregate of ACTIVE booking
-- allocations may never exceed the account total, and a link with an explicit
-- allocation may never receive more than that allocation.
create or replace function public.payment_allocations_booking_cap_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_account numeric(14, 2);
  v_link_amount numeric(14, 2);
  v_account_total numeric(14, 2);
  v_link_total numeric(14, 2);
begin
  if new.allocation_type <> 'BOOKING' or new.status <> 'ACTIVE' then
    return new;
  end if;

  select b.booking_money_amount into v_account
    from public.bmr_accounts b
   where b.id = new.bmr_id;

  if not found then
    raise exception 'payment_allocations: BMR % does not exist', new.bmr_id;
  end if;

  if new.bmr_property_id is not null then
    select bp.booking_money_amount into v_link_amount
      from public.bmr_properties bp
     where bp.id = new.bmr_property_id
       and bp.bmr_id = new.bmr_id;

    if not found then
      raise exception 'payment_allocations: plot link % does not belong to BMR %', new.bmr_property_id, new.bmr_id;
    end if;
  end if;

  if v_account is not null then
    select coalesce(sum(pa.amount), 0) into v_account_total
      from public.payment_allocations pa
     where pa.bmr_id = new.bmr_id
       and pa.allocation_type = 'BOOKING'
       and pa.status = 'ACTIVE'
       and pa.id <> new.id;

    if v_account_total + new.amount > v_account then
      raise exception 'payment_allocations: booking allocations for BMR % would total % but the account-level booking amount is %',
        new.bmr_id, v_account_total + new.amount, v_account;
    end if;
  end if;

  if v_link_amount is not null then
    select coalesce(sum(pa.amount), 0) into v_link_total
      from public.payment_allocations pa
     where pa.bmr_property_id = new.bmr_property_id
       and pa.allocation_type = 'BOOKING'
       and pa.status = 'ACTIVE'
       and pa.id <> new.id;

    if v_link_total + new.amount > v_link_amount then
      raise exception 'payment_allocations: plot link % would receive % but its allocated booking amount is %',
        new.bmr_property_id, v_link_total + new.amount, v_link_amount;
    end if;
  end if;

  return new;
end;
$function$;

drop trigger if exists trg_payment_allocations_booking_cap on public.payment_allocations;
create trigger trg_payment_allocations_booking_cap
before insert or update of status, allocation_type, amount, bmr_id, bmr_property_id
on public.payment_allocations
for each row execute function public.payment_allocations_booking_cap_guard();

-- The account amount is a financial term, not a hand-editable field. Reviewed
-- RPCs run as the table owner (trusted infra) and remain able to set it.
create or replace function public.bmr_accounts_guard()
 returns trigger
 language plpgsql
 set search_path to 'pg_catalog', 'public'
as $function$
begin
  if new.schedule_source is distinct from old.schedule_source then
    if not (old.schedule_source = 'LEGACY_PENDING'
            and new.schedule_source = 'LEGACY_IMPORTED'
            and public.is_trusted_infra(tg_relid)) then
      raise exception 'bmr_accounts: schedule_source is immutable; LEGACY_PENDING may only advance to LEGACY_IMPORTED through the authorised workflow';
    end if;
  end if;
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  if new.bmr_number is distinct from old.bmr_number
     or new.generated_at is distinct from old.generated_at
     or new.installment_count is distinct from old.installment_count
     or new.installment_amount is distinct from old.installment_amount
     or new.booking_money_amount is distinct from old.booking_money_amount then
    raise exception 'bmr_accounts: business identity, installment terms and booking money are immutable after creation';
  end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'bmr_accounts: a cancelled BMR cannot be reactivated';
  end if;
  if old.status = 'COMPLETED' and new.status = 'ACTIVE'
     and not exists (
       select 1 from public.settlement_cancellation_marker m where m.bmr_id = old.id) then
    raise exception 'bmr_accounts: a completed BMR can only be reopened by the authorised settlement cancellation';
  end if;
  if new.status = 'ACTIVE' and new.cancelled_at is not null then
    raise exception 'bmr_accounts: an ACTIVE BMR cannot carry a cancellation timestamp';
  end if;
  return new;
end $function$;

-- ===========================================================================
-- D. link_plot_to_bmr — allow an unallocated link when the BMR carries an
--    account-level amount. Legacy calls still require a positive amount.
-- ===========================================================================

create or replace function public.link_plot_to_bmr(p_bmr_id uuid, p_property_id uuid, p_booking_date date, p_booking_money_amount numeric, p_actor_id uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_bp_id uuid;
  v_bmr_status public.bmr_status;
  v_prop_status public.property_status;
  v_account_amount numeric(14, 2);
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'link_plot_to_bmr: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if not public.owns_property(p_property_id) then
    raise exception 'link_plot_to_bmr: property % is not owned by the authenticated user', p_property_id;
  end if;
  select status, booking_money_amount into v_bmr_status, v_account_amount
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'link_plot_to_bmr: BMR % does not exist', p_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'link_plot_to_bmr: BMR % is not active', p_bmr_id;
  end if;
  select status into v_prop_status from public.properties where id = p_property_id for update;
  if v_prop_status is null then
    raise exception 'link_plot_to_bmr: property % does not exist', p_property_id;
  end if;
  if v_prop_status <> 'AVAILABLE' then
    raise exception 'link_plot_to_bmr: property % is not AVAILABLE (status %)', p_property_id, v_prop_status;
  end if;
  if not exists (
    select 1 from public.bmr_accounts b
     join public.properties p on p.project_id = b.project_id
    where b.id = p_bmr_id and p.id = p_property_id
  ) then
    raise exception 'link_plot_to_bmr: property % belongs to a different project than BMR %', p_property_id, p_bmr_id;
  end if;
  if p_booking_date is null then
    raise exception 'link_plot_to_bmr: booking_date is required';
  end if;
  if p_booking_money_amount is not null and p_booking_money_amount <= 0 then
    raise exception 'link_plot_to_bmr: booking_money_amount must be positive when supplied';
  end if;
  if p_booking_money_amount is null and v_account_amount is null then
    raise exception 'link_plot_to_bmr: a positive booking_money_amount is required for a plot-level BMR';
  end if;

  insert into public.bmr_properties (bmr_id, property_id, status, booking_date, booking_money_amount, booking_money_received)
  values (p_bmr_id, p_property_id, 'ACTIVE', p_booking_date, p_booking_money_amount, 0)
  returning id into v_bp_id;

  update public.properties set status = 'BOOKED' where id = p_property_id;

  perform public.write_audit(
    v_actor, 'CREATE', 'bmr_properties', v_bp_id,
    'plot linked to BMR',
    null,
    jsonb_build_object(
      'bmr_id', p_bmr_id,
      'property_id', p_property_id,
      'booking_date', p_booking_date,
      'booking_money_amount', p_booking_money_amount,
      'account_level_booking_money', v_account_amount
    )
  );
  return v_bp_id;
end $function$;

-- ===========================================================================
-- E. apply_import_batch — unchanged identity-safe apply except that a BOOKING
--    covering more than one plot stores the printed amount once on the BMR
--    account and links the plots with NULL plot amounts. SINGLE-plot bookings
--    keep the legacy plot-level term.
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
  v_account_amount numeric(14, 2);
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

        if v_link_count > 1 then
          -- One BOOKING record and one BMR account. The printed amount covers
          -- the account, not each plot, so it is stored once at account level.
          -- Every linked plot carries NULL ("not allocated"), never an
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
          -- Single-plot association: keep the plot-level term.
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

-- ===========================================================================
-- F. apply_allocation_plan — BOOKING allocations understand the account-level
--    model. The plot link remains the association target, but the ceiling is
--    the account total. A plotted allocation is additionally capped by its
--    explicit plot amount when one exists.
-- ===========================================================================

create or replace function public.apply_allocation_plan(p_bmr_id uuid, p_payment_id uuid, p_plan jsonb, p_expected_total numeric, p_actor_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  e record;
  v_plan_total numeric(14, 2);
  v_inst_bmr uuid; v_inst_amt numeric(14, 2); v_inst_status public.installment_status; v_inst_paid numeric(14, 2);
  v_dc_bmr uuid; v_dc_due numeric(14, 2); v_dc_paid numeric(14, 2); v_dc_status text;
  v_rc_bmr uuid; v_rc_amt numeric(14, 2); v_rc_paid numeric(14, 2); v_rc_status text; v_rc_type text;
  v_bp_bmr uuid; v_bp_amt numeric(14, 2); v_bp_received numeric(14, 2); v_bp_status public.bmr_property_status;
  v_account_amount numeric(14, 2); v_account_received numeric(14, 2);
  v_pay_bmr uuid;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'apply_allocation_plan: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'apply_allocation_plan: a non-empty allocation plan is required';
  end if;

  select bmr_id into v_pay_bmr from public.payments where id = p_payment_id;
  if v_pay_bmr is distinct from p_bmr_id then
    raise exception 'apply_allocation_plan: payment % does not belong to BMR %', p_payment_id, p_bmr_id;
  end if;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_expected_total then
    raise exception 'apply_allocation_plan: plan total (%) must equal the payment amount (%)', v_plan_total, p_expected_total;
  end if;

  for e in
    select * from jsonb_to_recordset(p_plan)
      as x(type text, target_id uuid, amount numeric(14, 2), bmr_property_id uuid)
  loop
    if e.amount is null or e.amount <= 0 then
      raise exception 'apply_allocation_plan: every allocation amount must be positive';
    end if;
    if e.type = 'INSTALLMENT' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: INSTALLMENT requires target_id';
      end if;
      select bmr_id, amount, status, paid_amount
        into v_inst_bmr, v_inst_amt, v_inst_status, v_inst_paid
        from public.installments where id = e.target_id for update;
      if v_inst_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: installment % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_inst_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: installment % is not active', e.target_id;
      end if;
      -- Partial allocations are allowed (00034): cap at the remaining
      -- balance. paid_amount already includes every ACTIVE allocation for
      -- this installment, so this check also blocks double-funding.
      if v_inst_paid >= v_inst_amt then
        raise exception 'apply_allocation_plan: installment % is already fully paid (%)', e.target_id, v_inst_amt;
      end if;
      if e.amount > v_inst_amt - v_inst_paid then
        raise exception 'apply_allocation_plan: installment % over-allocated (paid % of %)', e.target_id, v_inst_paid, v_inst_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'INSTALLMENT', e.target_id, null, null, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'DEV_CHARGE' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: DEV_CHARGE requires target_id';
      end if;
      select bmr_id, amount_due, paid_amount, status
        into v_dc_bmr, v_dc_due, v_dc_paid, v_dc_status
        from public.development_charges where id = e.target_id for update;
      if v_dc_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: development charge % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_dc_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: development charge % is not active', e.target_id;
      end if;
      if e.amount > v_dc_due - v_dc_paid then
        raise exception 'apply_allocation_plan: development charge % over-allocated (paid % of due %)', e.target_id, v_dc_paid, v_dc_due;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'DEV_CHARGE', null, e.target_id, null, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'REG_CHARGE' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: REG_CHARGE requires target_id';
      end if;
      select bmr_id, amount, paid_amount, status, charge_type
        into v_rc_bmr, v_rc_amt, v_rc_paid, v_rc_status, v_rc_type
        from public.registration_charges where id = e.target_id for update;
      if v_rc_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: registration charge % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_rc_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: registration charge % is not active', e.target_id;
      end if;
      if v_rc_type = 'ADJUSTMENT_DISCOUNT' then
        raise exception 'apply_allocation_plan: registration charge % is an adjustment/discount line; it cannot receive payments', e.target_id;
      end if;
      if e.amount > v_rc_amt - v_rc_paid then
        raise exception 'apply_allocation_plan: registration charge % over-allocated (paid % of %)', e.target_id, v_rc_paid, v_rc_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, null, 'REG_CHARGE', null, null, e.target_id, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'BOOKING' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: BOOKING requires target_id (the bmr_properties row)';
      end if;
      select bmr_id, booking_money_amount, booking_money_received, status
        into v_bp_bmr, v_bp_amt, v_bp_received, v_bp_status
        from public.bmr_properties where id = e.target_id for update;
      if v_bp_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: bmr_property % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_bp_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: bmr_property % is not active', e.target_id;
      end if;

      select b.booking_money_amount into v_account_amount
        from public.bmr_accounts b where b.id = p_bmr_id;

      if v_account_amount is not null then
        -- Account-level model: one total, many associations. The target link
        -- may be unresolved (NULL plot amount); the aggregate cap is the
        -- account total. If the link also has an explicit plot allocation,
        -- that allocation is a second, tighter cap.
        select coalesce(sum(pa.amount), 0) into v_account_received
          from public.payment_allocations pa
         where pa.bmr_id = p_bmr_id
           and pa.allocation_type = 'BOOKING'
           and pa.status = 'ACTIVE';

        if e.amount > v_account_amount - v_account_received then
          raise exception 'apply_allocation_plan: booking money over-allocated for BMR % (paid % of account total %)',
            p_bmr_id, v_account_received, v_account_amount;
        end if;

        if v_bp_amt is not null and e.amount > v_bp_amt - v_bp_received then
          raise exception 'apply_allocation_plan: booking money over-allocated for plot link % (received % of allocated %)',
            e.target_id, v_bp_received, v_bp_amt;
        end if;
      else
        if v_bp_amt is null then
          raise exception 'apply_allocation_plan: plot link % has no booking amount and BMR % has no account-level total', e.target_id, p_bmr_id;
        end if;
        if e.amount > v_bp_amt - v_bp_received then
          raise exception 'apply_allocation_plan: booking money over-allocated for plot link % (received % of %)', e.target_id, v_bp_received, v_bp_amt;
        end if;
      end if;

      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.target_id, 'BOOKING', null, null, null, e.amount, 'ACTIVE', v_actor);
    else
      raise exception 'apply_allocation_plan: unknown allocation type %', e.type;
    end if;

  end loop;
end $function$;

-- ===========================================================================
-- G. early_settlement — the booking remainder follows the same model. A
--    multi-plot account produces ONE booking plan entry anchored to an active
--    plot; the account total is never multiplied by the number of links.
-- ===========================================================================

create or replace function public.early_settlement(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_actor_id uuid, p_notes text default null::text)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_funded_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_discount numeric(14, 2);
  v_disc_left numeric(14, 2);
  v_rem numeric(14, 2);
  v_status public.bmr_status;
  v_source text;
  v_payment_id uuid;
  v_account_amount numeric(14, 2);
  v_booking_received numeric(14, 2);
  v_anchor uuid;
  r record;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'early_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select status, schedule_source, booking_money_amount
    into v_status, v_source, v_account_amount
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'early_settlement: legacy schedule is pending; the remaining balance cannot be computed yet';
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'early_settlement: BMR % is not active', p_bmr_id;
  end if;

  select coalesce(sum(rc.amount), 0) into v_discount
    from public.registration_charges rc
   where rc.bmr_id = p_bmr_id and rc.status = 'ACTIVE' and rc.charge_type = 'ADJUSTMENT_DISCOUNT';

  if v_account_amount is not null then
    -- Account-level booking money: settle the single account remainder once.
    select coalesce(sum(pa.amount), 0) into v_booking_received
      from public.payment_allocations pa
     where pa.bmr_id = p_bmr_id
       and pa.allocation_type = 'BOOKING'
       and pa.status = 'ACTIVE';

    v_rem := v_account_amount - v_booking_received;
    if v_rem > 0 then
      select bp.id into v_anchor
        from public.bmr_properties bp
       where bp.bmr_id = p_bmr_id and bp.status = 'ACTIVE'
       order by bp.id
       limit 1;
      if v_anchor is null then
        raise exception 'early_settlement: BMR % has account-level booking money but no active plot link to carry the settlement allocation', p_bmr_id;
      end if;
      v_plan := v_plan || jsonb_build_object('type', 'BOOKING', 'target_id', v_anchor, 'amount', v_rem, 'bmr_property_id', v_anchor);
      v_remaining := v_remaining + v_rem;
    end if;
  else
    for r in
      select id, booking_money_amount - booking_money_received as rem
        from public.bmr_properties
       where bmr_id = p_bmr_id and status = 'ACTIVE'
         and booking_money_received < booking_money_amount
    loop
      v_plan := v_plan || jsonb_build_object('type', 'BOOKING', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', r.id);
      v_remaining := v_remaining + r.rem;
    end loop;
  end if;

  -- Remaining balances (00034): an installment may be partially paid, so fund
  -- whatever is left of it instead of assuming wholly-unpaid installments.
  for r in
    select id, amount - paid_amount as rem from public.installments
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  for r in
    select id, amount_due - paid_amount as rem from public.development_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount_due
  loop
    v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Registration charges (00036): settle whatever remains on each ACTIVE,
  -- payable row; ADJUSTMENT_DISCOUNT rows are never funded.
  for r in
    select id, amount - paid_amount as rem, charge_type from public.registration_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and charge_type <> 'ADJUSTMENT_DISCOUNT'
       and paid_amount < amount
     order by created_at
  loop
    v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;

  -- -------------------------------------------------------------------------
  -- 00056: consume the discount inside the plan. The plan above holds the
  -- GROSS remainders; discount rows can never receive money, so the discount
  -- is consumed by under-allocating the payable entries — walked BACKWARDS so
  -- the registration charges (the plan's tail, the documented absorber) are
  -- reduced first, then dev charges and booking money. INSTALLMENT entries are
  -- never reduced: that is the 00056 business rule (a settlement discount is
  -- absorbed by registration charges / development charges / booking money),
  -- NOT a schema restriction — installments may be partially funded by a
  -- payment since 00034/00077, but a discount is never applied to them.
  -- Zeroed entries are dropped; untouched entries are prepended verbatim so
  -- the final plan keeps its original order. After this pass the plan total
  -- equals v_remaining exactly (gross remainders minus the discount), the
  -- authoritative ledger remaining balance.
  -- -------------------------------------------------------------------------
  v_disc_left := v_discount;
  -- jsonb arrays are 0-based: walk n-1 .. 0 (backwards), never n..1.
  for i in reverse jsonb_array_length(v_plan) - 1..0 loop
    if v_disc_left <= 0 or v_plan -> i ->> 'type' = 'INSTALLMENT' then
      v_funded_plan := (v_plan -> i) || v_funded_plan;
    else
      v_rem := (v_plan -> i ->> 'amount')::numeric(14, 2)
               - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      v_disc_left := v_disc_left - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      if v_rem > 0 then
        v_funded_plan := jsonb_build_object('type', v_plan -> i ->> 'type',
                                            'target_id', (v_plan -> i ->> 'target_id')::uuid,
                                            'amount', v_rem,
                                            'bmr_property_id', (v_plan -> i ->> 'bmr_property_id')::uuid)
                         || v_funded_plan;
      end if;
    end if;
  end loop;
  if v_disc_left > 0 then
    raise exception 'early_settlement: the active ADJUSTMENT_DISCOUNT (%) exceeds the remaining registration charges, development charges and booking money; the plan cannot be balanced because a settlement discount is never applied to installments (they are funded at their full remaining balance)', v_discount;
  end if;
  v_plan := v_funded_plan;

  -- Discounts reduce the final settlement amount; the plan above now funds
  -- exactly this balance.
  v_remaining := v_remaining - v_discount;

  if p_amount is null or p_amount <> v_remaining then
    raise exception 'early_settlement: amount (%) must exactly equal the remaining balance (%)', p_amount, v_remaining;
  end if;

  v_payment_id := public.record_payment(p_bmr_id, p_amount, p_payment_date, p_method, v_plan, v_actor, p_notes => p_notes);

  update public.bmr_properties set status = 'COMPLETED' where bmr_id = p_bmr_id and status = 'ACTIVE';
  update public.properties set status = 'SOLD'
   where id in (select property_id from public.bmr_properties where bmr_id = p_bmr_id);
  update public.bmr_accounts set status = 'COMPLETED' where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $function$;

-- ===========================================================================
-- H. correct_bmr_financials — the booking payable baseline is the shared
--    helper, so an account-level BMR is corrected against 30,000 once rather
--    than against a sum of invented plot terms.
-- ===========================================================================

create or replace function public.correct_bmr_financials(p_bmr_id uuid, p_booking_money_payable numeric, p_booking_money_paid numeric, p_installments_payable numeric, p_installments_paid numeric, p_dev_charges_payable numeric, p_dev_charges_paid numeric, p_reg_charges_payable numeric, p_reg_charges_paid numeric, p_total_payable numeric, p_total_paid numeric, p_reason text, p_actor_id uuid default null::uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid; v_number text; v_source text; v_status public.bmr_status; v_count int;
  v_adj_booking_payable numeric(14,2); v_adj_booking_paid numeric(14,2);
  v_adj_inst_payable numeric(14,2); v_adj_inst_paid numeric(14,2);
  v_adj_dev_payable numeric(14,2); v_adj_dev_paid numeric(14,2);
  v_adj_reg_payable numeric(14,2); v_adj_reg_paid numeric(14,2);
  v_adj_total_payable numeric(14,2); v_adj_total_paid numeric(14,2);
  v_terms_booking numeric(14,2); v_terms_dev numeric(14,2);
  v_terms_reg numeric(14,2); v_terms_inst numeric(14,2);
  v_alloc_booking numeric(14,2); v_alloc_dev numeric(14,2);
  v_alloc_reg numeric(14,2); v_alloc_inst numeric(14,2);
  v_cur_booking_payable numeric(14,2); v_cur_booking_paid numeric(14,2);
  v_cur_inst_payable numeric(14,2); v_cur_inst_paid numeric(14,2);
  v_cur_dev_payable numeric(14,2); v_cur_dev_paid numeric(14,2);
  v_cur_reg_payable numeric(14,2); v_cur_reg_paid numeric(14,2);
  v_cur_total_payable numeric(14,2); v_cur_total_paid numeric(14,2);
  v_paid_rows_sum numeric(14,2); v_paid_rows_count int;
  v_unpaid_total numeric(14,2); v_slots int;
  v_cents bigint; v_per_cents bigint; v_i int; v_terms_inst_new numeric(14,2); v_no record;
  v_delta_booking_payable numeric(14,2); v_delta_booking_paid numeric(14,2);
  v_delta_inst_payable numeric(14,2); v_delta_inst_paid numeric(14,2);
  v_delta_dev_payable numeric(14,2); v_delta_dev_paid numeric(14,2);
  v_delta_reg_payable numeric(14,2); v_delta_reg_paid numeric(14,2);
  v_delta_total_payable numeric(14,2); v_delta_total_paid numeric(14,2);
  v_any_change boolean := false; v_resynced boolean := false;
  v_adjustment_id uuid;
begin  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'correct_bmr_financials: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'correct_bmr_financials: a correction reason is required';
  end if;

  select bmr_number, status, installment_count, schedule_source
    into v_number, v_status, v_count, v_source
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'correct_bmr_financials: legacy schedule is pending; there is no schedule to correct';
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'correct_bmr_financials: BMR % is cancelled; its ledger reconstructs to zero and cannot be corrected', v_number;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any mutation.
  if v_status <> 'ACTIVE' then
    raise exception 'correct_bmr_financials: BMR % is not ACTIVE (%)', v_number, v_status;
  end if;

  if p_booking_money_payable is null or p_booking_money_payable < 0
     or p_installments_payable is null or p_installments_payable < 0
     or p_dev_charges_payable is null or p_dev_charges_payable < 0
     or p_reg_charges_payable is null or p_reg_charges_payable < 0
     or p_total_payable is null or p_total_payable < 0 then
    raise exception 'correct_bmr_financials: payable amounts cannot be negative';
  end if;
  if p_booking_money_paid is null or p_booking_money_paid < 0
     or p_installments_paid is null or p_installments_paid < 0
     or p_dev_charges_paid is null or p_dev_charges_paid < 0
     or p_reg_charges_paid is null or p_reg_charges_paid < 0
     or p_total_paid is null or p_total_paid < 0 then
    raise exception 'correct_bmr_financials: paid amounts cannot be negative';
  end if;
  if p_booking_money_paid > p_booking_money_payable
     or p_installments_paid > p_installments_payable
     or p_dev_charges_paid > p_dev_charges_payable
     or p_reg_charges_paid > p_reg_charges_payable then
    raise exception 'correct_bmr_financials: a category paid amount cannot exceed its payable amount';
  end if;
  if p_total_paid > p_total_payable then
    raise exception 'correct_bmr_financials: total paid cannot exceed total payable';
  end if;

  select
    coalesce(sum(booking_money_payable_delta),0), coalesce(sum(booking_money_paid_delta),0),
    coalesce(sum(installments_payable_delta),0),  coalesce(sum(installments_paid_delta),0),
    coalesce(sum(dev_charges_payable_delta),0),   coalesce(sum(dev_charges_paid_delta),0),
    coalesce(sum(reg_charges_payable_delta),0),   coalesce(sum(reg_charges_paid_delta),0),
    coalesce(sum(total_payable_delta),0),         coalesce(sum(total_paid_delta),0)
    into
    v_adj_booking_payable, v_adj_booking_paid,
    v_adj_inst_payable, v_adj_inst_paid,
    v_adj_dev_payable, v_adj_dev_paid,
    v_adj_reg_payable, v_adj_reg_paid,
    v_adj_total_payable, v_adj_total_paid
    from public.financial_adjustments where bmr_id = p_bmr_id;

  select
    public.bmr_booking_money_payable(p_bmr_id),
    coalesce((select sum(dc.amount_due) from public.development_charges dc where dc.bmr_id=p_bmr_id and dc.status<>'CANCELLED'),0),
    coalesce((select sum(case when rc.charge_type='ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end) from public.registration_charges rc where rc.bmr_id=p_bmr_id and rc.status<>'CANCELLED'),0),
    coalesce((select sum(i.amount) from public.installments i where i.bmr_id=p_bmr_id and i.status<>'CANCELLED'),0)
    into v_terms_booking, v_terms_dev, v_terms_reg, v_terms_inst;

  select
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='BOOKING'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='DEV_CHARGE'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='REG_CHARGE'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='INSTALLMENT'),0)
    into v_alloc_booking, v_alloc_dev, v_alloc_reg, v_alloc_inst;

  v_cur_booking_payable := v_terms_booking + v_adj_booking_payable;
  v_cur_booking_paid    := v_alloc_booking + v_adj_booking_paid;
  v_cur_inst_payable    := v_terms_inst + v_adj_inst_payable;
  v_cur_inst_paid       := v_alloc_inst + v_adj_inst_paid;
  v_cur_dev_payable     := v_terms_dev + v_adj_dev_payable;
  v_cur_dev_paid        := v_alloc_dev + v_adj_dev_paid;
  v_cur_reg_payable     := v_terms_reg + v_adj_reg_payable;
  v_cur_reg_paid        := v_alloc_reg + v_adj_reg_paid;
  v_cur_total_payable   := v_cur_booking_payable + v_cur_inst_payable + v_cur_dev_payable + v_cur_reg_payable + v_adj_total_payable;
  v_cur_total_paid      := v_cur_booking_paid + v_cur_inst_paid + v_cur_dev_paid + v_cur_reg_paid + v_adj_total_paid;
  v_resynced := p_installments_payable <> v_terms_inst;
  if v_resynced then
    select coalesce(sum(i.amount),0), count(*)
      into v_paid_rows_sum, v_paid_rows_count
      from public.installments i
     where i.bmr_id=p_bmr_id and i.status<>'CANCELLED' and i.paid_amount>0;
    if p_installments_payable < v_paid_rows_sum then
      raise exception 'correct_bmr_financials: new installments payable (%) is below the paid installment rows (%)', p_installments_payable, v_paid_rows_sum;
    end if;
    update public.installments set status='CANCELLED' where bmr_id=p_bmr_id and status<>'CANCELLED' and paid_amount=0;
    v_unpaid_total := p_installments_payable - v_paid_rows_sum;
    v_slots := v_count - v_paid_rows_count;
    if v_unpaid_total > 0 then
      if v_slots <= 0 then
        raise exception 'correct_bmr_financials: every installment slot is paid; cannot represent an installments payable of %', p_installments_payable;
      end if;
      v_cents := round(v_unpaid_total * 100)::bigint;
      if v_cents < v_slots then
        raise exception 'correct_bmr_financials: % cannot be distributed across % installments (each must be at least 0.01)', v_unpaid_total, v_slots;
      end if;
      v_per_cents := v_cents / v_slots;
      v_i := 0;
      for v_no in
        select gs.no from generate_series(1,50) as gs(no)
         where not exists (select 1 from public.installments i where i.bmr_id=p_bmr_id and i.installment_no=gs.no and i.status<>'CANCELLED')
         order by gs.no limit v_slots
      loop
        v_i := v_i + 1;
        insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
        values (p_bmr_id, v_no.no,
          case when v_i=v_slots then (v_cents - v_per_cents*(v_slots-1))::numeric(14,2)/100
               else v_per_cents::numeric(14,2)/100 end,
          'ACTIVE', 0);
      end loop;
    end if;
  end if;

  select coalesce(sum(i.amount),0) into v_terms_inst_new
    from public.installments i where i.bmr_id=p_bmr_id and i.status<>'CANCELLED';
  v_delta_booking_payable := p_booking_money_payable - v_cur_booking_payable;
  v_delta_booking_paid    := p_booking_money_paid - v_cur_booking_paid;
  v_delta_inst_payable    := p_installments_payable - (v_terms_inst_new + v_adj_inst_payable);
  v_delta_inst_paid       := p_installments_paid - v_cur_inst_paid;
  v_delta_dev_payable     := p_dev_charges_payable - v_cur_dev_payable;
  v_delta_dev_paid        := p_dev_charges_paid - v_cur_dev_paid;
  v_delta_reg_payable     := p_reg_charges_payable - v_cur_reg_payable;
  v_delta_reg_paid        := p_reg_charges_paid - v_cur_reg_paid;
  v_delta_total_payable   := p_total_payable - (p_booking_money_payable + p_installments_payable + p_dev_charges_payable + p_reg_charges_payable);
  v_delta_total_paid      := p_total_paid - (p_booking_money_paid + p_installments_paid + p_dev_charges_paid + p_reg_charges_paid);

  if v_delta_booking_payable<>0 or v_delta_booking_paid<>0 or v_delta_inst_payable<>0 or v_delta_inst_paid<>0
     or v_delta_dev_payable<>0 or v_delta_dev_paid<>0 or v_delta_reg_payable<>0 or v_delta_reg_paid<>0
     or v_delta_total_payable<>0 or v_delta_total_paid<>0 then
    v_any_change := true;
  end if;
  if v_resynced then v_any_change := true; end if;
  if not v_any_change then
    raise exception 'correct_bmr_financials: the submitted figures equal the current ledger; no correction needed';
  end if;

  if v_any_change and (
       v_delta_booking_payable<>0 or v_delta_booking_paid<>0 or v_delta_inst_payable<>0 or v_delta_inst_paid<>0
       or v_delta_dev_payable<>0 or v_delta_dev_paid<>0 or v_delta_reg_payable<>0 or v_delta_reg_paid<>0
       or v_delta_total_payable<>0 or v_delta_total_paid<>0) then
    insert into public.financial_adjustments (
      bmr_id, booking_money_payable_delta, booking_money_paid_delta,
      installments_payable_delta, installments_paid_delta,
      dev_charges_payable_delta, dev_charges_paid_delta,
      reg_charges_payable_delta, reg_charges_paid_delta,
      total_payable_delta, total_paid_delta, reason, created_by
    ) values (
      p_bmr_id, v_delta_booking_payable, v_delta_booking_paid,
      v_delta_inst_payable, v_delta_inst_paid,
      v_delta_dev_payable, v_delta_dev_paid,
      v_delta_reg_payable, v_delta_reg_paid,
      v_delta_total_payable, v_delta_total_paid,
      trim(p_reason), v_actor
    ) returning id into v_adjustment_id;
  end if;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_accounts', p_bmr_id,
    'financial correction applied to BMR ' || v_number || ' - ' || trim(p_reason),
    jsonb_build_object(
      'adjustment_id', v_adjustment_id,
      'booking_money_payable', v_cur_booking_payable, 'booking_money_paid', v_cur_booking_paid,
      'installments_payable', v_cur_inst_payable, 'installments_paid', v_cur_inst_paid,
      'dev_charges_payable', v_cur_dev_payable, 'dev_charges_paid', v_cur_dev_paid,
      'reg_charges_payable', v_cur_reg_payable, 'reg_charges_paid', v_cur_reg_paid,
      'total_payable', v_cur_total_payable, 'total_paid', v_cur_total_paid,
      'booking_money_payable_target', p_booking_money_payable, 'booking_money_paid_target', p_booking_money_paid,
      'installments_payable_target', p_installments_payable, 'installments_paid_target', p_installments_paid,
      'dev_charges_payable_target', p_dev_charges_payable, 'dev_charges_paid_target', p_dev_charges_paid,
      'reg_charges_payable_target', p_reg_charges_payable, 'reg_charges_paid_target', p_reg_charges_paid,
      'total_payable_target', p_total_payable, 'total_paid_target', p_total_paid),
    null);
end $function$;

-- ===========================================================================
-- I. Booking-money correction paths.
--    * edit_bmr_property_booking_money still edits one plot allocation, but
--      under an account-level BMR the sum of allocations may not exceed the
--      account total.
--    * edit_bmr_booking_money is the account-level correction path.
-- ===========================================================================

create or replace function public.edit_bmr_property_booking_money(p_bmr_property_id uuid, p_booking_money_amount numeric, p_reason text default null::text, p_actor_id uuid default null::uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number text;
  v_amount numeric(14, 2); v_paid numeric(14, 2); v_property_id uuid; v_booking_date date;
  v_status public.bmr_status; v_account_amount numeric(14, 2); v_other_allocated numeric(14, 2);
begin
  v_actor := public.require_company_member(p_actor_id);
  select bmr_id, property_id, booking_date, booking_money_amount, booking_money_received, to_jsonb(bp)
    into v_bmr_id, v_property_id, v_booking_date, v_amount, v_paid, v_old
    from public.bmr_properties bp where id = p_bmr_property_id for update;
  if v_bmr_id is null then
    raise exception 'edit_bmr_property_booking_money: bmr_property % does not exist', p_bmr_property_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_bmr_property_booking_money: bmr_property % is not owned by the authenticated user', p_bmr_property_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any booking-money change or audit.
  select status, booking_money_amount, bmr_number
    into v_status, v_account_amount, v_number
    from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'edit_bmr_property_booking_money: BMR % does not exist', v_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'edit_bmr_property_booking_money: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;
  if p_booking_money_amount is null or p_booking_money_amount <= 0 then
    raise exception 'edit_bmr_property_booking_money: amount must be positive';
  end if;
  if p_booking_money_amount < v_paid then
    raise exception 'edit_bmr_property_booking_money: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_booking_money_amount, v_paid;
  end if;

  if v_account_amount is not null then
    select coalesce(sum(bp.booking_money_amount), 0)
      into v_other_allocated
      from public.bmr_properties bp
     where bp.bmr_id = v_bmr_id
       and bp.id <> p_bmr_property_id
       and bp.status <> 'CANCELLED'
       and bp.booking_money_amount is not null;

    if v_other_allocated + p_booking_money_amount > v_account_amount then
      raise exception 'edit_bmr_property_booking_money: allocations for BMR % would total % but the account-level booking amount is %',
        v_bmr_id, v_other_allocated + p_booking_money_amount, v_account_amount;
    end if;
  end if;

  if p_booking_money_amount = v_amount then
    update public.bmr_properties
       set notes = coalesce(notes,'') || case when p_reason is null or p_reason='' then '' else ' | ' || p_reason end
     where id = p_bmr_property_id;
    perform public.write_audit(
      v_actor, 'UPDATE', 'bmr_properties', p_bmr_property_id,
      'booking money on BMR ' || v_number || ' reaffirmed'
        || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
      v_old,
      jsonb_build_object('booking_money_amount', p_booking_money_amount));
    return p_bmr_property_id;
  end if;

  -- In-place correction: the link identity (bmr_id, property_id) is kept, only
  -- the payable allocation moves. booking_money_received is untouched — the
  -- ledger sync trigger derives it from the authoritative ACTIVE allocations.
  update public.bmr_properties
     set booking_money_amount = p_booking_money_amount,
         notes = 'Corrected from ' || coalesce(v_amount::text, 'unallocated') || ' to ' || p_booking_money_amount
                 || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end
   where id = p_bmr_property_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_properties', p_bmr_property_id,
    'booking money on BMR ' || v_number || ' corrected'
      || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('booking_money_amount', p_booking_money_amount,
      'previous_booking_money_amount', v_amount,
      'account_level_booking_money', v_account_amount));
  return p_bmr_property_id;
end $function$;

create or replace function public.edit_bmr_booking_money(p_bmr_id uuid, p_booking_money_amount numeric, p_reason text default null::text, p_actor_id uuid default null::uuid)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_old numeric(14, 2);
  v_number text;
  v_status public.bmr_status;
  v_allocated numeric(14, 2);
  v_received numeric(14, 2);
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'edit_bmr_booking_money: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;

  select booking_money_amount, bmr_number, status
    into v_old, v_number, v_status
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_number is null then
    raise exception 'edit_bmr_booking_money: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'edit_bmr_booking_money: BMR % is not ACTIVE (%)', v_number, v_status;
  end if;
  if v_old is null then
    raise exception 'edit_bmr_booking_money: BMR % uses the legacy plot-level model; edit its plot allocations instead', v_number;
  end if;
  if p_booking_money_amount is null or p_booking_money_amount <= 0 then
    raise exception 'edit_bmr_booking_money: amount must be positive';
  end if;

  select coalesce(sum(bp.booking_money_amount), 0)
    into v_allocated
    from public.bmr_properties bp
   where bp.bmr_id = p_bmr_id
     and bp.status <> 'CANCELLED'
     and bp.booking_money_amount is not null;

  select coalesce(sum(pa.amount), 0)
    into v_received
    from public.payment_allocations pa
   where pa.bmr_id = p_bmr_id
     and pa.allocation_type = 'BOOKING'
     and pa.status = 'ACTIVE';

  if p_booking_money_amount < v_allocated then
    raise exception 'edit_bmr_booking_money: new account amount (%) is below the allocated plot total (%)', p_booking_money_amount, v_allocated;
  end if;
  if p_booking_money_amount < v_received then
    raise exception 'edit_bmr_booking_money: new account amount (%) is below the booking money already received (%)', p_booking_money_amount, v_received;
  end if;

  if p_booking_money_amount = v_old then
    perform public.write_audit(
      v_actor, 'UPDATE', 'bmr_accounts', p_bmr_id,
      'account-level booking money on BMR ' || v_number || ' reaffirmed'
        || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
      jsonb_build_object('booking_money_amount', v_old),
      jsonb_build_object('booking_money_amount', p_booking_money_amount));
    return p_bmr_id;
  end if;

  update public.bmr_accounts
     set booking_money_amount = p_booking_money_amount,
         updated_at = now()
   where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_accounts', p_bmr_id,
    'account-level booking money on BMR ' || v_number || ' corrected'
      || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
    jsonb_build_object('booking_money_amount', v_old),
    jsonb_build_object('booking_money_amount', p_booking_money_amount,
      'previous_booking_money_amount', v_old,
      'allocated_plot_total', v_allocated,
      'received_booking_money', v_received));
  return p_bmr_id;
end $function$;

-- ===========================================================================
-- J. v_bmr_ledger — booking money is counted once. The new columns expose the
--    model and the unresolved amount so reports and the UI can explain why a
--    plot link has no individual term.
-- ===========================================================================

drop view if exists public.v_bmr_ledger;

create view public.v_bmr_ledger
with (security_invoker = true)
as
select
  b.id                                   as bmr_id,
  b.bmr_number,
  b.project_id,
  b.customer_id,
  b.status                               as bmr_status,
  b.schedule_source,
  b.installment_count,
  b.installment_amount,
  b.booking_money_amount                 as booking_money_account_amount,
  case when b.booking_money_amount is null then 'PLOT' else 'ACCOUNT' end
                                         as booking_money_model,
  public.bmr_booking_money_allocated(b.id)
                                         as booking_money_allocated,
  public.bmr_booking_money_unallocated(b.id)
                                         as booking_money_unallocated,
  public.bmr_booking_money_payable(b.id) + adj.booking_payable
                                         as booking_money_payable,
  coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0) + adj.dev_payable                as dev_charges_payable,
  coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0) + adj.reg_payable                as reg_charges_payable,
  coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0) + adj.installments_payable       as installments_payable,
  public.bmr_booking_money_payable(b.id) + adj.booking_payable
  + coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0) + adj.dev_payable
  + coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0) + adj.reg_payable
  + coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0) + adj.installments_payable
  + adj.total_payable                    as total_payable,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)
  + adj.booking_paid + adj.installments_paid
  + adj.dev_paid + adj.reg_paid + adj.total_paid
                                         as total_paid,
  (
      public.bmr_booking_money_payable(b.id) + adj.booking_payable
    + coalesce((
        select sum(dc.amount_due)
          from public.development_charges dc
         where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
      ), 0) + adj.dev_payable
    + coalesce((
        select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
          from public.registration_charges rc
         where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
      ), 0) + adj.reg_payable
    + coalesce((
        select sum(i.amount)
          from public.installments i
         where i.bmr_id = b.id and i.status <> 'CANCELLED'
      ), 0) + adj.installments_payable
    + adj.total_payable
    )
  - (
      coalesce((
        select sum(pa.amount)
          from public.payment_allocations pa
         where pa.bmr_id = b.id and pa.status = 'ACTIVE'
      ), 0)
      + adj.booking_paid + adj.installments_paid
      + adj.dev_paid + adj.reg_paid + adj.total_paid
    )                                    as remaining,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
      join public.installments ii on ii.id = pa.installment_id
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'INSTALLMENT'
  ), 0) + adj.installments_paid          as installments_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'DEV_CHARGE'
  ), 0) + adj.dev_paid                   as dev_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'REG_CHARGE'
  ), 0) + adj.reg_paid                   as reg_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'BOOKING'
  ), 0) + adj.booking_paid               as booking_money_paid
from public.bmr_accounts b
left join lateral (
  select
    coalesce(sum(fa.booking_money_payable_delta), 0) as booking_payable,
    coalesce(sum(fa.booking_money_paid_delta), 0)    as booking_paid,
    coalesce(sum(fa.installments_payable_delta), 0)  as installments_payable,
    coalesce(sum(fa.installments_paid_delta), 0)     as installments_paid,
    coalesce(sum(fa.dev_charges_payable_delta), 0)   as dev_payable,
    coalesce(sum(fa.dev_charges_paid_delta), 0)      as dev_paid,
    coalesce(sum(fa.reg_charges_payable_delta), 0)   as reg_payable,
    coalesce(sum(fa.reg_charges_paid_delta), 0)      as reg_paid,
    coalesce(sum(fa.total_payable_delta), 0)         as total_payable,
    coalesce(sum(fa.total_paid_delta), 0)            as total_paid
  from public.financial_adjustments fa
  where fa.bmr_id = b.id
) adj on true;

grant select on public.v_bmr_ledger to authenticated;

-- ===========================================================================
-- K. Privileges. The new account-level correction path is an authenticated
--    RPC gated by require_company_member + owns_bmr, matching the existing
--    booking-money edit path.
-- ===========================================================================

revoke all on function public.link_plot_to_bmr(uuid, uuid, date, numeric, uuid) from public, anon;
grant execute on function public.link_plot_to_bmr(uuid, uuid, date, numeric, uuid) to authenticated;

revoke all on function public.apply_import_batch(text, uuid) from public, anon;
grant execute on function public.apply_import_batch(text, uuid) to authenticated;

revoke all on function public.apply_allocation_plan(uuid, uuid, jsonb, numeric, uuid) from public, anon;
grant execute on function public.apply_allocation_plan(uuid, uuid, jsonb, numeric, uuid) to authenticated;

revoke all on function public.early_settlement(uuid, numeric, date, payment_method, uuid, text) from public, anon;
grant execute on function public.early_settlement(uuid, numeric, date, payment_method, uuid, text) to authenticated;

revoke all on function public.correct_bmr_financials(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, uuid) from public, anon;
grant execute on function public.correct_bmr_financials(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, uuid) to authenticated;

revoke all on function public.edit_bmr_property_booking_money(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.edit_bmr_property_booking_money(uuid, numeric, text, uuid) to authenticated;

revoke all on function public.edit_bmr_booking_money(uuid, numeric, text, uuid) from public, anon;
grant execute on function public.edit_bmr_booking_money(uuid, numeric, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- ROLLBACK: restoring the old NOT NULL plot amount is safe only while no
-- account-level BMR exists. This migration intentionally does not provide a
-- destructive down-path; restore the pre-migration backup instead.
-- ---------------------------------------------------------------------------
