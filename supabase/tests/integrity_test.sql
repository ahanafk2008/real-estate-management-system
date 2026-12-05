-- integrity_test.sql — DB-level financial-integrity tests.
--
-- Runs as a single transaction that ROLLS BACK at the end, so it never corrupts
-- development data. Expected-error cases are caught inside DO blocks so the
-- suite can distinguish "guard fired (correct)" from "guard missing (bug)".
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f integrity_test.sql

\set ON_ERROR_STOP on
\pset pager off

-- run as the instance superuser so RLS (bypassable only by superuser) and the
-- SECURITY DEFINER functions are exercised without role plumbing
\c postgres

begin;

-- Bind the session to the seeded admin profile: the financial functions now
-- require p_actor_id to equal auth.uid() (Stage 3.5 audit #1).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

-- ---------------------------------------------------------------------------
-- Result bookkeeping
-- ---------------------------------------------------------------------------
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
-- 1. BMR number sequence: start 100, consecutive, never reused, no max value
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_cust uuid := '00000000-0000-0000-0000-000000000200';
  v_project uuid := '00000000-0000-0000-0000-000000000100';
  v_n1 bigint; v_n2 bigint; v_n102 bigint; v_n103 bigint;
  v_b1 uuid; v_b2 uuid;
  v_seq_start bigint; v_seq_max bigint; v_seq_inc bigint;
  v_dup_fail boolean := false;
begin
  select min(bmr_number::bigint), max(bmr_number::bigint) into v_n1, v_n2 from bmr_accounts;
  perform t_assert(1, 'BMR sequence starts at 100 and increments',
    (v_n1 = 100 and v_n2 = 101),
    format('min=%s max=%s', v_n1, v_n2));

  select start_value, max_value, increment_by into v_seq_start, v_seq_max, v_seq_inc
    from pg_sequences where schemaname = 'public' and sequencename = 'bmr_number_seq';
  perform t_assert(1, 'BMR sequence has no max value (REQ 2)',
    (v_seq_start = 100 and v_seq_max = 9223372036854775807 and v_seq_inc = 1),
    format('start=%s max=%s inc=%s', v_seq_start, v_seq_max, v_seq_inc));

  -- the sequence hands out fresh, consecutive, never-reused numbers
  v_b1 := public.create_bmr(v_cust, v_project, 2800.00, v_admin);
  v_b2 := public.create_bmr(v_cust, v_project, 2800.00, v_admin);
  select bmr_number::bigint into v_n102 from bmr_accounts where id = v_b1;
  select bmr_number::bigint into v_n103 from bmr_accounts where id = v_b2;
  perform t_assert(1, 'Sequence yields consecutive numbers', (v_n103 = v_n102 + 1),
    format('first=%s second=%s', v_n102, v_n103));

  begin
    insert into bmr_accounts (bmr_number, customer_id, project_id, installment_amount, status)
    values (100, v_cust, v_project, 2800.00, 'ACTIVE');
    v_dup_fail := false;
  exception when others then
    v_dup_fail := true;
  end;
  perform t_assert(1, 'Duplicate BMR number rejected', v_dup_fail, '');
end $$;

-- ---------------------------------------------------------------------------
-- 2. Duplicate plot number rejected per project
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    insert into properties (project_id, plot_number, size, size_unit, price, status)
    values ('00000000-0000-0000-0000-000000000100', '101', 5, 'katha', 500000, 'AVAILABLE');
    perform t_assert(2, 'Duplicate plot number rejected', false, 'insert succeeded');
  exception when others then
    perform t_assert(2, 'Duplicate plot number rejected', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 3. One ACTIVE BMR-plot link per property
-- ---------------------------------------------------------------------------
do $$
declare
  v_other uuid;
  v_created boolean := false;
begin
  begin
    v_other := public.create_bmr('00000000-0000-0000-0000-000000000200',
                '00000000-0000-0000-0000-000000000100', 2800.00,
                '00000000-0000-0000-0000-000000000001');
    v_created := true;
    insert into bmr_properties (bmr_id, property_id, booking_date, booking_money_amount, status)
    values (v_other, '00000000-0000-0000-0000-000000000302', current_date, 50000.00, 'ACTIVE');
    perform t_assert(3, 'Only one ACTIVE BMR-plot link per property', false, 'second ACTIVE link inserted');
  exception when others then
    perform t_assert(3, 'Only one ACTIVE BMR-plot link per property',
      (sqlstate = '23505' or v_created), sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 4. 50 installments generated per BMR
-- ---------------------------------------------------------------------------
do $$
declare
  v_cnt int; v_min int; v_max int; v_dist int;
begin
  select count(*), min(installment_no), max(installment_no), count(distinct installment_no)
    into v_cnt, v_min, v_max, v_dist
    from installments where bmr_id = (select id from bmr_accounts where bmr_number = '100');
  perform t_assert(4, 'Exactly 50 installments (REQ 1)',
    (v_cnt = 50 and v_min = 1 and v_max = 50 and v_dist = 50),
    format('count=%s min=%s max=%s distinct=%s', v_cnt, v_min, v_max, v_dist));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Duplicate installment number rejected
-- ---------------------------------------------------------------------------
do $$
declare v_bmr uuid; v_created boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  begin
    insert into installments (bmr_id, installment_no, amount)
    values (v_bmr, 1, 2800.00);
    perform t_assert(5, 'Duplicate installment number rejected', false, 'insert succeeded');
  exception when others then
    perform t_assert(5, 'Duplicate installment number rejected', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Payment allocation: funds the target, caches update, audit written
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_paid numeric; v_alloc int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;

  perform public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: installment 5');

  select paid_amount into v_paid from installments where id = v_i5;
  select count(*) into v_alloc from payment_allocations
    where installment_id = v_i5 and status = 'ACTIVE';
  perform t_assert(6, 'Payment funds installment + caches',
    (v_paid = 2800.00 and v_alloc = 1),
    format('paid=%s active_allocations=%s', v_paid, v_alloc));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Multi-purpose payment (installment + development charge) in one payment
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i6 uuid; v_d2 uuid; v_i6_paid numeric; v_d2_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  select id into v_d2 from development_charges where bmr_id = v_bmr and label like 'WASA%';

  perform public.record_payment(
    v_bmr, 10000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','DEV_CHARGE','target_id',v_d2,'amount',7200.00,'bmr_property_id',null)
    ),
    v_admin, p_notes => 'test: multi-purpose payment');

  select paid_amount into v_i6_paid from installments where id = v_i6;
  select paid_amount into v_d2_paid from development_charges where id = v_d2;
  perform t_assert(7, 'Multi-purpose payment allocates correctly',
    (v_i6_paid = 2800.00 and v_d2_paid = 7200.00),
    format('inst6=%s devcharge=%s', v_i6_paid, v_d2_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 8. One payment across two plots (booking money)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_bp101 uuid; v_bp102 uuid; v_r1 numeric; v_r2 numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_bp101 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000300';
  select id into v_bp102 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000301';

  perform public.record_payment(
    v_bmr, 60000.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','BOOKING','target_id',v_bp101,'amount',30000.00,'bmr_property_id',v_bp101),
      jsonb_build_object('type','BOOKING','target_id',v_bp102,'amount',30000.00,'bmr_property_id',v_bp102)
    ),
    v_admin, p_notes => 'test: multi-plot booking payment');

  select booking_money_received into v_r1 from bmr_properties where id = v_bp101;
  select booking_money_received into v_r2 from bmr_properties where id = v_bp102;
  perform t_assert(8, 'One payment may fund two plots (REQ 9)',
    (v_r1 = 50000.00 and v_r2 = 50000.00),
    format('plot101 received=%s plot102 received=%s', v_r1, v_r2));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Over-allocation rejected (booking money capped at booking_money_amount)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_bp101 uuid; v_before int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_bp101 from bmr_properties where bmr_id = v_bmr
    and property_id = '00000000-0000-0000-0000-000000000300';
  select count(*) into v_before from payments;

  begin
    perform public.record_payment(
      v_bmr, 40000.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','BOOKING','target_id',v_bp101,'amount',40000.00,'bmr_property_id',v_bp101)),
      v_admin, p_notes => 'test: over-allocation attempt');
    perform t_assert(9, 'Over-allocation rejected', false, 'payment unexpectedly succeeded');
  exception when others then
    perform t_assert(9, 'Over-allocation rejected', true, sqlerrm);
  end;

  perform t_assert(9, 'Failed payment wrote no rows', (select count(*) = v_before from payments));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Double-funding an active installment rejected (REQ 7)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  begin
    perform public.record_payment(
      v_bmr, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_notes => 'test: double-fund attempt');
    perform t_assert(10, 'Double-funding an active installment rejected', false, 'payment unexpectedly succeeded');
  exception when others then
    perform t_assert(10, 'Double-funding an active installment rejected', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 11. Cheque bounce reverses the allocation and the installment
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i4 uuid; v_p3 uuid; v_status text; v_paid numeric; v_alloc int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i4 from installments where bmr_id = v_bmr and installment_no = 4;
  select id into v_p3 from payments where bmr_id = v_bmr and cheque_number = 'CHQ-0001';

  perform public.bounce_cheque(v_p3, 'test: bounce seed cheque', v_admin);

  select status into v_status from payments where id = v_p3;
  select paid_amount into v_paid from installments where id = v_i4;
  select count(*) into v_alloc from payment_allocations
    where installment_id = v_i4 and status = 'ACTIVE';
  perform t_assert(11, 'Cheque bounce reverses allocation',
    (v_status = 'BOUNCED' and v_paid = 0 and v_alloc = 0),
    format('status=%s inst4 paid=%s active_allocs=%s', v_status, v_paid, v_alloc));
end $$;

-- ---------------------------------------------------------------------------
-- 12. Payment editing: old allocations reversed, targets corrected, audit old values
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_p2 uuid; v_i1 uuid; v_i2 uuid; v_i3 uuid;
  v_new_amount numeric; v_i1_paid numeric; v_i2_paid numeric; v_i3_paid numeric;
  v_rev int; v_act int; v_audited int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i1 from installments where bmr_id = v_bmr and installment_no = 1;
  select id into v_i2 from installments where bmr_id = v_bmr and installment_no = 2;
  select id into v_i3 from installments where bmr_id = v_bmr and installment_no = 3;
  select id into v_p2 from payments where bmr_id = v_bmr and amount = 8400.00 and method = 'CASH';

  perform public.edit_payment(
    v_p2, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i1,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i2,'amount',2800.00,'bmr_property_id',null)
    ),
    v_admin, p_new_notes => 'test: edit to installments 1-2');

  select amount into v_new_amount from payments where id = v_p2;
  select paid_amount into v_i1_paid from installments where id = v_i1;
  select paid_amount into v_i2_paid from installments where id = v_i2;
  select paid_amount into v_i3_paid from installments where id = v_i3;
  select count(*) filter (where status = 'REVERSED') into v_rev from payment_allocations where payment_id = v_p2;
  select count(*) filter (where status = 'ACTIVE')  into v_act from payment_allocations where payment_id = v_p2;
  select count(*) into v_audited from audit_logs
    where action = 'PAYMENT_EDIT' and entity_type = 'payments' and entity_id = v_p2
      and old_values->>'amount' = '8400.00';
  perform t_assert(12, 'Payment edit reverses + re-targets correctly',
    (v_new_amount = 5600.00 and v_i1_paid = 2800.00 and v_i2_paid = 2800.00 and v_i3_paid = 0
     and v_rev = 3 and v_act = 2 and v_audited = 1),
    format('amount=%s i1=%s i2=%s i3=%s reversed=%s active=%s audit=%s',
      v_new_amount, v_i1_paid, v_i2_paid, v_i3_paid, v_rev, v_act, v_audited));
end $$;

-- ---------------------------------------------------------------------------
-- 13. Refund: reverses the exact allocation, records refund line, updates caches
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i7 uuid; v_pay uuid; v_alloc uuid;
  v_refund_amt numeric; v_ref_alloc_sum numeric; v_alloc_status text; v_i7_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i7 from installments where bmr_id = v_bmr and installment_no = 7;

  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: refund source payment');

  select id into v_alloc from payment_allocations where installment_id = v_i7 and status = 'ACTIVE';

  perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
    'test refund', v_admin, array[v_alloc]::uuid[], v_admin);

  select amount into v_refund_amt from refunds where payment_id = v_pay;
  select coalesce(sum(amount),0) into v_ref_alloc_sum from refund_allocations where refund_id = (select id from refunds where payment_id = v_pay);
  select status into v_alloc_status from payment_allocations where id = v_alloc;
  select paid_amount into v_i7_paid from installments where id = v_i7;
  perform t_assert(13, 'Refund reverses allocation + records line',
    (v_refund_amt = 2800.00 and v_ref_alloc_sum = 2800.00
     and v_alloc_status = 'REVERSED' and v_i7_paid = 0),
    format('refund=%s alloc_sum=%s alloc=%s inst7=%s',
      v_refund_amt, v_ref_alloc_sum, v_alloc_status, v_i7_paid));
end $$;

-- The deferred refund-sum invariant (trg_refund_alloc_sum) is forced to run
-- AFTER every multi-line refund test so forcing it IMMEDIATE does not break
-- later refunds in this transaction. See the block before the report below.

-- ---------------------------------------------------------------------------
-- 14. Over-refund rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_alloc uuid; v_refundable numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_pay from payments
    where bmr_id = v_bmr and notes = 'test: refund source payment';
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'REVERSED';
  select (a.amount - coalesce(r.refunded,0)) into v_refundable
    from payment_allocations a
    left join (select payment_allocation_id, sum(amount) refunded from refund_allocations group by 1) r
      on r.payment_allocation_id = a.id
   where a.id = v_alloc;

  begin
    perform public.refund_payment(v_bmr, v_pay, 100.00, current_date, 'CASH',
      'test over-refund', v_admin, array[v_alloc]::uuid[], v_admin);
    perform t_assert(14, 'Over-refund rejected', false, 'refund unexpectedly succeeded');
  exception when others then
    perform t_assert(14, 'Over-refund rejected', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- 15. Ownership transfer: old owner closed, one current, account repointed
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr101 uuid; v_old_owner uuid; v_new_owner uuid := '00000000-0000-0000-0000-000000000202';
  v_open int; v_closed int; v_acct_owner uuid;
begin
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select customer_id into v_old_owner from bmr_accounts where id = v_bmr101;

  perform public.transfer_ownership(v_bmr101, v_new_owner, current_date, v_admin, 'test transfer');

  select customer_id into v_acct_owner from bmr_accounts where id = v_bmr101;
  select count(*) filter (where valid_to is null) into v_open from ownership_history where bmr_id = v_bmr101;
  select count(*) filter (where valid_to is not null) into v_closed from ownership_history where bmr_id = v_bmr101;
  perform t_assert(15, 'Ownership transfer keeps history + one current',
    (v_old_owner <> v_new_owner and v_acct_owner = v_new_owner and v_open = 1 and v_closed = 1),
    format('from=%s acct=%s open=%s closed=%s', v_old_owner, v_acct_owner, v_open, v_closed));
end $$;

-- ---------------------------------------------------------------------------
-- 16. BMR cancellation: state transitions + history intact + plot untouched
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr101 uuid; v_plot103 uuid := '00000000-0000-0000-0000-000000000302';
  v_status text; v_cancelled_at timestamptz; v_insts int;
  v_plot_status text; v_bp_status text; v_owners int; v_react_fail boolean := false;
begin
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';

  perform public.cancel_bmr(v_bmr101, 'test cancellation', v_admin);

  select status, cancelled_at into v_status, v_cancelled_at from bmr_accounts where id = v_bmr101;
  select count(*) into v_insts from installments where bmr_id = v_bmr101 and status <> 'CANCELLED';
  select status into v_plot_status from properties where id = v_plot103;
  select status into v_bp_status from bmr_properties where bmr_id = v_bmr101 and property_id = v_plot103;
  select count(*) into v_owners from ownership_history where bmr_id = v_bmr101;

  begin
    update bmr_accounts set status = 'ACTIVE' where id = v_bmr101;
    v_react_fail := false;
  exception when others then
    v_react_fail := true;
  end;

  perform t_assert(16, 'Cancel BMR transitions states + keeps history + leaves plot',
    (v_status = 'CANCELLED' and v_cancelled_at is not null and v_insts = 0
     and v_bp_status = 'CANCELLED' and v_plot_status = 'BOOKED'
     and v_owners = 2 and v_react_fail),
    format('status=%s non-cancelled insts=%s plot=%s bp=%s owners=%s reactivation_blocked=%s',
      v_status, v_insts, v_plot_status, v_bp_status, v_owners, v_react_fail));
end $$;

-- ---------------------------------------------------------------------------
-- 17. Audit trail: creation audit rows exist and are immutable
-- ---------------------------------------------------------------------------
do $$
declare
  v_audits int; v_actions int; v_immutable bool := false;
begin
  select count(*) into v_audits from audit_logs;
  select count(distinct action) into v_actions from audit_logs;
  begin
    update audit_logs set summary = 'tampered' where id = (select id from audit_logs limit 1);
    v_immutable := false;
  exception when others then
    v_immutable := true;
  end;
  perform t_assert(17, 'Audit rows are written and immutable',
    (v_audits > 10 and v_actions >= 6 and v_immutable),
    format('audit_rows=%s distinct_actions=%s immutable=%s', v_audits, v_actions, v_immutable));
end $$;

-- ---------------------------------------------------------------------------
-- 18. Concurrent-safety backstops exist (partial unique indexes), and direct
--     over-funding of an installment is blocked WITHOUT the obsolete
--     one-ACTIVE-allocation-per-installment index (00078 dropped it so partial
--     installments can be completed by a later payment).
-- ---------------------------------------------------------------------------
do $$
declare v_i int; v_bmr uuid; v_i5 uuid; v_pay uuid; v_alloc_fail boolean := false;
        v_paid numeric;
begin
  -- The remaining partial unique indexes: one ACTIVE plot link per plot and one
  -- current ownership period per BMR.
  select count(*) into v_i from pg_indexes
   where indexname in ('uq_active_bp_property','uq_current_owner');
  perform t_assert(18, 'Partial unique indexes present (all-or-nothing installment index dropped by 00078)',
    (v_i = 2), format('indexes=%s', v_i));

  select b.id into v_bmr from bmr_accounts b where b.bmr_number = '100';
  select i.id into v_i5 from installments i where i.bmr_id = v_bmr and i.installment_no = 5;
  select p.id into v_pay from payments p where p.bmr_id = v_bmr and p.notes = 'test: installment 5';
  begin
    insert into payment_allocations (payment_id, bmr_id, allocation_type, installment_id, amount, status, created_by)
    values (v_pay, v_bmr, 'INSTALLMENT', v_i5, 1.00, 'ACTIVE', '00000000-0000-0000-0000-000000000001');
    v_alloc_fail := false;
  exception when others then
    v_alloc_fail := true;
  end;
  -- The blocked insert must leave the cache untouched: the payment-allocations
  -- total guard / cache verifier / paid_amount CHECK are the money backstops.
  select paid_amount into v_paid from installments where id = v_i5;
  perform t_assert(18, 'Direct double-ACTIVE allocation blocked (cache guards + paid_amount CHECK)',
    (v_alloc_fail and v_paid = 2800.00), format('blocked=%s paid=%s', v_alloc_fail, v_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 19. Storage buckets + document tables exist (metadata only)
-- ---------------------------------------------------------------------------
do $$
declare v_buckets int;
begin
  select count(*) into v_buckets from storage.buckets
    where id in ('customer-documents','bmr-documents');
  perform t_assert(19, 'Storage buckets present', (v_buckets = 2), format('buckets=%s', v_buckets));
end $$;

-- ---------------------------------------------------------------------------
-- 20. BMR creation is atomic: create_bmr alone produces BMR + 50 installments
-- + initial ownership + audit in one transaction (Stage 3.5 audit #13)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_inst int;
  v_owners int;
  v_audits int;
begin
  v_bmr := public.create_bmr('00000000-0000-0000-0000-000000000200',
             '00000000-0000-0000-0000-000000000100', 2800.00, v_admin);
  select count(*) into v_inst from installments where bmr_id = v_bmr;
  select count(*) into v_owners from ownership_history where bmr_id = v_bmr;
  select count(*) into v_audits from audit_logs
    where action = 'CREATE' and entity_type = 'bmr_accounts' and entity_id = v_bmr;
  perform t_assert(20, 'create_bmr is atomic (BMR + 50 installments + owner + audit)',
    (v_inst = 50 and v_owners = 1 and v_audits = 1),
    format('installments=%s owners=%s audits=%s', v_inst, v_owners, v_audits));
end $$;

-- ---------------------------------------------------------------------------
-- 21. Partial refund = subset of WHOLE allocations; accounting stays exact
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i10 uuid; v_i11 uuid; v_i12 uuid;
  v_pay uuid; v_a10 uuid; v_a11 uuid;
  v_ref_amt numeric; v_line_amt numeric;
  v_i10_paid numeric; v_i11_paid numeric; v_i12_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i10 from installments where bmr_id = v_bmr and installment_no = 10;
  select id into v_i11 from installments where bmr_id = v_bmr and installment_no = 11;
  select id into v_i12 from installments where bmr_id = v_bmr and installment_no = 12;

  v_pay := public.record_payment(
    v_bmr, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i11,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i12,'amount',2800.00,'bmr_property_id',null)
    ),
    v_admin, p_notes => 'test: partial refund payment');

  select id into v_a10 from payment_allocations where installment_id = v_i10 and status = 'ACTIVE';
  select id into v_a11 from payment_allocations where installment_id = v_i11 and status = 'ACTIVE';

  perform public.refund_payment(v_bmr, v_pay, 5600.00, current_date, 'CASH',
    'test partial refund', v_admin, array[v_a10, v_a11]::uuid[], v_admin);

  select amount into v_ref_amt from refunds where payment_id = v_pay;
  select distinct amount into v_line_amt from refund_allocations where refund_id = (select id from refunds where payment_id = v_pay);
  select paid_amount into v_i10_paid from installments where id = v_i10;
  select paid_amount into v_i11_paid from installments where id = v_i11;
  select paid_amount into v_i12_paid from installments where id = v_i12;

  perform t_assert(21, 'Partial refund reverses whole allocations, caches exact',
    (v_ref_amt = 5600.00 and v_line_amt = 2800.00
     and v_i10_paid = 0 and v_i11_paid = 0 and v_i12_paid = 2800.00),
    format('refund=%s line=%s i10=%s i11=%s i12=%s', v_ref_amt, v_line_amt, v_i10_paid, v_i11_paid, v_i12_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 22. Refund must cover whole allocations exactly (no splitting one allocation)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_d1 uuid; v_pay uuid; v_alloc uuid;
  v_attempt1_fail boolean := false;
  v_full_ok boolean := false;
  v_d1_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_d1 from development_charges where bmr_id = v_bmr and label like 'Road%';

  v_pay := public.record_payment(
    v_bmr, 20000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','DEV_CHARGE','target_id',v_d1,'amount',20000.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: refund-whole-allocation payment');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';

  begin
    perform public.refund_payment(v_bmr, v_pay, 8000.00, current_date, 'CASH',
      'test split-allocation refund', v_admin, array[v_alloc]::uuid[], v_admin);
    v_attempt1_fail := false;
  exception when others then
    v_attempt1_fail := true;
  end;

  perform public.refund_payment(v_bmr, v_pay, 20000.00, current_date, 'CASH',
    'test full refund', v_admin, array[v_alloc]::uuid[], v_admin);
  v_full_ok := true;

  select paid_amount into v_d1_paid from development_charges where id = v_d1;
  perform t_assert(22, 'Refund covers whole allocations only',
    (v_attempt1_fail and v_full_ok and v_d1_paid = 0),
    format('split_rejected=%s full_ok=%s d1_paid=%s', v_attempt1_fail, v_full_ok, v_d1_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 23. Multiple refunds of one payment: refundable stays correct
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_pay uuid; v_a12 uuid;
  v_ref2 uuid;
  v_third_fail boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_pay from payments where notes = 'test: partial refund payment';
  select id into v_a12 from payment_allocations where payment_id = v_pay and status = 'ACTIVE';

  -- second refund on the remaining allocation
  v_ref2 := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
    'test second refund', v_admin, array[v_a12]::uuid[], v_admin);

  -- third refund must fail: nothing left to refund
  begin
    perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
      'test third refund', v_admin, array[v_a12]::uuid[], v_admin);
    v_third_fail := false;
  exception when others then
    v_third_fail := true;
  end;

  perform t_assert(23, 'Multiple refunds stay correct; over-refund blocked',
    (v_ref2 is not null and v_third_fail),
    format('second_refund=%s third_blocked=%s', v_ref2, v_third_fail));
end $$;

-- ---------------------------------------------------------------------------
-- 24. Editing a payment that has ACTIVE refunds is blocked
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i13 uuid; v_pay uuid; v_alloc uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i13 from installments where bmr_id = v_bmr and installment_no = 13;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i13,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: edit-block payment');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  perform public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
    'test refund then edit', v_admin, array[v_alloc]::uuid[], v_admin);

  begin
    perform public.edit_payment(
      v_pay, 5600.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i13,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'test: should be blocked');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(24, 'edit_payment blocked while ACTIVE refund exists', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 25. cancel_refund blocked when the underlying payment is no longer ACTIVE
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
    v_admin, p_cheque_number => 'CHQ-BOUNCE-R', p_bank_name => 'Fake Bank', p_notes => 'test: refund-then-bounce');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
    'test refund before bounce', v_admin, array[v_alloc]::uuid[], v_admin);
  perform public.bounce_cheque(v_pay, 'test bounce after refund', v_admin);

  begin
    perform public.cancel_refund(v_refund, 'test restore after bounce', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(25, 'cancel_refund blocked for a bounced payment', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 26. cancel_refund restores allocations when the payment is still ACTIVE
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i15 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_alloc_status text; v_i15_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i15 from installments where bmr_id = v_bmr and installment_no = 15;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i15,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: restore refund');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(v_bmr, v_pay, 2800.00, current_date, 'CASH',
    'test refund then cancel', v_admin, array[v_alloc]::uuid[], v_admin);
  perform public.cancel_refund(v_refund, 'test restore', v_admin);

  select status into v_alloc_status from payment_allocations where id = v_alloc;
  select paid_amount into v_i15_paid from installments where id = v_i15;
  perform t_assert(26, 'cancel_refund restores allocations on an ACTIVE payment',
    (v_alloc_status = 'ACTIVE' and v_i15_paid = 2800.00),
    format('alloc=%s i15=%s', v_alloc_status, v_i15_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 27. Allocation BMR must equal the payment's BMR
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_bmr101 uuid; v_i20 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select id into v_i20 from installments where bmr_id = v_bmr100 and installment_no = 20;
  v_pay := public.record_payment(
    v_bmr100, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'test: bmr-consistency payment');
  begin
    insert into payment_allocations (payment_id, bmr_id, allocation_type, installment_id, amount, status, created_by)
    values (v_pay, v_bmr101, 'INSTALLMENT', v_i20, 1.00, 'ACTIVE', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(27, 'Allocation BMR must match payment BMR', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 28. Refund BMR must match the payment's BMR
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_bmr101 uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select id into v_pay from payments where notes = 'test: bmr-consistency payment';
  begin
    insert into refunds (bmr_id, payment_id, amount, refund_date, method, reason, status, approved_by, recorded_by)
    values (v_bmr101, v_pay, 100.00, current_date, 'CASH', 'test wrong bmr', 'ACTIVE', v_admin, v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(28, 'Refund BMR must match payment BMR', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 29. property.project_id must equal bmr.project_id
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid;
  v_proj2 uuid := '00000000-0000-0000-0000-000000000150';
  v_prop2 uuid;
  v_func_blocked boolean := false;
  v_direct_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  insert into projects (id, name, location, status)
  values (v_proj2, 'Fake Second Project', 'Fake', 'ACTIVE');
  insert into properties (id, project_id, plot_number, size, size_unit, price, status)
  values ('00000000-0000-0000-0000-000000000310', v_proj2, '201', 5, 'katha', 500000, 'AVAILABLE')
  returning id into v_prop2;

  begin
    perform public.link_plot_to_bmr(v_bmr100, v_prop2, current_date, 50000.00, v_admin);
    v_func_blocked := false;
  exception when others then
    v_func_blocked := true;
  end;

  begin
    insert into bmr_properties (bmr_id, property_id, booking_date, booking_money_amount, status)
    values (v_bmr100, v_prop2, current_date, 50000.00, 'ACTIVE');
    v_direct_blocked := false;
  exception when others then
    v_direct_blocked := true;
  end;

  perform t_assert(29, 'Property project must equal BMR project',
    (v_func_blocked and v_direct_blocked),
    format('function_blocked=%s direct_blocked=%s', v_func_blocked, v_direct_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 30. Sum of a payment's ACTIVE allocations can never exceed its amount
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_d1 uuid; v_pay uuid;
  v_first_ok boolean := false;
  v_second_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_d1 from development_charges where bmr_id = v_bmr100 and label like 'Road%';
  insert into payments (bmr_id, amount, payment_date, method, status, recorded_by)
  values (v_bmr100, 1000.00, current_date, 'CASH', 'ACTIVE', v_admin)
  returning id into v_pay;

  begin
    insert into payment_allocations (payment_id, bmr_id, allocation_type, development_charge_id, amount, status, created_by)
    values (v_pay, v_bmr100, 'DEV_CHARGE', v_d1, 600.00, 'ACTIVE', v_admin);
    v_first_ok := true;
  exception when others then
    v_first_ok := false;
  end;

  begin
    insert into payment_allocations (payment_id, bmr_id, allocation_type, development_charge_id, amount, status, created_by)
    values (v_pay, v_bmr100, 'DEV_CHARGE', v_d1, 600.00, 'ACTIVE', v_admin);
    v_second_blocked := false;
  exception when others then
    v_second_blocked := true;
  end;

  perform t_assert(30, 'Allocations cannot exceed the payment amount',
    (v_first_ok and v_second_blocked),
    format('first_ok=%s second_blocked=%s', v_first_ok, v_second_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 31. v_bmr_ledger.total_paid equals Σ ACTIVE allocations (canonical view)
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr100 uuid;
  v_view_paid numeric;
  v_direct_paid numeric;
  v_view_payable numeric;
  v_payable_mismatch boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select total_paid, total_payable into v_view_paid, v_view_payable
    from public.v_bmr_ledger where bmr_id = v_bmr100;
  select coalesce(sum(amount), 0) into v_direct_paid
    from payment_allocations where bmr_id = v_bmr100 and status = 'ACTIVE';

  begin
    if v_view_payable <> 270000.00 then
      raise exception 'payable mismatch: % <> 270000', v_view_payable;
    end if;
  exception when others then
    v_payable_mismatch := true;
  end;

  perform t_assert(31, 'Ledger view total_paid matches active allocations + payable',
    (v_view_paid = v_direct_paid and not v_payable_mismatch),
    format('view_paid=%s direct_paid=%s payable=%s', v_view_paid, v_direct_paid, v_view_payable));
end $$;

-- ---------------------------------------------------------------------------
-- 32. Cancelled BMR reconstructs to a zero balance (no phantom debt)
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr101 uuid;
  v_payable numeric;
  v_paid numeric;
  v_remaining numeric;
begin
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select total_payable, total_paid, remaining into v_payable, v_paid, v_remaining
    from public.v_bmr_ledger where bmr_id = v_bmr101;
  perform t_assert(32, 'Cancelled BMR reconstructs to zero balance',
    (v_payable = 0 and v_paid = 0 and v_remaining = 0),
    format('payable=%s paid=%s remaining=%s', v_payable, v_paid, v_remaining));
end $$;

-- ---------------------------------------------------------------------------
-- 33. require_admin rejects a caller-supplied actor that != auth.uid()
-- ---------------------------------------------------------------------------
do $$
declare
  v_bmr100 uuid; v_i21 uuid;
  v_spoof_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_i21 from installments where bmr_id = v_bmr100 and installment_no = 21;
  begin
    perform public.record_payment(
      v_bmr100, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i21,'amount',2800.00,'bmr_property_id',null)),
      '00000000-0000-0000-0000-000000000002',
      p_notes => 'test: spoofed actor');
    v_spoof_blocked := false;
  exception when others then
    v_spoof_blocked := true;
  end;
  perform t_assert(33, 'auth.uid() is authoritative; actor spoofing rejected', v_spoof_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 34. write_audit rejects a mismatched actor
-- ---------------------------------------------------------------------------
do $$
declare
  v_blocked boolean := false;
begin
  begin
    perform public.write_audit(
      '00000000-0000-0000-0000-000000000002', 'TEST', 'payments',
      '00000000-0000-0000-0000-000000000001',
      'forged audit', null, null);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(34, 'write_audit binds the actor to auth.uid()', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 35. Deferred refund-sum invariant holds for every refund in this suite
-- ---------------------------------------------------------------------------
do $$
begin
  begin
    set constraints public.trg_refund_alloc_sum immediate;
    perform public.t_assert(35, 'Every refund''s allocations sum equals its amount (deferred)', true, '');
  exception when others then
    perform public.t_assert(35, 'Every refund''s allocations sum equals its amount (deferred)', false, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Report + gate
-- ---------------------------------------------------------------------------
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;\set ON_ERROR_STOP on
do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'FINANCIAL INTEGRITY TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % INTEGRITY TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
