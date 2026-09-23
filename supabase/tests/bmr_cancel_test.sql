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
-- 00076 contract under test: a previously-VOIDED (CANCELLED) registration
-- charge must never make an otherwise-cancellable BMR un-cancellable, and must
-- itself stay untouched (status / updated_by / updated_at):
--
--     Case 6  one previously voided zero-paid charge   -> cancel succeeds
--     Case 7  several previously voided charges        -> cancel succeeds
--     Case 8  only terminal charges (no ACTIVE charge) -> cancel succeeds
--     Case 9  paid charge + a previously voided charge -> F-A rejects while the
--             money is held; after the sanctioned refund the cancellation voids
--             only the zero-paid ACTIVE charge and leaves the voided row alone
--
-- Guard preservation: the 00036/00041 registration_charges_guard stays
-- authoritative - a direct UPDATE of a CANCELLED charge and a double void
-- through void_registration_charge are both still rejected.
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
-- 00076 fixture helper: a fresh ACTIVE zero-payment BMR with one linked plot
-- (its own customer / project / plot rows, so the cases below never depend on
-- the BMRs used by the 00057 cases above).
-- ---------------------------------------------------------------------------
create or replace function public.t_new_cancel_bmr(p_tag text) returns uuid
language plpgsql as $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid; v_proj uuid; v_prop uuid; v_bmr uuid;
begin
  insert into public.customers (id, full_name, phone, status, owner_id)
  values (gen_random_uuid(), 'Cancel-Guard ' || p_tag || ' Customer',
          '0171999' || substr(md5(p_tag), 1, 4), 'ACTIVE', v_admin)
  returning id into v_cust;
  insert into public.projects (id, name, location, status, owner_id)
  values (gen_random_uuid(), 'Cancel-Guard ' || p_tag || ' Project', 'Fake (disposable)', 'ACTIVE', v_admin)
  returning id into v_proj;
  insert into public.properties (id, project_id, plot_number, size, price, status, owner_id)
  values (gen_random_uuid(), v_proj, 'CG-' || p_tag, 5, 500000, 'AVAILABLE', v_admin)
  returning id into v_prop;
  v_bmr := public.create_bmr(v_cust, v_proj, 2800.00, v_admin);
  perform public.link_plot_to_bmr(v_bmr, v_prop, current_date, 50000.00, v_admin);
  return v_bmr;
end $$;

-- ---------------------------------------------------------------------------
-- 13. CASE 6 (00076) - a previously-VOIDED registration charge must not make
--     the BMR un-cancellable: the ACTIVE zero-paid charge is voided, the
--     already-voided row keeps its status / updated_by / updated_at.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_open uuid; v_voided uuid;
  v_voided_status text; v_voided_by uuid; v_voided_at timestamptz;
  v_voided_status2 text; v_voided_by2 uuid; v_voided_at2 timestamptz;
  v_open_status text; v_open_by uuid; v_open_paid numeric;
  v_bmr_status text; v_cancelled_by uuid;
  v_ok boolean := false; v_msg text;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_bmr := public.t_new_cancel_bmr('voidguard-single');
  v_open := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'cg76: active unpaid charge', 15000.00, current_date + 30, v_admin);
  v_voided := public.create_registration_charge(v_bmr, 'STAMP_DUTY', 'cg76: previously voided charge', 9000.00, current_date + 30, v_admin);
  perform public.void_registration_charge(v_voided, 'cg76: voided before cancellation', v_admin);
  select status, updated_by, updated_at into v_voided_status, v_voided_by, v_voided_at
    from public.registration_charges where id = v_voided;

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: previously voided charge', v_admin);
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;

  select status, updated_by, updated_at into v_voided_status2, v_voided_by2, v_voided_at2
    from public.registration_charges where id = v_voided;
  select status, updated_by, paid_amount into v_open_status, v_open_by, v_open_paid
    from public.registration_charges where id = v_open;
  select status, cancelled_by into v_bmr_status, v_cancelled_by from public.bmr_accounts where id = v_bmr;

  perform t_assert(13, 'Case 6 (00076): cancel succeeds with a voided charge present; ACTIVE charge voided, voided row untouched',
    (v_ok
     and v_bmr_status = 'CANCELLED' and v_cancelled_by = v_admin
     and v_open_status = 'CANCELLED' and v_open_by = v_admin and v_open_paid = 0
     and v_voided_status2 = 'CANCELLED'
     and v_voided_by2 is not distinct from v_voided_by
     and v_voided_at2 = v_voided_at),
    format('ok=%s msg=%s bmr=%s/%s open=%s/%s/%s voided=%s by=%s/%s at=%s/%s',
      v_ok, left(coalesce(v_msg, ''), 80), v_bmr_status, v_cancelled_by,
      v_open_status, v_open_by, v_open_paid,
      v_voided_status2, v_voided_by, v_voided_by2, v_voided_at, v_voided_at2));
