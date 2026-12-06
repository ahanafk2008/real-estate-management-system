-- ============================================================================
-- 00082 rollback — bmr_accounts.bmr_number text -> integer.
--
-- SAFE only while every stored value is numeric. After any non-numeric value
-- exists ('315/1908'), a text->integer rollback is LOSSY: restore the
-- pre-migration backup instead.
--
-- Restores: the old per-owner unique index, the original RPC bodies (including
-- the 4-argument create_bmr), and the three views with an integer column.
-- ============================================================================

do $$
begin
  if exists (
    select 1 from public.bmr_accounts
     where bmr_number is null or bmr_number !~ '^[0-9]+$'
  ) then
    raise exception '00082 rollback: a non-numeric bmr_number exists; restore the pre-migration backup instead (type rollback would be lossy)';
  end if;
end $$;

drop view if exists public.v_bmr_ledger;
drop view if exists public.v_installments_with_payment_state;
drop view if exists public.v_development_charges_with_payment_state;

drop index if exists public.uq_bmr_number_key_per_user;
alter table public.bmr_accounts drop column if exists bmr_number_key;
alter table public.bmr_accounts drop constraint if exists bmr_number_shape;

alter table public.bmr_accounts alter column bmr_number drop default;
alter table public.bmr_accounts
  alter column bmr_number type integer using bmr_number::integer;
alter table public.bmr_accounts
  alter column bmr_number set default nextval('public.bmr_number_seq');

create unique index uq_bmr_number_per_user
  on public.bmr_accounts (owner_id, bmr_number);

drop function if exists public.create_bmr(uuid, uuid, numeric, uuid, text);

