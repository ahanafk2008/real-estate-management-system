-- bmr_cancel_test.sql — STAGE 6: BMR cancellation database tests.
--
-- Exercises cancel_bmr through the same path the app uses. Runs in a single
-- transaction that ROLLS BACK at the end; expected-error cases are caught
-- inside DO blocks.
--
-- F-A contract under test (00057): REFUND-BEFORE-CANCEL.
--
--   A BMR holding refundable/paid customer money (any ACTIVE payment
--   allocation - the same primitive as v_bmr_ledger.total_paid and as
--   refund_payment's net-refundable limit) must NOT be cancellable until
--   that money has been dealt with:
--
--     Case 1  zero-payment BMR               -> cancel succeeds
--     Case 2  partially paid BMR             -> cancel rejected, no mutation
--     Case 3  refund first, then cancel      -> cancel succeeds
--     Case 4  already-cancelled BMR          -> reject (unchanged)
--     Case 5  fully settled / COMPLETED BMR  -> reject (unchanged)
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f bmr_cancel_test.sql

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

-- Shared cancelled BMR (created in test 2: refund-then-cancel), reused by the
-- later already-cancelled / audit / property / history / ledger assertions.
create temp table test_cancelled (
  bmr_id     uuid primary key,
  link_id    uuid,
  payment_id uuid,
  refund_id  uuid
);
-- ---------------------------------------------------------------------------
-- 1. CASE 2 - partially paid BMR: cancellation REJECTED before any mutation.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_link uuid;
  v_blocked boolean := false; v_msg text;
  v_status text; v_cancelled_at timestamp;
  v_pay_count int; v_pay_status text; v_pay_amount numeric;
  v_alloc_active int;
  v_inst_active int; v_inst_cancelled int; v_inst_count int; v_inst_paid_sum numeric;
  v_dev_active int;
  v_refunds int; v_refund_lines int; v_cancel_audits int;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_link := public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000303', current_date, 50000.00, v_admin);
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr, v_link, 'Cancel-guard dev charge', 10000.00, 0, 'ACTIVE');
  -- partial payment: booking money only (installments remain unpaid)
  perform public.record_payment(v_bmr, 30000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_link, 'amount', 30000.00, 'bmr_property_id', v_link)
    ), v_admin, p_notes => 'cancel-test: partial payment');

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: partial', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_msg := sqlerrm;
  end;

  select status, cancelled_at into v_status, v_cancelled_at from bmr_accounts where id = v_bmr;
  select count(*) into v_pay_count from payments where bmr_id = v_bmr;
  select status, amount into v_pay_status, v_pay_amount from payments where bmr_id = v_bmr limit 1;
  select count(*) into v_alloc_active from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  select count(*) into v_inst_count from installments where bmr_id = v_bmr;
  select count(*) filter (where status = 'ACTIVE'), count(*) filter (where status = 'CANCELLED'),
         coalesce(sum(paid_amount), 0)
    into v_inst_active, v_inst_cancelled, v_inst_paid_sum from installments where bmr_id = v_bmr;
  select count(*) into v_dev_active from development_charges where bmr_id = v_bmr and status = 'ACTIVE';
  select count(*) into v_refunds from refunds where bmr_id = v_bmr;
  select count(*) into v_refund_lines from refund_allocations where refund_id in (select id from refunds where bmr_id = v_bmr);
  select count(*) into v_cancel_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;

  perform t_assert(1, 'Case 2: partially paid BMR cancellation rejected; nothing mutated',
    (v_blocked and position('refundable/paid customer money' in v_msg) > 0
     and v_status = 'ACTIVE' and v_cancelled_at is null
     and v_pay_count = 1 and v_pay_status = 'ACTIVE' and v_pay_amount = 30000
     and v_alloc_active = 1
     and v_inst_count = 50 and v_inst_active = 50 and v_inst_cancelled = 0 and v_inst_paid_sum = 0
     and v_dev_active = 1
     and v_refunds = 0 and v_refund_lines = 0
     and v_cancel_audits = 0),
    format('blocked=%s msg=%s status=%s pays=%s/%s/%s alloc=%s inst=%s/%s/%s/%s dev=%s rf=%s/%s audits=%s',
      v_blocked, left(coalesce(v_msg, ''), 80), v_status, v_pay_count, v_pay_status, v_pay_amount,
      v_alloc_active, v_inst_count, v_inst_active, v_inst_cancelled, v_inst_paid_sum,
      v_dev_active, v_refunds, v_refund_lines, v_cancel_audits));
