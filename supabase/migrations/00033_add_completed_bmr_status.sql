-- ---------------------------------------------------------------------------
-- 00033: Add COMPLETED to bmr_status enum and fix early_settlement
--
-- The early_settlement function completes the BMR by:
--   * setting bmr_properties to COMPLETED
--   * setting properties to SOLD
--   * recording a STATUS_CHANGE audit with intended BMR status COMPLETED
-- but it never updated bmr_accounts.status because the enum lacked COMPLETED.
-- This migration adds the enum value and updates early_settlement to set
-- bmr_accounts.status = 'COMPLETED' in the same transaction.
-- ---------------------------------------------------------------------------

-- Add COMPLETED to the bmr_status enum
alter type public.bmr_status add value 'COMPLETED';

-- ---------------------------------------------------------------------------
-- early_settlement (redefined with COMPLETED status update)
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
  update public.bmr_accounts set status = 'COMPLETED' where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $$;