CREATE OR REPLACE FUNCTION public.create_bmr(p_customer_id uuid, p_project_id uuid, p_installment_amount numeric, p_actor_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_bmr_id uuid;
  v_number integer;
  v_project_active boolean;
  v_count int;
  i int;
begin
  v_actor := public.require_company_member(p_actor_id);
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
end $function$
;

-- @@ restore pre-00082: record_payment @@
CREATE OR REPLACE FUNCTION public.record_payment(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_plan jsonb, p_actor_id uuid, p_receipt_number text DEFAULT NULL::text, p_cheque_number text DEFAULT NULL::text, p_cheque_date date DEFAULT NULL::date, p_bank_name text DEFAULT NULL::text, p_mobile_banking_provider text DEFAULT NULL::text, p_transaction_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_payment_id uuid;
  v_bmr_status public.bmr_status;
  v_number integer;
  v_plan_total numeric(14, 2);
begin
  v_actor := public.require_company_member(p_actor_id);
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
end $function$
;

-- @@ restore pre-00082: cancel_bmr @@
CREATE OR REPLACE FUNCTION public.cancel_bmr(p_bmr_id uuid, p_reason text, p_actor_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  -- F-A guard: a BMR that still holds refundable/paid customer money (any
  -- ACTIVE payment allocation) cannot be cancelled. The paid money must be
  -- returned through the existing refund_payment path first; once the
  -- allocations are REVERSED the check passes. No mutation happens here.
  if exists (
    select 1 from public.payment_allocations a
     where a.bmr_id = p_bmr_id and a.status = 'ACTIVE'
  ) then
    raise exception 'cancel_bmr: BMR % cannot be cancelled while refundable/paid customer money remains. Refund the applicable payments first', p_bmr_id;
  end if;

  update public.bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor where id = p_bmr_id;
  update public.installments set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.development_charges set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  -- Only currently-ACTIVE zero-paid charges are voided; already-voided rows
  -- must stay untouched (the guard forbids editing them at all).
  update public.registration_charges set status = 'CANCELLED', updated_by = v_actor where bmr_id = p_bmr_id and paid_amount = 0 and status = 'ACTIVE';
  update public.bmr_properties set status = 'CANCELLED' where bmr_id = p_bmr_id and status = 'ACTIVE';

  perform public.write_audit(
    v_actor, 'CANCEL', 'bmr_accounts', p_bmr_id,
    'BMR ' || v_number || ' cancelled' || case when p_reason is null then '' else ' (' || p_reason || ')' end,
    v_bmr,
    jsonb_build_object('status', 'CANCELLED')
  );
end $function$
;

-- @@ restore pre-00082: create_development_charge @@
CREATE OR REPLACE FUNCTION public.create_development_charge(p_bmr_id uuid, p_label text, p_amount_due numeric, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_number integer;
  v_status public.bmr_status;
  v_charge_id uuid;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'create_development_charge: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = p_bmr_id;
  if v_number is null then
    raise exception 'create_development_charge: BMR % does not exist', p_bmr_id;
  end if;
  -- F-B: development-charge creation is allowed ONLY while the BMR is ACTIVE
  -- (COMPLETED and CANCELLED are both rejected).
  if v_status <> 'ACTIVE' then
    raise exception 'create_development_charge: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if p_amount_due is null or p_amount_due <= 0 then
    raise exception 'create_development_charge: amount must be positive';
  end if;

  insert into public.development_charges
    (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values
    (p_bmr_id, null, p_label, p_amount_due, 0, 'ACTIVE')
  returning id into v_charge_id;

  perform public.write_audit(
    v_actor, 'CREATE', 'development_charges', v_charge_id,
    'development charge of ' || p_amount_due || ' added to BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'label', p_label, 'amount_due', p_amount_due)
  );
  return v_charge_id;
end $function$
;

-- @@ restore pre-00082: edit_development_charge @@
CREATE OR REPLACE FUNCTION public.edit_development_charge(p_charge_id uuid, p_label text, p_amount_due numeric, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_paid numeric(14, 2); v_status public.bmr_status;
begin
  v_actor := public.require_company_member(p_actor_id);
  select bmr_id, paid_amount, to_jsonb(dc) into v_bmr_id, v_paid, v_old
    from public.development_charges dc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'edit_development_charge: development charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_development_charge: development charge % is not owned by the authenticated user', p_charge_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any charge update or audit.
  select status into v_status from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'edit_development_charge: BMR % does not exist', v_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'edit_development_charge: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;

  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_amount_due is null or p_amount_due <= 0 then
    raise exception 'edit_development_charge: amount must be positive';
  end if;
  if p_amount_due < v_paid then
    raise exception 'edit_development_charge: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_amount_due, v_paid;
  end if;

  update public.development_charges
     set label = p_label,
         amount_due = p_amount_due
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'development_charges', p_charge_id,
    'development charge on BMR ' || v_number || ' updated'
      || case when p_reason is null or p_reason = '' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('label', p_label, 'amount_due', p_amount_due));
end $function$
;

-- @@ restore pre-00082: create_registration_charge @@
CREATE OR REPLACE FUNCTION public.create_registration_charge(p_bmr_id uuid, p_charge_type text, p_description text, p_amount numeric, p_due_date date DEFAULT NULL::date, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_number integer;
  v_status public.bmr_status;
  v_charge_id uuid;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'create_registration_charge: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = p_bmr_id;
  if v_number is null then
    raise exception 'create_registration_charge: BMR % does not exist', p_bmr_id;
  end if;
  -- F-B: no new financial obligation may be created once the BMR has
  -- left ACTIVE (COMPLETED freeze; CANCELLED also cannot re-open obligations).
  if v_status <> 'ACTIVE' then
    raise exception 'create_registration_charge: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if p_charge_type not in ('REGISTRATION_FEE','STAMP_DUTY','LOCAL_GOVERNMENT_TAX','VAT_TAX','MUTATION_NAMJARI','DOCUMENT_DEED','ADJUSTMENT_DISCOUNT','OTHER') then
    raise exception 'create_registration_charge: unknown charge type %', p_charge_type;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'create_registration_charge: amount must be positive';
  end if;

  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values
    (p_bmr_id, p_charge_type, p_description, p_amount, p_due_date, 'ACTIVE', v_actor, v_actor)
  returning id into v_charge_id;

  perform public.write_audit(
    v_actor, 'CREATE', 'registration_charges', v_charge_id,
    'registration charge of ' || p_amount || ' added to BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'charge_type', p_charge_type,
                       'description', p_description, 'amount', p_amount, 'due_date', p_due_date)
  );
  return v_charge_id;
end $function$
;

-- @@ restore pre-00082: edit_registration_charge @@
CREATE OR REPLACE FUNCTION public.edit_registration_charge(p_charge_id uuid, p_charge_type text, p_description text, p_amount numeric, p_due_date date DEFAULT NULL::date, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_paid numeric(14, 2); v_status public.bmr_status;
begin
  v_actor := public.require_company_member(p_actor_id);
  select bmr_id, paid_amount, to_jsonb(rc) into v_bmr_id, v_paid, v_old
    from public.registration_charges rc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'edit_registration_charge: registration charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_registration_charge: registration charge % is not owned by the authenticated user', p_charge_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any charge update or audit.
  select status into v_status from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'edit_registration_charge: BMR % does not exist', v_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'edit_registration_charge: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;

  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_charge_type not in ('REGISTRATION_FEE','STAMP_DUTY','LOCAL_GOVERNMENT_TAX','VAT_TAX','MUTATION_NAMJARI','DOCUMENT_DEED','ADJUSTMENT_DISCOUNT','OTHER') then
    raise exception 'edit_registration_charge: unknown charge type %', p_charge_type;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'edit_registration_charge: amount must be positive';
  end if;
  if p_amount < v_paid then
    raise exception 'edit_registration_charge: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_amount, v_paid;
  end if;

  update public.registration_charges
     set charge_type = p_charge_type, description = p_description, amount = p_amount,
         due_date = p_due_date, updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'registration_charges', p_charge_id,
    'registration charge on BMR ' || v_number || ' updated'
      || case when p_reason is null or p_reason = '' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('charge_type', p_charge_type, 'description', p_description,
                       'amount', p_amount, 'due_date', p_due_date));
end $function$
;

-- @@ restore pre-00082: void_registration_charge @@
CREATE OR REPLACE FUNCTION public.void_registration_charge(p_charge_id uuid, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_old jsonb;
  v_bmr_id uuid;
  v_number integer;
  v_paid numeric(14, 2);
  v_status public.bmr_status;
begin
  v_actor := public.require_admin(p_actor_id);
  select bmr_id, paid_amount, to_jsonb(rc) into v_bmr_id, v_paid, v_old
    from public.registration_charges rc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'void_registration_charge: registration charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'void_registration_charge: registration charge % is not owned by the authenticated user', p_charge_id;
  end if;
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'void_registration_charge: BMR % does not exist', v_bmr_id;
  end if;
  -- F-B: a VOID changes the ledger payable, so it is frozen once the BMR has
  -- left ACTIVE (COMPLETED and CANCELLED).
  if v_status <> 'ACTIVE' then
    raise exception 'void_registration_charge: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;
  if v_paid > 0 then
    raise exception 'void_registration_charge: registration charge % has recorded payments (%); it cannot be voided', p_charge_id, v_paid;
  end if;

  update public.registration_charges
     set status = 'CANCELLED', updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'CANCEL', 'registration_charges', p_charge_id,
    'registration charge on BMR ' || v_number || ' voided'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    v_old,
    jsonb_build_object('status', 'CANCELLED')
  );
end $function$
;

-- @@ restore pre-00082: edit_bmr_property_booking_money @@
CREATE OR REPLACE FUNCTION public.edit_bmr_property_booking_money(p_bmr_property_id uuid, p_booking_money_amount numeric, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_amount numeric(14, 2); v_paid numeric(14, 2); v_property_id uuid; v_booking_date date;
  v_status public.bmr_status;
begin
  v_actor := public.require_company_member(p_actor_id);
  -- NOTE (4T fix): 00037 selected six expressions into five targets, so
  -- v_paid actually received booking_money_amount and v_old received the
  -- numeric booking_money_received. The mapping below is corrected and the
  -- cancel+reinsert rebase was replaced with an in-place UPDATE: the
  -- (bmr_id, property_id) unique index makes a second ACTIVE link for the
  -- same pair impossible, so the original rebase always aborted with
  -- "duplicate key value violates unique constraint
  -- bmr_properties_bmr_id_property_id_key" for every caller.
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
  select status into v_status from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'edit_bmr_property_booking_money: BMR % does not exist', v_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'edit_bmr_property_booking_money: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;

  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_booking_money_amount is null or p_booking_money_amount <= 0 then
    raise exception 'edit_bmr_property_booking_money: amount must be positive';
  end if;
  if p_booking_money_amount < v_paid then
    raise exception 'edit_bmr_property_booking_money: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_booking_money_amount, v_paid;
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
  -- the payable term moves. booking_money_received is untouched — the ledger
  -- sync trigger derives it from the authoritative ACTIVE allocations.
  update public.bmr_properties
     set booking_money_amount = p_booking_money_amount,
         notes = 'Corrected from ' || v_amount || ' to ' || p_booking_money_amount
                 || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end
   where id = p_bmr_property_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_properties', p_bmr_property_id,
    'booking money on BMR ' || v_number || ' corrected'
      || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('booking_money_amount', p_booking_money_amount,
      'previous_booking_money_amount', v_amount));
  return p_bmr_property_id;
end $function$
;

-- @@ restore pre-00082: edit_installment_schedule @@
CREATE OR REPLACE FUNCTION public.edit_installment_schedule(p_bmr_id uuid, p_installment_amount numeric, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_bmr jsonb; v_number integer; v_old_amount numeric(14, 2);
  v_count int; v_paid_count int; v_unpaid_count int; i int; v_status public.bmr_status;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'edit_installment_schedule: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select to_jsonb(b), installment_amount, status into v_bmr, v_old_amount, v_status
    from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'edit_installment_schedule: BMR % does not exist', p_bmr_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any installment cancellation,
  -- regeneration, bmr_accounts update or audit.
  if v_status <> 'ACTIVE' then
    raise exception 'edit_installment_schedule: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;

  v_number := v_bmr->>'bmr_number';
  -- NOTE (4T fix): 00037 hardcoded the regeneration loop at 1..50 while the
  -- schema caps installment_no at 50 AND bmr_accounts.installment_count is the
  -- authoritative schedule length — a 24-installment BMR ballooned to 50
  -- ACTIVE installments for every caller. Bind the loop to installment_count.
  v_count := (v_bmr->>'installment_count')::int;
  if v_count is null or v_count <= 0 then
    raise exception 'edit_installment_schedule: BMR % has an invalid installment count (%)', p_bmr_id, v_count;
  end if;
  if p_installment_amount is null or p_installment_amount <= 0 then
    raise exception 'edit_installment_schedule: installment amount must be positive';
  end if;
  if p_installment_amount = v_old_amount then
    raise exception 'edit_installment_schedule: new amount equals current amount; no change needed';
  end if;

  select count(*) into v_paid_count from public.installments
   where bmr_id=p_bmr_id and paid_amount>0 and status<>'CANCELLED';
  select count(*) into v_unpaid_count from public.installments
   where bmr_id=p_bmr_id and paid_amount=0 and status<>'CANCELLED';

  update public.installments set status='CANCELLED'
   where bmr_id=p_bmr_id and paid_amount=0 and status<>'CANCELLED';

  for i in 1..v_count loop
    if not exists (select 1 from public.installments
       where bmr_id=p_bmr_id and installment_no=i and paid_amount>0 and status<>'CANCELLED') then
      insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
      values (p_bmr_id, i, p_installment_amount, 'ACTIVE', 0);
    end if;
  end loop;

  update public.bmr_accounts set installment_amount=p_installment_amount, updated_at=now()
   where id=p_bmr_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'installments', p_bmr_id,
    'installment schedule on BMR ' || v_number || ' regenerated from ' || v_old_amount || ' to ' || p_installment_amount
      || ' (' || v_paid_count || ' paid preserved, ' || v_unpaid_count || ' unpaid regenerated)'
      || case when p_reason is null or p_reason = '' then '' else ' - ' || p_reason end,
    jsonb_build_object('old_installment_amount', v_old_amount, 'paid_preserved', v_paid_count, 'unpaid_regenerated', v_unpaid_count),
    jsonb_build_object('new_installment_amount', p_installment_amount));
end $function$
;

-- @@ restore pre-00082: correct_bmr_financials @@
CREATE OR REPLACE FUNCTION public.correct_bmr_financials(p_bmr_id uuid, p_booking_money_payable numeric, p_booking_money_paid numeric, p_installments_payable numeric, p_installments_paid numeric, p_dev_charges_payable numeric, p_dev_charges_paid numeric, p_reg_charges_payable numeric, p_reg_charges_paid numeric, p_total_payable numeric, p_total_paid numeric, p_reason text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_number integer; v_status public.bmr_status; v_count int;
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

  select bmr_number, status, installment_count
    into v_number, v_status, v_count
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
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
    coalesce((select sum(bp.booking_money_amount) from public.bmr_properties bp where bp.bmr_id=p_bmr_id and bp.status<>'CANCELLED'),0),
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
end $function$
;

-- @@ restore pre-00082: create_land_registration @@
CREATE OR REPLACE FUNCTION public.create_land_registration(p_deed_number text, p_registration_date date, p_bmr_id uuid, p_purchaser_name text, p_seller_name text, p_plot_size numeric, p_plot_size_unit text, p_notes text, p_plots jsonb, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_bmr public.bmr_accounts%rowtype;
  v_id uuid;
  v_entry jsonb;
  v_bp_id uuid;
  v_bp_bmr uuid;
  v_bp_status public.bmr_property_status;
  v_mouza text;
  v_khatian text;
  v_dag text;
  v_seen uuid[] := '{}'::uuid[];
  v_count int := 0;
begin
  v_actor := public.require_company_member(p_actor_id);

  if p_plots is null or jsonb_typeof(p_plots) is distinct from 'array' or jsonb_array_length(p_plots) = 0 then
    raise exception 'create_land_registration: p_plots must be a non-empty JSON array of {bmr_property_id, mouza, khatian, dag_number} objects';
  end if;

  if btrim(coalesce(p_deed_number, '')) = '' then
    raise exception 'create_land_registration: deed number is required';
  end if;
  if btrim(coalesce(p_purchaser_name, '')) = '' or btrim(coalesce(p_seller_name, '')) = '' then
    raise exception 'create_land_registration: purchaser and seller names are required';
  end if;

  -- Authoritative eligibility: existence, ownership, status, ledger balance.
  perform public.assert_land_registration_eligible(p_bmr_id);
  select * into v_bmr from public.bmr_accounts where id = p_bmr_id;

  -- Pass 1: validate every plot entry before writing anything.
  for v_entry in select * from jsonb_array_elements(p_plots) loop
    v_bp_id := nullif(btrim(coalesce(v_entry->>'bmr_property_id', '')), '');
    if v_bp_id is null then
      raise exception 'create_land_registration: every plot entry needs a bmr_property_id';
    end if;
    v_mouza := btrim(coalesce(v_entry->>'mouza', ''));
    v_khatian := btrim(coalesce(v_entry->>'khatian', ''));
    v_dag := btrim(coalesce(v_entry->>'dag_number', ''));
    if v_mouza = '' or v_khatian = '' or v_dag = '' then
      raise exception 'create_land_registration: every plot entry needs non-empty mouza, khatian and dag_number';
    end if;
    if length(v_mouza) > 150 or length(v_khatian) > 150 or length(v_dag) > 150 then
      raise exception 'create_land_registration: mouza, khatian and dag_number must be at most 150 characters';
    end if;

    select bmr_id, status into v_bp_bmr, v_bp_status
      from public.bmr_properties where id = v_bp_id::uuid;
    if v_bp_bmr is null or v_bp_bmr is distinct from p_bmr_id then
      raise exception 'create_land_registration: plot link % does not belong to BMR %', v_bp_id, p_bmr_id;
    end if;
    if v_bp_status = 'CANCELLED' then
      raise exception 'create_land_registration: plot link % is CANCELLED and cannot be registered', v_bp_id;
    end if;
    if v_bp_id::uuid = any (v_seen) then
      raise exception 'create_land_registration: plot link % appears more than once', v_bp_id;
    end if;
    v_seen := v_seen || v_bp_id::uuid;
  end loop;

  -- Pass 2: write the registration and its identifier rows atomically. The
  -- trg_land_registrations_payment_guard trigger re-validates eligibility on
  -- this insert; the plots guard re-validates BMR membership on each row.
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by, owner_id)
  values
    (btrim(p_deed_number), p_registration_date, p_bmr_id,
     btrim(p_purchaser_name), btrim(p_seller_name),
     p_plot_size, btrim(p_plot_size_unit), p_notes, v_actor, v_bmr.owner_id)
  returning id into v_id;

  for v_entry in select * from jsonb_array_elements(p_plots) loop
    insert into public.land_registration_plots
      (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
    values
      (v_id, (v_entry->>'bmr_property_id')::uuid,
       btrim(v_entry->>'mouza'), btrim(v_entry->>'khatian'), btrim(v_entry->>'dag_number'));
    v_count := v_count + 1;
  end loop;

  perform public.write_audit(
    v_actor, 'CREATE', 'land_registrations', v_id,
    'Land registration ' || btrim(p_deed_number) || ' recorded for BMR #' || v_bmr.bmr_number
      || ' covering ' || v_count || ' plot(s)',
    null,
    jsonb_build_object(
      'deed_number', btrim(p_deed_number),
      'bmr_id', p_bmr_id,
      'plot_count', v_count
    )
  );

  return v_id;
end $function$
;

revoke all on function public.create_bmr(uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.create_bmr(uuid, uuid, numeric, uuid) to authenticated;

create view public.v_bmr_ledger
with (security_invoker = true)
as
select
  b.id                                   as bmr_id,
  b.bmr_number,
  b.project_id,
  b.customer_id,
  b.status                               as bmr_status,
  b.installment_count,
  b.installment_amount,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0) + adj.booking_payable            as booking_money_payable,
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
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0) + adj.booking_payable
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
      coalesce((
        select sum(bp.booking_money_amount)
          from public.bmr_properties bp
         where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
      ), 0) + adj.booking_payable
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

create view public.v_installments_with_payment_state
with (security_invoker = true)
as
select
  i.id,
  i.bmr_id,
  i.installment_no,
  i.amount,
  i.paid_amount,
  i.amount - i.paid_amount as outstanding,
  i.status,
  i.created_at,
  i.updated_at,
  case
    when i.status = 'CANCELLED' then 'CANCELLED'
    when i.paid_amount >= i.amount then 'PAID'
    else 'UNPAID'
  end as payment_state,
  case
    when i.status = 'CANCELLED' then 2
    when i.paid_amount >= i.amount then 1
    else 0
  end as payment_priority,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.installments i
join public.bmr_accounts b on b.id = i.bmr_id
join public.customers c on c.id = b.customer_id;

create view public.v_development_charges_with_payment_state
with (security_invoker = true)
as
select
  dc.id,
  dc.bmr_id,
  dc.bmr_property_id,
  dc.label,
  dc.amount_due,
  dc.paid_amount,
  dc.amount_due - dc.paid_amount as outstanding,
  dc.status,
  dc.created_at,
  dc.updated_at,
  case
    when dc.status = 'CANCELLED' then 'CANCELLED'
    when dc.paid_amount >= dc.amount_due then 'PAID'
    when dc.paid_amount > 0 then 'PARTIALLY_PAID'
    else 'UNPAID'
  end as payment_state,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.development_charges dc
join public.bmr_accounts b on b.id = dc.bmr_id
join public.customers c on c.id = b.customer_id;

grant select on public.v_bmr_ledger to authenticated;
grant select on public.v_installments_with_payment_state to authenticated;
grant select on public.v_development_charges_with_payment_state to authenticated;

-- NOTE: 00083 must already be rolled back (it recreated v_bmr_ledger and
-- changed six RPCs). 00084 is independent of the column type but should be
-- rolled back first if the goal is the exact pre-00082 schema.
