-- 00024: rewrite every SECURITY DEFINER financial function to enforce ownership.
--
-- This is the security boundary the application cannot bypass: every function
-- in 00012 + 00019 is re-created with an explicit `public.owns_*` check at
-- the top, AFTER the existing `require_admin` / consistency checks. Financial
-- integrity rules (immutability, cache verification, no-delete triggers) are
-- preserved exactly as in 00011 / 00012 / 00019.
--
-- We re-create functions (not just amend) so the change is reviewable as a
-- single file. Each function's diff vs the original is the added ownership
-- gate; everything else is identical.

-- ---------------------------------------------------------------------------
-- write_audit: also stamps owner_id = auth.uid() and refuses if the actor is
-- not the authenticated session.
-- ---------------------------------------------------------------------------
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
  v_session := auth.uid();
  if v_session is null or p_actor_id is distinct from v_session then
    raise exception 'write_audit: actor must equal the authenticated session (auth.uid())';
  end if;
  insert into public.audit_logs (actor_id, owner_id, action, entity_type, entity_id, summary, old_values, new_values)
  values (p_actor_id, v_session, p_action, p_entity_type, p_entity_id, p_summary, p_old_values, p_new_values);
end $$;

-- ---------------------------------------------------------------------------
-- create_bmr
-- ---------------------------------------------------------------------------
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
  if not public.owns_customer(p_customer_id) then
    raise exception 'create_bmr: customer % is not owned by the authenticated user', p_customer_id;
  end if;
  if not public.owns_project(p_project_id) then
    raise exception 'create_bmr: project % is not owned by the authenticated user', p_project_id;
  end if;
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

  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status, owner_id)
  values (p_project_id, p_customer_id, 50, p_installment_amount, 'ACTIVE', v_actor)
  returning id into v_bmr_id;

  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;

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
-- generate_installments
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'generate_installments: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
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
-- link_plot_to_bmr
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'link_plot_to_bmr: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if not public.owns_property(p_property_id) then
    raise exception 'link_plot_to_bmr: property % is not owned by the authenticated user', p_property_id;
  end if;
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
-- record_payment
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'record_payment: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;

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
-- early_settlement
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

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_payment
-- ---------------------------------------------------------------------------
create or replace function public.cancel_payment(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_bmr_id uuid;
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
-- bounce_cheque
-- ---------------------------------------------------------------------------
create or replace function public.bounce_cheque(p_payment_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_payment jsonb;
  v_bmr_id uuid;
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
-- transfer_ownership (transfers BMR ownership between customers of the SAME user)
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'transfer_ownership: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if not public.owns_customer(p_new_owner_customer_id) then
    raise exception 'transfer_ownership: new owner customer % is not owned by the authenticated user', p_new_owner_customer_id;
  end if;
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

  v_ts := greatest(p_transfer_date::timestamptz, v_current_from + interval '1 microsecond');

  update public.ownership_history set valid_to = v_ts where id = v_current_id;

  insert into public.ownership_history (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by, notes)
  values (p_bmr_id, p_new_owner_customer_id, v_ts, null, 'transfer', v_actor, p_notes)
  returning id into v_new_oh_id;

  perform public.write_audit(
    v_actor, 'TRANSFER', 'ownership_history', v_new_oh_id,
    'ownership transferred',
    jsonb_build_object('bmr_id', p_bmr_id, 'from', v_old_owner, 'valid_to', v_ts),
    jsonb_build_object('bmr_id', p_bmr_id, 'to', p_new_owner_customer_id, 'valid_from', v_ts)
  );
  return v_new_oh_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_bmr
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
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'cancel_bmr: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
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
-- refund_payment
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
-- cancel_refund
-- ---------------------------------------------------------------------------
create or replace function public.cancel_refund(p_refund_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_refund jsonb;
  v_bmr_id uuid;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  select to_jsonb(rf) into v_refund from public.refunds rf where id = p_refund_id for update;
  if v_refund is null then
    raise exception 'cancel_refund: refund % does not exist', p_refund_id;
  end if;
  v_bmr_id := (v_refund->>'bmr_id')::uuid;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'cancel_refund: refund % is not owned by the authenticated user', p_refund_id;
  end if;
  if v_refund->>'status' <> 'ACTIVE' then
    raise exception 'cancel_refund: refund % is not ACTIVE', p_refund_id;
  end if;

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
-- edit_payment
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

  perform 1 from public.bmr_accounts where id = v_bmr_id for update;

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
-- rebuild_bmr_caches
-- ---------------------------------------------------------------------------
create or replace function public.rebuild_bmr_caches(p_bmr_id uuid, p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'rebuild_bmr_caches: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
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
-- apply_allocation_plan (helper) — also gated by ownership of the BMR.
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
-- remove_*: every removal function re-checks ownership of the target row.
-- ---------------------------------------------------------------------------

-- remove_customer
create or replace function public.remove_customer(p_customer_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_customer jsonb;
  v_bmr_active_count int;
  v_ownership_current_count int;
  v_nominee_active_count int;
  v_doc_current_count int;
  v_nominee_ids uuid[];
  v_doc_ids uuid[];
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_customer(p_customer_id) then
    raise exception 'remove_customer: customer % is not owned by the authenticated user', p_customer_id;
  end if;

  select to_jsonb(c) into v_customer
  from public.customers c
  where c.id = p_customer_id
  for update;
  if v_customer is null then
    raise exception 'remove_customer: customer % does not exist', p_customer_id;
  end if;
  if (v_customer->>'deleted_at') is not null then
    raise exception 'remove_customer: customer % is already removed', p_customer_id;
  end if;

  select count(*) into v_bmr_active_count
  from public.bmr_accounts
  where customer_id = p_customer_id and status = 'ACTIVE';
  if v_bmr_active_count > 0 then
    raise exception 'remove_customer: customer has % active BMR account(s); cannot remove', v_bmr_active_count;
  end if;

  select count(*) into v_ownership_current_count
  from public.ownership_history
  where owner_customer_id = p_customer_id and valid_to is null;
  if v_ownership_current_count > 0 then
    raise exception 'remove_customer: customer has % current ownership record(s); ownership must be transferred first', v_ownership_current_count;
  end if;

  select array_agg(id) into v_nominee_ids
  from public.nominees
  where customer_id = p_customer_id and deleted_at is null;
  select array_agg(id) into v_doc_ids
  from public.customer_documents
  where customer_id = p_customer_id and is_current = true;

  if v_nominee_ids is not null and array_length(v_nominee_ids, 1) > 0 then
    update public.nominees
    set deleted_at = now(), deleted_by = v_actor
    where id = any(v_nominee_ids);
  end if;
  if v_doc_ids is not null and array_length(v_doc_ids, 1) > 0 then
    update public.customer_documents
    set is_current = false, deleted_at = now(), deleted_by = v_actor
    where id = any(v_doc_ids);
  end if;

  update public.customers
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_actor
  where id = p_customer_id;

  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
  values ('customers', p_customer_id, v_customer - 'deleted_at' - 'deleted_by', v_actor, v_actor);

  perform public.write_audit(
    v_actor, 'REMOVE', 'customers', p_customer_id,
    'customer ' || (v_customer->>'full_name') || ' removed',
    v_customer,
    jsonb_build_object(
      'status', 'ARCHIVED',
      'deleted_at', now(),
      'deleted_by', v_actor,
      'cascade_removed_nominees', coalesce(array_length(v_nominee_ids, 1), 0),
      'cascade_removed_documents', coalesce(array_length(v_doc_ids, 1), 0)
    )
  );
end $$;

-- remove_project
create or replace function public.remove_project(p_project_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_project jsonb;
  v_bmr_active_count int;
  v_prop_booked_count int;
  v_prop_sold_count int;
  v_prop_available_ids uuid[];
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_project(p_project_id) then
    raise exception 'remove_project: project % is not owned by the authenticated user', p_project_id;
  end if;

  select to_jsonb(p) into v_project
  from public.projects p
  where p.id = p_project_id
  for update;
  if v_project is null then
    raise exception 'remove_project: project % does not exist', p_project_id;
  end if;
  if (v_project->>'deleted_at') is not null then
    raise exception 'remove_project: project % is already removed', p_project_id;
  end if;
  if (v_project->>'status') = 'ARCHIVED' then
    raise exception 'remove_project: project % is already archived', p_project_id;
  end if;

  select count(*) into v_bmr_active_count
  from public.bmr_accounts
  where project_id = p_project_id and status = 'ACTIVE';
  if v_bmr_active_count > 0 then
    raise exception 'remove_project: project has % active BMR account(s); all BMRs must be cancelled first', v_bmr_active_count;
  end if;

  select count(*) into v_prop_booked_count
  from public.properties
  where project_id = p_project_id and status = 'BOOKED' and deleted_at is null;
  if v_prop_booked_count > 0 then
    raise exception 'remove_project: project has % booked propert(ies); linked BMRs must be cancelled first', v_prop_booked_count;
  end if;

  select count(*) into v_prop_sold_count
  from public.properties
  where project_id = p_project_id and status = 'SOLD' and deleted_at is null;
  if v_prop_sold_count > 0 then
    raise exception 'remove_project: project has % sold propert(ies) with completed BMRs; these are permanent records', v_prop_sold_count;
  end if;

  select array_agg(id) into v_prop_available_ids
  from public.properties
  where project_id = p_project_id and status = 'AVAILABLE' and deleted_at is null;

  if v_prop_available_ids is not null and array_length(v_prop_available_ids, 1) > 0 then
    update public.properties
    set deleted_at = now(), deleted_by = v_actor
    where id = any(v_prop_available_ids);

    insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
    select 'properties', p.id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_actor, v_actor
    from public.properties p
    where p.id = any(v_prop_available_ids);
  end if;

  update public.projects
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_actor
  where id = p_project_id;

  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
  values ('projects', p_project_id, v_project - 'deleted_at' - 'deleted_by', v_actor, v_actor);

  perform public.write_audit(
    v_actor, 'REMOVE', 'projects', p_project_id,
    'project ' || (v_project->>'name') || ' removed',
    v_project,
    jsonb_build_object(
      'status', 'ARCHIVED',
      'deleted_at', now(),
      'deleted_by', v_actor,
      'cascade_removed_properties', coalesce(array_length(v_prop_available_ids, 1), 0)
    )
  );
end $$;

-- remove_property
create or replace function public.remove_property(p_property_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_property jsonb;
  v_bmr_active_link_count int;
  v_bmr_total_link_count int;
  v_prop_status text;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_property(p_property_id) then
    raise exception 'remove_property: property % is not owned by the authenticated user', p_property_id;
  end if;

  select to_jsonb(p) into v_property
  from public.properties p
  where p.id = p_property_id
  for update;
  if v_property is null then
    raise exception 'remove_property: property % does not exist', p_property_id;
  end if;
  if (v_property->>'deleted_at') is not null then
    raise exception 'remove_property: property % is already removed', p_property_id;
  end if;

  v_prop_status := v_property->>'status';
  if v_prop_status <> 'AVAILABLE' then
    raise exception 'remove_property: property % is % (only AVAILABLE properties can be removed)', p_property_id, v_prop_status;
  end if;

  select count(*) into v_bmr_active_link_count
  from public.bmr_properties
  where property_id = p_property_id and status = 'ACTIVE';
  if v_bmr_active_link_count > 0 then
    raise exception 'remove_property: property % has % active BMR link(s); BMR(s) must be cancelled first', p_property_id, v_bmr_active_link_count;
  end if;

  select count(*) into v_bmr_total_link_count
  from public.bmr_properties
  where property_id = p_property_id;
  if v_bmr_total_link_count > 0 then
    raise exception 'remove_property: property % has BMR history (% link(s)); cannot be removed', p_property_id, v_bmr_total_link_count;
  end if;

  update public.properties
  set deleted_at = now(), deleted_by = v_actor
  where id = p_property_id;

  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
  values ('properties', p_property_id, v_property - 'deleted_at' - 'deleted_by', v_actor, v_actor);

  perform public.write_audit(
    v_actor, 'REMOVE', 'properties', p_property_id,
    'property ' || (v_property->>'plot_number') || ' removed',
    v_property,
    jsonb_build_object('status', v_prop_status, 'deleted_at', now(), 'deleted_by', v_actor)
  );
end $$;

-- remove_customer_document
create or replace function public.remove_customer_document(p_document_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; v_document jsonb;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_source_row('customer_documents', p_document_id) then
    raise exception 'remove_customer_document: document % is not owned by the authenticated user', p_document_id;
  end if;
  select to_jsonb(d) into v_document from public.customer_documents d where d.id = p_document_id for update;
  if v_document is null then raise exception 'remove_customer_document: document % does not exist', p_document_id; end if;
  if (v_document->>'deleted_at') is not null then raise exception 'remove_customer_document: document % is already removed', p_document_id; end if;
  update public.customer_documents set is_current = false, deleted_at = now(), deleted_by = v_actor where id = p_document_id;
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
  values ('customer_documents', p_document_id, v_document - 'deleted_at' - 'deleted_by', v_actor, v_actor);
  perform public.write_audit(v_actor, 'REMOVE', 'customer_documents', p_document_id,
    'customer document ' || (v_document->>'original_filename') || ' removed',
    v_document, jsonb_build_object('is_current', false, 'deleted_at', now(), 'deleted_by', v_actor));
end $$;

-- remove_bmr_document
create or replace function public.remove_bmr_document(p_document_id uuid, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid; v_document jsonb;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_source_row('bmr_documents', p_document_id) then
    raise exception 'remove_bmr_document: document % is not owned by the authenticated user', p_document_id;
  end if;
  select to_jsonb(d) into v_document from public.bmr_documents d where d.id = p_document_id for update;
  if v_document is null then raise exception 'remove_bmr_document: document % does not exist', p_document_id; end if;
  if (v_document->>'deleted_at') is not null then raise exception 'remove_bmr_document: document % is already removed', p_document_id; end if;
  update public.bmr_documents set is_current = false, deleted_at = now(), deleted_by = v_actor where id = p_document_id;
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by, owner_id)
  values ('bmr_documents', p_document_id, v_document - 'deleted_at' - 'deleted_by', v_actor, v_actor);
  perform public.write_audit(v_actor, 'REMOVE', 'bmr_documents', p_document_id,
    'bmr document ' || (v_document->>'original_filename') || ' removed',
    v_document, jsonb_build_object('is_current', false, 'deleted_at', now(), 'deleted_by', v_actor));
end $$;

-- ---------------------------------------------------------------------------
-- Re-grant EXECUTE on every recreated function (00012 / 00019 grants are
-- preserved; this is a defensive re-grant in case a function signature changed).
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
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
    'require_admin(uuid)',
    'assert_active_admin(uuid)',
    'write_audit(uuid,text,text,uuid,text,jsonb,jsonb)',
    'apply_allocation_plan(uuid,uuid,jsonb,numeric,uuid)',
    'rebuild_bmr_caches(uuid,uuid)',
    'remove_customer(uuid,uuid)',
    'remove_project(uuid,uuid)',
    'remove_property(uuid,uuid)',
    'remove_customer_document(uuid,uuid)',
    'remove_bmr_document(uuid,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
