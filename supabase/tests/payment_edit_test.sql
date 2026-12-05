-- payment_edit_test.sql — STAGE 6B: payment-editing database tests.
--
-- Exercises edit_payment (FINANCIAL_RULES section 15 / REQ 10) through the
-- same path the app uses (one SECURITY DEFINER function, admin bound to
-- auth.uid(), admin-chosen plan). Each case creates its own source payment via
-- record_payment so the cases stay independent. Runs in a single transaction
-- that ROLLS BACK at the end; expected-error cases are caught in DO blocks.
--
-- Run AFTER seed.sql against a throwaway database:
--   psql -v ON_ERROR_STOP=1 -f payment_edit_test.sql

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
-- 1. Valid payment edit: amount + allocation + method change, one transaction
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i5 uuid; v_i6 uuid; v_pay uuid;
  v_amount numeric; v_method text; v_alloc int; v_i5_paid numeric; v_i6_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i5 from installments where bmr_id = v_bmr and installment_no = 5;
  select id into v_i6 from installments where bmr_id = v_bmr and installment_no = 6;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: valid source');
  perform public.edit_payment(
    v_pay, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i5,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i6,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: valid edit');
  select amount into v_amount from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i5_paid from installments where id = v_i5;
  select paid_amount into v_i6_paid from installments where id = v_i6;
  perform t_assert(1, 'Valid edit updates payment, allocation and caches',
    (v_amount = 5600.00 and v_alloc = 2 and v_i5_paid = 2800.00 and v_i6_paid = 2800.00),
    format('amount=%s allocs=%s i5=%s i6=%s', v_amount, v_alloc, v_i5_paid, v_i6_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Unauthorized (no authenticated session) rejected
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
    v_admin, p_notes => 'edit-test: no-session source');
  perform set_config('request.jwt.claim.sub', '', true);
  begin
    perform public.edit_payment(
      v_pay, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i7,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'edit-test: no session');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  perform t_assert(2, 'No authenticated session rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 3. STAFF (same-company member) edits the payment — allowed since 00070
--    moved edit_payment from require_admin() to require_company_member().
--    The edit retargets the method CASH -> BANK and must be visible on the
--    row (later tests reference fresh payments, so nothing downstream
--    depends on the source method).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr uuid; v_i8 uuid; v_pay uuid;
  v_method text; v_notes text;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i8 from installments where bmr_id = v_bmr and installment_no = 8;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: staff source');
  perform set_config('request.jwt.claim.sub', v_staff::text, true);
  perform public.edit_payment(
    v_pay, 2800.00, current_date, 'BANK',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i8,'amount',2800.00,'bmr_property_id',null)),
    v_staff, p_new_notes => 'edit-test: staff edit');
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  select method, notes into v_method, v_notes from payments where id = v_pay;
  perform t_assert(3, 'STAFF same-company edit succeeds and changes the payment (post-00070 company-member wall)',
    (v_method = 'BANK' and v_notes = 'edit-test: staff edit'),
    format('method=%s notes=%s', v_method, v_notes));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Amount change: 8400 -> 2800; old allocations reversed, caches updated
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i9 uuid; v_i10 uuid; v_i11 uuid; v_pay uuid;
  v_amount numeric; v_alloc int; v_i9_paid numeric; v_i10_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i9 from installments where bmr_id = v_bmr and installment_no = 9;
  select id into v_i10 from installments where bmr_id = v_bmr and installment_no = 10;
  select id into v_i11 from installments where bmr_id = v_bmr and installment_no = 11;
  v_pay := public.record_payment(
    v_bmr, 8400.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i9,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i10,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i11,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: amount source');
  perform public.edit_payment(
    v_pay, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i9,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: amount change');
  select amount into v_amount from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i9_paid from installments where id = v_i9;
  select paid_amount into v_i10_paid from installments where id = v_i10;
  perform t_assert(4, 'Amount change reverses old allocations and updates caches',
    (v_amount = 2800.00 and v_alloc = 1 and v_i9_paid = 2800.00 and v_i10_paid = 0),
    format('amount=%s allocs=%s i9=%s i10=%s', v_amount, v_alloc, v_i9_paid, v_i10_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Allocation change: same amount, different target
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i12 uuid; v_i13 uuid; v_pay uuid;
  v_amount numeric; v_alloc int; v_i12_paid numeric; v_i13_paid numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i12 from installments where bmr_id = v_bmr and installment_no = 12;
  select id into v_i13 from installments where bmr_id = v_bmr and installment_no = 13;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'BANK',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i12,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: alloc source');
  perform public.edit_payment(
    v_pay, 2800.00, current_date, 'BANK',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i13,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: alloc change');
  select amount into v_amount from payments where id = v_pay;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select paid_amount into v_i12_paid from installments where id = v_i12;
  select paid_amount into v_i13_paid from installments where id = v_i13;
  perform t_assert(5, 'Allocation change moves the ACTIVE allocation',
    (v_amount = 2800.00 and v_alloc = 1 and v_i12_paid = 0 and v_i13_paid = 2800.00),
    format('amount=%s allocs=%s i12=%s i13=%s', v_amount, v_alloc, v_i12_paid, v_i13_paid));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Partial installment allocation through the edit path (00034 + 00077):
--    the source payment funds all of installment 14 (2800); the edit reduces
--    it to a 1000 partial allocation. paid_amount must become exactly 1000
--    with 1800 remaining. A separate payment then tries to redirect its full
--    2800 onto i14 through the edit path: only 1800 is available, so the edit
--    must be rejected and roll back completely, leaving the partial state
--    (amount 1000 / paid 1000 / one ACTIVE allocation) and the second
--    payment's own allocation on a clean installment intact.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i14 uuid; v_i22 uuid; v_pay uuid; v_pay2 uuid;
  v_blocked boolean := false;
  v_amount numeric; v_paid numeric; v_paid22 numeric; v_alloc int; v_alloc2 int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i14 from installments where bmr_id = v_bmr and installment_no = 14;
  select id into v_i22 from installments where bmr_id = v_bmr and installment_no = 22;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i14,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: partial-alloc source');
  perform public.edit_payment(
    v_pay, 1000.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i14,'amount',1000.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: partial allocation');
  v_pay2 := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i22,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: over-alloc source');
  begin
    -- i14 already holds 1000 of 2800, so its remaining 1800 cannot take 2800
    perform public.edit_payment(
      v_pay2, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i14,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'edit-test: over-allocation');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select amount into v_amount from payments where id = v_pay;
  select paid_amount into v_paid from installments where id = v_i14;
  select paid_amount into v_paid22 from installments where id = v_i22;
  select count(*) into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  select count(*) into v_alloc2 from payment_allocations where payment_id = v_pay2 and status = 'ACTIVE';
  perform t_assert(6, 'Edit to a partial installment allocation accepted (paid 1000 / remaining 1800); over-allocation edit rejected with full rollback',
    (v_amount = 1000.00 and v_paid = 1000.00 and v_alloc = 1
     and v_blocked and v_paid22 = 2800.00 and v_alloc2 = 1),
    format('amount=%s paid=%s allocs=%s over_alloc_blocked=%s i22=%s pay2_allocs=%s',
      v_amount, v_paid, v_alloc, v_blocked, v_paid22, v_alloc2));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Cross-BMR allocation rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr100 uuid; v_bmr101 uuid; v_i15 uuid; v_i_other uuid; v_pay uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr100 from bmr_accounts where bmr_number = '100';
  select id into v_bmr101 from bmr_accounts where bmr_number = '101';
  select id into v_i15 from installments where bmr_id = v_bmr100 and installment_no = 15;
  select id into v_i_other from installments where bmr_id = v_bmr101 and installment_no = 1;
  v_pay := public.record_payment(
    v_bmr100, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i15,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: cross-bmr source');
  begin
    perform public.edit_payment(
      v_pay, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i_other,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'edit-test: cross-bmr allocation');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(7, 'Cross-BMR allocation rejected', v_blocked, '');
end $$;

-- ---------------------------------------------------------------------------
-- 8. Edit with an ACTIVE refund rejected
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i16 uuid; v_pay uuid; v_alloc uuid; v_refund uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i16 from installments where bmr_id = v_bmr and installment_no = 16;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i16,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: refund source');
  select id into v_alloc from payment_allocations where payment_id = v_pay and status = 'ACTIVE';
  v_refund := public.refund_payment(
    v_bmr, v_pay, 2800.00, current_date, 'CASH', 'edit-test: active refund', v_admin, array[v_alloc], v_admin);
  begin
    perform public.edit_payment(
      v_pay, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i16,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'edit-test: edit-with-refund attempt');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(8, 'Edit blocked while ACTIVE refunds exist',
    (v_blocked and v_refund is not null), format('refund=%s', v_refund));
end $$;

-- ---------------------------------------------------------------------------
-- 9. Audit preserves the ORIGINAL values and records the NEW values
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i17 uuid; v_i18 uuid; v_pay uuid;
  v_old_amt numeric; v_old_receipt text; v_new_amt numeric; v_audits int;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i17 from installments where bmr_id = v_bmr and installment_no = 17;
  select id into v_i18 from installments where bmr_id = v_bmr and installment_no = 18;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i17,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_receipt_number => 'R-900', p_notes => 'edit-test: audit source');
  perform public.edit_payment(
    v_pay, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i17,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i18,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: audit edit');
  select count(*) into v_audits from audit_logs
    where action = 'PAYMENT_EDIT' and entity_type = 'payments' and entity_id = v_pay;
  select (old_values->>'amount')::numeric, old_values->>'receipt_number' into v_old_amt, v_old_receipt
    from audit_logs
    where action = 'PAYMENT_EDIT' and entity_type = 'payments' and entity_id = v_pay and new_values is null;
  select (new_values->>'amount')::numeric into v_new_amt
    from audit_logs
    where action = 'PAYMENT_EDIT' and entity_type = 'payments' and entity_id = v_pay and old_values is null;
  perform t_assert(9, 'Audit keeps original values and records the new values',
    (v_audits = 2 and v_old_amt = 2800.00 and v_old_receipt = 'R-900' and v_new_amt = 5600.00),
    format('audits=%s old=%s/%s new=%s', v_audits, v_old_amt, v_old_receipt, v_new_amt));
end $$;

-- ---------------------------------------------------------------------------
-- 10. Ledger remains correct after an edit (matches ACTIVE allocations)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i19 uuid; v_i20 uuid; v_pay uuid;
  v_ledger_before numeric; v_ledger_after numeric; v_alloc_total numeric;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i19 from installments where bmr_id = v_bmr and installment_no = 19;
  select id into v_i20 from installments where bmr_id = v_bmr and installment_no = 20;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i19,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: ledger source');
  select total_paid into v_ledger_before from public.v_bmr_ledger where bmr_id = v_bmr;
  perform public.edit_payment(
    v_pay, 5600.00, current_date, 'CASH',
    jsonb_build_array(
      jsonb_build_object('type','INSTALLMENT','target_id',v_i19,'amount',2800.00,'bmr_property_id',null),
      jsonb_build_object('type','INSTALLMENT','target_id',v_i20,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_new_notes => 'edit-test: ledger edit');
  select total_paid into v_ledger_after from public.v_bmr_ledger where bmr_id = v_bmr;
  select coalesce(sum(amount), 0) into v_alloc_total
    from payment_allocations where bmr_id = v_bmr and status = 'ACTIVE';
  perform t_assert(10, 'Ledger stays correct after the edit',
    (v_ledger_after = v_ledger_before + 2800.00 and v_ledger_after = v_alloc_total),
    format('before=%s after=%s allocs=%s', v_ledger_before, v_ledger_after, v_alloc_total));
end $$;

-- ---------------------------------------------------------------------------
-- 11. Failed edit leaves no partial rows (full rollback)
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid; v_i21 uuid; v_pay uuid;
  v_pay_before int; v_alloc_before int; v_audit_before int;
  v_pay_after int; v_alloc_after int; v_audit_after int;
  v_amount numeric; v_paid numeric;
  v_blocked boolean := false;
begin
  select id into v_bmr from bmr_accounts where bmr_number = '100';
  select id into v_i21 from installments where bmr_id = v_bmr and installment_no = 21;
  v_pay := public.record_payment(
    v_bmr, 2800.00, current_date, 'CASH',
    jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i21,'amount',2800.00,'bmr_property_id',null)),
    v_admin, p_notes => 'edit-test: rollback source');
  select count(*) into v_pay_before from payments where bmr_id = v_bmr;
  select count(*) into v_alloc_before from payment_allocations where bmr_id = v_bmr;
  select count(*) into v_audit_before from audit_logs;
  begin
    -- the second plan entry re-funds i21 after the first succeeded -> raises
    perform public.edit_payment(
      v_pay, 5600.00, current_date, 'CASH',
      jsonb_build_array(
        jsonb_build_object('type','INSTALLMENT','target_id',v_i21,'amount',2800.00,'bmr_property_id',null),
        jsonb_build_object('type','INSTALLMENT','target_id',v_i21,'amount',2800.00,'bmr_property_id',null)),
      v_admin, p_new_notes => 'edit-test: rollback failure');
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  select count(*) into v_pay_after from payments where bmr_id = v_bmr;
  select count(*) into v_alloc_after from payment_allocations where bmr_id = v_bmr;
  select count(*) into v_audit_after from audit_logs;
  select amount into v_amount from payments where id = v_pay;
  select paid_amount into v_paid from installments where id = v_i21;
  perform t_assert(11, 'Failed edit rolls back fully (no partial rows)',
    (v_blocked and v_pay_after = v_pay_before and v_alloc_after = v_alloc_before
     and v_audit_after = v_audit_before and v_amount = 2800.00 and v_paid = 2800.00),
    format('blocked=%s payments %s->%s allocations %s->%s audits %s->%s amount=%s paid=%s',
      v_blocked, v_pay_before, v_pay_after, v_alloc_before, v_alloc_after,
      v_audit_before, v_audit_after, v_amount, v_paid));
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
    raise exception 'PAYMENT EDIT TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PAYMENT EDIT TESTS PASSED', v_total;
end $$;

rollback;