end $$;
-- ---------------------------------------------------------------------------
-- 2. CASE 3 - refund first, then cancel: the existing valid refund workflow
--    reverses the paid money, the ledger reconciles to total_paid = 0, and
--    cancel_bmr then succeeds.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_link uuid; v_pay uuid;
  v_alloc1 uuid; v_refund uuid;
  v_refund_status text;
  v_alloc_active int; v_alloc_reversed int;
  v_ledger_paid numeric; v_ledger_payable numeric; v_ledger_rem numeric;
  v_status text; v_cancelled_at timestamp; v_cancelled_by uuid;
  v_inst_cancelled int; v_inst_active int;
  v_bp_status text; v_prop_status text;
begin
  select p.bmr_id into v_bmr from payments p
   where p.notes = 'cancel-test: partial payment' limit 1;
  select id into v_link from bmr_properties where bmr_id = v_bmr and status = 'ACTIVE';
  select id into v_pay from payments where bmr_id = v_bmr limit 1;
  select id into v_alloc1 from payment_allocations
   where bmr_id = v_bmr and status = 'ACTIVE' order by created_at, id limit 1;

  -- existing valid refund workflow: reverse the paid booking money
  v_refund := public.refund_payment(v_bmr, v_pay, 30000.00, current_date, 'CASH',
    'cancel-test: refund before cancel', v_admin, array[v_alloc1]::uuid[], v_admin);

  select status into v_refund_status from refunds where id = v_refund;
  select count(*) filter (where status = 'ACTIVE'), count(*) filter (where status = 'REVERSED')
    into v_alloc_active, v_alloc_reversed from payment_allocations where bmr_id = v_bmr;
  select total_paid, total_payable, remaining into v_ledger_paid, v_ledger_payable, v_ledger_rem
    from public.v_bmr_ledger where bmr_id = v_bmr;

  -- ledger/paid state reconciled (no refundable money left) -> cancel is now
  -- permitted; the outstanding obligations are voided by the cancellation.
  perform public.cancel_bmr(v_bmr, 'cancel-test: refund-then-cancel', v_admin);

  select status, cancelled_at, cancelled_by into v_status, v_cancelled_at, v_cancelled_by
    from bmr_accounts where id = v_bmr;
  select count(*) filter (where status = 'CANCELLED'), count(*) filter (where status = 'ACTIVE')
    into v_inst_cancelled, v_inst_active from installments where bmr_id = v_bmr;
  select status into v_bp_status from bmr_properties where id = v_link;
  select status into v_prop_status from properties where id = '00000000-0000-0000-0000-000000000303';

  perform t_assert(2, 'Case 3: refund first reconciles the ledger, then cancellation succeeds',
    (v_refund_status = 'ACTIVE' and v_alloc_active = 0 and v_alloc_reversed = 1
     and v_ledger_paid = 0 and v_ledger_rem = v_ledger_payable
     and v_status = 'CANCELLED' and v_cancelled_at is not null and v_cancelled_by = v_admin
     and v_inst_cancelled = 50 and v_inst_active = 0
     and v_bp_status = 'CANCELLED' and v_prop_status = 'BOOKED'),
    format('refund=%s allocs=%s/%s ledger=%s/%s/%s status=%s by=%s inst=%s/%s bp=%s prop=%s',
      v_refund_status, v_alloc_active, v_alloc_reversed, v_ledger_paid, v_ledger_payable, v_ledger_rem,
      v_status, v_cancelled_by, v_inst_cancelled, v_inst_active, v_bp_status, v_prop_status));

  insert into test_cancelled values (v_bmr, v_link, v_pay, v_refund);
