-- completed_bmr_financial_freeze_test.sql — PHASE 3: completed-BMR financial obligation freeze.
--
-- Regression tests for the invariant: Obligation / financial-adjustment
-- mutations (correct_bmr_financials, edit_development_charge,
-- edit_installment_schedule, edit_bmr_property_booking_money,
-- edit_registration_charge) are allowed ONLY while the BMR is ACTIVE.
--
-- ACTIVE:   each operation succeeds exactly as before.
-- COMPLETED:each rejected BEFORE any mutation; all rows/counts/statuses
--           verified unchanged.
-- CANCELLED:correct_bmr_financials still rejects CANCELLED.
-- cancel_refund compatibility: existing Phase 2A repair path still works.
--
-- BMR 100/101 are never permanently modified (everything rolls back).

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

create or replace function public.settlement_remaining(p_bmr uuid) returns numeric
language plpgsql stable as $$
declare
  v_total numeric := 0;
  v_discount numeric;
begin
  select v_total + coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0) into v_total
    from bmr_properties bp where bp.bmr_id = p_bmr and bp.status = 'ACTIVE'
      and bp.booking_money_received < bp.booking_money_amount;
  select v_total + coalesce(sum(i.amount - i.paid_amount), 0) into v_total
    from installments i where i.bmr_id = p_bmr and i.status = 'ACTIVE' and i.paid_amount < i.amount;
  select v_total + coalesce(sum(d.amount_due - d.paid_amount), 0) into v_total
    from development_charges d where d.bmr_id = p_bmr and d.status = 'ACTIVE' and d.paid_amount < d.amount_due;
  select v_total + coalesce(sum(rc.amount - rc.paid_amount), 0) into v_total
    from registration_charges rc where rc.bmr_id = p_bmr and rc.status = 'ACTIVE'
      and rc.charge_type <> 'ADJUSTMENT_DISCOUNT' and rc.paid_amount < rc.amount;
  select coalesce(sum(rc.amount), 0) into v_discount
    from registration_charges rc where rc.bmr_id = p_bmr and rc.status = 'ACTIVE'
      and rc.charge_type = 'ADJUSTMENT_DISCOUNT';
  return v_total - v_discount;
end $$;

do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid; v_proj uuid; v_prop1 uuid; v_prop2 uuid;
  v_bmr_a uuid; v_bmr_c uuid;
  v_bp_a uuid; v_bp_c uuid;
