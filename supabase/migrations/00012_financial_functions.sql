-- 00012: database functions required for financial integrity.
--
-- Every money-moving operation runs as ONE PostgreSQL transaction: row-level
-- locking (bmr_accounts first, then specific targets), all cache columns
-- updated in the same transaction, an audit row written in the same
-- transaction, and full rollback on any violation.
--
-- All functions are SECURITY DEFINER (they own the authoritative write paths).
--
-- Authorization model (Stage 3.5 audit):
--   * The acting admin is ALWAYS the authenticated session: auth.uid() is
--     authoritative. A caller-supplied actor id is accepted only when it
--     equals auth.uid() (anti-spoofing); otherwise the operation is rejected.
--   * require_admin() returns the bound actor uuid, which every function then
--     uses for created_by / recorded_by / cancelled_by / audit rows.
--   * Approvers (refund_payment.approved_by) are independently validated as
--     active ADMINs.
--   * PUBLIC EXECUTE is revoked from every SECURITY DEFINER helper/financial
--     function; only `authenticated` may invoke them (the functions still
--     require an active ADMIN).

-- ---------------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------------

-- Returns the authenticated session's uuid when that session is an active
-- ADMIN. p_actor_id, when supplied, must equal auth.uid() — a client can never
-- impersonate another profile.
create or replace function public.require_admin(p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_session uuid;
  v_actor uuid;
  r public.user_role;
  act boolean;
begin
  v_session := auth.uid();
  if v_session is null then
    raise exception 'no authenticated session (auth.uid() is null); financial operations require a signed-in admin';
  end if;
  v_actor := coalesce(p_actor_id, v_session);
  if v_actor is distinct from v_session then
    raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)', v_actor, v_session;
  end if;
  select role, is_active into r, act from public.profiles where id = v_actor;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', v_actor;
  end if;
  if r <> 'ADMIN' then
    raise exception 'actor % does not have ADMIN role', v_actor;
  end if;
  return v_actor;
end $$;