end $$;

-- ---------------------------------------------------------------------------
-- 14. CASE 7 (00076) - several previously-voided charges plus ACTIVE zero-paid
--     ones: every ACTIVE charge is voided and every pre-existing CANCELLED row
--     is left byte-identical (status / updated_by / updated_at).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  -- FK-valid marker actor (seeded STAFF profile) used only on the legacy
  -- fixture rows: it is NOT the actor performing the cancellation, so any
  -- updated_by write by cancel_bmr would be visible.
  v_marker uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_open1 uuid; v_open2 uuid; v_void1 uuid; v_void2 uuid;
  v_det1 uuid; v_det2 uuid;
  v_det_at timestamptz := now() - interval '2 days';
  v_active int; v_cancelled int; v_detectors_untouched int;
  v_status text; v_ok boolean := false; v_msg text;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_bmr := public.t_new_cancel_bmr('voidguard-multi');
  v_open1 := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'cg76: multi active 1', 10000.00, null, v_admin);
  v_open2 := public.create_registration_charge(v_bmr, 'VAT_TAX', 'cg76: multi active 2', 5000.00, null, v_admin);
  v_void1 := public.create_registration_charge(v_bmr, 'STAMP_DUTY', 'cg76: multi voided 1', 4000.00, null, v_admin);
  perform public.void_registration_charge(v_void1, 'cg76: multi void 1', v_admin);
  v_void2 := public.create_registration_charge(v_bmr, 'MUTATION_NAMJARI', 'cg76: multi voided 2', 3000.00, null, v_admin);
  perform public.void_registration_charge(v_void2, 'cg76: multi void 2', v_admin);
  -- Legacy terminal rows, inserted as direct fixtures. updated_at is
  -- deliberately backdated and updated_by is another profile, so ANY write by
  -- cancel_bmr becomes observable even though now() is constant inside this
  -- transaction (set_updated_at would restamp updated_at to now()).
  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by, updated_at)
  values (v_bmr, 'OTHER', 'cg76: legacy voided 1', 2500.00, null, 'CANCELLED', v_admin, v_marker, v_det_at)
  returning id into v_det1;
  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by, updated_at)
  values (v_bmr, 'OTHER', 'cg76: legacy voided 2', 1500.00, null, 'CANCELLED', v_admin, v_marker, v_det_at)
  returning id into v_det2;

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: several voided charges', v_admin);
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;

  select count(*) filter (where status = 'ACTIVE'),
         count(*) filter (where status = 'CANCELLED')
    into v_active, v_cancelled from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_detectors_untouched from public.registration_charges
   where id in (v_det1, v_det2)
     and status = 'CANCELLED' and updated_by = v_marker and updated_at = v_det_at;
  select status into v_status from public.bmr_accounts where id = v_bmr;

  perform t_assert(14, 'Case 7 (00076): all ACTIVE zero-paid charges voided; every pre-existing CANCELLED row untouched',
    (v_ok and v_status = 'CANCELLED' and v_active = 0 and v_cancelled = 6
     and v_detectors_untouched = 2
     and (select status from public.registration_charges where id = v_open1) = 'CANCELLED'
     and (select status from public.registration_charges where id = v_open2) = 'CANCELLED'
     and (select updated_by from public.registration_charges where id = v_open1) = v_admin
     and (select updated_by from public.registration_charges where id = v_open2) = v_admin),
    format('ok=%s msg=%s bmr=%s charges=%s/%s detectors_untouched=%s',
      v_ok, left(coalesce(v_msg, ''), 80), v_status, v_active, v_cancelled, v_detectors_untouched));
