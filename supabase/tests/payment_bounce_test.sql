-- payment_bounce_test.sql — STAGE 6: cheque-bounce database tests.
--
-- Exercises bounce_cheque (FINANCIAL_RULES section 10) through the same path
-- the app uses. Runs in a single transaction that ROLLS BACK at the end;
-- expected-error cases are caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f payment_bounce_test.sql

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
-- 1. Valid bounce: BOUNCED + allocations reversed + caches restored + audit
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_pay uuid;
  v_status text; v_reason text; v_alloc int; v_paid numeric; v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-B1', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: source');
  perform public.bounce_cheque(v_pay, 'bounce-test: insufficient funds', v_admin);
  select status, bounce_reason into v_status, v_reason from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_paid from installments where id = v_i5;
  select count(*) into v_audits from audit_logs
    where action = 'BOUNCE' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(1, 'Valid bounce marks BOUNCED, reverses allocations and caches',
    (v_status = 'BOUNCED' and v_reason = 'bounce-test: insufficient funds' and v_alloc = 0
     and v_paid = 0 and v_audits = 1),
    format('status=%s reason=%s allocs=%s paid=%s audits=%s', v_status, v_reason, v_alloc, v_paid, v_audits));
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
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-B2', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: no-session source');
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.bounce_cheque(v_pay, 'bounce-test: no session', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform t_assert(2, 'No authenticated session rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 3. STAFF bounce rejected (ADMIN required)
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
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-B3', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: staff source');
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  begin
    perform public.bounce_cheque(v_pay, 'bounce-test: staff attempt', v_staff);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform t_assert(3, 'STAFF bounce rejected (ADMIN required)', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 4. Non-cheque payment rejected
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
    v_admin, p_notes => 'bounce-test: cash source');
  begin
    perform public.bounce_cheque(v_pay, 'bounce-test: cash attempt', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(4, 'Non-cheque payment cannot be bounced', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 5. Already-bounced / non-ACTIVE payment rejected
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
    v_admin, p_cheque_number => 'CHQ-B4', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: twice source');
  perform public.bounce_cheque(v_pay, 'bounce-test: first', v_admin);
  begin
    perform public.bounce_cheque(v_pay, 'bounce-test: second attempt', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Bouncing a non-ACTIVE payment rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 6. History preserved: original payment + allocation rows kept (REVERSED)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i10 uuid; v_pay uuid; v_alloc_id uuid;
  v_alloc_status text; v_alloc_amount numeric; v_reversed_at timestamptz;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i10 from installments where bmr_id = v_bmr and installment_no = 10;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-B5', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: history source');
  select id into v_alloc_id from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform public.bounce_cheque(v_pay, 'bounce-test: history', v_admin);
  select status, amount, reversed_at into v_alloc_status, v_alloc_amount, v_reversed_at
    from payment_allocations where id = v_alloc_id;
  perform t_assert(6, 'Original payment and allocation rows are preserved (REVERSED)',
    (exists (select 1 from payments where id = v_pay and status = 'BOUNCED')
     and v_alloc_status = 'REVERSED' and v_alloc_amount = 2800.00 and v_reversed_at is not null),
    format('alloc_status=%s amount=%s reversed_at=%s', v_alloc_status, v_alloc_amount, v_reversed_at));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Ledger stays correct after a bounce (matches ACTIVE allocations)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i11 uuid; v_pay uuid;
  v_ledger_before numeric; v_ledger_after numeric; v_alloc_total numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i11 from installments where bmr_id = v_bmr and installment_no = 11;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CHEQUE',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i11,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_cheque_number => 'CHQ-B6', p_bank_name => 'Fake Bank', p_notes => 'bounce-test: ledger source');
  select total_paid into v_ledger_before from public.v_bmr_ledger where bmr_id = v_bmr;
  perform public.bounce_cheque(v_pay, 'bounce-test: ledger', v_admin);
  select total_paid into v_ledger_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(7, 'Ledger stays correct after bounce',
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
    raise exception 'PAYMENT BOUNCE TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PAYMENT BOUNCE TESTS PASSED', v_total;
end $$;

rollback;