-- reg_charge_refund_test.sql — regression test for migration 00041.
--
-- Verifies that reversing a REG_CHARGE allocation (refund_payment, and the
-- same reversal path used by cancel_payment) decreases
-- registration_charges.paid_amount through the allocation ledger
-- (sync_allocation_caches) instead of being blocked by the
-- registration_charges_guard, that the final cache value always equals the
-- sum of ACTIVE allocations (verified by trg_verify_registration_charge_cache),
-- that refund behavior for other allocation types is unchanged, and that
-- direct/top-level hand edits of paid_amount are still rejected.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f reg_charge_refund_test.sql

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
-- 1. Full refund of a payment allocated to a Registration Charge:
--    succeeds; allocation REVERSED; paid_amount decreases through the
--    allocation ledger and equals the sum of ACTIVE allocations.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_alloc_status text; v_paid numeric; v_active_sum numeric;
  v_ref_line text; v_charge_status text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'reg-refund-test: full refund', 15000.00, null, v_admin);
  v_pay := public.record_payment(
    v_bmr, 15000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',15000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: full refund source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform t_assert(1, 'Setup: REG_CHARGE payment allocates and raises paid_amount to 15000',
    (v_alloc is not null and (select paid_amount from registration_charges where id = v_charge) = 15000.00),
    format('alloc=%s paid=%s', v_alloc, (select paid_amount from registration_charges where id = v_charge)));

  v_refund := public.refund_payment(
    v_bmr, v_pay, 15000.00, current_date, 'CASH', 'reg-refund-test: full refund', v_admin, array[v_alloc], v_admin);

  select status into v_alloc_status from payment_allocations where id = v_alloc;
  select paid_amount into v_paid from registration_charges where id = v_charge;
  select coalesce(sum(amount), 0) into v_active_sum
    from payment_allocations where registration_charge_id = v_charge and status = 'ACTIVE';
  select status into v_ref_line from refund_allocations where refund_id = v_refund limit 1;
  select status into v_charge_status from registration_charges where id = v_charge;
  perform t_assert(2, 'REG_CHARGE refund succeeds; allocation REVERSED; paid_amount = sum of ACTIVE allocations',
    (v_refund is not null
     and v_alloc_status = 'REVERSED'
     and v_paid = 0 and v_active_sum = 0 and v_paid = v_active_sum
     and v_ref_line = 'ACTIVE'
     and v_charge_status = 'ACTIVE'),
    format('refund=%s alloc_status=%s paid=%s active_sum=%s line=%s charge=%s',
           v_refund, v_alloc_status, v_paid, v_active_sum, v_ref_line, v_charge_status));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Partial refund: only the refunded allocation is reversed; the remaining
--    allocation keeps the charge paid and the cache stays consistent.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay1 uuid; v_pay2 uuid; v_alloc1 uuid; v_alloc2 uuid;
  v_paid numeric; v_active_sum numeric; v_active_allocs int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'STAMP_DUTY', 'reg-refund-test: partial refund', 10000.00, null, v_admin);
  v_pay1 := public.record_payment(
    v_bmr, 6000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',6000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: partial keep');
  v_pay2 := public.record_payment(
    v_bmr, 4000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',4000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: partial refund');
  select id into v_alloc1 from payment_allocations where payment_id = v_pay1 and status = 'ACTIVE';
  select id into v_alloc2 from payment_allocations where payment_id = v_pay2 and status = 'ACTIVE';

  perform public.refund_payment(
    v_bmr, v_pay2, 4000.00, current_date, 'CASH', 'reg-refund-test: partial refund', v_admin, array[v_alloc2], v_admin);

  select paid_amount into v_paid from registration_charges where id = v_charge;
  select coalesce(sum(amount), 0) into v_active_sum
    from payment_allocations where registration_charge_id = v_charge and status = 'ACTIVE';
  select count(*) into v_active_allocs from payment_allocations where payment_id = v_pay1 and status = 'ACTIVE';
  perform t_assert(3, 'Partial REG_CHARGE refund keeps remaining allocation; cache consistent',
    (v_alloc1 is not null and v_active_allocs = 1 and v_paid = 6000.00 and v_active_sum = 6000.00 and v_paid = v_active_sum),
    format('keep_allocs=%s paid=%s active_sum=%s', v_active_allocs, v_paid, v_active_sum));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Mixed payment (INSTALLMENT + REG_CHARGE): refunding only the REG_CHARGE
