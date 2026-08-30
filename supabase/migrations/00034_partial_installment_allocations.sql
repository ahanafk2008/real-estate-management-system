-- ---------------------------------------------------------------------------
-- 00034: Allow partial installment allocations
--
-- Client-confirmed change of the business rule "an installment is wholly paid
-- or wholly unpaid" (docs/BUSINESS_RULES.md "Installments"). A payment can now
-- be distributed sequentially across installments, funding each installment's
-- remaining balance (amount - paid_amount) in schedule order, so a payment of
-- 6,000 against 5,000 installments becomes installment 1 = 5,000 and
-- installment 2 = 1,000.
--
-- apply_allocation_plan: the INSTALLMENT branch no longer demands the full
-- installment amount and no longer rejects installments that already carry
-- allocations. Instead the allocation is capped at the installment's remaining
-- balance (amount - paid_amount). The paid_amount cache is derived from ACTIVE
-- allocations by the 00011 triggers and the installment row is locked
-- (for update), so the cap also blocks double-funding races.
--
-- early_settlement: builds its plan from remaining balances instead of
-- assuming wholly-unpaid installments, so it keeps working once partial
-- installment payments exist. Behaviour is otherwise unchanged (00033).
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- apply_allocation_plan (partial-installment version)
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
  v_pay_bmr uuid;
begin
  v_actor := public.require_admin(p_actor_id);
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
-- early_settlement (plan built from remaining balances; unchanged 00033
-- behaviour otherwise)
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'early_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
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
end $$;