-- Validate that an arbitrary profile (e.g. refund_payment.approved_by) is an
-- active ADMIN. Used for approver checks that are not the session actor.
create or replace function public.assert_active_admin(p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare r public.user_role; act boolean;
begin
  if p_actor_id is null then
    raise exception 'an approving admin is required';
  end if;
  select role, is_active into r, act from public.profiles where id = p_actor_id;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', p_actor_id;
  end if;
  if r <> 'ADMIN' then
    raise exception 'actor % does not have ADMIN role', p_actor_id;
  end if;
end $$;

create or replace function public.write_audit(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text default null,
  p_old_values jsonb default null,
  p_new_values jsonb default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_session uuid;
begin
  -- Audit rows are immutable and authoritative: the actor must be the
  -- authenticated session, never a caller-chosen value.
  v_session := auth.uid();
  if v_session is null or p_actor_id is distinct from v_session then
    raise exception 'write_audit: actor must equal the authenticated session (auth.uid())';
  end if;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, summary, old_values, new_values)
  values (p_actor_id, p_action, p_entity_type, p_entity_id, p_summary, p_old_values, p_new_values);
end $$;

-- ---------------------------------------------------------------------------
-- create_bmr (FINANCIAL_RULES section 1) — atomic complete creation.
-- ---------------------------------------------------------------------------
-- Creates the BMR, its shared 50-installment schedule, the initial ownership
-- period and the audit row in ONE transaction, so a BMR never exists without
-- its schedule (REQ 1). Plot links stay a separate operation (a BMR's plots
-- are linked over time).
create or replace function public.create_bmr(
  p_customer_id uuid,
  p_project_id uuid,
  p_installment_amount numeric(14, 2),
  p_actor_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bmr_id uuid;
  v_number integer;
  v_project_active boolean;
  v_count int;
  i int;
begin
  v_actor := public.require_admin(p_actor_id);
  if p_customer_id is null or p_project_id is null then
    raise exception 'create_bmr: customer_id and project_id are required';
  end if;
  if p_installment_amount is null or p_installment_amount <= 0 then
    raise exception 'create_bmr: installment_amount must be positive';
  end if;
  select exists (
    select 1 from public.projects
     where id = p_project_id and status = 'ACTIVE' and deleted_at is null
  ) into v_project_active;
  if not v_project_active then
    raise exception 'create_bmr: project % does not exist or is not active', p_project_id;
  end if;
  if not exists (select 1 from public.customers where id = p_customer_id and deleted_at is null) then
    raise exception 'create_bmr: customer % does not exist', p_customer_id;
  end if;

  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status)
  values (p_project_id, p_customer_id, 50, p_installment_amount, 'ACTIVE')
  returning id into v_bmr_id;

  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;

  -- the shared 50-installment schedule is part of BMR creation (atomic, REQ 1)
  v_count := 50;
  for i in 1..v_count loop
    insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
    values (v_bmr_id, i, p_installment_amount, 'ACTIVE', 0);
  end loop;

  insert into public.ownership_history (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by)
  values (v_bmr_id, p_customer_id, now(), null, 'initial', v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'bmr_accounts', v_bmr_id,
    'BMR ' || v_number || ' created with ' || v_count || ' installments',
    null,
    jsonb_build_object(
      'bmr_number', v_number,
      'project_id', p_project_id,
      'customer_id', p_customer_id,
      'installment_count', 50,
      'installment_amount', p_installment_amount,
      'status', 'ACTIVE'
    )
  );
  return v_bmr_id;
end $$;

-- ---------------------------------------------------------------------------
-- generate_installments (FINANCIAL_RULES section 3) — one shared schedule per
-- BMR, generated exactly once. (create_bmr already generates the schedule;
-- this remains available for repair/rebuild paths and rejects duplicates.)
-- ---------------------------------------------------------------------------
create or replace function public.generate_installments(p_bmr_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_amt numeric(14, 2);
  v_count int;
  v_status public.bmr_status;
  i int;
begin
  v_actor := public.require_admin(p_actor_id);
  select installment_amount, installment_count, status into v_amt, v_count, v_status
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_amt is null then
    raise exception 'generate_installments: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'generate_installments: BMR % is not active', p_bmr_id;
  end if;
  if exists (select 1 from public.installments where bmr_id = p_bmr_id) then
    raise exception 'generate_installments: schedule already exists for BMR %', p_bmr_id;
  end if;
  for i in 1..v_count loop
    insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
    values (p_bmr_id, i, v_amt, 'ACTIVE', 0);
  end loop;
  perform public.write_audit(
    v_actor, 'CREATE', 'installments', p_bmr_id,
    'generated ' || v_count || ' installments',
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'count', v_count, 'installment_amount', v_amt)
  );
end $$;

-- ---------------------------------------------------------------------------
-- link_plot_to_bmr (FINANCIAL_RULES section 2)
-- ---------------------------------------------------------------------------
create or replace function public.link_plot_to_bmr(
  p_bmr_id uuid,
  p_property_id uuid,
  p_booking_date date,
  p_booking_money_amount numeric(14, 2),
  p_actor_id uuid)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bp_id uuid;
  v_bmr_status public.bmr_status;
  v_prop_status public.property_status;
begin
  v_actor := public.require_admin(p_actor_id);
  select status into v_bmr_status from public.bmr_accounts where id = p_bmr_id for update;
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
  -- REQ 7: a plot can only be linked to a BMR of the same project.
  if not exists (
    select 1 from public.bmr_accounts b
     join public.properties p on p.project_id = b.project_id
    where b.id = p_bmr_id and p.id = p_property_id
  ) then
    raise exception 'link_plot_to_bmr: property % belongs to a different project than BMR %', p_property_id, p_bmr_id;
  end if;
  if p_booking_date is null or p_booking_money_amount is null or p_booking_money_amount <= 0 then
    raise exception 'link_plot_to_bmr: booking_date and a positive booking_money_amount are required';
  end if;

  -- uq_active_bp_property (partial unique, property_id WHERE status='ACTIVE')
  -- is the backstop against two active links for the same plot.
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
      'booking_money_amount', p_booking_money_amount
    )
  );
  return v_bp_id;
end $$;

