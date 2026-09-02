-- completed_bmr_guard_test.sql — PHASE 2A: completed-BMR financial mutation guard.
--
-- Database-level regression tests for the invariant:
--
--   Ordinary payment financial mutations (edit_payment, cancel_payment,
--   bounce_cheque, refund_payment) are allowed ONLY while the BMR is ACTIVE.
--
-- Coverage:
--   * ACTIVE BMR:   all four operations still work exactly as before.
--   * COMPLETED BMR: all four operations are rejected BEFORE any mutation
--     (allocation reversal / payment update / refund creation / refund
--     allocation / reversal-trigger effects / cache changes / audit writes);
--     payment, allocations, refunds, caches, ledger and statuses are verified
--     unchanged after each failed attempt.
--   * Settlement-specific: a disposable BMR is settled to COMPLETED
--     (bmr_properties COMPLETED, properties SOLD, v_bmr_ledger.remaining = 0)
--     and is then fully protected.
--   * Existing refund compatibility: a BMR-101-style stale ACTIVE refund on the
--     settled payment is still cancellable via cancel_refund (payment stays
--     ACTIVE, the covered allocation is restored and the ledger returns to its
--     pre-refund state). cancel_refund is NOT changed.
--
-- BMR 101 is never touched here (read-only verification is out-of-suite). This
-- file runs in a single transaction that ROLLS BACK at the end.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f completed_bmr_guard_test.sql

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

-- ---------------------------------------------------------------------------
-- 0. Setup: fully disposable BMR (customer / project / property / BMR / plot /
--    dev charge / source payments). Everything created here is owned by the
--    seeded admin and rolled back with the whole file.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid; v_proj uuid; v_prop uuid;
  v_bmr uuid; v_bp uuid;
  v_i10 uuid; v_i11 uuid; v_i12 uuid; v_i13 uuid; v_i14 uuid;
  v_i20 uuid; v_i21 uuid; v_i22 uuid; v_i23 uuid;
begin
  -- disposable root rows (owned by the admin so owns_bmr() passes)
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'Guard Test Customer', '01719990001', 'ACTIVE', v_admin)
  returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'Guard Test Project', 'Fake (disposable)', 'ACTIVE', v_admin)
  returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'GT-1', 5, 500000, 'AVAILABLE', v_admin)
  returning id into v_prop;

  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_bp  := public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr, v_bp, 'Guard dev charge', 10000.00, 0, 'ACTIVE');

  -- ACTIVE-success source payments (exercised BEFORE settlement)
  select id into v_i10 from public.installments where bmr_id = v_bmr and installment_no = 10;
  select id into v_i11 from public.installments where bmr_id = v_bmr and installment_no = 11;
  select id into v_i12 from public.installments where bmr_id = v_bmr and installment_no = 12;
  select id into v_i13 from public.installments where bmr_id = v_bmr and installment_no = 13;
  select id into v_i14 from public.installments where bmr_id = v_bmr and installment_no = 14;

  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: edit source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i12,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: cancel source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i13,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-G1', p_bank_name => 'Guard Bank', p_notes => 'guard-test: bounce source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i14,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: refund source');

  -- COMPLETED-rejection source payments (left untouched until settlement)
  select id into v_i20 from public.installments where bmr_id = v_bmr and installment_no = 20;
  select id into v_i21 from public.installments where bmr_id = v_bmr and installment_no = 21;
  select id into v_i22 from public.installments where bmr_id = v_bmr and installment_no = 22;
  select id into v_i23 from public.installments where bmr_id = v_bmr and installment_no = 23;

  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: c-edit source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i21,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: c-cancel source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i22,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-G2', p_bank_name => 'Guard Bank', p_notes => 'guard-test: c-bounce source');
  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i23,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'guard-test: c-refund source');
end $$;