end $$;

-- ---------------------------------------------------------------------------
-- 15. CASE 8 (00076) - an ACTIVE BMR whose registration charges are ALL
--     terminal must still cancel.
--
--     Repository evidence that this is the existing contract (not a new
--     expectation): cancel_bmr requires no registration charge at all — Case 1
--     (test 3 above) cancels a fresh zero-payment BMR that carries zero
--     registration charges, and 00057's only cancellation preconditions are
--     ADMIN + ownership + ACTIVE + "no refundable/paid money left". Nothing in
--     the function or in the guards requires an ACTIVE/open charge, so a BMR
--     with only terminal charges is cancellable and the terminal rows stay
--     untouched.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_marker uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_void1 uuid; v_void2 uuid; v_det uuid;
  v_det_at timestamptz := now() - interval '2 days';
  v_status text; v_active int; v_cancelled int;
  v_sanctioned_untouched int; v_detector_untouched int;
  v_ok boolean := false; v_msg text;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_bmr := public.t_new_cancel_bmr('voidguard-terminal');
  v_void1 := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'cg76: terminal only 1', 8000.00, null, v_admin);
  perform public.void_registration_charge(v_void1, 'cg76: terminal void 1', v_admin);
  v_void2 := public.create_registration_charge(v_bmr, 'OTHER', 'cg76: terminal only 2', 2000.00, null, v_admin);
  perform public.void_registration_charge(v_void2, 'cg76: terminal void 2', v_admin);
  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by, updated_at)
  values (v_bmr, 'OTHER', 'cg76: legacy terminal', 1000.00, null, 'CANCELLED', v_admin, v_marker, v_det_at)
  returning id into v_det;

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: only terminal charges', v_admin);
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;

  select status into v_status from public.bmr_accounts where id = v_bmr;
  select count(*) filter (where status = 'ACTIVE'),
         count(*) filter (where status = 'CANCELLED')
    into v_active, v_cancelled from public.registration_charges where bmr_id = v_bmr;
  select count(*) into v_sanctioned_untouched from public.registration_charges
   where id in (v_void1, v_void2) and status = 'CANCELLED' and updated_by = v_admin;
  select count(*) into v_detector_untouched from public.registration_charges
   where id = v_det and status = 'CANCELLED' and updated_by = v_marker and updated_at = v_det_at;

  perform t_assert(15, 'Case 8 (00076): ACTIVE BMR with only terminal reg charges cancels; terminal rows untouched',
    (v_ok and v_status = 'CANCELLED' and v_active = 0 and v_cancelled = 3
     and v_sanctioned_untouched = 2 and v_detector_untouched = 1),
    format('ok=%s msg=%s bmr=%s charges=%s/%s sanctioned_untouched=%s detector_untouched=%s',
      v_ok, left(coalesce(v_msg, ''), 80), v_status, v_active, v_cancelled,
      v_sanctioned_untouched, v_detector_untouched));
end $$;

