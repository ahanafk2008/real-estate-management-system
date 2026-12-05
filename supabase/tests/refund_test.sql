-- refund_test.sql — STAGE 6: refund + refund-cancellation database tests.
--
-- Exercises refund_payment and cancel_refund (FINANCIAL_RULES sections 13.1 /
-- 13.2) through the same path the app uses. Runs in a single transaction that
-- ROLLS BACK at the end; expected-error cases are caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f refund_test.sql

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
-- 1. Valid refund: reverses one whole allocation, records the line + audit
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_status text; v_paid numeric; v_lines int; v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: valid source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(
    v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: valid', v_admin, array[v_alloc], v_admin);
  select status into v_status from refunds where id = v_refund;
  select paid_amount into v_paid from installments where id = v_i5;
  select count(*) into v_lines from refund_allocations where refund_id = v_refund and status = 'ACTIVE';
  select count(*) into v_audits from audit_logs
    where action = 'REFUND' and entity_type = 'refunds' and entity_id = v_refund;
  perform t_assert(1, 'Valid refund reverses allocation, records line + audit',
    (v_status = 'ACTIVE' and v_paid = 0 and v_lines = 1 and v_audits = 1),
    format('status=%s paid=%s lines=%s audits=%s', v_status, v_paid, v_lines, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Multiple refunds: two whole allocations refunded, remaining stays correct
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i6 uuid; v_i7 uuid; v_i8 uuid; v_pay uuid;
  v_a6 uuid; v_a7 uuid; v_r1 uuid; v_r2 uuid;
  v_refunds int; v_i6_paid numeric; v_i8_paid numeric; v_active_allocs int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  select id into v_i7 from installments where bmr_id = v_bmr and installment_no = 7;
  select id into v_i8 from installments where bmr_id = v_bmr and installment_no = 8;
  v_pay := public.record_payment(
    v_bmr, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: multi source');
  select id into v_a6 from payment_allocations where payment_id = v_pay and installment_id = v_i6;
  select id into v_a7 from payment_allocations where payment_id = v_pay and installment_id = v_i7;
  v_r1 := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r1', v_admin, array[v_a6], v_admin);
  v_r2 := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r2', v_admin, array[v_a7], v_admin);
  select count(*) into v_refunds from refunds where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i6_paid from installments where id = v_i6;
  select paid_amount into v_i8_paid from installments where id = v_i8;
  select count(*) into v_active_allocs from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform t_assert(2, 'Two refunds work; remaining allocation stays funded',
    (v_refunds = 2 and v_i6_paid = 0 and v_i8_paid = 2800.00 and v_active_allocs = 1),
    format('refunds=%s i6=%s i8=%s active_allocs=%s', v_refunds, v_i6_paid, v_i8_paid, v_active_allocs));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Full refund of the whole payment
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i9 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_active_allocs int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i9 from installments where bmr_id = v_bmr and installment_no = 9;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i9,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: full source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: full', v_admin, array[v_alloc], v_admin);
  select count(*) into v_active_allocs from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform t_assert(3, 'Full refund leaves no ACTIVE allocations',
    (v_refund is not null and v_active_allocs = 0), format('allocs=%s', v_active_allocs));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Over-refund rejected (amount exceeds net refundable)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i10 uuid; v_pay uuid; v_alloc uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i10 from installments where bmr_id = v_bmr and installment_no = 10;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: over source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  begin
    perform public.refund_payment(v_bmr, v_pay, 5600.00, current_date, 'CASH', 'refund-test: over', v_admin, array[v_alloc], v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(4, 'Over-refund rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Invalid / already-refunded allocation rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i11 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_blocked1 boolean := false; v_blocked2 boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i11 from installments where bmr_id = v_bmr and installment_no = 11;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i11,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: invalid-alloc source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r1', v_admin, array[v_alloc], v_admin);
  begin
    perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: again', v_admin, array[v_alloc], v_admin);
    v_blocked1 := false;
  exception when others then
    v_blocked1 := true;
  end;
  begin
    perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: bogus', v_admin,
      array['11111111-1111-1111-1111-111111111111'], v_admin);
    v_blocked2 := false;
  exception when others then
    v_blocked2 := true;
  end;
  perform t_assert(5, 'Already-refunded and foreign allocation ids rejected',
    (v_blocked1 and v_blocked2), format('again=%s bogus=%s', v_blocked1, v_blocked2));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Cross-BMR refund rejected (p_bmr_id must match the payment's BMR)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_bmr101 uuid; v_i12 uuid; v_pay uuid; v_alloc uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select id into v_i12 from installments where bmr_id = v_bmr100 and installment_no = 12;
  v_pay := public.record_payment(
    v_bmr100, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i12,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: cross-bmr source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  begin
    perform public.refund_payment(v_bmr101, v_pay, 2800.00, current_date, 'CASH', 'refund-test: cross', v_admin, array[v_alloc], v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(6, 'Cross-BMR refund rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 7. Refund cancellation restores the previous financial state
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i13 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_refund_status text; v_alloc_status text; v_line_status text; v_paid numeric; v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i13 from installments where bmr_id = v_bmr and installment_no = 13;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i13,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: cancel source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r1', v_admin, array[v_alloc], v_admin);
  perform public.cancel_refund(v_refund, 'refund-test: cancel', v_admin);
  select status into v_refund_status from refunds where id = v_refund;
  select status into v_alloc_status from payment_allocations where id = v_alloc;
  select status into v_line_status from refund_allocations where refund_id = v_refund;
  select paid_amount into v_paid from installments where id = v_i13;
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'refunds' and entity_id = v_refund;
  perform t_assert(7, 'Refund cancellation restores the allocation and caches',
    (v_refund_status = 'CANCELLED' and v_alloc_status = 'ACTIVE' and v_line_status = 'REVERSED'
     and v_paid = 2800.00 and v_audits = 1),
    format('refund=%s alloc=%s line=%s paid=%s audits=%s',
      v_refund_status, v_alloc_status, v_line_status, v_paid, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Cancellation blocked when the payment is no longer ACTIVE (no restore)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i14 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i14 from installments where bmr_id = v_bmr and installment_no = 14;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i14,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-R1', p_bank_name => 'Fake Bank', p_notes => 'refund-test: bounce source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r1', v_admin, array[v_alloc], v_admin);
  perform public.bounce_cheque(v_pay, 'refund-test: bounced', v_admin);
  begin
    perform public.cancel_refund(v_refund, 'refund-test: cancel bounced', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(8, 'Refund cancellation blocked for a non-ACTIVE payment', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 9. Active-payment / refund restrictions: refund on CANCELLED payment, and
--    cancelling an already-cancelled refund, are both rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i15 uuid; v_i16 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_blocked1 boolean := false; v_blocked2 boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i15 from installments where bmr_id = v_bmr and installment_no = 15;
  select id into v_i16 from installments where bmr_id = v_bmr and installment_no = 16;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i15,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: cancelled source');
  perform public.cancel_payment(v_pay, 'refund-test: cancelled', v_admin);
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'REVERSED';
  begin
    perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: on cancelled', v_admin, array[v_alloc], v_admin);
    v_blocked1 := false;
  exception when others then
    v_blocked1 := true;
  end;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i16,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: cancel-twice source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: r1', v_admin, array[v_alloc], v_admin);
  perform public.cancel_refund(v_refund, 'refund-test: first cancel', v_admin);
  begin
    perform public.cancel_refund(v_refund, 'refund-test: second cancel', v_admin);
    v_blocked2 := false;
  exception when others then
    v_blocked2 := true;
  end;
  perform t_assert(9, 'Refund on CANCELLED payment and double cancellation rejected',
    (v_blocked1 and v_blocked2), format('cancelled=%s double=%s', v_blocked1, v_blocked2));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Ledger stays consistent after a refund (matches ACTIVE allocations)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i17 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_ledger_before numeric; v_ledger_after numeric; v_alloc_total numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i17 from installments where bmr_id = v_bmr and installment_no = 17;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i17,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: ledger source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select total_paid into v_ledger_before from public.v_bmr_ledger where bmr_id = v_bmr;
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: ledger', v_admin, array[v_alloc], v_admin);
  select total_paid into v_ledger_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(10, 'Ledger stays correct after a refund',
    (v_ledger_after = v_ledger_before - 2800.00 and v_ledger_after = v_alloc_total),
    format('before=%s after=%s allocs=%s', v_ledger_before, v_ledger_after, v_alloc_total));
end $$;

-- ---------------------------------------------------------------------------
-- 11. Audit history: REFUND + allocation REVERSE, and cancel_refund CANCEL
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i18 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_refund_audits int; v_reverse_audits int; v_cancel_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i18 from installments where bmr_id = v_bmr and installment_no = 18;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i18,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'refund-test: audit source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH', 'refund-test: audit', v_admin, array[v_alloc], v_admin);
  select count(*) into v_refund_audits from audit_logs
    where action = 'REFUND' and entity_type = 'refunds' and entity_id = v_refund;
  perform public.cancel_refund(v_refund, 'refund-test: cancel audit', v_admin);
  select count(*) into v_reverse_audits from audit_logs
    where action = 'REVERSE' and entity_type = 'refund_allocations'
      and entity_id in (select id from refund_allocations where refund_id = v_refund);
  select count(*) into v_cancel_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'refunds' and entity_id = v_refund;
  perform t_assert(11, 'Refund and cancellation are fully audited',
    (v_refund_audits = 1 and v_reverse_audits = 1 and v_cancel_audits = 1),
    format('refund=%s reverse=%s cancel=%s', v_refund_audits, v_reverse_audits, v_cancel_audits));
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
    raise exception 'REFUND TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % REFUND TESTS PASSED', v_total;
end $$;

rollback;