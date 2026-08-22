-- bmr_cancel_test.sql — STAGE 6: BMR cancellation database tests.
--
-- Exercises cancel_bmr through the same path the app uses. Runs in a single
-- transaction that ROLLS BACK at the end; expected-error cases are caught
-- inside DO blocks.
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

-- Shared cancelled BMR (created in test 1, reused by later assertions).
create temp table test_cancelled (bmr_id uuid primary key, link_id uuid);

-- ---------------------------------------------------------------------------
-- 1. Valid cancellation: CANCELLED account with stamp, paid records kept,
--    unpaid obligations cancelled, plot link preserved.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_proj uuid := '00000000-0000-0000-0000-000000000100';
  v_bmr uuid; v_link uuid; v_i1 uuid;
  v_status text; v_cancelled_at timestamp; v_cancelled_by uuid;
  v_inst_active int; v_inst_cancelled int; v_inst_count int;
  v_bp_status text; v_bp_rows int; v_prop_status text;
begin
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  v_link := public.link_plot_to_bmr(v_bmr, '00000000-0000-0000-0000-000000000303', current_date, 50000.00, v_admin);
  select id into v_i1 from public.installments where bmr_id = v_bmr and installment_no = 1;
  perform public.record_payment(v_bmr, 32800.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type', 'BOOKING', 'target_id', v_link, 'amount', 30000.00, 'bmr_property_id', v_link),
      jsonb_build_object('type', 'INSTALLMENT', 'target_id', v_i1, 'amount', 2800.00, 'bmr_property_id', null)
    ), v_admin, p_notes => 'cancel-test payment');
  perform public.cancel_bmr(v_bmr, 'cancel-test: valid', v_admin);
  insert into test_cancelled values (v_bmr, v_link);
  select status, cancelled_at, cancelled_by into v_status, v_cancelled_at, v_cancelled_by
    from bmr_accounts where id = v_bmr;
  select count(*) into v_inst_count from installments where bmr_id = v_bmr;
  select count(*) filter (where status = 'ACTIVE'), count(*) filter (where status = 'CANCELLED')
    into v_inst_active, v_inst_cancelled from installments where bmr_id = v_bmr;
  select status into v_bp_status from bmr_properties where id = v_link;
  select count(*) into v_bp_rows from bmr_properties where bmr_id = v_bmr;
  select status into v_prop_status from properties where id = '00000000-0000-0000-0000-000000000303';
  perform t_assert(1, 'Valid cancellation: CANCELLED stamp, paid kept, unpaid cancelled, link preserved',
    (v_status = 'CANCELLED' and v_cancelled_at is not null and v_cancelled_by = v_admin
     and v_inst_count = 50 and v_inst_active = 1 and v_inst_cancelled = 49
     and v_bp_status = 'CANCELLED' and v_bp_rows = 1 and v_prop_status = 'BOOKED'),
    format('status=%s cancelled_by=%s inst=%s/%s/%s bp=%s bp_rows=%s prop=%s',
      v_status, v_cancelled_by, v_inst_active, v_inst_cancelled, v_inst_count,
      v_bp_status, v_bp_rows, v_prop_status));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Already-cancelled BMR rejected.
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
  perform t_assert(2, 'Already-cancelled BMR rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Nonexistent BMR rejected.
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
  perform t_assert(3, 'Nonexistent BMR rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 4. STAFF cancellation rejected (ADMIN required); BMR stays ACTIVE.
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
  perform t_assert(4, 'STAFF cancellation rejected (ADMIN required)',
    (v_blocked and v_status = 'ACTIVE'), format('blocked=%s status=%s', v_blocked, v_status));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Cancellation writes a CANCEL audit entry.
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
  perform t_assert(5, 'Cancellation writes a CANCEL audit entry',
    (v_audits = 1 and v_actor = v_admin), format('audits=%s actor=%s', v_audits, v_actor));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Property status is untouched (stays BOOKED, never reset to AVAILABLE).
-- ---------------------------------------------------------------------------
do $$
declare
  v_link uuid; v_prop_status text;
begin
  select link_id into v_link from test_cancelled;
  select status into v_prop_status from properties
    where id = (select property_id from bmr_properties where id = v_link);
  perform t_assert(6, 'Property stays BOOKED after cancellation (not AVAILABLE)',
    v_prop_status = 'BOOKED', format('prop=%s', v_prop_status));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Historical relationships preserved: link row, ownership and payments.
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_bp_rows int; v_owners int; v_pays int; v_allocs int;
begin
  select bmr_id into v_bmr from test_cancelled;
  select count(*) into v_bp_rows from bmr_properties where bmr_id = v_bmr;
  select count(*) into v_owners from ownership_history where bmr_id = v_bmr;
  select count(*) into v_pays from payments where bmr_id = v_bmr;
  select count(*) into v_allocs from payment_allocations where bmr_id = v_bmr;
  perform t_assert(7, 'Historical links, ownership and payments preserved',
    (v_bp_rows = 1 and v_owners = 1 and v_pays = 1 and v_allocs = 2),
    format('links=%s owners=%s payments=%s allocs=%s', v_bp_rows, v_owners, v_pays, v_allocs));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Ledger stays consistent and reconstructable after cancellation.
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr uuid; v_paid numeric; v_payable numeric; v_rem numeric;
  v_inst_paid numeric; v_booking_paid numeric; v_alloc_sum numeric; v_inst1 text;
begin
  select bmr_id into v_bmr from test_cancelled;
  select total_paid, total_payable, remaining, installments_paid, booking_money_paid
    into v_paid, v_payable, v_rem, v_inst_paid, v_booking_paid
    from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_sum
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  select status into v_inst1 from installments where bmr_id = v_bmr and installment_no = 1;
  perform t_assert(8, 'Ledger consistent and reconstructable after cancellation',
    (v_paid = 32800 and v_alloc_sum = v_paid and v_payable = 2800
     and v_rem = v_payable - v_paid and v_inst_paid = 2800 and v_booking_paid = 30000
     and v_inst1 = 'ACTIVE'),
    format('paid=%s allocs=%s payable=%s rem=%s inst_paid=%s booking_paid=%s inst1=%s',
      v_paid, v_alloc_sum, v_payable, v_rem, v_inst_paid, v_booking_paid, v_inst1));
end $$;

-- ---------------------------------------------------------------------------
-- 9. A failed cancellation writes no new state and no audit.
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
  perform t_assert(9, 'Failed cancellation rolls back fully (no new state or audit)',
    (v_blocked and v_audits2 = v_audits and v_cancelled_at2 = v_cancelled_at),
    format('blocked=%s audits=%s/%s', v_blocked, v_audits, v_audits2));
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