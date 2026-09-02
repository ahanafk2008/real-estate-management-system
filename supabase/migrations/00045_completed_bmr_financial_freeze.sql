-- ---------------------------------------------------------------------------
-- 00045: Phase 3 - freeze financial obligations after BMR COMPLETED.
--
-- Phase 2A froze ordinary PAYMENT mutations once BMR is COMPLETED. Phase 3
-- freezes five OBLIGATION / FINANCIAL ADJUSTMENT functions that can still
-- mutate a COMPLETED BMR's payable figures:
--   1. correct_bmr_financials
--   2. edit_development_charge
--   3. edit_installment_schedule
--   4. edit_bmr_property_booking_money
--   5. edit_registration_charge
--
-- Each is REDEFINED with same signature / SECURITY DEFINER / grants / logic,
-- with one ACTIVE-BMR status check placed BEFORE any mutation.
--
-- OUT OF SCOPE: cancel_refund (untouched - Phase 2A repair path preserved),
-- refund_payment/cancel_payment/bounce_cheque/edit_payment/early_settlement/
-- record_payment (prior phases), settlement cancellation/reopen (later phases).
-- ---------------------------------------------------------------------------

-- 1. correct_bmr_financials
create or replace function public.correct_bmr_financials(
  p_bmr_id uuid,
  p_booking_money_payable numeric(14, 2),
  p_booking_money_paid numeric(14, 2),
  p_installments_payable numeric(14, 2),
  p_installments_paid numeric(14, 2),
  p_dev_charges_payable numeric(14, 2),
  p_dev_charges_paid numeric(14, 2),
  p_reg_charges_payable numeric(14, 2),
  p_reg_charges_paid numeric(14, 2),
  p_total_payable numeric(14, 2),
  p_total_paid numeric(14, 2),
  p_reason text,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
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
begin  v_actor := public.require_admin(p_actor_id);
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
end $$;
-- 2. edit_development_charge
create or replace function public.edit_development_charge(
  p_charge_id uuid,
  p_label text,
  p_amount_due numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_paid numeric(14, 2); v_status public.bmr_status;
begin
  v_actor := public.require_admin(p_actor_id);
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
         amount_due = p_amount_due,
         updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'development_charges', p_charge_id,
    'development charge on BMR ' || v_number || ' updated'
      || case when p_reason is null or p_reason = '' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('label', p_label, 'amount_due', p_amount_due));
end $$;
-- 3. edit_installment_schedule
create or replace function public.edit_installment_schedule(
  p_bmr_id uuid,
  p_installment_amount numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid; v_bmr jsonb; v_number integer; v_old_amount numeric(14, 2);
  v_paid_count int; v_unpaid_count int; i int; v_status public.bmr_status;
begin
  v_actor := public.require_admin(p_actor_id);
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

  update public.installments set status='CANCELLED', updated_by=v_actor
   where bmr_id=p_bmr_id and paid_amount=0 and status<>'CANCELLED';

  for i in 1..50 loop
    if not exists (select 1 from public.installments
       where bmr_id=p_bmr_id and installment_no=i and paid_amount>0 and status<>'CANCELLED') then
      insert into public.installments (bmr_id, installment_no, amount, status, paid_amount, created_by, updated_by)
      values (p_bmr_id, i, p_installment_amount, 'ACTIVE', 0, v_actor, v_actor);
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
end $$;
-- 4. edit_bmr_property_booking_money
create or replace function public.edit_bmr_property_booking_money(
  p_bmr_property_id uuid,
  p_booking_money_amount numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_paid numeric(14, 2); v_property_id uuid; v_booking_date date;
  v_new_bp_id uuid; v_new_property_status text; v_status public.bmr_status;
begin
  v_actor := public.require_admin(p_actor_id);
  select bmr_id, property_id, booking_date, booking_money_amount, booking_money_received, to_jsonb(bp)
    into v_bmr_id, v_property_id, v_booking_date, v_paid, v_old
    from public.bmr_properties bp where id = p_bmr_property_id for update;
  if v_bmr_id is null then
    raise exception 'edit_bmr_property_booking_money: bmr_property % does not exist', p_bmr_property_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_bmr_property_booking_money: bmr_property % is not owned by the authenticated user', p_bmr_property_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any link cancellation, replacement
  -- row insert, booking-money change or audit.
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

  if p_booking_money_amount = (v_old->>'booking_money_amount')::numeric then
    update public.bmr_properties
       set notes = coalesce(notes,'') || case when p_reason is null or p_reason='' then '' else ' | ' || p_reason end,
           updated_by = v_actor
     where id = p_bmr_property_id;
    perform public.write_audit(
      v_actor, 'UPDATE', 'bmr_properties', p_bmr_property_id,
      'booking money on BMR ' || v_number || ' reaffirmed'
        || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
      v_old,
      jsonb_build_object('booking_money_amount', p_booking_money_amount));
    return p_bmr_property_id;
  end if;

  update public.bmr_properties set status='CANCELLED', updated_by=v_actor where id=p_bmr_property_id;

  insert into public.bmr_properties (bmr_id, property_id, status, booking_date, booking_money_amount, booking_money_received, notes)
  values (v_bmr_id, v_property_id, 'ACTIVE', v_booking_date, p_booking_money_amount, v_paid,
          'Corrected from ' || (v_old->>'booking_money_amount') || ' to ' || p_booking_money_amount
          || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end)
  returning id into v_new_bp_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_properties', v_new_bp_id,
    'booking money on BMR ' || v_number || ' corrected'
      || case when p_reason is null or p_reason='' then '' else ' - ' || p_reason end,
    v_old,
    jsonb_build_object('booking_money_amount', p_booking_money_amount,
      'previous_bp_id', p_bmr_property_id, 'new_bp_id', v_new_bp_id));
  return v_new_bp_id;
end $$;
-- 5. edit_registration_charge
create or replace function public.edit_registration_charge(
  p_charge_id uuid,
  p_charge_type text,
  p_description text,
  p_amount numeric(14, 2),
  p_due_date date default null,
  p_reason text default null,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid; v_old jsonb; v_bmr_id uuid; v_number integer;
  v_paid numeric(14, 2); v_status public.bmr_status;
begin
  v_actor := public.require_admin(p_actor_id);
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
end $$;

-- Grants (preserve existing ACLs; CREATE OR REPLACE carries them over).
do $$
declare f text;
begin
  foreach f in array array[
    'correct_bmr_financials(uuid,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,numeric,text,uuid)',
    'edit_development_charge(uuid,text,numeric,text,uuid)',
    'edit_installment_schedule(uuid,numeric,text,uuid)',
    'edit_bmr_property_booking_money(uuid,numeric,text,uuid)',
    'edit_registration_charge(uuid,text,text,numeric,date,text,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
