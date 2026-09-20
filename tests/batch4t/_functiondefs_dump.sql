-- NOTE (Batch 4T): three functions below (edit_development_charge,
-- edit_bmr_property_booking_money, edit_installment_schedule) carried a latent
-- 00037/00045 defect: they write updated_by (and created_by) columns that have
-- NEVER existed on development_charges, installments or bmr_properties — only
-- registration_charges (00036) has them. The functions therefore aborted with
-- "column ... does not exist" for EVERY caller since creation; Batch 4T's
-- STAFF probes are the first to execute them. The phantom column references
-- are removed here so the transformed RPCs are executable. Actor attribution
-- stays in audit_logs via write_audit (the same pattern generate_installments
-- already uses for installments). Nothing else in the bodies is touched.

CREATE OR REPLACE FUNCTION public.apply_allocation_plan(p_bmr_id uuid, p_payment_id uuid, p_plan jsonb, p_expected_total numeric, p_actor_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  e record;
  v_plan_total numeric(14, 2);
  v_inst_bmr uuid; v_inst_amt numeric(14, 2); v_inst_status public.installment_status; v_inst_paid numeric(14, 2);
  v_dc_bmr uuid; v_dc_due numeric(14, 2); v_dc_paid numeric(14, 2); v_dc_status text;
  v_rc_bmr uuid; v_rc_amt numeric(14, 2); v_rc_paid numeric(14, 2); v_rc_status text; v_rc_type text;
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
      if e.amount > v_bp_amt - v_bp_received then
        raise exception 'apply_allocation_plan: booking money over-allocated for plot link % (received % of %)', e.target_id, v_bp_received, v_bp_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.target_id, 'BOOKING', null, null, null, e.amount, 'ACTIVE', v_actor);
    else
      raise exception 'apply_allocation_plan: unknown allocation type %', e.type;
    end if;


  end loop;
end $function$
;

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
end $function$
;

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
end $function$
;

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
  v_actor := public.require_admin(p_actor_id);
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
  v_actor := public.require_admin(p_actor_id);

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
  v_actor := public.require_admin(p_actor_id);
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

CREATE OR REPLACE FUNCTION public.early_settlement(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_actor_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_funded_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_discount numeric(14, 2);
  v_disc_left numeric(14, 2);
  v_rem numeric(14, 2);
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

  select coalesce(sum(rc.amount), 0) into v_discount
    from public.registration_charges rc
   where rc.bmr_id = p_bmr_id and rc.status = 'ACTIVE' and rc.charge_type = 'ADJUSTMENT_DISCOUNT';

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
  -- reduced first, then dev charges and booking money. INSTALLMENT entries
  -- are never reduced: installments are all-or-nothing by schema
  -- (installments_check: paid_amount is 0 or the full amount), so a discount
  -- can never be funded partially onto an installment. Zeroed entries are
  -- dropped; untouched entries are prepended verbatim so the final plan keeps
  -- its original order. After this pass the plan total equals v_remaining
  -- exactly (gross remainders minus the discount), the authoritative ledger
  -- remaining balance.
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
    raise exception 'early_settlement: the active ADJUSTMENT_DISCOUNT (%) exceeds the remaining registration charges, development charges and booking money; the plan cannot be balanced because installments cannot be partially funded', v_discount;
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
end $function$
;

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
  v_actor := public.require_admin(p_actor_id);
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

CREATE OR REPLACE FUNCTION public.edit_payment(p_payment_id uuid, p_new_amount numeric, p_new_payment_date date, p_new_method payment_method, p_new_plan jsonb, p_actor_id uuid, p_new_receipt_number text DEFAULT NULL::text, p_new_cheque_number text DEFAULT NULL::text, p_new_cheque_date date DEFAULT NULL::date, p_new_bank_name text DEFAULT NULL::text, p_new_mobile_banking_provider text DEFAULT NULL::text, p_new_transaction_reference text DEFAULT NULL::text, p_new_notes text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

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
end $function$
;

CREATE OR REPLACE FUNCTION public.generate_installments(p_bmr_id uuid, p_actor_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

CREATE OR REPLACE FUNCTION public.link_plot_to_bmr(p_bmr_id uuid, p_property_id uuid, p_booking_date date, p_booking_money_amount numeric, p_actor_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
end $function$
;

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
end $function$
;