-- ---------------------------------------------------------------------------
-- 16-17. GUARD PRESERVATION - 00076 must not have weakened the guard.
--     The registration_charges_guard (00036 -> 00041) stays authoritative:
--     a direct UPDATE of a CANCELLED charge and a double void through
--     void_registration_charge are both still rejected, while the sanctioned
--     void of an ACTIVE zero-paid charge still works.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_term uuid; v_open uuid;
  v_status text; v_by uuid; v_at timestamptz; v_desc text;
  v_status2 text; v_by2 uuid; v_at2 timestamptz; v_desc2 text;
  v_direct_blocked boolean := false; v_direct_msg text;
  v_void_blocked boolean := false; v_void_msg text;
  v_control_ok boolean := false; v_control_status text;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_bmr := public.t_new_cancel_bmr('voidguard-guard');
  v_term := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'cg76: guard probe', 7000.00, null, v_admin);
  perform public.void_registration_charge(v_term, 'cg76: guard probe void', v_admin);
  select status, updated_by, updated_at, description into v_status, v_by, v_at, v_desc
    from public.registration_charges where id = v_term;

  -- direct (top-level) UPDATE of a voided charge: still rejected
  begin
    update public.registration_charges set description = 'cg76: guard probe (rewritten)' where id = v_term;
    v_direct_blocked := false;
  exception when others then
    v_direct_blocked := true;
    v_direct_msg := sqlerrm;
  end;

  -- double void through the sanctioned RPC: still rejected
  begin
    perform public.void_registration_charge(v_term, 'cg76: double void', v_admin);
    v_void_blocked := false;
  exception when others then
    v_void_blocked := true;
    v_void_msg := sqlerrm;
  end;

  select status, updated_by, updated_at, description into v_status2, v_by2, v_at2, v_desc2
    from public.registration_charges where id = v_term;

  -- positive control: the sanctioned void still works on an ACTIVE zero-paid charge
  v_open := public.create_registration_charge(v_bmr, 'OTHER', 'cg76: control void', 500.00, null, v_admin);
  begin
    perform public.void_registration_charge(v_open, 'cg76: control void', v_admin);
    v_control_ok := true;
  exception when others then
    v_control_ok := false;
  end;
  select status into v_control_status from public.registration_charges where id = v_open;

  perform t_assert(16, 'Guard preserved (00076): direct UPDATE of a CANCELLED charge still rejected; row unchanged',
    (v_direct_blocked and position('voided charge cannot be edited' in v_direct_msg) > 0
     and v_status2 = 'CANCELLED' and v_desc2 = v_desc
     and v_by2 is not distinct from v_by and v_at2 = v_at),
    format('blocked=%s msg=%s status=%s desc_unchanged=%s by=%s/%s at=%s/%s',
      v_direct_blocked, left(coalesce(v_direct_msg, ''), 80), v_status2,
      (v_desc2 = v_desc), v_by, v_by2, v_at, v_at2));

  perform t_assert(17, 'Guard preserved (00076): double void still rejected; sanctioned void of an ACTIVE zero-paid charge still works',
    (v_void_blocked and position('voided charge cannot be edited' in v_void_msg) > 0
     and v_status2 = 'CANCELLED' and v_desc2 = v_desc and v_at2 = v_at
     and v_control_ok and v_control_status = 'CANCELLED'),
    format('double_blocked=%s msg=%s status=%s control=%s/%s at=%s/%s',
      v_void_blocked, left(coalesce(v_void_msg, ''), 80), v_status2,
      v_control_ok, v_control_status, v_at, v_at2));
end $$;