--    allocation leaves the installment refund path and its cache untouched.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_i uuid; v_rem numeric; v_pay uuid;
  v_reg_alloc uuid; v_inst_alloc uuid; v_paid_reg numeric; v_paid_inst numeric;
  v_inst_alloc_status text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'OTHER', 'reg-refund-test: mixed payment', 5000.00, null, v_admin);
  select id, amount - paid_amount into v_i, v_rem
    from installments
   where bmr_id = v_bmr and status = 'ACTIVE' and paid_amount < amount
   order by installment_no
   limit 1;
  perform t_assert(4, 'Setup: an unpaid installment exists for the mixed-payment case', (v_i is not null and v_rem > 0), format('installment=%s rem=%s', v_i, v_rem));

  v_pay := public.record_payment(
    v_bmr, 5000.00 + v_rem, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i,'amount',v_rem,'bmr_property_id',null),
      jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',5000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: mixed source');
  select id into v_inst_alloc from payment_allocations where payment_id = v_pay and installment_id = v_i;
  select id into v_reg_alloc from payment_allocations where payment_id = v_pay and registration_charge_id = v_charge;

  perform public.refund_payment(
    v_bmr, v_pay, 5000.00, current_date, 'CASH', 'reg-refund-test: mixed refund reg only', v_admin, array[v_reg_alloc], v_admin);

  select paid_amount into v_paid_reg from registration_charges where id = v_charge;
  select paid_amount into v_paid_inst from installments where id = v_i;
  select status into v_inst_alloc_status from payment_allocations where id = v_inst_alloc;
  perform t_assert(5, 'Mixed payment: REG_CHARGE refund leaves the installment allocation and cache untouched',
    (v_paid_reg = 0
     and v_paid_inst = v_rem
     and v_inst_alloc_status = 'ACTIVE'),
    format('reg_paid=%s inst_paid=%s inst_alloc=%s', v_paid_reg, v_paid_inst, v_inst_alloc_status));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Same reversal path via cancel_payment: REG_CHARGE allocation reversal
--    decreases paid_amount through the ledger without hitting the guard.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay uuid; v_paid numeric; v_charge_status text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'DOCUMENT_DEED', 'reg-refund-test: cancel payment', 3000.00, null, v_admin);
  v_pay := public.record_payment(
    v_bmr, 3000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',3000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: cancel source');
  perform public.cancel_payment(v_pay, 'reg-refund-test: cancel', v_admin);
  select paid_amount, status into v_paid, v_charge_status from registration_charges where id = v_charge;
  perform t_assert(6, 'cancel_payment on a REG_CHARGE allocation keeps paid_amount ledger-consistent',
    (v_charge_status = 'ACTIVE' and v_paid = 0), format('charge_status=%s paid=%s', v_charge_status, v_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 5. cancel_refund restores the allocation and the paid_amount cache.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_alloc_status text; v_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'VAT_TAX', 'reg-refund-test: cancel refund', 2000.00, null, v_admin);
  v_pay := public.record_payment(
    v_bmr, 2000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',2000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: cancel-refund source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(
    v_bmr, v_pay, 2000.00, current_date, 'CASH', 'reg-refund-test: to be cancelled', v_admin, array[v_alloc], v_admin);
  perform public.cancel_refund(v_refund, 'reg-refund-test: restore', v_admin);
  select status into v_alloc_status from payment_allocations where id = v_alloc;
  select paid_amount into v_paid from registration_charges where id = v_charge;
  perform t_assert(7, 'cancel_refund restores the REG_CHARGE allocation and paid_amount',
    (v_alloc_status = 'ACTIVE' and v_paid = 2000.00), format('alloc=%s paid=%s', v_alloc_status, v_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Direct/top-level hand edit decreasing paid_amount is STILL rejected by
--    the guard (pg_trigger_depth() = 1).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay uuid;
  v_blocked boolean := false; v_err text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'MUTATION_NAMJARI', 'reg-refund-test: guard', 1000.00, null, v_admin);
  v_pay := public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',1000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: guard source');
  begin
    update registration_charges set paid_amount = paid_amount - 1 where id = v_charge;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;
  perform t_assert(8, 'Direct decrease of paid_amount is still blocked by the guard',
    (v_blocked and v_err = 'registration_charges: paid_amount can only be maintained by the allocation ledger'),
    coalesce(v_err, 'decrease was NOT blocked'));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Direct/top-level hand edit INCREASING paid_amount is still rejected
--    (by the guard's amount>=paid rule or the authoritative cache-verification
--    trigger — no bypass either way).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_charge uuid; v_pay uuid;
  v_blocked boolean := false; v_err text; v_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  v_charge := public.create_registration_charge(v_bmr, 'LOCAL_GOVERNMENT_TAX', 'reg-refund-test: cache verify', 1000.00, null, v_admin);
  v_pay := public.record_payment(
    v_bmr, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_charge,'amount',1000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'reg-refund-test: cache-verify source');
  begin
    update registration_charges set paid_amount = paid_amount + 1 where id = v_charge;
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;
  select paid_amount into v_paid from registration_charges where id = v_charge;
  perform t_assert(9, 'Direct paid_amount hand edit is still rejected (guard or cache verification)',
    (v_blocked
     and (position('cannot go below the already-paid amount' in v_err) > 0
          or position('inconsistent with active allocations' in v_err) > 0)
     and v_paid = 1000.00),
    coalesce(v_err, 'hand edit was NOT rejected'));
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
    raise exception 'REG CHARGE REFUND TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % REG CHARGE REFUND TESTS PASSED', v_total;
end $$;

rollback;