end $$;
-- ---------------------------------------------------------------------------
-- 3. CASE 1 - zero-payment BMR: cancellation must continue to succeed.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid;
  v_status text; v_cancelled_at timestamp; v_cancelled_by uuid;
  v_inst_cancelled int; v_inst_active int; v_alloc_active int;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.cancel_bmr(v_bmr, 'cancel-test: zero-payment', v_admin);

  select status, cancelled_at, cancelled_by into v_status, v_cancelled_at, v_cancelled_by
    from bmr_accounts where id = v_bmr;
  select count(*) filter (where status = 'CANCELLED'), count(*) filter (where status = 'ACTIVE')
    into v_inst_cancelled, v_inst_active from installments where bmr_id = v_bmr;
  select count(*) into v_alloc_active from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';

  perform t_assert(3, 'Case 1: zero-payment BMR cancels successfully',
    (v_status = 'CANCELLED' and v_cancelled_at is not null and v_cancelled_by = v_admin
     and v_inst_cancelled = 50 and v_inst_active = 0 and v_alloc_active = 0),
    format('status=%s inst=%s/%s alloc=%s', v_status, v_inst_cancelled, v_inst_active, v_alloc_active));
end $$;
-- ---------------------------------------------------------------------------
-- 4. CASE 4 - already-cancelled BMR rejected (terminal CANCELLED semantics).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_blocked boolean := false;
begin
  select bmr_id into v_bmr from test_cancelled;
  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: again', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(4, 'Case 4: already-cancelled BMR rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Nonexistent BMR rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_blocked boolean := false;
