-- settlement_test.sql — STAGE 6: early/full settlement database tests.
--
-- Exercises early_settlement through the same path the app uses. Runs in a
-- single transaction that ROLLS BACK at the end; expected-error cases are
-- caught inside DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f settlement_test.sql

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

-- Mirrors the remaining-balance computation inside early_settlement.
create or replace function public.settlement_remaining(p_bmr uuid) returns numeric
language plpgsql stable as $$
declare v_total numeric := 0;
begin
  select v_total + coalesce(sum(bp.booking_money_amount - bp.booking_money_received), 0) into v_total
    from bmr_properties bp where bp.bmr_id = p_bmr and bp.status = 'ACTIVE'
      and bp.booking_money_received < bp.booking_money_amount;
  select v_total + coalesce(sum(i.amount), 0) into v_total
    from installments i where i.bmr_id = p_bmr and i.status = 'ACTIVE' and i.paid_amount = 0;
  select v_total + coalesce(sum(d.amount_due - d.paid_amount), 0) into v_total
    from development_charges d where d.bmr_id = p_bmr and d.status = 'ACTIVE' and d.paid_amount < d.amount_due;
  return v_total;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Valid full settlement: pays the remaining balance, completes everything
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric; v_paid_before numeric; v_pay uuid;
  v_open_bp int; v_sold_props int; v_unpaid_i int; v_unpaid_d int;
  v_open_booking int; v_ledger numeric; v_ledger_remaining numeric;
  v_status public.bmr_status;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select total_paid into v_paid_before from public.v_bmr_ledger where bmr_id = v_bmr;
  v_remaining := public.settlement_remaining(v_bmr);
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: full');
  select count(*) into v_open_bp from bmr_properties where bmr_id = v_bmr and status = 'ACTIVE';
  select count(*) into v_sold_props from properties p join bmr_properties bp on bp.property_id = p.id
    where bp.bmr_id = v_bmr and p.status = 'SOLD';
  select count(*) into v_unpaid_i from installments where bmr_id = v_bmr and paid_amount = 0;
  select count(*) into v_unpaid_d from development_charges where bmr_id = v_bmr and paid_amount < amount_due;
  select count(*) into v_open_booking from bmr_properties where bmr_id = v_bmr
    and booking_money_received < booking_money_amount;
  select total_paid, remaining into v_ledger, v_ledger_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  select status into v_status from bmr_accounts where id = v_bmr;
  perform t_assert(1, 'Valid settlement completes plots, schedule, ledger and BMR status',
    (v_open_bp = 0 and v_sold_props = 2 and v_unpaid_i = 0 and v_unpaid_d = 0
     and v_open_booking = 0 and v_ledger = v_paid_before + v_remaining and v_ledger_remaining = 0
     and v_status = 'COMPLETED'),
    format('open_bp=%s sold=%s unpaid_i=%s unpaid_d=%s open_booking=%s ledger=%s remaining=%s bmr_status=%s',
      v_open_bp, v_sold_props, v_unpaid_i, v_unpaid_d, v_open_booking, v_ledger, v_ledger_remaining, v_status));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Already-settled BMR rejected (nothing left to pay)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  begin
    perform public.early_settlement(v_bmr, 100, current_date, 'CASH', v_admin, 'settlement-test: again');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(2, 'Already-settled BMR rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 3. Zero amount rejected (BMR 101 stays ACTIVE)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_blocked boolean := false; v_status text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '101';
  begin
    perform public.early_settlement(v_bmr, 0, current_date, 'CASH', v_admin, 'settlement-test: zero');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select status into v_status from bmr_accounts where id = v_bmr;
  perform t_assert(3, 'Zero amount rejected', (v_blocked and v_status = 'ACTIVE'), format('blocked=%s status=%s', v_blocked, v_status));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Insufficient / excess amount rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric; v_blocked1 boolean := false; v_blocked2 boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '101';
  v_remaining := public.settlement_remaining(v_bmr);
  begin
    perform public.early_settlement(v_bmr, v_remaining - 100, current_date, 'CASH', v_admin, 'settlement-test: short');
    v_blocked1 := false;
  exception when others then
    v_blocked1 := true;
  end;
  begin
    perform public.early_settlement(v_bmr, v_remaining + 100, current_date, 'CASH', v_admin, 'settlement-test: excess');
    v_blocked2 := false;
  exception when others then
    v_blocked2 := true;
  end;
  perform t_assert(4, 'Insufficient and excess amounts rejected',
    (v_blocked1 and v_blocked2), format('short=%s excess=%s', v_blocked1, v_blocked2));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Cancelled BMR rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_bp uuid; v_remaining numeric; v_blocked boolean := false;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_bp := public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000303', current_date, 50000.00, v_admin);
  perform public.cancel_bmr(v_bmr, 'settlement-test: cancelled', v_admin);
  v_remaining := public.settlement_remaining(v_bmr);
  begin
    perform public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: cancelled');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Cancelled BMR rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 6. Unauthorized: STAFF, no session, nonexistent BMR — all rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_remaining numeric;
  v_blocked1 boolean := false; v_blocked2 boolean := false; v_blocked3 boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '101';
  v_remaining := public.settlement_remaining(v_bmr);
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  begin
    perform public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: staff');
    v_blocked1 := false;
  exception when others then
    v_blocked1 := true;
  end;
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: anon');
    v_blocked2 := false;
  exception when others then
    v_blocked2 := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  begin
    perform public.early_settlement('11111111-1111-1111-1111-111111111111', v_remaining, current_date, 'CASH', v_admin, 'settlement-test: missing');
    v_blocked3 := false;
  exception when others then
    v_blocked3 := true;
  end;
  perform t_assert(6, 'STAFF, anonymous and nonexistent-BMR settlement rejected',
    (v_blocked1 and v_blocked2 and v_blocked3), format('staff=%s anon=%s missing=%s', v_blocked1, v_blocked2, v_blocked3));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Ledger consistency after settling BMR 101
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric; v_pay uuid;
  v_ledger numeric; v_charges numeric; v_alloc_total numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '101';
  v_remaining := public.settlement_remaining(v_bmr);
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: ledger');
  select total_paid into v_ledger from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(case when pa.allocation_type = 'BOOKING' then pa.amount end), 0)
       + coalesce(sum(i.amount), 0) into v_charges
    from payment_allocations pa
    left join installments i on i.id = pa.installment_id
   where pa.bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(7, 'Ledger matches settled charges and active allocations',
    (v_ledger = v_remaining and v_ledger = v_charges and v_ledger = v_alloc_total),
    format('ledger=%s charges=%s allocs=%s', v_ledger, v_charges, v_alloc_total));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Audit history: STATUS_CHANGE on the BMR + CREATE payment audit
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_remaining numeric;
  v_status_audits int; v_pay_audits int;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000200', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  v_remaining := public.settlement_remaining(v_bmr);
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: audit');
  select count(*) into v_status_audits from audit_logs
    where action = 'STATUS_CHANGE' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select count(*) into v_pay_audits from audit_logs
    where action = 'CREATE' and entity_type = 'payments' and entity_id = v_pay;
  perform t_assert(8, 'Settlement writes STATUS_CHANGE and payment audits',
    (v_status_audits = 1 and v_pay_audits = 1), format('status=%s pay=%s', v_status_audits, v_pay_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Rollback: a failed settlement writes no rows and changes no state
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric;
  v_blocked boolean := false; v_payments int; v_status text; v_status_audits int;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  v_remaining := public.settlement_remaining(v_bmr);
  begin
    perform public.early_settlement(v_bmr, v_remaining - 1, current_date, 'CASH', v_admin, 'settlement-test: rollback');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select count(*) into v_payments from payments where bmr_id = v_bmr;
  select status into v_status from bmr_accounts where id = v_bmr;
  select count(*) into v_status_audits from audit_logs
    where action = 'STATUS_CHANGE' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  perform t_assert(9, 'Failed settlement rolls back fully',
    (v_blocked and v_payments = 0 and v_status = 'ACTIVE' and v_status_audits = 0),
    format('payments=%s status=%s audits=%s', v_payments, v_status, v_status_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 10. REGRESSION (00056): settlement with an ACTIVE ADJUSTMENT_DISCOUNT.
--     The discount reduces the ledger payable (00036/00039) and can never
--     receive money, so the settlement amount is the ledger remaining balance
--     and the plan must consume the discount by under-allocating the payable
--     targets (registration charges first). Before 00056 the plan kept the
--     gross remainders and record_payment rejected the settlement outright
--     ("plan total (X + discount) must equal the payment amount (X)").
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_remaining numeric;
  v_rc uuid; v_rc_paid numeric; v_disc_paid numeric;
  v_alloc_total numeric; v_ledger_remaining numeric;
  v_status public.bmr_status;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000200', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'settlement-test: reg fee', 12000.00, current_date, v_admin);
  perform public.create_registration_charge(v_bmr, 'ADJUSTMENT_DISCOUNT', 'settlement-test: loyalty discount', 2500.00, null, v_admin);

  -- The customer owes the gross obligations MINUS the discount: the
  -- authoritative ledger remaining balance.
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: discount');

  select remaining into v_ledger_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  select paid_amount into v_rc_paid from registration_charges where id = v_rc;
  select paid_amount into v_disc_paid from registration_charges
    where bmr_id = v_bmr and charge_type = 'ADJUSTMENT_DISCOUNT';
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select status into v_status from bmr_accounts where id = v_bmr;

  perform t_assert(10, 'ADJUSTMENT_DISCOUNT consumed by the settlement plan',
    (v_ledger_remaining = 0
     and v_rc_paid = 12000.00 - 2500.00   -- discount under-allocates the charge
     and v_disc_paid = 0                  -- discount rows are never funded
     and v_alloc_total = v_remaining      -- payment/plan/allocations agree
     and v_status = 'COMPLETED'),
    format('ledger_remaining=%s rc_paid=%s disc_paid=%s alloc=%s status=%s',
      v_ledger_remaining, v_rc_paid, v_disc_paid, v_alloc_total, v_status));
end $$;


-- ---------------------------------------------------------------------------
-- 11. REGRESSION (00056): discount exactly equal to a charge remainder —
--     the fully-absorbed plan entry must be DROPPED (zero amounts are
--     rejected by apply_allocation_plan), leaving the charge unpaid and
--     fully covered by the discount in the ledger.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_remaining numeric;
  v_rc uuid; v_rc_paid numeric; v_rc_status text;
  v_alloc_total numeric; v_ledger_remaining numeric;
  v_status public.bmr_status;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'settlement-test: fully discounted fee', 2500.00, current_date, v_admin);
  perform public.create_registration_charge(v_bmr, 'ADJUSTMENT_DISCOUNT', 'settlement-test: equal discount', 2500.00, null, v_admin);

  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: equal discount');

  select remaining into v_ledger_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  select paid_amount, status into v_rc_paid, v_rc_status from registration_charges where id = v_rc;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select status into v_status from bmr_accounts where id = v_bmr;

  perform t_assert(11, 'Discount equal to a charge remainder drops the zero entry',
    (v_ledger_remaining = 0
     and v_rc_paid = 0 and v_rc_status = 'ACTIVE'
     and v_alloc_total = v_remaining
     and v_status = 'COMPLETED'),
    format('ledger_remaining=%s rc_paid=%s rc_status=%s alloc=%s status=%s',
      v_ledger_remaining, v_rc_paid, v_rc_status, v_alloc_total, v_status));
end $$;


-- ---------------------------------------------------------------------------
-- 12. REGRESSION (00056): discount larger than the registration-charge
--     remainder — the leftover cascades into the other partially-payable
--     targets (dev charges here) so the plan still totals the ledger
--     remaining. Installments are NEVER reduced by the 00056 absorber
--     (discounts are consumed by under-funding dev charges / booking money /
--     registration charges only, never INSTALLMENT plan entries).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_remaining numeric;
  v_rc uuid; v_rc_paid numeric; v_dc uuid; v_dc_paid numeric; v_inst50_paid numeric;
  v_ledger_remaining numeric;
  v_status public.bmr_status;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000200', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  v_rc := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'settlement-test: small fee', 1000.00, current_date, v_admin);
  perform public.create_registration_charge(v_bmr, 'ADJUSTMENT_DISCOUNT', 'settlement-test: large discount', 2500.00, null, v_admin);
  insert into public.development_charges (bmr_id, label, amount_due, paid_amount, status)
    values (v_bmr, 'settlement-test: dev charge', 5000.00, 0, 'ACTIVE')
    returning id into v_dc;

  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: cascade');

  select remaining into v_ledger_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  select paid_amount into v_rc_paid from registration_charges where id = v_rc;
  select paid_amount into v_dc_paid from development_charges where id = v_dc;
  select paid_amount into v_inst50_paid from installments
    where bmr_id = v_bmr and installment_no = 50;
  select status into v_status from bmr_accounts where id = v_bmr;

  perform t_assert(12, 'Discount larger than charge remainders cascades into dev charges',
    (v_ledger_remaining = 0
     and v_rc_paid = 0                                   -- charge fully absorbed
     and v_dc_paid = 5000.00 - (2500.00 - 1000.00)       -- dev charge funded minus the leftover discount
     and v_inst50_paid = 2800.00                         -- installments untouched
     and v_status = 'COMPLETED'),
    format('ledger_remaining=%s rc_paid=%s dc_paid=%s inst50=%s status=%s',
      v_ledger_remaining, v_rc_paid, v_dc_paid, v_inst50_paid, v_status));
end $$;

-- ---------------------------------------------------------------------------
-- 13. REGRESSION (00056): a discount that exceeds every remaining
--     registration charge, dev charge and booking money cannot be balanced
--     (the 00056 absorber never under-funds INSTALLMENT plan entries) and must
--     be rejected with a clear exception, leaving the BMR untouched.
--     The message itself is pinned since 00079: it must keep the 'cannot be
--     balanced' wording AND state the real rule (a discount is never applied to
--     installments — partial installments are allowed since 00077, so the old
--     'installments cannot be partially funded' claim is gone).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric;
  v_blocked boolean := false; v_payments int; v_status text; v_err text;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  perform public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'settlement-test: tiny fee', 1000.00, current_date, v_admin);
  perform public.create_registration_charge(v_bmr, 'ADJUSTMENT_DISCOUNT', 'settlement-test: oversized discount', 50000.00, null, v_admin);

  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    perform public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: unbalanceable');
  exception when others then
    v_blocked := true;
    v_err := sqlerrm;
  end;
  select count(*) into v_payments from payments where bmr_id = v_bmr;
  select status into v_status from bmr_accounts where id = v_bmr;

  perform t_assert(13, 'Discount exceeding the partially-payable remainders rejected',
    (v_blocked and v_payments = 0 and v_status = 'ACTIVE' and v_err like '%cannot be balanced%'),
    format('blocked=%s payments=%s status=%s err=%s', v_blocked, v_payments, v_status, v_err));
end $$;

-- ---------------------------------------------------------------------------
-- 14. REGRESSION (00079): that rejection message tells the truth — it names the
--     real rule (a settlement discount is never applied to installments) and no
--     longer claims installments cannot be partially funded, which 00077 made
--     legal. Reads the same call again so the assertion covers the live
--     function definition, not a stale copy.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_remaining numeric; v_err text;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000201', '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  perform public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'settlement-test: tiny fee (message)', 1000.00, current_date, v_admin);
  perform public.create_registration_charge(v_bmr, 'ADJUSTMENT_DISCOUNT', 'settlement-test: oversized discount (message)', 50000.00, null, v_admin);

  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    perform public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'settlement-test: message wording');
  exception when others then
    v_err := sqlerrm;
  end;

  perform t_assert(14, 'Discount rejection message states the real rule (00079)',
    (v_err like '%never applied to installments%'
     and v_err not like '%cannot be partially funded%'),
    format('err=%s', v_err));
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
    raise exception 'SETTLEMENT TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % SETTLEMENT TESTS PASSED', v_total;
end $$;

rollback;