-- ---------------------------------------------------------------------------
-- 18-19. CASE 9 (00076) - the exact Batch-46C shape: a registration charge that
--     WAS paid (money protected by the F-A guard) and a charge already voided
--     earlier. Paid money is never voided by cancellation; once the allocation
--     is refunded (the sanctioned reversal) the cancellation voids ONLY the
--     zero-paid ACTIVE charge and leaves the voided row untouched.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_paid_charge uuid; v_voided uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_paid_before numeric; v_paid_after numeric; v_alloc_status text; v_refund_ok boolean := false;
  v_blocked boolean := false; v_msg text; v_ok boolean := false;
  v_bmr_status text; v_charge_status text; v_charge_by uuid;
  v_voided_status text; v_voided_by uuid; v_voided_at timestamptz;
  v_voided_status2 text; v_voided_by2 uuid; v_voided_at2 timestamptz;
  v_audits int; v_alloc_bmr_active int; v_alloc_target int;
  v_ledger_payable_before numeric; v_ledger_payable numeric;
  v_ledger_paid numeric; v_ledger_remaining numeric;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_bmr := public.t_new_cancel_bmr('voidguard-paid');
  v_paid_charge := public.create_registration_charge(v_bmr, 'REGISTRATION_FEE', 'cg76: charge paid in full', 15000.00, null, v_admin);
  v_voided := public.create_registration_charge(v_bmr, 'STAMP_DUTY', 'cg76: voided before the paid flow', 3000.00, null, v_admin);
  perform public.void_registration_charge(v_voided, 'cg76: voided earlier', v_admin);
  select status, updated_by, updated_at into v_voided_status, v_voided_by, v_voided_at
    from public.registration_charges where id = v_voided;

  v_pay := public.record_payment(
    v_bmr, 15000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','REG_CHARGE','target_id',v_paid_charge,'amount',15000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'cancel-test: reg charge paid in full');
  select id into v_alloc from public.payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_paid_before from public.registration_charges where id = v_paid_charge;

  -- A) paid money still protects the BMR: the F-A guard rejects the cancellation
  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: paid reg charge', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
    v_msg := sqlerrm;
  end;
  select count(*) into v_alloc_bmr_active from public.payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select status into v_bmr_status from bmr_accounts where id = v_bmr;
  select status, paid_amount into v_charge_status, v_paid_after from public.registration_charges where id = v_paid_charge;
  -- the already-voided 3000 charge is excluded from the ledger payable
  select reg_charges_payable into v_ledger_payable_before from public.v_bmr_ledger where bmr_id = v_bmr;

  perform t_assert(18, 'Case 9 (00076): paid charge protected - F-A rejects cancellation; charge ACTIVE, paid_amount intact, ledger excludes voided',
    (v_blocked and position('refundable/paid customer money' in v_msg) > 0
     and v_bmr_status = 'ACTIVE' and v_audits = 0 and v_alloc_bmr_active = 1
     and v_paid_before = 15000.00 and v_paid_after = 15000.00 and v_charge_status = 'ACTIVE'
     and v_ledger_payable_before = 15000.00),
    format('blocked=%s msg=%s bmr=%s audits=%s allocs=%s charge=%s/%s ledger_payable=%s',
      v_blocked, left(coalesce(v_msg, ''), 80), v_bmr_status, v_audits, v_alloc_bmr_active,
      v_charge_status, v_paid_after, v_ledger_payable_before));

  -- B) sanctioned reversal: refund the REG_CHARGE allocation, then cancel
  v_refund := public.refund_payment(v_bmr, v_pay, 15000.00, current_date, 'CASH',
    'cancel-test: refund reg charge before cancel', v_admin, array[v_alloc], v_admin);
  v_refund_ok := v_refund is not null;
  select status into v_alloc_status from public.payment_allocations where id = v_alloc;
  select paid_amount into v_paid_after from public.registration_charges where id = v_paid_charge;

  begin
    perform public.cancel_bmr(v_bmr, 'cancel-test: refund then cancel', v_admin);
    v_ok := true;
  exception when others then
    v_msg := sqlerrm;
  end;

  select status into v_bmr_status from bmr_accounts where id = v_bmr;
  select status, updated_by into v_charge_status, v_charge_by from public.registration_charges where id = v_paid_charge;
  select status, updated_by, updated_at into v_voided_status2, v_voided_by2, v_voided_at2
    from public.registration_charges where id = v_voided;
  select count(*) into v_audits from audit_logs
    where action = 'CANCEL' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  select count(*) into v_alloc_target from public.payment_allocations
   where registration_charge_id = v_paid_charge and status = 'ACTIVE';
  select reg_charges_payable, total_paid, remaining
    into v_ledger_payable, v_ledger_paid, v_ledger_remaining
    from public.v_bmr_ledger where bmr_id = v_bmr;

  perform t_assert(19, 'Case 9b (00076): after the refund, cancellation voids only the zero-paid charge; voided row untouched; ledger excludes CANCELLED charges',
    (v_ok and v_refund_ok and v_alloc_status = 'REVERSED' and v_paid_after = 0
     and v_bmr_status = 'CANCELLED' and v_audits = 1
     and v_charge_status = 'CANCELLED' and v_charge_by = v_admin and v_alloc_target = 0
     and v_voided_status2 = 'CANCELLED'
     and v_voided_by2 is not distinct from v_voided_by and v_voided_at2 = v_voided_at
     and v_ledger_payable = 0 and v_ledger_paid = 0 and v_ledger_remaining = 0),
    format('ok=%s msg=%s refund=%s alloc=%s paid=%s bmr=%s audits=%s charge=%s/%s voided=%s by=%s/%s ledger=%s/%s/%s',
      v_ok, left(coalesce(v_msg, ''), 80), v_refund_ok, v_alloc_status, v_paid_after, v_bmr_status,
      v_audits, v_charge_status, v_charge_by, v_voided_status2, v_voided_by, v_voided_by2,
      v_ledger_payable, v_ledger_paid, v_ledger_remaining));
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