begin
  begin
    perform public.cancel_bmr('11111111-1111-1111-1111-111111111111', 'cancel-test: missing', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Nonexistent BMR rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 6. STAFF cancellation rejected (ADMIN required); BMR stays ACTIVE.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_blocked boolean := false; v_status text;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: staff', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  select status into v_status from bmr_accounts where id = v_bmr;
  perform t_assert(6, 'STAFF cancellation rejected (ADMIN required)',
    (v_blocked and v_status = 'ACTIVE'), format('blocked=%s status=%s', v_blocked, v_status));
end $$;
-- ---------------------------------------------------------------------------
-- 7. Cancellation writes exactly one CANCEL audit entry.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_audits int; v_actor uuid;
begin
  select bmr_id into v_bmr from test_cancelled;
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select actor_id into v_actor from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr limit 1;
  perform t_assert(7, 'Cancellation writes a CANCEL audit entry',
    (v_audits = 1 and v_actor = v_admin), format('audits=%s actor=%s', v_audits, v_actor));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Property status is untouched (stays BOOKED, never reset to AVAILABLE).
-- ---------------------------------------------------------------------------
do $$
declare
  v_link uuid; v_prop_status text;
begin
  select link_id into v_link from test_cancelled;
  select status into v_prop_status from properties
    where id = (select property_id from bmr_properties where id = v_link);
  perform t_assert(8, 'Property stays BOOKED after cancellation (not AVAILABLE)',
    v_prop_status = 'BOOKED', format('prop=%s', v_prop_status));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Historical relationships preserved: link row, ownership, payment,
--    allocations (REVERSED, never deleted) and the refund trail.
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_bp_rows int; v_owners int; v_pays int;
  v_alloc_rows int; v_refund_rows int; v_refund_lines int;
begin
  select bmr_id into v_bmr from test_cancelled;
  select count(*) into v_bp_rows from bmr_properties where bmr_id = v_bmr;
  select count(*) into v_owners from ownership_history where bmr_id = v_bmr;
  select count(*) into v_pays from payments where bmr_id = v_bmr;
  select count(*) into v_alloc_rows from payment_allocations where bmr_id = v_bmr;
  select count(*) into v_refund_rows from refunds where bmr_id = v_bmr;
  select count(*) into v_refund_lines from refund_allocations ra
    join refunds r on r.id = ra.refund_id where r.bmr_id = v_bmr;
  perform t_assert(9, 'History preserved: link, ownership, payment, refunds',
    (v_bp_rows = 1 and v_owners = 1 and v_pays = 1 and v_alloc_rows = 1
     and v_refund_rows = 1 and v_refund_lines = 1),
    format('links=%s owners=%s pays=%s allocs=%s refunds=%s lines=%s',
      v_bp_rows, v_owners, v_pays, v_alloc_rows, v_refund_rows, v_refund_lines));
end $$;
-- ---------------------------------------------------------------------------
-- 10. Ledger consistent after refund-then-cancel: no stranded money, no debt.
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_paid numeric; v_payable numeric; v_rem numeric;
  v_inst_paid numeric; v_booking_paid numeric; v_alloc_active numeric; v_inst1 text;
begin
  select bmr_id into v_bmr from test_cancelled;
  select total_paid, total_payable, remaining, installments_paid, booking_money_paid
    into v_paid, v_payable, v_rem, v_inst_paid, v_booking_paid
    from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_active
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  select status into v_inst1 from installments where bmr_id = v_bmr and installment_no = 1;
  perform t_assert(10, 'Ledger consistent after refund-then-cancel (no stranded money)',
    (v_paid = 0 and v_payable = 0 and v_rem = 0 and v_alloc_active = 0
     and v_inst_paid = 0 and v_booking_paid = 0 and v_inst1 = 'CANCELLED'),
    format('paid=%s payable=%s rem=%s allocs=%s inst_paid=%s booking_paid=%s inst1=%s',
      v_paid, v_payable, v_rem, v_alloc_active, v_inst_paid, v_booking_paid, v_inst1));
end $$;

-- ---------------------------------------------------------------------------
-- 11. A failed cancellation writes no new state and no audit.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_blocked boolean := false;
  v_audits int; v_audits2 int; v_cancelled_at timestamp; v_cancelled_at2 timestamp;
begin
  select bmr_id into v_bmr from test_cancelled;
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select cancelled_at into v_cancelled_at from bmr_accounts where id = v_bmr;
  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: rollback', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select count(*) into v_audits2 from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select cancelled_at into v_cancelled_at2 from bmr_accounts where id = v_bmr;
  perform t_assert(11, 'Failed cancellation rolls back fully (no new state or audit)',
    (v_blocked and v_audits2 = v_audits and v_cancelled_at2 = v_cancelled_at),
    format('blocked=%s audits=%s/%s', v_blocked, v_audits, v_audits2));
end $$;
-- ---------------------------------------------------------------------------
-- 12. CASE 5 - fully settled / COMPLETED BMR must NOT become cancellable
--     through cancel_bmr (the COMPLETED lifecycle is not weakened).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid; v_proj uuid; v_prop uuid;
  v_bmr uuid; v_remaining numeric; v_pay uuid;
  v_blocked boolean := false; v_msg text;
  v_status text; v_bp_completed int; v_sold int; v_cancelled_at timestamp;
begin
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'Cancel-Guard Completed Customer', '01719990002', 'ACTIVE', v_admin)
  returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'Cancel-Guard Completed Project', 'Fake (disposable)', 'ACTIVE', v_admin)
  returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'CXL-1', 5, 500000, 'AVAILABLE', v_admin)
  returning id into v_prop;

  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  v_pay := public.early_settlement(v_bmr, v_remaining, current_date, 'CASH', v_admin, 'cancel-test: settlement');

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: completed', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_msg := sqlerrm;
  end;

  select status, cancelled_at into v_status, v_cancelled_at from bmr_accounts where id = v_bmr;
  select count(*) into v_bp_completed from bmr_properties where bmr_id = v_bmr and status = 'COMPLETED';
  select count(*) into v_sold from properties p
    join bmr_properties bp on bp.property_id = p.id
   where bp.bmr_id = v_bmr and p.status = 'SOLD';

  perform t_assert(12, 'Case 5: COMPLETED BMR cancellation rejected (lifecycle intact)',
    (v_blocked and v_status = 'COMPLETED' and v_cancelled_at is null
     and v_bp_completed = 1 and v_sold = 1),
    format('blocked=%s msg=%s status=%s bp_completed=%s sold=%s',
      v_blocked, left(coalesce(v_msg, ''), 80), v_status, v_bp_completed, v_sold));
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
    raise exception 'BMR CANCEL TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % BMR CANCEL TESTS PASSED', v_total;
end $$;

rollback;
