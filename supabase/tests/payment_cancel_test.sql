-- payment_cancel_test.sql — STAGE 6: payment-cancellation database tests.
--
-- Exercises cancel_payment (FINANCIAL_RULES section 9) through the same path
-- the app uses. Runs in a single transaction that ROLLS BACK at the end;
-- expected-error cases are caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f payment_cancel_test.sql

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
-- 1. Valid cancellation: CANCELLED + allocations reversed + caches + audit
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_pay uuid;
  v_status text; v_alloc int; v_paid numeric; v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: source');
  perform public.cancel_payment(v_pay, 'cancel-test: wrong amount', v_admin);
  select status into v_status from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_paid from installments where id = v_i5;
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(1, 'Valid cancel marks CANCELLED, reverses allocations and caches',
    (v_status = 'CANCELLED' and v_alloc = 0 and v_paid = 0 and v_audits = 1),
    format('status=%s allocs=%s paid=%s audits=%s', v_status, v_alloc, v_paid, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Unauthorized (no authenticated session) rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i6 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: no-session source');
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.cancel_payment(v_pay, 'cancel-test: no session', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform t_assert(2, 'No authenticated session rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 3. STAFF cancellation rejected (ADMIN required)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_i7 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i7 from installments where bmr_id = v_bmr and installment_no = 7;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: staff source');
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  begin
    perform public.cancel_payment(v_pay, 'cancel-test: staff attempt', v_staff);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform t_assert(3, 'STAFF cancellation rejected (ADMIN required)', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 4. Nonexistent payment rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_blocked boolean := false;
begin
  begin
    perform public.cancel_payment('11111111-1111-1111-1111-111111111111', 'cancel-test: nonexistent', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(4, 'Nonexistent payment rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Cancelling twice rejected (CANCELLED is final)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i8 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i8 from installments where bmr_id = v_bmr and installment_no = 8;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: twice source');
  perform public.cancel_payment(v_pay, 'cancel-test: first', v_admin);
  begin
    perform public.cancel_payment(v_pay, 'cancel-test: second attempt', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Cancelling an already-cancelled payment rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 6. BOUNCED payment cannot be cancelled (BOUNCED is final)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i9 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i9 from installments where bmr_id = v_bmr and installment_no = 9;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i9,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-C1', p_bank_name => 'Fake Bank', p_notes => 'cancel-test: bounce source');
  perform public.bounce_cheque(v_pay, 'cancel-test: bounced', v_admin);
  begin
    perform public.cancel_payment(v_pay, 'cancel-test: cancel bounced', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(6, 'BOUNCED payment cannot be cancelled', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 7. Ledger stays correct after cancellation (matches ACTIVE allocations)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i10 uuid; v_pay uuid;
  v_ledger_before numeric; v_ledger_after numeric; v_alloc_total numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i10 from installments where bmr_id = v_bmr and installment_no = 10;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: ledger source');
  select total_paid into v_ledger_before from public.v_bmr_ledger where bmr_id = v_bmr;
  perform public.cancel_payment(v_pay, 'cancel-test: ledger cancel', v_admin);
  select total_paid into v_ledger_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(7, 'Ledger stays correct after cancellation',
    (v_ledger_after = v_ledger_before - 2800.00 and v_ledger_after = v_alloc_total),
    format('before=%s after=%s allocs=%s', v_ledger_before, v_ledger_after, v_alloc_total));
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
    raise exception 'PAYMENT CANCEL TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PAYMENT CANCEL TESTS PASSED', v_total;
end $$;

rollback;