-- ---------------------------------------------------------------------------
-- 1. ACTIVE BMR: edit_payment still works (amount, allocations, caches)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i10 uuid; v_i11 uuid; v_pay uuid;
  v_amount numeric; v_alloc int; v_i10_paid numeric; v_i11_paid numeric;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i10 from public.installments where bmr_id = v_bmr and installment_no = 10;
  select id into v_i11 from public.installments where bmr_id = v_bmr and installment_no = 11;
  select id into v_pay from public.payments where notes = 'guard-test: edit source';

  perform public.edit_payment(
    v_pay, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i11,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'guard-test: edited');

  select amount into v_amount from public.payments where id = v_pay;
  select count(*) into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i10_paid from public.installments where id = v_i10;
  select paid_amount into v_i11_paid from public.installments where id = v_i11;
  perform t_assert(1, 'ACTIVE BMR: edit_payment still works',
    (v_amount = 5600.00 and v_alloc = 2 and v_i10_paid = 2800.00 and v_i11_paid = 2800.00),
    format('amount=%s allocs=%s i10=%s i11=%s', v_amount, v_alloc, v_i10_paid, v_i11_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 2. ACTIVE BMR: cancel_payment still works
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i12 uuid; v_pay uuid;
  v_status text; v_alloc int; v_i12_paid numeric; v_audits int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i12 from public.installments where bmr_id = v_bmr and installment_no = 12;
  select id into v_pay from public.payments where notes = 'guard-test: cancel source';

  perform public.cancel_payment(v_pay, 'guard-test: cancel on active', v_admin);

  select status into v_status from public.payments where id = v_pay;
  select count(*) into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i12_paid from public.installments where id = v_i12;
  select count(*) into v_audits from public.audit_logs
    where action = 'CANCEL' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(2, 'ACTIVE BMR: cancel_payment still works',
    (v_status = 'CANCELLED' and v_alloc = 0 and v_i12_paid = 0 and v_audits = 1),
    format('status=%s allocs=%s i12=%s audits=%s', v_status, v_alloc, v_i12_paid, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 3. ACTIVE BMR: bounce_cheque still works (CHEQUE validation preserved)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i13 uuid; v_pay uuid;
  v_status text; v_alloc int; v_i13_paid numeric; v_audits int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i13 from public.installments where bmr_id = v_bmr and installment_no = 13;
  select id into v_pay from public.payments where notes = 'guard-test: bounce source';

  perform public.bounce_cheque(v_pay, 'guard-test: bounce on active', v_admin);

  select status into v_status from public.payments where id = v_pay;
  select count(*) into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i13_paid from public.installments where id = v_i13;
  select count(*) into v_audits from public.audit_logs
    where action = 'BOUNCE' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(3, 'ACTIVE BMR: bounce_cheque still works',
    (v_status = 'BOUNCED' and v_alloc = 0 and v_i13_paid = 0 and v_audits = 1),
    format('status=%s allocs=%s i13=%s audits=%s', v_status, v_alloc, v_i13_paid, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 4. ACTIVE BMR: refund_payment still works (whole allocation, audit written)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i14 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_r_status text; v_lines int; v_alloc_status text; v_i14_paid numeric; v_audits int;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i14 from public.installments where bmr_id = v_bmr and installment_no = 14;
  select id into v_pay from public.payments where notes = 'guard-test: refund source';
  select id into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';

  v_refund := public.refund_payment(
    v_bmr, v_pay, 2800.00, current_date, 'CASH', 'guard-test: refund on active',
    v_admin, array[v_alloc], v_admin);

  select status into v_r_status from public.refunds where id = v_refund;
  select count(*) into v_lines from public.refund_allocations where refund_id = v_refund and status = 'ACTIVE';
  select status into v_alloc_status from public.payment_allocations where id = v_alloc;
  select paid_amount into v_i14_paid from public.installments where id = v_i14;
  select count(*) into v_audits from public.audit_logs
    where action = 'REFUND' and entity_type = 'refunds' and entity_id = v_refund;
  perform t_assert(4, 'ACTIVE BMR: refund_payment still works',
    (v_r_status = 'ACTIVE' and v_lines = 1 and v_alloc_status = 'REVERSED'
     and v_i14_paid = 0 and v_audits = 1),
    format('r=%s lines=%s alloc=%s i14=%s audits=%s', v_r_status, v_lines, v_alloc_status, v_i14_paid, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Settle the disposable BMR: early_settlement completes BMR + plots + ledger
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric; v_pay uuid;
  v_status text; v_bp_completed int; v_sold int; v_led_rem numeric;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;

  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'guard-test: settlement payment');

  select status into v_status from public.bmr_accounts where id = v_bmr;
  select count(*) into v_bp_completed from public.bmr_properties where bmr_id = v_bmr and status = 'COMPLETED';
  select count(*) into v_sold from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id
   where bp.bmr_id = v_bmr and p.status = 'SOLD';
  select remaining into v_led_rem from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(5, 'Disposable BMR settles to COMPLETED with a zero ledger',
    (v_status = 'COMPLETED' and v_bp_completed = 1 and v_sold = 1 and v_led_rem = 0),
    format('status=%s bp_completed=%s sold=%s remaining=%s', v_status, v_bp_completed, v_sold, v_led_rem));
end $$;

-- ---------------------------------------------------------------------------
-- 6. COMPLETED BMR: edit_payment rejected BEFORE any mutation
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i20 uuid; v_i25 uuid; v_pay uuid;
  v_amt_before numeric; v_st_before text; v_alloc_before int; v_i20_before numeric;
  v_book_before numeric; v_dev_before numeric; v_aud_before int; v_led_before numeric;
  v_amt_after numeric; v_st_after text; v_alloc_after int; v_i20_after numeric;
  v_book_after numeric; v_dev_after numeric; v_aud_after int; v_led_after numeric;
  v_blocked boolean := false; v_err text;
  v_bmr_st text; v_bp_st text; v_prop_st text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i20 from public.installments where bmr_id = v_bmr and installment_no = 20;
  select id into v_i25 from public.installments where bmr_id = v_bmr and installment_no = 25;
  select id into v_pay from public.payments where notes = 'guard-test: c-edit source';

  select amount, status into v_amt_before, v_st_before from public.payments where id = v_pay;
  select count(*) into v_alloc_before from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i20_before from public.installments where id = v_i20;
  select booking_money_received into v_book_before from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_before from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;

  begin
    perform public.edit_payment(
      v_pay, 5600.00, current_date, 'CASH',
      jsonb_build_array(
        jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',2800.00,'bmr_property_id',null),
        jsonb_build_object('type','INSTALLMENT','target_id',v_i25,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'guard-test: edit must fail');
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;

  select amount, status into v_amt_after, v_st_after from public.payments where id = v_pay;
  select count(*) into v_alloc_after from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i20_after from public.installments where id = v_i20;
  select booking_money_received into v_book_after from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_after from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_bmr_st from public.bmr_accounts where id = v_bmr;
  select bp.status into v_bp_st from public.bmr_properties bp where bp.bmr_id = v_bmr and bp.status = 'COMPLETED';
  select p.status into v_prop_st from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id where bp.bmr_id = v_bmr;

  perform t_assert(6, 'COMPLETED BMR: edit_payment rejected before any mutation',
    (v_blocked and position('not ACTIVE' in v_err) > 0
     and v_amt_after = v_amt_before and v_st_after = v_st_before
     and v_alloc_after = v_alloc_before and v_i20_after = v_i20_before
     and v_book_after = v_book_before and v_dev_after = v_dev_before
     and v_aud_after = v_aud_before and v_led_after = v_led_before
     and v_bmr_st = 'COMPLETED' and v_bp_st = 'COMPLETED' and v_prop_st = 'SOLD'),
    format('err=%s amt=%s/%s st=%s/%s alloc=%s/%s i20=%s/%s book=%s/%s dev=%s/%s audits=%s/%s led=%s/%s bmr=%s bp=%s prop=%s',
      v_err, v_amt_before, v_amt_after, v_st_before, v_st_after,
      v_alloc_before, v_alloc_after, v_i20_before, v_i20_after,
      v_book_before, v_book_after, v_dev_before, v_dev_after,
      v_aud_before, v_aud_after, v_led_before, v_led_after,
      v_bmr_st, v_bp_st, v_prop_st));
end $$;

-- ---------------------------------------------------------------------------
-- 7. COMPLETED BMR: cancel_payment rejected BEFORE any mutation
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i21 uuid; v_pay uuid;
  v_st_before text; v_alloc_before int; v_i21_before numeric;
  v_aud_before int; v_led_before numeric;
  v_st_after text; v_alloc_after int; v_i21_after numeric;
  v_aud_after int; v_led_after numeric;
  v_blocked boolean := false; v_err text;
  v_bmr_st text; v_bp_st text; v_prop_st text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i21 from public.installments where bmr_id = v_bmr and installment_no = 21;
  select id into v_pay from public.payments where notes = 'guard-test: c-cancel source';

  select status into v_st_before from public.payments where id = v_pay;
  select count(*) into v_alloc_before from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i21_before from public.installments where id = v_i21;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;

  begin
    perform public.cancel_payment(v_pay, 'guard-test: cancel must fail', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;

  select status into v_st_after from public.payments where id = v_pay;
  select count(*) into v_alloc_after from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i21_after from public.installments where id = v_i21;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_bmr_st from public.bmr_accounts where id = v_bmr;
  select bp.status into v_bp_st from public.bmr_properties bp where bp.bmr_id = v_bmr and bp.status = 'COMPLETED';
  select p.status into v_prop_st from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id where bp.bmr_id = v_bmr;

  perform t_assert(7, 'COMPLETED BMR: cancel_payment rejected before any mutation',
    (v_blocked and position('not ACTIVE' in v_err) > 0
     and v_st_after = v_st_before and v_alloc_after = v_alloc_before
     and v_i21_after = v_i21_before and v_aud_after = v_aud_before
     and v_led_after = v_led_before
     and v_bmr_st = 'COMPLETED' and v_bp_st = 'COMPLETED' and v_prop_st = 'SOLD'),
    format('err=%s st=%s/%s alloc=%s/%s i21=%s/%s audits=%s/%s led=%s/%s bmr=%s bp=%s prop=%s',
      v_err, v_st_before, v_st_after, v_alloc_before, v_alloc_after,
      v_i21_before, v_i21_after, v_aud_before, v_aud_after,
      v_led_before, v_led_after, v_bmr_st, v_bp_st, v_prop_st));
end $$;

-- ---------------------------------------------------------------------------
-- 8. COMPLETED BMR: bounce_cheque rejected BEFORE any mutation
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i22 uuid; v_pay uuid;
  v_st_before text; v_alloc_before int; v_i22_before numeric;
  v_aud_before int; v_led_before numeric; v_book_before numeric; v_dev_before numeric;
  v_st_after text; v_alloc_after int; v_i22_after numeric;
  v_aud_after int; v_led_after numeric; v_book_after numeric; v_dev_after numeric;
  v_blocked boolean := false; v_err text;
  v_bmr_st text; v_bp_st text; v_prop_st text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i22 from public.installments where bmr_id = v_bmr and installment_no = 22;
  select id into v_pay from public.payments where notes = 'guard-test: c-bounce source';

  select status into v_st_before from public.payments where id = v_pay;
  select count(*) into v_alloc_before from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i22_before from public.installments where id = v_i22;
  select booking_money_received into v_book_before from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_before from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;

  begin
    perform public.bounce_cheque(v_pay, 'guard-test: bounce must fail', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;

  select status into v_st_after from public.payments where id = v_pay;
  select count(*) into v_alloc_after from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i22_after from public.installments where id = v_i22;
  select booking_money_received into v_book_after from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_after from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_bmr_st from public.bmr_accounts where id = v_bmr;
  select bp.status into v_bp_st from public.bmr_properties bp where bp.bmr_id = v_bmr and bp.status = 'COMPLETED';
  select p.status into v_prop_st from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id where bp.bmr_id = v_bmr;

  perform t_assert(8, 'COMPLETED BMR: bounce_cheque rejected before any mutation',
    (v_blocked and position('not ACTIVE' in v_err) > 0
     and v_st_after = v_st_before and v_alloc_after = v_alloc_before
     and v_i22_after = v_i22_before and v_book_after = v_book_before
     and v_dev_after = v_dev_before and v_aud_after = v_aud_before
     and v_led_after = v_led_before
     and v_bmr_st = 'COMPLETED' and v_bp_st = 'COMPLETED' and v_prop_st = 'SOLD'),
    format('err=%s st=%s/%s alloc=%s/%s i22=%s/%s book=%s/%s dev=%s/%s audits=%s/%s led=%s/%s bmr=%s bp=%s prop=%s',
      v_err, v_st_before, v_st_after, v_alloc_before, v_alloc_after,
      v_i22_before, v_i22_after, v_book_before, v_book_after,
      v_dev_before, v_dev_after, v_aud_before, v_aud_after,
      v_led_before, v_led_after, v_bmr_st, v_bp_st, v_prop_st));
end $$;

-- ---------------------------------------------------------------------------
-- 9. COMPLETED BMR: refund_payment rejected BEFORE any mutation
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i23 uuid; v_pay uuid; v_alloc uuid;
  v_alloc_st_before text; v_i23_before numeric; v_led_before numeric;
  v_refunds_before int; v_rlines_before int; v_aud_before int;
  v_book_before numeric; v_dev_before numeric;
  v_alloc_st_after text; v_i23_after numeric; v_led_after numeric;
  v_refunds_after int; v_rlines_after int; v_aud_after int;
  v_book_after numeric; v_dev_after numeric;
  v_blocked boolean := false; v_err text;
  v_bmr_st text; v_bp_st text; v_prop_st text;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_i23 from public.installments where bmr_id = v_bmr and installment_no = 23;
  select id into v_pay from public.payments where notes = 'guard-test: c-refund source';
  select id into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';

  select status into v_alloc_st_before from public.payment_allocations where id = v_alloc;
  select paid_amount into v_i23_before from public.installments where id = v_i23;
  select booking_money_received into v_book_before from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_before from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_refunds_before from public.refunds;
  select count(*) into v_rlines_before from public.refund_allocations;
  select count(*) into v_aud_before from public.audit_logs;
  select remaining into v_led_before from public.v_bmr_ledger where bmr_id = v_bmr;

  begin
    perform public.refund_payment(
      v_bmr, v_pay, 2800.00, current_date, 'CASH', 'guard-test: refund must fail',
      v_admin, array[v_alloc], v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;

  select status into v_alloc_st_after from public.payment_allocations where id = v_alloc;
  select paid_amount into v_i23_after from public.installments where id = v_i23;
  select booking_money_received into v_book_after from public.bmr_properties where bmr_id = v_bmr;
  select paid_amount into v_dev_after from public.development_charges where bmr_id = v_bmr;
  select count(*) into v_refunds_after from public.refunds;
  select count(*) into v_rlines_after from public.refund_allocations;
  select count(*) into v_aud_after from public.audit_logs;
  select remaining into v_led_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_bmr_st from public.bmr_accounts where id = v_bmr;
  select bp.status into v_bp_st from public.bmr_properties bp where bp.bmr_id = v_bmr and bp.status = 'COMPLETED';
  select p.status into v_prop_st from public.properties p
    join public.bmr_properties bp on bp.property_id = p.id where bp.bmr_id = v_bmr;

  perform t_assert(9, 'COMPLETED BMR: refund_payment rejected before any mutation',
    (v_blocked and position('not ACTIVE' in v_err) > 0
     and v_alloc_st_after = v_alloc_st_before and v_i23_after = v_i23_before
     and v_book_after = v_book_before and v_dev_after = v_dev_before
     and v_refunds_after = v_refunds_before and v_rlines_after = v_rlines_before
     and v_aud_after = v_aud_before and v_led_after = v_led_before
     and v_bmr_st = 'COMPLETED' and v_bp_st = 'COMPLETED' and v_prop_st = 'SOLD'),
    format('err=%s alloc=%s/%s i23=%s/%s book=%s/%s dev=%s/%s refunds=%s/%s rlines=%s/%s audits=%s/%s led=%s/%s bmr=%s bp=%s prop=%s',
      v_err, v_alloc_st_before, v_alloc_st_after, v_i23_before, v_i23_after,
      v_book_before, v_book_after, v_dev_before, v_dev_after,
      v_refunds_before, v_refunds_after, v_rlines_before, v_rlines_after,
      v_aud_before, v_aud_after, v_led_before, v_led_after,
      v_bmr_st, v_bp_st, v_prop_st));
end $$;

-- ---------------------------------------------------------------------------
-- 10. COMPLETED BMR with a pre-existing ACTIVE refund: cancel_refund still
--     cancels it, restores the covered allocation and returns the ledger to the
--     pre-refund state (BMR-101-shape stale refund). cancel_refund is NOT
--     changed and must NOT be blocked by the new guards.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_settle_pay uuid; v_i30 uuid; v_alloc uuid; v_refund uuid; v_rline uuid;
  v_led_before_free numeric; v_led_after_refund numeric; v_led_after_cancel numeric;
  v_pay_st text;
  v_r_status text; v_rl_status text; v_alloc_status text; v_i30_paid numeric;
begin
  select b.id into v_bmr from public.bmr_accounts b
    join public.customers c on c.id = b.customer_id
   where c.full_name = 'Guard Test Customer';
  select id into v_settle_pay from public.payments where notes = 'guard-test: settlement payment';
  select id into v_i30 from public.installments where bmr_id = v_bmr and installment_no = 30;
  select id into v_alloc from public.payment_allocations
   where payment_id = v_settle_pay and installment_id = v_i30 and status = 'ACTIVE';
  select remaining into v_led_before_free from public.v_bmr_ledger where bmr_id = v_bmr;

  -- Simulate the historical stale-refund state on the completed settlement
  -- payment (created outside the now-guarded path; the allocation was paid by
  -- the settlement and later reversed by the refund line).
  insert into public.refunds
    (bmr_id, payment_id, amount, refund_date, method, reason, status, approved_by, recorded_by)
  values (v_bmr, v_settle_pay, 2800.00, current_date, 'CASH',
          'guard-test: stale refund', 'ACTIVE', v_admin, v_admin)
  returning id into v_refund;
  insert into public.refund_allocations (refund_id, payment_allocation_id, amount, status)
  values (v_refund, v_alloc, 2800.00, 'ACTIVE')
  returning id into v_rline;

  select status into v_r_status from public.refunds where id = v_refund;
  select status into v_alloc_status from public.payment_allocations where id = v_alloc;
  select remaining into v_led_after_refund from public.v_bmr_ledger where bmr_id = v_bmr;

  perform public.cancel_refund(v_refund, 'guard-test: cancel stale refund', v_admin);

  select status into v_r_status from public.refunds where id = v_refund;
  select status into v_rl_status from public.refund_allocations where id = v_rline;
  select status into v_alloc_status from public.payment_allocations where id = v_alloc;
  select paid_amount into v_i30_paid from public.installments where id = v_i30;
  select remaining into v_led_after_cancel from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_pay_st from public.payments where id = v_settle_pay;

  perform t_assert(10, 'COMPLETED BMR: existing ACTIVE refund still cancellable; ledger restored',
    (v_r_status = 'CANCELLED' and v_rl_status = 'REVERSED' and v_alloc_status = 'ACTIVE'
     and v_i30_paid = 2800.00 and v_led_after_refund = 2800.00
     and v_led_after_cancel = v_led_before_free and v_pay_st = 'ACTIVE'),
    format('led_free=%s led_after_refund=%s led_after_cancel=%s refund=%s line=%s alloc=%s i30=%s pay=%s',
      v_led_before_free, v_led_after_refund, v_led_after_cancel,
      v_r_status, v_rl_status, v_alloc_status, v_i30_paid, v_pay_st));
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
    raise exception 'COMPLETED BMR GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % COMPLETED BMR GUARD TESTS PASSED', v_total;
end $$;

rollback;