-- ---------------------------------------------------------------------------
-- apply_allocation_plan: validate an admin-chosen plan against the BMR's
-- targets and insert the allocation rows. Shared by record_payment and
-- edit_payment. Plan shape:
--   [ {"type":"INSTALLMENT"|"DEV_CHARGE"|"BOOKING",
--      "target_id": <uuid>, "amount": numeric, "bmr_property_id": <uuid|null>}, ... ]
-- ---------------------------------------------------------------------------
create or replace function public.apply_allocation_plan(
  p_bmr_id uuid,
  p_payment_id uuid,
  p_plan jsonb,
  p_expected_total numeric(14, 2),
  p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  e record;
  v_plan_total numeric(14, 2);
  v_inst_bmr uuid; v_inst_amt numeric(14, 2); v_inst_status public.installment_status; v_inst_paid numeric(14, 2);
  v_dc_bmr uuid; v_dc_due numeric(14, 2); v_dc_paid numeric(14, 2); v_dc_status text;
  v_bp_bmr uuid; v_bp_amt numeric(14, 2); v_bp_received numeric(14, 2); v_bp_status public.bmr_property_status;
  v_has_active boolean;
  v_pay_bmr uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'apply_allocation_plan: a non-empty allocation plan is required';
  end if;

  -- the payment must belong to the same BMR as the allocations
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
      if e.amount <> v_inst_amt then
        raise exception 'apply_allocation_plan: installment % must be funded with its full amount (%)', e.target_id, v_inst_amt;
      end if;
      if v_inst_paid > 0 then
        raise exception 'apply_allocation_plan: installment % is already paid; it cannot be funded twice', e.target_id;
      end if;
      select exists (
        select 1 from public.payment_allocations
         where installment_id = e.target_id and status = 'ACTIVE'
      ) into v_has_active;
      if v_has_active then
        raise exception 'apply_allocation_plan: installment % already has an ACTIVE allocation (double-funding blocked)', e.target_id;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'INSTALLMENT', e.target_id, null, e.amount, 'ACTIVE', v_actor);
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
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'DEV_CHARGE', null, e.target_id, e.amount, 'ACTIVE', v_actor);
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
      if e.amount > v_bp_amt - v_bp_received then
        raise exception 'apply_allocation_plan: booking money over-allocated for plot link % (received % of %)', e.target_id, v_bp_received, v_bp_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.target_id, 'BOOKING', null, null, e.amount, 'ACTIVE', v_actor);
    else
      raise exception 'apply_allocation_plan: unknown allocation type %', e.type;
    end if;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- record_payment (FINANCIAL_RULES section 5) — admin-driven allocation.
-- ---------------------------------------------------------------------------
create or replace function public.record_payment(
  p_bmr_id uuid,
  p_amount numeric(14, 2),
  p_payment_date date,
  p_method public.payment_method,
  p_plan jsonb,
  p_actor_id uuid,
  p_receipt_number text default null,
  p_cheque_number text default null,
  p_cheque_date date default null,
  p_bank_name text default null,
  p_mobile_banking_provider text default null,
  p_transaction_reference text default null,
  p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment_id uuid;
  v_bmr_status public.bmr_status;
  v_number integer;
  v_plan_total numeric(14, 2);
begin
  v_actor := public.require_admin(p_actor_id);

  -- Lock the BMR first: this serializes ALL concurrent allocation attempts for
  -- this BMR (REQ 14 / CASE 12).
  select status, bmr_number into v_bmr_status, v_number
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'record_payment: BMR % does not exist', p_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'record_payment: BMR % is not active', p_bmr_id;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'record_payment: amount must be positive';
  end if;
  if p_payment_date is null or p_method is null then
    raise exception 'record_payment: payment_date and method are required';
  end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'record_payment: a non-empty allocation plan is required';
  end if;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_amount then
    raise exception 'record_payment: plan total (%) must equal the payment amount (%)', v_plan_total, p_amount;
  end if;

  insert into public.payments
    (bmr_id, receipt_number, amount, payment_date, method,
     cheque_number, cheque_date, bank_name, mobile_banking_provider, transaction_reference,
     notes, status, recorded_by)
  values
    (p_bmr_id, p_receipt_number, p_amount, p_payment_date, p_method,
     p_cheque_number, p_cheque_date, p_bank_name, p_mobile_banking_provider, p_transaction_reference,
     p_notes, 'ACTIVE', v_actor)
  returning id into v_payment_id;

  perform public.apply_allocation_plan(p_bmr_id, v_payment_id, p_plan, p_amount, v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'payments', v_payment_id,
    'payment of ' || p_amount || ' received for BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'amount', p_amount, 'payment_date', p_payment_date,
                       'method', p_method, 'plan', p_plan)
  );
  return v_payment_id;