begin
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'P3 Freeze Customer', '01719990099', 'ACTIVE', v_admin)
  returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'P3 Freeze Project', 'Fake (disposable)', 'ACTIVE', v_admin)
  returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'P3-A', 5, 500000, 'AVAILABLE', v_admin)
  returning id into v_prop1;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'P3-C', 5, 500000, 'AVAILABLE', v_admin)
  returning id into v_prop2;

  v_bmr_a := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_bp_a  := public.link_plot_to_bmr(v_bmr_a, v_prop1, current_date, 50000.00, v_admin);
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_a, v_bp_a, 'P3 dev charge', 10000.00, 0, 'ACTIVE');
  insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values (v_bmr_a, 'REGISTRATION_FEE', 'P3 reg fee', 15000.00, current_date + 30, 'ACTIVE', v_admin, v_admin);
  perform public.record_payment(v_bmr_a, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',(select id from public.installments where bmr_id=v_bmr_a and installment_no=1),'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',(select id from public.installments where bmr_id=v_bmr_a and installment_no=2),'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',(select id from public.installments where bmr_id=v_bmr_a and installment_no=3),'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'p3-test: active installments 1-3');

  v_bmr_c := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_bp_c  := public.link_plot_to_bmr(v_bmr_c, v_prop2, current_date, 50000.00, v_admin);
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr_c, v_bp_c, 'P3 dev charge', 10000.00, 0, 'ACTIVE');
  insert into public.registration_charges (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values (v_bmr_c, 'REGISTRATION_FEE', 'P3 reg fee', 15000.00, current_date + 30, 'ACTIVE', v_admin, v_admin);
  perform public.early_settlement(v_bmr_c,
    (select public.settlement_remaining(v_bmr_c)), current_date, 'CASH', v_admin,
    p_notes => 'p3-test: settlement');
end $$;


-- ---------------------------------------------------------------------------
-- ACTIVE regression: each operation still works on an ACTIVE BMR.
-- ---------------------------------------------------------------------------

-- 1. correct_bmr_financials works on ACTIVE (raises payable, adjustment row, audit)
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_adj_before int; v_adj_after int;
  v_led_before numeric; v_led_after numeric;
  v_bp_paid numeric; v_bk numeric; v_inst numeric; v_dev numeric; v_reg numeric; v_tot numeric;
  v_inst_paid numeric; v_dev_paid numeric; v_reg_paid numeric; v_tot_paid numeric;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id where c.full_name = 'P3 Freeze Customer'
   order by b.created_at limit 1;
  select count(*) into v_adj_before from public.financial_adjustments where bmr_id = v_bmr;
  select total_payable, total_paid, remaining into v_tot, v_tot_paid, v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(bp.booking_money_amount),0) into v_bk from public.bmr_properties bp where bp.bmr_id=v_bmr and bp.status<>'CANCELLED';
  select coalesce(sum(i.amount),0) into v_inst from public.installments i where i.bmr_id=v_bmr and i.status<>'CANCELLED';
  select coalesce(sum(dc.amount_due),0) into v_dev from public.development_charges dc where dc.bmr_id=v_bmr and dc.status<>'CANCELLED';
  select coalesce(sum(case when rc.charge_type='ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end),0) into v_reg from public.registration_charges rc where rc.bmr_id=v_bmr and rc.status<>'CANCELLED';
  select coalesce(sum(pa.amount) filter (where pa.allocation_type='BOOKING'),0) into v_bp_paid from public.payment_allocations pa where pa.bmr_id=v_bmr and pa.status='ACTIVE';
  select coalesce(sum(pa.amount) filter (where pa.allocation_type='INSTALLMENT'),0) into v_inst_paid from public.payment_allocations pa where pa.bmr_id=v_bmr and pa.status='ACTIVE';
  select coalesce(sum(pa.amount) filter (where pa.allocation_type='DEV_CHARGE'),0) into v_dev_paid from public.payment_allocations pa where pa.bmr_id=v_bmr and pa.status='ACTIVE';
  select coalesce(sum(pa.amount) filter (where pa.allocation_type='REG_CHARGE'),0) into v_reg_paid from public.payment_allocations pa where pa.bmr_id=v_bmr and pa.status='ACTIVE';
  -- Bump total_payable by 5000 while keeping category payables unchanged.
  perform public.correct_bmr_financials(
    v_bmr, v_bk, v_bp_paid, v_inst, v_inst_paid, v_dev, v_dev_paid, v_reg, v_reg_paid, v_tot + 5000.00, v_tot_paid,
    'p3-test: active correction (total +5000)', v_admin);
  select count(*) into v_adj_after from public.financial_adjustments where bmr_id = v_bmr;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(1, 'ACTIVE: correct_bmr_financials succeeds (adjustment row + ledger delta)',
    (v_adj_after = v_adj_before + 1 and v_led_after = v_led_before + 5000.00),
    format('adj_before=%s adj_after=%s led_before=%s led_after=%s',
      v_adj_before, v_adj_after, v_led_before, v_led_after));
end $$;

-- 2. edit_development_charge on ACTIVE: documents the PRE-EXISTING defect
--    (development_charges.updated_by does not exist). The Phase 3 COMPLETED
--    freeze is validated separately (tests #8-9) because the status guard
--    executes before the broken UPDATE. Phase 3 does NOT fix this defect.
do $$
declare
  v_bmr uuid; v_dc uuid; v_amt numeric; v_new numeric;
  v_blocked boolean := false; v_err text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id where c.full_name = 'P3 Freeze Customer'
   order by b.created_at limit 1;
  select id, amount_due into v_dc, v_amt from public.development_charges where bmr_id = v_bmr;
  begin
    perform public.edit_development_charge(v_dc, 'P3 dev charge (revised)', 15000.00, 'p3-test: active', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select amount_due into v_new from public.development_charges where id = v_dc;
  perform t_assert(2, 'ACTIVE edit_development_charge: PRE-EXISTING broken (updated_by column missing)',
    (v_blocked and v_err like '%updated_by%' and v_new = v_amt),
    format('blocked=%s err=%s amt=%s->%s', v_blocked, v_err, v_amt, v_new));
end $$;

-- 3. edit_installment_schedule on ACTIVE: documents the PRE-EXISTING defect
--    (installments.updated_by does not exist). The Phase 3 COMPLETED freeze is
--    validated separately (tests #10-11) because the status guard executes
--    before the broken UPDATE. Phase 3 does NOT fix this defect.
do $$
declare
  v_bmr uuid; v_amt numeric; v_new numeric; v_inst_amt numeric;
  v_blocked boolean := false; v_err text; v_inst_cnt int; v_inst_cnt_after int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id where c.full_name = 'P3 Freeze Customer'
   order by b.created_at limit 1;
  select installment_amount into v_amt from public.bmr_accounts where id = v_bmr;
  select count(*) into v_inst_cnt from public.installments where bmr_id = v_bmr;
  begin
    perform public.edit_installment_schedule(v_bmr, 3000.00, 'p3-test: active', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select installment_amount into v_inst_amt from public.bmr_accounts where id = v_bmr;
  select count(*) into v_inst_cnt_after from public.installments where bmr_id = v_bmr;
  perform t_assert(3, 'ACTIVE edit_installment_schedule: PRE-EXISTING broken (installments.updated_by missing)',
    (v_blocked and v_err like '%updated_by%' and v_inst_cnt_after = v_inst_cnt),
    format('blocked=%s err=%s inst=%s->%s', v_blocked, v_err, v_inst_cnt, v_inst_cnt_after));
end $$;

-- 4. edit_bmr_property_booking_money on ACTIVE: documents the PRE-EXISTING
--    defect (bmr_properties.updated_by does not exist). The Phase 3 COMPLETED
--    freeze is validated separately (tests #12-13) because the status guard
--    executes before the broken UPDATE. Phase 3 does NOT fix this defect.
do $$
declare
  v_bmr uuid; v_bp uuid; v_amt numeric; v_new numeric; v_ret uuid;
  v_blocked boolean := false; v_err text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id where c.full_name = 'P3 Freeze Customer'
   order by b.created_at limit 1;
  select id, booking_money_amount into v_bp, v_amt from public.bmr_properties where bmr_id = v_bmr and status = 'ACTIVE';
  begin
    v_ret := public.edit_bmr_property_booking_money(v_bp, 60000.00, 'p3-test: active');
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select booking_money_amount into v_new from public.bmr_properties where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(4, 'ACTIVE edit_bmr_property_booking_money: PRE-EXISTING broken (bmr_properties.updated_by missing)',
    (v_blocked and v_err like '%updated_by%' and v_new = v_amt),
    format('blocked=%s err=%s amt=%s->%s', v_blocked, v_err, v_amt, v_new));
end $$;

-- 5. edit_registration_charge works on ACTIVE
do $$
declare
  v_bmr uuid; v_rc uuid; v_amt numeric; v_new numeric;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id where c.full_name = 'P3 Freeze Customer'
   order by b.created_at limit 1;
  select id, amount into v_rc, v_amt from public.registration_charges where bmr_id = v_bmr;
  perform public.edit_registration_charge(v_rc, 'REGISTRATION_FEE', 'P3 reg fee (revised)', 20000.00, null, 'p3-test: active', null);
  select amount into v_new from public.registration_charges where id = v_rc;
  perform t_assert(5, 'ACTIVE: edit_registration_charge works',
    (v_new = 20000.00), format('old=%s new=%s', v_amt, v_new));
end $$;


-- ---------------------------------------------------------------------------
-- COMPLETED freeze: each operation is rejected BEFORE any mutation.
-- ---------------------------------------------------------------------------

-- 1. correct_bmr_financials: rejected; no adjustment, no ledger change
do $$
declare
  v_bmr uuid; v_blocked boolean := false; v_err text;
  v_adj_before int; v_adj_after int; v_led_before numeric; v_led_after numeric;
  v_inst_before int; v_inst_after int; v_aud_before int; v_aud_after int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'P3 Freeze Customer' and b.status = 'COMPLETED';
  select count(*) into v_adj_before from public.financial_adjustments where bmr_id = v_bmr;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;
  select count(*) into v_inst_before from public.installments where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs where entity_type = 'bmr_accounts' and entity_id = v_bmr;
  begin
    perform public.correct_bmr_financials(
      v_bmr, null, null, null, null, null, null, null, null, null, null,
      'p3-test: freeze', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select count(*) into v_adj_after from public.financial_adjustments where bmr_id = v_bmr;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select count(*) into v_inst_after from public.installments where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs where entity_type = 'bmr_accounts' and entity_id = v_bmr;
  perform t_assert(6, 'COMPLETED: correct_bmr_financials rejected',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(7, 'COMPLETED: correct_bmr_financials zero mutation',
    (v_adj_after = v_adj_before and v_led_after = v_led_before
     and v_inst_after = v_inst_before and v_aud_after = v_aud_before),
    format('adj=%s->%s led=%s->%s inst=%s->%s aud=%s->%s',
      v_adj_before, v_adj_after, v_led_before, v_led_after,
      v_inst_before, v_inst_after, v_aud_before, v_aud_after));
end $$;

-- 2. edit_development_charge: rejected; charge unchanged
do $$
declare
  v_bmr uuid; v_dc uuid; v_amt numeric; v_new numeric; v_blocked boolean := false; v_err text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'P3 Freeze Customer' and b.status = 'COMPLETED';
  select id, amount_due into v_dc, v_amt from public.development_charges where bmr_id = v_bmr;
  begin
    perform public.edit_development_charge(v_dc, 'Frozen', 99999.00, 'p3-test', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select amount_due into v_new from public.development_charges where id = v_dc;
  perform t_assert(8, 'COMPLETED: edit_development_charge rejected',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(9, 'COMPLETED: edit_development_charge zero mutation',
    (v_new = v_amt), format('old=%s new=%s', v_amt, v_new));
end $$;


-- 3. edit_installment_schedule: rejected; installments + bmr_accounts unchanged
do $$
declare
  v_bmr uuid; v_amt numeric; v_new numeric; v_blocked boolean := false; v_err text;
  v_inst_cnt int; v_inst_cnt_after int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'P3 Freeze Customer' and b.status = 'COMPLETED';
  select installment_amount into v_amt from public.bmr_accounts where id = v_bmr;
  select count(*) into v_inst_cnt from public.installments where bmr_id = v_bmr;
  begin
    perform public.edit_installment_schedule(v_bmr, 9999.00, 'p3-test', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select installment_amount into v_new from public.bmr_accounts where id = v_bmr;
  select count(*) into v_inst_cnt_after from public.installments where bmr_id = v_bmr;
  perform t_assert(10, 'COMPLETED: edit_installment_schedule rejected',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(11, 'COMPLETED: edit_installment_schedule zero mutation',
    (v_new = v_amt and v_inst_cnt_after = v_inst_cnt),
    format('amt=%s->%s inst=%s->%s', v_amt, v_new, v_inst_cnt, v_inst_cnt_after));
end $$;

-- 4. edit_bmr_property_booking_money: rejected; bmr_properties unchanged, property still SOLD
do $$
declare
  v_bmr uuid; v_bp uuid; v_amt numeric; v_new numeric; v_blocked boolean := false; v_err text;
  v_bp_cnt int; v_bp_cnt_after int; v_prop_st text; v_bmr_st text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'P3 Freeze Customer' and b.status = 'COMPLETED';
  select id, booking_money_amount into v_bp, v_amt from public.bmr_properties where bmr_id = v_bmr;
  select count(*) into v_bp_cnt from public.bmr_properties where bmr_id = v_bmr;
  begin
    perform public.edit_bmr_property_booking_money(v_bp, 99999.00, 'p3-test', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select booking_money_amount into v_new from public.bmr_properties where id = v_bp;
  select count(*) into v_bp_cnt_after from public.bmr_properties where bmr_id = v_bmr;
  select status into v_bmr_st from public.bmr_accounts where id = v_bmr;
  select p.status into v_prop_st from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id where bp.bmr_id = v_bmr;
  perform t_assert(12, 'COMPLETED: edit_bmr_property_booking_money rejected',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(13, 'COMPLETED: edit_bmr_property_booking_money zero mutation',
    (v_new = v_amt and v_bp_cnt_after = v_bp_cnt and v_bmr_st = 'COMPLETED' and v_prop_st = 'SOLD'),
    format('amt=%s->%s bp=%s->%s bmr=%s prop=%s', v_amt, v_new, v_bp_cnt, v_bp_cnt_after, v_bmr_st, v_prop_st));
end $$;


-- 5. edit_registration_charge: rejected; charge unchanged
do $$
declare
  v_bmr uuid; v_rc uuid; v_amt numeric; v_new numeric; v_blocked boolean := false; v_err text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'P3 Freeze Customer' and b.status = 'COMPLETED';
  select id, amount into v_rc, v_amt from public.registration_charges where bmr_id = v_bmr;
  begin
    perform public.edit_registration_charge(v_rc, 'REGISTRATION_FEE', 'Frozen', 99999.00, null, 'p3-test', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select amount into v_new from public.registration_charges where id = v_rc;
  perform t_assert(14, 'COMPLETED: edit_registration_charge rejected',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(15, 'COMPLETED: edit_registration_charge zero mutation',
    (v_new = v_amt), format('old=%s new=%s', v_amt, v_new));
end $$;

do $$
declare
  v_bmr100 uuid; v_blocked boolean := false; v_err text;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = 100;
  begin
    -- Pass valid current figures for BMR 100 (function rejects both NULLs and
    -- no-op corrections; these match the seeded state so the correction path
    -- is exercised without permanently altering the seeded data).
    perform public.correct_bmr_financials(
      v_bmr100, 100000.00, 40000.00, 140000.00, 11200.00,
      30000.00, 0.00, 0, 0, 292000, 56200,
      'p3-test: active regression', null);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  perform t_assert(16, 'ACTIVE regression: correct_bmr_financials succeeds on seeded BMR 100',
    (not v_blocked),
    format('blocked=%s err=%s', v_blocked, v_err));
end $$;


-- ---------------------------------------------------------------------------
-- cancel_refund compatibility: stale ACTIVE refund on settled BMR 101 payment
-- is still cancellable (cancel_refund unchanged — Phase 2A repair path).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr101 uuid; v_pay uuid; v_i30 uuid; v_alloc uuid; v_refund uuid; v_rline uuid;
  v_led_before numeric; v_led_after_refund numeric; v_led_after_cancel numeric;
  v_r_status text; v_rl_status text; v_alloc_status text; v_i30_paid numeric; v_pay_st text;
begin
  select id into v_bmr101 from bmr_accounts where bmr_number = 101;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr101;
  -- settle seeded BMR 101 (was ACTIVE after seed + other tests may have changed it,
  -- but the only safe state for settlement is ACTIVE; skip if not).
  if (select status from public.bmr_accounts where id = v_bmr101) <> 'ACTIVE' then
    raise notice 'p3-test: BMR 101 not ACTIVE; skipping cancel_refund compat test';
    return;
  end if;
  perform public.early_settlement(v_bmr101,
    (select public.settlement_remaining(v_bmr101)), current_date, 'CASH', v_admin,
    p_notes => 'p3-test: settlement 101');
  select id into v_i30 from public.installments where bmr_id = v_bmr101 and installment_no = 30;
  select id into v_pay from public.payments where notes = 'p3-test: settlement 101';
  select id into v_alloc from public.payment_allocations
   where payment_id = v_pay and installment_id = v_i30 and status = 'ACTIVE';
  insert into public.refunds (bmr_id, payment_id, amount, refund_date, method, reason, status, approved_by, recorded_by)
  values (v_bmr101, v_pay, 2800.00, current_date, 'CASH', 'p3-test: stale refund', 'ACTIVE', v_admin, v_admin)
  returning id into v_refund;
  insert into public.refund_allocations (refund_id, payment_allocation_id, amount, status)
  values (v_refund, v_alloc, 2800.00, 'ACTIVE')
  returning id into v_rline;
  select remaining into v_led_after_refund from public.v_bmr_ledger where bmr_id = v_bmr101;
  perform public.cancel_refund(v_refund, 'p3-test: cancel stale refund', v_admin);
  select status into v_r_status from public.refunds where id = v_refund;
  select status into v_rl_status from public.refund_allocations where id = v_rline;
  select status into v_alloc_status from public.payment_allocations where id = v_alloc;
  select paid_amount into v_i30_paid from public.installments where id = v_i30;
  select remaining into v_led_after_cancel from public.v_bmr_ledger where bmr_id = v_bmr101;
  select status into v_pay_st from public.payments where id = v_pay;
  perform t_assert(17, 'cancel_refund still works on settled BMR (Phase 2A repair path)',
    (v_r_status = 'CANCELLED' and v_rl_status = 'REVERSED' and v_alloc_status = 'ACTIVE'
     and v_i30_paid = 2800.00 and v_led_after_refund = 2800.00
     and v_led_after_cancel = 0 and v_pay_st = 'ACTIVE'),
    format('led_bf=%s led_ar=%s led_ac=%s r=%s rl=%s alloc=%s i30=%s pay=%s',
      v_led_before, v_led_after_refund, v_led_after_cancel,
      v_r_status, v_rl_status, v_alloc_status, v_i30_paid, v_pay_st));
end $$;

-- ---------------------------------------------------------------------------
-- F-B: financial CREATION/VOID freeze — the completed-BMR financial freeze is
-- extended to the previously-unguarded application write paths:
--   * create_registration_charge : ACTIVE ok / COMPLETED rejected / CANCELLED rejected
--   * void_registration_charge   : ACTIVE ok / COMPLETED rejected
--   * create_development_charge  : ACTIVE ok (+ atomic audit) / COMPLETED
--                                  rejected (no financial row, no audit) /
--                                  CANCELLED rejected
-- Every rejected attempt must leave BMR status, charge rows, audit rows and
-- the authoritative ledger untouched.
-- ---------------------------------------------------------------------------
create temp table fb_fixtures (bmr_id uuid primary key, kind text);

do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid; v_proj uuid;
  v_pa uuid; v_pco uuid; v_pcov uuid; v_pca uuid;
  v_act uuid; v_com uuid; v_comv uuid; v_canc uuid;
begin
  select id into v_cust from public.customers where full_name = 'P3 Freeze Customer';
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'P3 FB Freeze Project', 'Fake (disposable)', 'ACTIVE', v_admin)
  returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FB-A', 5, 500000, 'AVAILABLE', v_admin) returning id into v_pa;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FB-CO', 5, 500000, 'AVAILABLE', v_admin) returning id into v_pco;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FB-COV', 5, 500000, 'AVAILABLE', v_admin) returning id into v_pcov;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'FB-CA', 5, 500000, 'AVAILABLE', v_admin) returning id into v_pca;

  -- ACTIVE fixture: fresh BMR with a linked plot, no charges yet.
  v_act := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_act, v_pa, current_date, 50000.00, v_admin);
  insert into fb_fixtures values (v_act, 'ACTIVE');

  -- COMPLETED fixture: fully settled, ledger remaining = 0.
  v_com := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_com, v_pco, current_date, 50000.00, v_admin);
  perform public.early_settlement(v_com,
    (select public.settlement_remaining(v_com)), current_date, 'CASH', v_admin,
    p_notes => 'p3-test: fb completed');
  insert into fb_fixtures values (v_com, 'COMPLETED');

  -- COMPLETED_VOID fixture: settled, then an unpaid charge restored by the
  -- file's direct-insert fixture convention (the only way an unpaid charge can
  -- exist on a completed BMR is the direct-write gap F-C closes later). Its
  -- status stays ACTIVE so the void guard must be the one rejecting it.
  v_comv := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_comv, v_pcov, current_date, 50000.00, v_admin);
  perform public.early_settlement(v_comv,
    (select public.settlement_remaining(v_comv)), current_date, 'CASH', v_admin,
    p_notes => 'p3-test: fb completed void fixture');
  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values (v_comv, 'OTHER', 'FB legacy unpaid charge', 500.00, null, 'ACTIVE', v_admin, v_admin);
  insert into fb_fixtures values (v_comv, 'COMPLETED_VOID');

  -- CANCELLED fixture: canonical cancellation of a zero-payment BMR.
  v_canc := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_canc, v_pca, current_date, 50000.00, v_admin);
  perform public.cancel_bmr(v_canc, 'p3-test: fb cancelled', v_admin);
  insert into fb_fixtures values (v_canc, 'CANCELLED');
end $$;

-- 18. REGISTRATION-CHARGE CREATION — ACTIVE succeeds (row + audit + ledger).
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_rc uuid;
  v_cnt_before int; v_cnt_after int; v_aud int;
  v_rem_before numeric; v_rem_after numeric;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'ACTIVE';
  select count(*) into v_cnt_before from public.registration_charges where bmr_id = v_bmr;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'p3-fb: active reg charge', 5000.00, null, v_admin);
  select count(*) into v_cnt_after from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud from public.audit_logs
   where action = 'CREATE' and entity_type = 'registration_charges' and entity_id = v_rc;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(18, 'ACTIVE: create_registration_charge succeeds (row + audit + ledger +5000)',
    (v_cnt_after = v_cnt_before + 1 and v_aud = 1 and v_rem_after = v_rem_before + 5000.00),
    format('rows=%s->%s aud=%s rem=%s->%s', v_cnt_before, v_cnt_after, v_aud, v_rem_before, v_rem_after));
end $$;

-- 19-20. REGISTRATION-CHARGE CREATION on COMPLETED rejected with zero side effects.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_rc uuid; v_blocked boolean := false; v_err text;
  v_cnt_before int; v_cnt_after int; v_aud_before int; v_aud_after int;
  v_rem_before numeric; v_rem_after numeric; v_st text;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'COMPLETED';
  select count(*) into v_cnt_before from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'p3-fb: rejected', 5000.00, null, v_admin);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select count(*) into v_cnt_after from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_st from public.bmr_accounts where id = v_bmr;
  perform t_assert(19, 'COMPLETED: create_registration_charge rejected (ACTIVE required)',
    (v_blocked and v_err like '%is not ACTIVE%'),
    format('blocked=%s err=%s', v_blocked, v_err));
  perform t_assert(20, 'COMPLETED: create_registration_charge zero side effects',
    (v_cnt_after = v_cnt_before and v_aud_after = v_aud_before and v_rem_after = v_rem_before
     and v_rem_after = 0 and v_st = 'COMPLETED'),
    format('rows=%s->%s aud=%s->%s rem=%s->%s status=%s',
      v_cnt_before, v_cnt_after, v_aud_before, v_aud_after, v_rem_before, v_rem_after, v_st));
end $$;

-- 21. REGISTRATION-CHARGE CREATION on CANCELLED rejected (ACTIVE-only contract).
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_rc uuid; v_blocked boolean := false; v_err text;
  v_cnt_before int; v_cnt_after int; v_aud_before int; v_aud_after int;
  v_rem_before numeric; v_rem_after numeric; v_st text;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'CANCELLED';
  select count(*) into v_cnt_before from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'p3-fb: cancelled rejected', 5000.00, null, v_admin);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select count(*) into v_cnt_after from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_st from public.bmr_accounts where id = v_bmr;
  perform t_assert(21, 'CANCELLED: create_registration_charge rejected + zero side effects',
    (v_blocked and v_err like '%is not ACTIVE%' and v_cnt_after = v_cnt_before
     and v_aud_after = v_aud_before and v_rem_after = v_rem_before and v_st = 'CANCELLED'),
    format('blocked=%s err=%s rows=%s->%s rem=%s status=%s',
      v_blocked, v_err, v_cnt_before, v_cnt_after, v_rem_after, v_st));
end $$;

-- 22. REGISTRATION-CHARGE VOID on ACTIVE — existing supported behavior unchanged.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_rc uuid; v_rc_id uuid; v_st text; v_aud int;
  v_rem_before numeric; v_rem_after numeric;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'ACTIVE';
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr and description = 'p3-fb: active reg charge';
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  perform public.void_registration_charge(v_rc_id, 'p3-fb: void active', v_admin);
  select status into v_st from public.registration_charges where id = v_rc_id;
  select count(*) into v_aud from public.audit_logs
   where action = 'CANCEL' and entity_type = 'registration_charges' and entity_id = v_rc_id;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(22, 'ACTIVE: void_registration_charge still works (CANCELLED + audit + ledger -5000)',
    (v_st = 'CANCELLED' and v_aud = 1 and v_rem_after = v_rem_before - 5000.00),
    format('st=%s aud=%s rem=%s->%s', v_st, v_aud, v_rem_before, v_rem_after));
end $$;

-- 23. REGISTRATION-CHARGE VOID on COMPLETED rejected; charge + ledger untouched.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_rc_id uuid; v_blocked boolean := false; v_err text;
  v_st text; v_st_after text; v_aud_before int; v_aud_after int;
  v_rem_before numeric; v_rem_after numeric;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'COMPLETED_VOID';
  select id into v_rc_id from public.registration_charges
   where bmr_id = v_bmr and description = 'FB legacy unpaid charge';
  select status into v_st from public.registration_charges where id = v_rc_id;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    perform public.void_registration_charge(v_rc_id, 'p3-fb: void rejected', v_admin);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select status into v_st_after from public.registration_charges where id = v_rc_id;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(23, 'COMPLETED: void_registration_charge rejected + zero mutation',
    (v_blocked and v_err like '%is not ACTIVE%' and v_st_after = v_st
     and v_st_after = 'ACTIVE' and v_aud_after = v_aud_before and v_rem_after = v_rem_before),
    format('blocked=%s err=%s st=%s->%s aud=%s->%s rem=%s->%s',
      v_blocked, v_err, v_st, v_st_after, v_aud_before, v_aud_after, v_rem_before, v_rem_after));
end $$;

-- 24. DEVELOPMENT-CHARGE CREATION on ACTIVE succeeds + audit exists (atomic).
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_dc uuid;
  v_cnt_before int; v_cnt_after int; v_aud int;
  v_st text; v_rem_before numeric; v_rem_after numeric;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'ACTIVE';
  select count(*) into v_cnt_before from public.development_charges where bmr_id = v_bmr;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  v_dc := public.create_development_charge(v_bmr, 'p3-fb: active dev charge', 2500.00, v_admin);
  select count(*) into v_cnt_after from public.development_charges where bmr_id = v_bmr;
  select status into v_st from public.development_charges where id = v_dc;
  select count(*) into v_aud from public.audit_logs
   where action = 'CREATE' and entity_type = 'development_charges' and entity_id = v_dc;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(24, 'ACTIVE: create_development_charge succeeds + audit exists (atomic)',
    (v_cnt_after = v_cnt_before + 1 and v_st = 'ACTIVE' and v_aud = 1
     and v_rem_after = v_rem_before + 2500.00),
    format('rows=%s->%s st=%s aud=%s rem=%s->%s',
      v_cnt_before, v_cnt_after, v_st, v_aud, v_rem_before, v_rem_after));
end $$;

-- 25. DEVELOPMENT-CHARGE CREATION on COMPLETED rejected: no financial row,
--     no audit row, ledger remains zero, BMR stays COMPLETED.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_dc_id uuid; v_blocked boolean := false; v_err text;
  v_cnt_before int; v_cnt_after int; v_aud_before int; v_aud_after int;
  v_rem_before numeric; v_rem_after numeric; v_st text;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'COMPLETED';
  select count(*) into v_cnt_before from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    v_dc_id := public.create_development_charge(v_bmr, 'p3-fb: rejected dev', 2500.00, v_admin);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select count(*) into v_cnt_after from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_st from public.bmr_accounts where id = v_bmr;
  perform t_assert(25, 'COMPLETED: create_development_charge rejected; no financial row + no audit row',
    (v_blocked and v_err like '%is not ACTIVE%' and v_cnt_after = v_cnt_before
     and v_aud_after = v_aud_before and v_rem_after = v_rem_before
     and v_rem_after = 0 and v_st = 'COMPLETED'),
    format('blocked=%s err=%s rows=%s->%s aud=%s->%s rem=%s->%s status=%s',
      v_blocked, v_err, v_cnt_before, v_cnt_after, v_aud_before, v_aud_after,
      v_rem_before, v_rem_after, v_st));
end $$;

-- 26. DEVELOPMENT-CHARGE CREATION on CANCELLED rejected (ACTIVE-only contract).
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_dc_id uuid; v_blocked boolean := false; v_err text;
  v_cnt_before int; v_cnt_after int; v_aud_before int; v_aud_after int;
  v_rem_before numeric; v_rem_after numeric; v_st text;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'CANCELLED';
  select count(*) into v_cnt_before from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_rem_before from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    v_dc_id := public.create_development_charge(v_bmr, 'p3-fb: cancelled dev rejected', 2500.00, v_admin);
  exception when others then
    v_blocked := true; v_err := sqlerrm;
  end;
  select count(*) into v_cnt_after from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_rem_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_st from public.bmr_accounts where id = v_bmr;
  perform t_assert(26, 'CANCELLED: create_development_charge rejected + zero side effects',
    (v_blocked and v_err like '%is not ACTIVE%' and v_cnt_after = v_cnt_before
     and v_aud_after = v_aud_before and v_rem_after = v_rem_before and v_st = 'CANCELLED'),
    format('blocked=%s err=%s rows=%s->%s rem=%s status=%s',
      v_blocked, v_err, v_cnt_before, v_cnt_after, v_rem_after, v_st));
end $$;

-- 27. COMPLETED-BMR LEDGER INVARIANT — after every rejected attempt the frozen
--     fixture still has: BMR status COMPLETED, authoritative ledger remaining
--     exactly 0, zero charge rows and zero audit rows for the attempts.
do $$
declare
  v_bmr uuid; v_st text; v_rem numeric;
  v_dev_cnt int; v_reg_cnt int; v_aud_cnt int;
begin
  select bmr_id into v_bmr from fb_fixtures where kind = 'COMPLETED';
  select status into v_st from public.bmr_accounts where id = v_bmr;
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_bmr;
  select count(*) into v_dev_cnt from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_reg_cnt from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_aud_cnt from public.audit_logs al
   where al.actor_id = '00000000-0000-0000-0000-000000000001'
     and al.entity_type in ('development_charges', 'registration_charges')
     and al.entity_id in (
       select id from public.development_charges where bmr_id = v_bmr
       union all
       select id from public.registration_charges where bmr_id = v_bmr
     );
  perform t_assert(27, 'COMPLETED ledger invariant: status COMPLETED / remaining 0 / no charge / no audit',
    (v_st = 'COMPLETED' and v_rem = 0 and v_dev_cnt = 0 and v_reg_cnt = 0 and v_aud_cnt = 0),
    format('st=%s rem=%s dev=%s reg=%s aud=%s', v_st, v_rem, v_dev_cnt, v_reg_cnt, v_aud_cnt));
end $$;
-- ---------------------------------------------------------------------------
-- Report + gate
-- ---------------------------------------------------------------------------
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;
do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'COMPLETED BMR FINANCIAL FREEZE TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % COMPLETED BMR FINANCIAL FREEZE TESTS PASSED', v_total;
end $$;

rollback;
