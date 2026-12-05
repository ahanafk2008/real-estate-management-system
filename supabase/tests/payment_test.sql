-- payment_test.sql — STAGE 6A: payment-recording database tests.
--
-- Exercises record_payment through the same path the app uses (one SECURITY
-- DEFINER function, admin bound to auth.uid(), admin-chosen plan). Runs in a
-- single transaction that ROLLS BACK at the end. Expected-error cases are
-- caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f payment_test.sql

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
-- 1. Valid CASH payment: ACTIVE payment + allocation + cache update
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_pay uuid;
  v_status text; v_alloc int; v_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: valid installment');
  select status into v_status from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_paid from installments where id = v_i5;
  perform t_assert(1, 'Valid payment records ACTIVE payment + allocation + cache',
    (v_status = 'ACTIVE' and v_alloc = 1 and v_paid = 2800.00),
    format('status=%s allocs=%s paid=%s', v_status, v_alloc, v_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Invalid amount (non-positive) rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i6 uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  begin
    perform public.record_payment(
      v_bmr, 0.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: zero amount');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(2, 'Non-positive amount rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 3. Unauthorized (no authenticated session) rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_i6 uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.record_payment(
      v_bmr, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null)),
      '00000000-0000-0000-0000-000000000001', p_notes => 'payment-test: no session');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(3, 'No authenticated session rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 4. STAFF (same-company member) records a payment — allowed since 00070
--    moved record_payment from require_admin() to require_company_member().
--    The probe fully funds installment 8, which no later scenario pins
--    (test 7 only uses it in a plan-total-mismatch attempt that is rejected
--    before any allocation), so installment 6 — which tests 9+ depend on —
--    stays untouched. The full 2800.00 funding is deliberate (a partial
--    allocation is equally valid since 00077 — see test 6) so this case
--    asserts the completed-installment cache.
-- ---------------------------------------------------------------------------
do $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_i8 uuid; v_i6 uuid; v_pay uuid;
  v_status text; v_alloc int; v_i8_paid numeric; v_i6_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i8 from installments where bmr_id = v_bmr and installment_no = 8;
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
    v_staff, p_notes => 'payment-test: staff installment');
  select status into v_status from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i8_paid from installments where id = v_i8;
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
  select paid_amount into v_i6_paid from installments where id = v_i6;
  perform t_assert(4, 'STAFF same-company payment succeeds (post-00070 company-member wall; installment 6 preserved)',
    (v_pay is not null and v_status = 'ACTIVE' and v_alloc = 1
     and v_i8_paid = 2800.00 and v_i6_paid = 0.00),
    format('pay=%s status=%s allocs=%s inst8=%s inst6=%s',
      v_pay is not null, v_status, v_alloc, v_i8_paid, v_i6_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Nonexistent BMR rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_blocked boolean := false;
begin
  begin
    perform public.record_payment(
      '11111111-1111-1111-1111-111111111111', 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id','22222222-2222-2222-2222-222222222222','amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: nonexistent bmr');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Nonexistent BMR rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 6. Partial installment allocation accepted (BUSINESS_RULES "Installments";
--    00034 relaxed the function layer, 00077 dropped the obsolete table CHECK
--    installments_check that still rejected it). 1000 of installment 20's
--    2800 is funded; the remaining balance and the cache must reflect exactly
--    that. Installment 20 is used by no other scenario in this file, so the
--    partial state is left for tests 15-17 (over-allocation, follow-up
--    completion, cache/ledger consistency).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i20 uuid; v_pay uuid;
  v_status text; v_alloc int; v_paid numeric; v_amount numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i20 from installments where bmr_id = v_bmr and installment_no = 20;
  v_pay := public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',1000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: partial installment');
  select status into v_status from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount, amount into v_paid, v_amount from installments where id = v_i20;
  perform t_assert(6, 'Partial installment allocation accepted: paid 1000, remaining 1800',
    (v_status = 'ACTIVE' and v_alloc = 1 and v_paid = 1000.00 and v_amount - v_paid = 1800.00),
    format('status=%s allocs=%s paid=%s remaining=%s', v_status, v_alloc, v_paid, v_amount - v_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Allocation total > payment amount rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i7 uuid; v_i8 uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i7 from installments where bmr_id = v_bmr and installment_no = 7;
  select id into v_i8 from installments where bmr_id = v_bmr and installment_no = 8;
  begin
    perform public.record_payment(
      v_bmr, 2800.00, current_date, 'CASH',
      jsonb_build_array(
        jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null),
        jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: plan exceeds amount');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(7, 'Plan total exceeding payment amount rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 8. Cross-BMR allocation rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_bmr101 uuid; v_i_other uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select id into v_i_other from installments where bmr_id = v_bmr101 and installment_no = 1;
  begin
    perform public.record_payment(
      v_bmr100, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i_other,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: cross-bmr allocation');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(8, 'Cross-BMR allocation rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 9. Multi-purpose allocation (installment + dev charge) in one payment
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i6 uuid; v_d2 uuid; v_pay uuid;
  v_i6_paid numeric; v_d2_paid numeric; v_alloc int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  select id into v_d2 from development_charges where bmr_id = v_bmr and label like 'WASA%';
  v_pay := public.record_payment(
    v_bmr, 10000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','DEV_CHARGE','target_id',v_d2,'amount',7200.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: multi-purpose');
  select paid_amount into v_i6_paid from installments where id = v_i6;
  select paid_amount into v_d2_paid from development_charges where id = v_d2;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform t_assert(9, 'Multi-purpose payment allocates correctly',
    (v_i6_paid = 2800.00 and v_d2_paid = 7200.00 and v_alloc = 2),
    format('inst6=%s devcharge=%s allocs=%s', v_i6_paid, v_d2_paid, v_alloc));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Multi-plot allocation (booking money for two plots in one payment)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_bp101 uuid; v_bp102 uuid; v_pay uuid;
  v_r1 numeric; v_r2 numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_bp101 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000300';
  select id into v_bp102 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000301';
  v_pay := public.record_payment(
    v_bmr, 30000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','BOOKING','target_id',v_bp101,'amount',15000.00,'bmr_property_id',v_bp101),
      jsonb_build_object('type','BOOKING','target_id',v_bp102,'amount',15000.00,'bmr_property_id',v_bp102)),
    v_admin, p_notes => 'payment-test: multi-plot booking');
  select booking_money_received into v_r1 from bmr_properties where id = v_bp101;
  select booking_money_received into v_r2 from bmr_properties where id = v_bp102;
  perform t_assert(10, 'One payment may fund two plots (REQ 9)',
    (v_r1 = 35000.00 and v_r2 = 35000.00),
    format('plot101=%s plot102=%s', v_r1, v_r2));
end $$;

-- ---------------------------------------------------------------------------
-- 11. Duplicate allocation of an already-funded installment rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i7 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i7 from installments where bmr_id = v_bmr and installment_no = 7;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: duplicate source');
  begin
    perform public.record_payment(
      v_bmr, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: duplicate attempt');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(11, 'Double-funding an installment rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 12. Failed payment leaves no partial rows (transaction rollback)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_bp101 uuid;
  v_pay_before int; v_alloc_before int;
  v_pay_after int; v_alloc_after int;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_bp101 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000300';
  select count(*) into v_pay_before from payments where bmr_id = v_bmr;
  select count(*) into v_alloc_before from payment_allocations where bmr_id = v_bmr;
  begin
    -- plot 101 already received 35,000; +40,000 overflows the 50,000 cap
    perform public.record_payment(
      v_bmr, 40000.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','BOOKING','target_id',v_bp101,'amount',40000.00,'bmr_property_id',v_bp101)),
      v_admin, p_notes => 'payment-test: over-allocation');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select count(*) into v_pay_after from payments where bmr_id = v_bmr;
  select count(*) into v_alloc_after from payment_allocations where bmr_id = v_bmr;
  perform t_assert(12, 'Failed payment rolls back fully (no partial rows)',
    (v_blocked and v_pay_after = v_pay_before and v_alloc_after = v_alloc_before),
    format('blocked=%s payments %s->%s allocations %s->%s',
      v_blocked, v_pay_before, v_pay_after, v_alloc_before, v_alloc_after));
end $$;

-- ---------------------------------------------------------------------------
-- 13. Ledger view reflects successful payments (matches ACTIVE allocations)
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid;
  v_view_paid numeric;
  v_direct_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select total_paid into v_view_paid from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_direct_paid
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(13, 'Ledger total_paid matches active allocations after payments',
    (v_view_paid = v_direct_paid and v_view_paid > 51200.00),
    format('view=%s direct=%s', v_view_paid, v_direct_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 14. Audit entry written for each recorded payment (in the same transaction)
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_pay uuid;
  v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_pay from payments where bmr_id = v_bmr and notes = 'payment-test: valid installment';
  select count(*) into v_audits from audit_logs
    where action = 'CREATE' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(14, 'Audit entry written for recorded payment', (v_audits = 1),
    format('audits=%s', v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 15. Over-allocation beyond the remaining balance rejected (the 00077 upper
--     bound plus apply_allocation_plan's cap). Installment 20 holds 1000 of
--     2800 (test 6), so 2000 more must be refused and leave no ledger row.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i20 uuid;
  v_blocked boolean := false;
  v_paid numeric; v_alloc int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i20 from installments where bmr_id = v_bmr and installment_no = 20;
  begin
    perform public.record_payment(
      v_bmr, 2000.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',2000.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: partial over-allocation');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select paid_amount into v_paid from installments where id = v_i20;
  select count(*) into v_alloc from payment_allocations
   where installment_id = v_i20 and status = 'ACTIVE';
  perform t_assert(15, 'Over-allocation beyond the remaining balance rejected (no partial rows)',
    (v_blocked and v_paid = 1000.00 and v_alloc = 1),
    format('blocked=%s paid=%s active_allocs=%s', v_blocked, v_paid, v_alloc));
end $$;

-- ---------------------------------------------------------------------------
-- 16. Follow-up payment completes the partially paid installment; a further
--     allocation on the now-completed installment is rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i20 uuid; v_pay uuid;
  v_paid numeric; v_remaining numeric; v_alloc int;
  v_blocked boolean := false;
  v_status text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i20 from installments where bmr_id = v_bmr and installment_no = 20;
  v_pay := public.record_payment(
    v_bmr, 1800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',1800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: partial completion');
  select status into v_status from payments where id = v_pay;
  select paid_amount, amount - paid_amount into v_paid, v_remaining
    from installments where id = v_i20;
  select count(*) into v_alloc from payment_allocations
   where installment_id = v_i20 and status = 'ACTIVE';
  begin
    perform public.record_payment(
      v_bmr, 100.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',100.00,'bmr_property_id',null)),
      v_admin, p_notes => 'payment-test: completion overflow');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(16, 'Follow-up payment completes the partial installment; further allocation rejected',
    (v_status = 'ACTIVE' and v_paid = 2800.00 and v_remaining = 0.00 and v_alloc = 2 and v_blocked),
    format('status=%s paid=%s remaining=%s allocs=%s blocked=%s',
      v_status, v_paid, v_remaining, v_alloc, v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 17. Partial installment cache/view consistency: paid_amount equals the sum
--     of the installment's ACTIVE allocations (1000 of 2800 on installment 30)
--     and the view keeps the installment UNPAID with the exact outstanding
--     balance, while the BMR ledger counts the partial as paid money.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i30 uuid;
  v_inst_alloc_sum numeric; v_bmr_alloc_sum numeric; v_bmr_inst_alloc_sum numeric;
  v_paid numeric; v_outstanding numeric;
  v_state text; v_ledger_paid numeric; v_ledger_inst_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i30 from installments where bmr_id = v_bmr and installment_no = 30;
  perform public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i30,'amount',1000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'payment-test: partial consistency');
  select coalesce(sum(amount), 0) into v_inst_alloc_sum
    from payment_allocations where installment_id = v_i30 and status = 'ACTIVE';
  select coalesce(sum(amount), 0) into v_bmr_alloc_sum
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  select coalesce(sum(amount), 0) into v_bmr_inst_alloc_sum
    from payment_allocations
   where bmr_id = v_bmr and status = 'ACTIVE' and allocation_type = 'INSTALLMENT';
  select paid_amount, outstanding, payment_state
    into v_paid, v_outstanding, v_state
    from public.v_installments_with_payment_state where id = v_i30;
  select total_paid, installments_paid into v_ledger_paid, v_ledger_inst_paid
    from public.v_bmr_ledger where bmr_id = v_bmr;
  perform t_assert(17, 'Partial installment: cache = ACTIVE allocations, UNPAID state, ledger counts it as paid',
    (v_paid = 1000.00 and v_paid = v_inst_alloc_sum
     and v_outstanding = 1800.00 and v_state = 'UNPAID'
     and v_ledger_paid = v_bmr_alloc_sum and v_ledger_inst_paid = v_bmr_inst_alloc_sum),
    format('paid=%s inst_allocs=%s outstanding=%s state=%s ledger_paid=%s/%s installments_paid=%s/%s',
      v_paid, v_inst_alloc_sum, v_outstanding, v_state,
      v_ledger_paid, v_bmr_alloc_sum, v_ledger_inst_paid, v_bmr_inst_alloc_sum));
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
    raise exception 'PAYMENT TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PAYMENT TESTS PASSED', v_total;
end $$;

rollback;