end $$;

-- ---------------------------------------------------------------------------
-- early_settlement (FINANCIAL_RULES section 8) — pay off every remaining
-- target in one payment and complete the plots.
-- ---------------------------------------------------------------------------
create or replace function public.early_settlement(
  p_bmr_id uuid,
  p_amount numeric(14, 2),
  p_payment_date date,
  p_method public.payment_method,
  p_actor_id uuid,
  p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_status public.bmr_status;
  v_payment_id uuid;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  select status into v_status from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'early_settlement: BMR % is not active', p_bmr_id;
  end if;

  for r in
    select id, booking_money_amount - booking_money_received as rem
      from public.bmr_properties
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and booking_money_received < booking_money_amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'BOOKING', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', r.id);
    v_remaining := v_remaining + r.rem;
  end loop;
  for r in
    select id, amount from public.installments
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount = 0
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', r.amount, 'bmr_property_id', null);
    v_remaining := v_remaining + r.amount;
  end loop;
  for r in
    select id, amount_due - paid_amount as rem from public.development_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount_due
  loop
    v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;

  if p_amount is null or p_amount <> v_remaining then
    raise exception 'early_settlement: amount (%) must exactly equal the remaining balance (%)', p_amount, v_remaining;
  end if;

  v_payment_id := public.record_payment(p_bmr_id, p_amount, p_payment_date, p_method, v_plan, v_actor, p_notes => p_notes);

  update public.bmr_properties set status = 'COMPLETED' where bmr_id = p_bmr_id and status = 'ACTIVE';
  update public.properties set status = 'SOLD'
   where id in (select property_id from public.bmr_properties where bmr_id = p_bmr_id);

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_payment (FINANCIAL_RULES section 9)
-- ---------------------------------------------------------------------------
create or replace function public.cancel_payment(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_alloc record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'cancel_payment: payment % does not exist', p_payment_id;
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'cancel_payment: payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;

  for v_alloc in
    select a.id from public.payment_allocations a
     where a.payment_id = p_payment_id and a.status = 'ACTIVE'
     order by a.created_at, a.id
     for update
  loop
    update public.payment_allocations
       set status = 'REVERSED', reversed_at = now(), reversed_by_allocation_id = v_alloc.id
     where id = v_alloc.id;
    perform public.write_audit(v_actor, 'REVERSE', 'payment_allocations', v_alloc.id,
      'allocation reversed by payment cancellation', null, jsonb_build_object('status', 'REVERSED'));
  end loop;

  update public.payments set status = 'CANCELLED' where id = p_payment_id;
  perform public.write_audit(v_actor, 'CANCEL', 'payments', p_payment_id,
    coalesce(p_reason, 'payment cancelled'), v_payment, jsonb_build_object('status', 'CANCELLED'));
end $$;

-- ---------------------------------------------------------------------------
-- bounce_cheque (FINANCIAL_RULES section 10)
-- ---------------------------------------------------------------------------
create or replace function public.bounce_cheque(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_alloc record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'bounce_cheque: payment % does not exist', p_payment_id;
  end if;
  if v_payment->>'method' <> 'CHEQUE' then
    raise exception 'bounce_cheque: payment % is not a cheque (method %)', p_payment_id, v_payment->>'method';
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'bounce_cheque: payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;

  for v_alloc in
    select a.id from public.payment_allocations a
     where a.payment_id = p_payment_id and a.status = 'ACTIVE'
     order by a.created_at, a.id
     for update
  loop
    update public.payment_allocations
       set status = 'REVERSED', reversed_at = now(), reversed_by_allocation_id = v_alloc.id
     where id = v_alloc.id;
    perform public.write_audit(v_actor, 'REVERSE', 'payment_allocations', v_alloc.id,
      'allocation reversed by cheque bounce', null, jsonb_build_object('status', 'REVERSED'));
  end loop;

  update public.payments set status = 'BOUNCED', bounced_at = now(), bounce_reason = p_reason where id = p_payment_id;
  perform public.write_audit(v_actor, 'BOUNCE', 'payments', p_payment_id,
    coalesce(p_reason, 'cheque bounced'), v_payment, jsonb_build_object('status', 'BOUNCED'));
end $$;

-- ---------------------------------------------------------------------------
-- transfer_ownership (FINANCIAL_RULES section 11)
-- ---------------------------------------------------------------------------
create or replace function public.transfer_ownership(
  p_bmr_id uuid,
  p_new_owner_customer_id uuid,
  p_transfer_date date,
  p_actor_id uuid,
  p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_status public.bmr_status;
  v_current_id uuid;
  v_current_from timestamptz;
  v_old_owner uuid;
  v_new_oh_id uuid;
  v_ts timestamptz;
begin
  v_actor := public.require_admin(p_actor_id);
  select status into v_status from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'transfer_ownership: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'transfer_ownership: BMR % is not active', p_bmr_id;
  end if;
  if not exists (select 1 from public.customers where id = p_new_owner_customer_id and deleted_at is null) then
    raise exception 'transfer_ownership: new owner customer % does not exist', p_new_owner_customer_id;
  end if;
  if p_transfer_date is null then
    raise exception 'transfer_ownership: transfer_date is required';
  end if;

  select id, valid_from, owner_customer_id into v_current_id, v_current_from, v_old_owner
    from public.ownership_history
   where bmr_id = p_bmr_id and valid_to is null
   for update;
  if v_current_id is null then
    raise exception 'transfer_ownership: BMR % has no current ownership row (corrupt state)', p_bmr_id;
  end if;
  if v_old_owner = p_new_owner_customer_id then
    raise exception 'transfer_ownership: BMR % is already owned by that customer', p_bmr_id;
  end if;

  -- keep periods strictly ordered even if the transfer happens the same day as
  -- a previous period start
  v_ts := greatest(p_transfer_date::timestamptz, v_current_from + interval '1 microsecond');

  update public.ownership_history set valid_to = v_ts where id = v_current_id;

  insert into public.ownership_history (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by, notes)
  values (p_bmr_id, p_new_owner_customer_id, v_ts, null, 'transfer', v_actor, p_notes)
  returning id into v_new_oh_id;

  -- bmr_accounts.customer_id is kept in sync by trg_sync_bmr_current_owner.

  perform public.write_audit(
    v_actor, 'TRANSFER', 'ownership_history', v_new_oh_id,
    'ownership transferred',
    jsonb_build_object('bmr_id', p_bmr_id, 'from', v_old_owner, 'valid_to', v_ts),
    jsonb_build_object('bmr_id', p_bmr_id, 'to', p_new_owner_customer_id, 'valid_from', v_ts)
  );
  return v_new_oh_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_bmr (FINANCIAL_RULES section 12) — properties.status is deliberately
-- left untouched (REQ 11; exact post-cancellation status REQUIRES CLIENT
-- CONFIRMATION).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_bmr(p_bmr_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bmr jsonb;
  v_status public.bmr_status;
  v_number integer;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(b) into v_bmr from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'cancel_bmr: BMR % does not exist', p_bmr_id;
  end if;
  v_status := v_bmr->>'status';
  v_number := v_bmr->>'bmr_number';
  if v_status <> 'ACTIVE' then
    raise exception 'cancel_bmr: BMR % is not active', p_bmr_id;
  end if;

  update public.bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor where id = p_bmr_id;
  update public.installments set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.development_charges set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.bmr_properties set status = 'CANCELLED' where bmr_id = p_bmr_id and status = 'ACTIVE';

  perform public.write_audit(
    v_actor, 'CANCEL', 'bmr_accounts', p_bmr_id,
    'BMR ' || v_number || ' cancelled' || case when p_reason is null then '' else ' (' || p_reason || ')' end,
    v_bmr,
    jsonb_build_object('status', 'CANCELLED')
  );
end $$;

-- ---------------------------------------------------------------------------
-- refund_payment (FINANCIAL_RULES section 13.1) — proper financial reversal.
--
-- Refunds always cover WHOLE allocations: the selected ACTIVE allocations must
-- sum exactly to the refund amount, and each refund line reverses its full
-- allocation. Partial refunds are expressed as "refund a subset of the
-- payment's allocations", which keeps every cache and the ledger exact.
-- ---------------------------------------------------------------------------
create or replace function public.refund_payment(
  p_bmr_id uuid,
  p_payment_id uuid,
  p_amount numeric(14, 2),
  p_refund_date date,
  p_method public.payment_method,
  p_reason text,
  p_approved_by uuid,
  p_target_allocation_ids uuid[],
  p_actor_id uuid,
  p_cheque_number text default null,
  p_cheque_date date default null,
  p_bank_name text default null,
  p_mobile_banking_provider text default null,
  p_transaction_reference text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_refund_id uuid;
  v_pay_status public.payment_status;
  v_pay_bmr uuid;
  v_bmr_status public.bmr_status;
  v_refundable numeric(14, 2);
  v_sel_total numeric(14, 2);
  v_remaining numeric(14, 2);
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  perform public.assert_active_admin(p_approved_by);

  select status, bmr_id into v_pay_status, v_pay_bmr
    from public.payments where id = p_payment_id for update;
  if v_pay_bmr is null then
    raise exception 'refund_payment: payment % does not exist', p_payment_id;
  end if;
  if v_pay_bmr <> p_bmr_id then
    raise exception 'refund_payment: payment does not belong to BMR %', p_bmr_id;
  end if;
  if v_pay_status <> 'ACTIVE' then
    raise exception 'refund_payment: payment % is not ACTIVE (%); refunds only against ACTIVE payments', p_payment_id, v_pay_status;
  end if;

  select status into v_bmr_status from public.bmr_accounts where id = p_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'refund_payment: BMR % does not exist', p_bmr_id;
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'refund_payment: amount must be positive';
  end if;
  if p_refund_date is null or p_method is null or p_reason is null or p_approved_by is null then
    raise exception 'refund_payment: refund_date, method, reason and approved_by are required';
  end if;

  -- Net refundable = sum of ACTIVE (still-funded) allocations of the payment.
  -- A refund reverses its whole allocation, so an already-refunded allocation
  -- drops out of this sum and cannot be refunded again — this stays correct
  -- across MULTIPLE refunds of the same payment.
  select coalesce(sum(a.amount), 0) into v_refundable
    from public.payment_allocations a
   where a.payment_id = p_payment_id and a.status = 'ACTIVE';

  if p_amount > v_refundable then
    raise exception 'refund_payment: amount (%) exceeds net refundable (%) for payment %', p_amount, v_refundable, p_payment_id;
  end if;

  -- Selected targets must be ACTIVE allocations of this payment and must sum
  -- EXACTLY to the refund amount (whole-allocation refunds).
  select coalesce(sum(a.amount), 0) into v_sel_total
    from public.payment_allocations a
   where a.id = any(p_target_allocation_ids)
     and a.payment_id = p_payment_id
     and a.status = 'ACTIVE';
  if v_sel_total is distinct from p_amount then
    raise exception 'refund_payment: selected ACTIVE allocations (%) must sum exactly to the refund amount (%) (refunds cover whole allocations)', v_sel_total, p_amount;
  end if;

  insert into public.refunds
    (bmr_id, payment_id, amount, refund_date, method,
     cheque_number, cheque_date, bank_name, mobile_banking_provider, transaction_reference,
     reason, status, approved_by, recorded_by)
  values
    (p_bmr_id, p_payment_id, p_amount, p_refund_date, p_method,
     p_cheque_number, p_cheque_date, p_bank_name, p_mobile_banking_provider, p_transaction_reference,
     p_reason, 'ACTIVE', p_approved_by, v_actor)
  returning id into v_refund_id;

  -- Walk the selected allocations oldest-first. Each ACTIVE refund line
  -- reverses its whole payment_allocation (and the cache is recomputed) via
  -- trg_refund_reverses_alloc.
  v_remaining := p_amount;
  for r in
    select a.id, a.amount from public.payment_allocations a
     where a.id = any(p_target_allocation_ids)
       and a.payment_id = p_payment_id
       and a.status = 'ACTIVE'
     order by a.created_at, a.id
     for update
  loop
    if r.amount > v_remaining then
      raise exception 'refund_payment: allocation % (%) exceeds the remaining refund amount (%)', r.id, r.amount, v_remaining;
    end if;
    insert into public.refund_allocations (refund_id, payment_allocation_id, amount, status)
    values (v_refund_id, r.id, r.amount, 'ACTIVE');
    v_remaining := v_remaining - r.amount;
  end loop;
  if v_remaining <> 0 then
    raise exception 'refund_payment: refund amount % was not fully covered by the selected allocations', p_amount;
  end if;

  perform public.write_audit(
    v_actor, 'REFUND', 'refunds', v_refund_id,
    'refund of ' || p_amount || ' for payment ' || p_payment_id,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'payment_id', p_payment_id, 'amount', p_amount, 'reason', p_reason)
  );
  return v_refund_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_refund (FINANCIAL_RULES section 13.2) — e.g. a refund cheque bounces;
-- re-instates the reversed allocations in the same transaction.
--
-- Reversal restores allocations only while the underlying payment is still
-- ACTIVE — a bounced/cancelled payment can never receive restored allocations
-- (Stage 3.5 audit #7).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_refund(p_refund_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_refund jsonb;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(rf) into v_refund from public.refunds rf where id = p_refund_id for update;
  if v_refund is null then
    raise exception 'cancel_refund: refund % does not exist', p_refund_id;
  end if;
  if v_refund->>'status' <> 'ACTIVE' then
    raise exception 'cancel_refund: refund % is not ACTIVE', p_refund_id;
  end if;

  -- The refund's payment must still be ACTIVE, otherwise its allocations must
  -- not be restored (they were reversed by cancellation/bounce).
  if not exists (
    select 1 from public.payments p
     join public.refunds rf on rf.payment_id = p.id
    where rf.id = p_refund_id and p.status = 'ACTIVE'
  ) then
    raise exception 'cancel_refund: the refund''s payment is not ACTIVE; its allocations cannot be restored';
  end if;

  for r in
    select ra.id, ra.payment_allocation_id from public.refund_allocations ra
     where ra.refund_id = p_refund_id and ra.status = 'ACTIVE'
     order by ra.created_at, ra.id
     for update
  loop
    -- Mark the refund line reversed FIRST so the payment_allocations guard
    -- permits restoring the allocation to ACTIVE.
    update public.refund_allocations set status = 'REVERSED' where id = r.id;
    update public.payment_allocations
       set status = 'ACTIVE', reversed_by_refund_allocation_id = null
     where id = r.payment_allocation_id and status = 'REVERSED';
    perform public.write_audit(v_actor, 'REVERSE', 'refund_allocations', r.id,
      'refund line reversed (refund cancelled)', null, jsonb_build_object('status', 'REVERSED'));
  end loop;

  update public.refunds set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor where id = p_refund_id;
  perform public.write_audit(v_actor, 'CANCEL', 'refunds', p_refund_id,
    coalesce(p_reason, 'refund cancelled'), v_refund, jsonb_build_object('status', 'CANCELLED'));
end $$;

-- ---------------------------------------------------------------------------
-- edit_payment (FINANCIAL_RULES section 15) — preserve audit history, record
-- the ORIGINAL value, reverse the old allocations (never delete), re-allocate
-- the new amount per an admin plan. One transaction.
--
-- A payment that has ACTIVE refunds cannot be edited (Stage 3.5 audit #6).
-- ---------------------------------------------------------------------------
create or replace function public.edit_payment(
  p_payment_id uuid,
  p_new_amount numeric(14, 2),
  p_new_payment_date date,
  p_new_method public.payment_method,
  p_new_plan jsonb,
  p_actor_id uuid,
  p_new_receipt_number text default null,
  p_new_cheque_number text default null,
  p_new_cheque_date date default null,
  p_new_bank_name text default null,
  p_new_mobile_banking_provider text default null,
  p_new_transaction_reference text default null,
  p_new_notes text default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_bmr_id uuid;
  v_alloc record;
  v_plan_total numeric(14, 2);
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'edit_payment: payment % does not exist', p_payment_id;
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'edit_payment: payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;
  if exists (
    select 1 from public.refunds rf where rf.payment_id = p_payment_id and rf.status = 'ACTIVE'
  ) then
    raise exception 'edit_payment: payment % has ACTIVE refunds; cancel the refunds before editing the payment', p_payment_id;
  end if;
  if p_new_amount is null or p_new_amount <= 0 then
    raise exception 'edit_payment: amount must be positive';
  end if;
  if p_new_payment_date is null or p_new_method is null or p_new_plan is null then
    raise exception 'edit_payment: amount, date, method and a plan are required';
  end if;

  v_bmr_id := (v_payment->>'bmr_id')::uuid;
  perform 1 from public.bmr_accounts where id = v_bmr_id for update;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_new_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_new_amount then
    raise exception 'edit_payment: plan total (%) must equal the new payment amount (%)', v_plan_total, p_new_amount;
  end if;

  -- record the ORIGINAL value first (REQ 10)
  perform public.write_audit(v_actor, 'PAYMENT_EDIT', 'payments', p_payment_id,
    'editing payment ' || p_payment_id || ' from ' || (v_payment->>'amount'),
    v_payment, null);

  -- reverse the old allocations (history kept)
  for v_alloc in
    select a.id from public.payment_allocations a
     where a.payment_id = p_payment_id and a.status = 'ACTIVE'
     order by a.created_at, a.id
     for update
  loop
    update public.payment_allocations
       set status = 'REVERSED', reversed_at = now(), reversed_by_allocation_id = v_alloc.id
     where id = v_alloc.id;
  end loop;

  update public.payments set
    amount = p_new_amount,
    payment_date = p_new_payment_date,
    method = p_new_method,
    receipt_number = p_new_receipt_number,
    cheque_number = p_new_cheque_number,
    cheque_date = p_new_cheque_date,
    bank_name = p_new_bank_name,
    mobile_banking_provider = p_new_mobile_banking_provider,
    transaction_reference = p_new_transaction_reference,
    notes = p_new_notes
   where id = p_payment_id;

  perform public.apply_allocation_plan(v_bmr_id, p_payment_id, p_new_plan, p_new_amount, v_actor);

  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id;
  perform public.write_audit(v_actor, 'PAYMENT_EDIT', 'payments', p_payment_id,
    'payment ' || p_payment_id || ' updated', null, v_payment);
end $$;

-- ---------------------------------------------------------------------------
-- rebuild_bmr_caches — recompute every cache of a BMR from the authoritative
-- allocation history (REQ 13 honesty rule; used to repair any drift).
-- ---------------------------------------------------------------------------
create or replace function public.rebuild_bmr_caches(p_bmr_id uuid, p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  update public.installments i
     set paid_amount = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.installment_id = i.id and a.status = 'ACTIVE'), 0)
   where i.bmr_id = p_bmr_id;
  update public.development_charges d
     set paid_amount = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.development_charge_id = d.id and a.status = 'ACTIVE'), 0)
   where d.bmr_id = p_bmr_id;
  update public.bmr_properties b
     set booking_money_received = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.bmr_property_id = b.id and a.status = 'ACTIVE' and a.allocation_type = 'BOOKING'), 0)
   where b.bmr_id = p_bmr_id;
end $$;

-- ---------------------------------------------------------------------------
-- Execution permissions:
--   * PUBLIC EXECUTE is revoked from EVERY SECURITY DEFINER function (main
--     financial functions AND helpers) — the default PUBLIC grant is never
--     relied on.
--   * `authenticated` (a signed-in session) may invoke them; the functions
--     themselves require an active ADMIN bound to auth.uid().
--   * `anon` has no EXECUTE anywhere.
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    -- main financial functions
    'create_bmr(uuid,uuid,numeric,uuid)',
    'generate_installments(uuid,uuid)',
    'link_plot_to_bmr(uuid,uuid,date,numeric,uuid)',
    'record_payment(uuid,numeric,date,public.payment_method,jsonb,uuid,text,text,date,text,text,text,text)',
    'early_settlement(uuid,numeric,date,public.payment_method,uuid,text)',
    'cancel_payment(uuid,text,uuid)',
    'bounce_cheque(uuid,text,uuid)',
    'transfer_ownership(uuid,uuid,date,uuid,text)',
    'cancel_bmr(uuid,text,uuid)',
    'refund_payment(uuid,uuid,numeric,date,public.payment_method,text,uuid,uuid[],uuid,text,date,text,text,text)',
    'cancel_refund(uuid,text,uuid)',
    'edit_payment(uuid,numeric,date,public.payment_method,jsonb,uuid,text,text,date,text,text,text,text)',
    -- SECURITY DEFINER helpers used by the above (must not be PUBLIC-callable)
    'require_admin(uuid)',
    'assert_active_admin(uuid)',
    'write_audit(uuid,text,text,uuid,text,jsonb,jsonb)',
    'apply_allocation_plan(uuid,uuid,jsonb,numeric,uuid)',
    'rebuild_bmr_caches(uuid,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
