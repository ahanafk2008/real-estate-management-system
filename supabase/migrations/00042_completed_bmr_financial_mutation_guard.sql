-- 00042: Phase 2A — completed-BMR protection for ordinary payment mutations.
--
-- The Phase 2 investigation proved that ordinary financial mutation RPCs could
-- still financially alter a COMPLETED BMR (producing e.g. BMR = COMPLETED +
-- properties = SOLD + v_bmr_ledger.remaining > 0). This migration adds the
-- database-level guard:
--
--   Ordinary payment financial mutations are allowed only while the BMR is
--   ACTIVE.
--
-- The four functions below (edit_payment, cancel_payment, bounce_cheque,
-- refund_payment) are REDEFINED — same signatures, SECURITY DEFINER, search_path
-- and grants, same business logic — with one new ACTIVE-BMR status check placed
-- BEFORE any allocation reversal / payment update / re-planning / refund
-- creation / cache change / audit write. ADMIN/ownership checks, locking,
-- allocation validation, refund limits, audit behaviour and cache synchronisation
-- for ACTIVE BMRs are preserved verbatim.
--
-- OUT OF SCOPE (intentionally NOT modified): early_settlement, record_payment,
-- cancel_refund, correct_bmr_financials, edit_development_charge,
-- edit_installment_schedule, edit_bmr_property_booking_money,
-- rebuild_bmr_caches, v_bmr_ledger, settlement identity, payment/refund
-- allocation semantics.

-- ---------------------------------------------------------------------------
-- cancel_payment — requires an ACTIVE BMR.
-- ---------------------------------------------------------------------------
create or replace function public.cancel_payment(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_bmr_id uuid;
  v_bmr_status public.bmr_status;
  v_alloc record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'cancel_payment: payment % does not exist', p_payment_id;
  end if;
  v_bmr_id := (v_payment->>'bmr_id')::uuid;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'cancel_payment: payment % is not owned by the authenticated user', p_payment_id;
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'cancel_payment: payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;

  -- Phase 2A guard: a COMPLETED (or otherwise non-ACTIVE) BMR rejects the
  -- cancellation before any allocation reversal or audit write.
  select status into v_bmr_status from public.bmr_accounts where id = v_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'cancel_payment: BMR % does not exist', v_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'cancel_payment: BMR % is not ACTIVE (%)', v_bmr_id, v_bmr_status;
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
-- bounce_cheque — keeps the existing CHEQUE-method validation; now also
-- requires an ACTIVE BMR.
-- ---------------------------------------------------------------------------
create or replace function public.bounce_cheque(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_bmr_id uuid;
  v_bmr_status public.bmr_status;
  v_alloc record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'bounce_cheque: payment % does not exist', p_payment_id;
  end if;
  v_bmr_id := (v_payment->>'bmr_id')::uuid;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'bounce_cheque: payment % is not owned by the authenticated user', p_payment_id;
  end if;
  if v_payment->>'method' <> 'CHEQUE' then
    raise exception 'bounce_cheque: payment % is not a cheque (method %)', p_payment_id, v_payment->>'method';
  end if;
  if v_payment->>'status' <> 'ACTIVE' then
    raise exception 'bounce_cheque: payment % is not ACTIVE (%)', p_payment_id, v_payment->>'status';
  end if;

  -- Phase 2A guard: a COMPLETED (or otherwise non-ACTIVE) BMR rejects the
  -- bounce before any allocation reversal or audit write.
  select status into v_bmr_status from public.bmr_accounts where id = v_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'bounce_cheque: BMR % does not exist', v_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'bounce_cheque: BMR % is not ACTIVE (%)', v_bmr_id, v_bmr_status;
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
-- refund_payment — now also requires an ACTIVE BMR.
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'refund_payment: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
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

  -- Phase 2A guard: a COMPLETED (or otherwise non-ACTIVE) BMR rejects the
  -- refund before the refund row / refund allocation lines / reversal-trigger
  -- effects / cache changes / audit write.
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'refund_payment: BMR % is not ACTIVE (%)', p_bmr_id, v_bmr_status;
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'refund_payment: amount must be positive';
  end if;
  if p_refund_date is null or p_method is null or p_reason is null or p_approved_by is null then
    raise exception 'refund_payment: refund_date, method, reason and approved_by are required';
  end if;

  select coalesce(sum(a.amount), 0) into v_refundable
    from public.payment_allocations a
   where a.payment_id = p_payment_id and a.status = 'ACTIVE';

  if p_amount > v_refundable then
    raise exception 'refund_payment: amount (%) exceeds net refundable (%) for payment %', p_amount, v_refundable, p_payment_id;
  end if;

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
-- edit_payment — now also requires an ACTIVE BMR.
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
  v_bmr_status public.bmr_status;
  v_alloc record;
  v_plan_total numeric(14, 2);
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(p) into v_payment from public.payments p where id = p_payment_id for update;
  if v_payment is null then
    raise exception 'edit_payment: payment % does not exist', p_payment_id;
  end if;
  v_bmr_id := (v_payment->>'bmr_id')::uuid;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_payment: payment % is not owned by the authenticated user', p_payment_id;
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

  -- Lock the BMR row and apply the Phase 2A guard: a COMPLETED (or otherwise
  -- non-ACTIVE) BMR rejects the edit before the plan validation, the audit
  -- writes, the allocation reversal and the re-planning.
  select status into v_bmr_status from public.bmr_accounts where id = v_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'edit_payment: BMR % does not exist', v_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'edit_payment: BMR % is not ACTIVE (%)', v_bmr_id, v_bmr_status;
  end if;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_new_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_new_amount then
    raise exception 'edit_payment: plan total (%) must equal the new payment amount (%)', v_plan_total, p_new_amount;
  end if;

  perform public.write_audit(v_actor, 'PAYMENT_EDIT', 'payments', p_payment_id,
    'editing payment ' || p_payment_id || ' from ' || (v_payment->>'amount'),
    v_payment, null);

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
-- Execution permissions: preserve the pre-existing ACL pattern used by every
-- financial-function migration (EXECUTE revoked from PUBLIC, granted to
-- authenticated). CREATE OR REPLACE carries the existing ACLs over; these
-- statements re-assert them explicitly, matching migrations 00037/00039.
-- ---------------------------------------------------------------------------
revoke all on function public.cancel_payment(uuid, text, uuid) from public;
grant execute on function public.cancel_payment(uuid, text, uuid) to authenticated;

revoke all on function public.bounce_cheque(uuid, text, uuid) from public;
grant execute on function public.bounce_cheque(uuid, text, uuid) to authenticated;

revoke all on function public.refund_payment(uuid, uuid, numeric, date, public.payment_method, text, uuid, uuid[], uuid, text, date, text, text, text) from public;
grant execute on function public.refund_payment(uuid, uuid, numeric, date, public.payment_method, text, uuid, uuid[], uuid, text, date, text, text, text) to authenticated;

revoke all on function public.edit_payment(uuid, numeric, date, public.payment_method, jsonb, uuid, text, text, date, text, text, text, text) from public;
grant execute on function public.edit_payment(uuid, numeric, date, public.payment_method, jsonb, uuid, text, text, date, text, text, text, text) to authenticated;