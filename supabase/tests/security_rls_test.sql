-- security_rls_test.sql — real RLS / role authorization tests (Stage 3.5
-- audit #14; scenario 3 re-specified for the shared company model, Batch 4S).
--
-- Exercises four identities against the seeded database:
--   * anon               : no session, no profile        -> sees nothing, cannot run functions
--   * authenticated      : session but NO profile row    -> sees nothing, cannot run functions
--   * authenticated staff: profile role=STAFF, is_active -> sees the SHARED COMPANY business
--                                          data (Batch 4S read foundation, 00068) and the company's
--                                          audit ACTIVITY (Batch 4U company scope); can create OWN
--                                          operational rows; can never modify another member's rows; can
--                                          never execute financial functions
--   * authenticated admin: profile role=ADMIN, is_active -> reads the shared company data + company
--                                          audit activity, writes own rows, executes financial
--                                          functions (auth.uid() bound)
--
-- NOTE (Batch 4S): the per-user pivot (00020-00030) has been converted to a
-- shared company system (00066-00068). The seeded dev admin and dev staff are
-- members of the same bootstrap company, so business rows are company-shared;
-- audit_logs is company-scoped as of Batch 4U: same-company STAFF sees its
-- company's activity (00071); a user with no company (new signup) is still
-- fail-closed: zero company data AND zero audit activity.
--
-- Runs as the instance superuser in a single transaction that ROLLS BACK.
-- `set role` emulates the PostgREST role; the harness shim `auth.uid()` reads
-- the `request.jwt.claim.sub` GUC exactly like Supabase. Every scenario runs in
-- a PERMANENT invoker-security function (created by the superuser before the
-- role switch) so no pg_temp CREATE is needed under the downgraded role.
--
-- Run AFTER seed.sql (and after the other suites) against a throwaway DB:
--   psql -v ON_ERROR_STOP=1 -f security_rls_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

-- SECURITY DEFINER: called from inside the downgraded-role scenario functions;
-- it writes to the superuser-owned temp table as postgres, so no pg_temp
-- privileges are needed by anon/authenticated.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase's default table grants (RLS is what actually filters). On a
-- real Supabase project these grants exist; without them the downgraded roles
-- would hit "permission denied for table" instead of being filtered by RLS.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Counts rows of a query as the CURRENT (invoked) role; returns -1 when the
-- query is blocked (RLS empty or permission error). SECURITY INVOKER on
-- purpose: the inner SQL must run under the downgraded role.
create or replace function public.try_count_sensitive(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- Definer helpers so staff-scenario probes can target REAL admin-owned rows
-- (the staff session cannot see them under RLS, which is the point).
create or replace function public.rls_admin_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.customers
   where owner_id = '00000000-0000-0000-0000-000000000001'
   order by id limit 1
$$;

create or replace function public.rls_admin_bmr_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.bmr_accounts
   where owner_id = '00000000-0000-0000-0000-000000000001'
   order by id limit 1
$$;

-- ---------------------------------------------------------------------------
-- Scenario 1: anon (no JWT) — reads must be empty and functions forbidden.
-- ---------------------------------------------------------------------------
create or replace function public.rls_scenario_anon() returns void
language plpgsql as $$
declare v_pay int; v_bmr int; v_audit int;
begin
  v_pay   := public.try_count_sensitive('select count(*) from public.payments');
  v_bmr   := public.try_count_sensitive('select count(*) from public.bmr_accounts');
  v_audit := public.try_count_sensitive('select count(*) from public.audit_logs');
  perform public.t_assert(1, 'anon cannot read payments/bmrs/audit',
    (v_pay in (0, -1) and v_bmr in (0, -1) and v_audit in (0, -1)),
    format('payments=%s bmrs=%s audit=%s', v_pay, v_bmr, v_audit));

  begin
    perform public.record_payment(
      (select id from public.bmr_accounts where bmr_number = '100'),
      2800.00, current_date, 'CASH',
      jsonb_build_array(),
      '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(2, 'anon cannot execute financial functions', false, 'call succeeded');
  exception when others then
    perform public.t_assert(2, 'anon cannot execute financial functions', true, sqlerrm);
  end;

  begin
    perform public.create_land_registration(
      'ANON-LR', current_date, public.rls_admin_bmr_id(), 'A', 'S', 5, 'katha', null, '[]'::jsonb, null);
    perform public.t_assert(2, 'anon cannot create land registrations', false, 'call succeeded');
  exception when others then
    perform public.t_assert(2, 'anon cannot create land registrations', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 2: authenticated session WITHOUT a profile row.
-- ---------------------------------------------------------------------------
create or replace function public.rls_scenario_no_profile() returns void
language plpgsql as $$
declare v_pay int; v_bmr int;
begin
  v_pay := public.try_count_sensitive('select count(*) from public.payments');
  v_bmr := public.try_count_sensitive('select count(*) from public.bmr_accounts');
  perform public.t_assert(3, 'authenticated without profile reads nothing',
    (v_pay in (0, -1) and v_bmr in (0, -1)),
    format('payments=%s bmrs=%s', v_pay, v_bmr));

  begin
    perform public.record_payment(
      (select id from public.bmr_accounts where bmr_number = '100'),
      2800.00, current_date, 'CASH',
      jsonb_build_array(),
      '11111111-1111-1111-1111-111111111111');
    perform public.t_assert(3, 'authenticated without profile cannot run functions', false, 'call succeeded');
  exception when others then
    perform public.t_assert(3, 'authenticated without profile cannot run functions', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 3: authenticated STAFF — shared company model (00066-00068):
-- sees the shared company business data (read foundation) AND its company's
-- audit ACTIVITY (Batch 4U company scope, 00071); can create own operational
-- rows; can edit same-company (shared) rows under the 4T company model while
-- DELETE stays ADMIN-only; CAN call the
-- normal-operation financial RPCs on same-company records (00070's
-- require_company_member gate) and is still refused by the require_admin wall
-- on DESTRUCTIVE financial RPCs (cancel_bmr).
-- ---------------------------------------------------------------------------
create or replace function public.rls_scenario_staff() returns void
language plpgsql as $$
declare v_pay int; v_cust int; v_audit int; v_lr int; v_lrp int;
        v_admin_cust uuid; v_bmr uuid; v_upd int; v_err text;
begin
  -- Shared company visibility (Batch 4S, 00068): staff is a member of the
  -- same company as the seeded ADMIN, so company business rows are readable.
  -- Batch 4U (00071): audit_logs is company-scoped, so the staff session also
  -- sees its OWN company's activity — but never another company's (the
  -- isolation suites prove that direction).
  v_pay   := public.try_count_sensitive('select count(*) from public.payments');
  v_cust  := public.try_count_sensitive('select count(*) from public.customers');
  v_audit := public.try_count_sensitive('select count(*) from public.audit_logs');
  v_lr    := public.try_count_sensitive('select count(*) from public.land_registrations');
  v_lrp   := public.try_count_sensitive('select count(*) from public.land_registration_plots');
  perform public.t_assert(4, 'staff sees shared company business data and its company''s audit activity (4U)',
    (v_pay > 0 and v_cust > 0 and v_audit > 0 and v_lr >= 0 and v_lrp >= 0),
    format('payments=%s customers=%s audit=%s land_registrations=%s land_registration_plots=%s',
      v_pay, v_cust, v_audit, v_lr, v_lrp));

  -- STAFF still cannot DELETE company rows it does not own (destructive
  -- direct path stays owner-scoped until Batch 4T).
  begin
    delete from public.customers where id = public.rls_admin_customer_id();
    get diagnostics v_upd = row_count;
    perform public.t_assert(4, 'staff cannot delete another member''s customer', (v_upd = 0),
      format('rows_deleted=%s', v_upd));
  exception when others then
    perform public.t_assert(4, 'staff cannot delete another member''s customer', false, sqlerrm);
  end;

  -- Per-user model: staff creates their OWN operational row (owner_id
  -- defaults to auth.uid()) and reads it back immediately.
  begin
    insert into public.customers (full_name, phone) values ('Staff Own Customer', '000');
    perform public.t_assert(4, 'staff can create and read OWN operational data',
      (select count(*) from public.customers where full_name = 'Staff Own Customer') = 1, '');
  exception when others then
    perform public.t_assert(4, 'staff can create and read OWN operational data', false, sqlerrm);
  end;

  -- Batch 4T company model: same-company rows are SHARED operational data.
  -- STAFF may edit company records (the owner_id/company_id immutability
  -- triggers still protect their security columns); cross-company rows stay
  -- invisible (proven by the company isolation suites), and DELETE is
  -- ADMIN-only (asserted above).
  v_admin_cust := public.rls_admin_customer_id();
  begin
    update public.customers set phone = '999' where id = v_admin_cust;
    get diagnostics v_upd = row_count;
    perform public.t_assert(4, 'staff can update a same-company customer (4T shared operations)', (v_upd = 1),
      format('rows_updated=%s', v_upd));
  exception when others then
    perform public.t_assert(4, 'staff can update a same-company customer (4T shared operations)', false, sqlerrm);
  end;

  -- Direct payments write stays impossible (00044 privilege + 00048 policy).
  begin
    insert into public.payments (bmr_id, amount, payment_date, method)
    values (public.rls_admin_bmr_id(), 100.00, current_date, 'CASH');
    perform public.t_assert(4, 'staff cannot directly INSERT payments', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(4, 'staff cannot directly INSERT payments', true, sqlerrm);
  end;

  -- Batch 4T contract: record_payment is a NORMAL financial operation, so the
  -- STAFF session is NO LONGER blocked by a role wall. The call below passes
  -- an EMPTY allocation plan, so it must fail on BUSINESS validation — and the
  -- assertion pins the failure REASON: if the require_admin wall ever came
  -- back, the message would carry 'does not have ADMIN role' and this test
  -- fails. Fail-closed is also asserted (no payment row was written).
  v_bmr := public.rls_admin_bmr_id();
  begin
    perform public.record_payment(
      v_bmr, 1234.56, current_date, 'CASH',
      jsonb_build_array(),
      '00000000-0000-0000-0000-000000000002');
    perform public.t_assert(4, 'staff reaches record_payment business validation (4T: no role wall)', false,
      'call succeeded with an empty allocation plan');
  exception when others then
    v_err := sqlerrm;
    perform public.t_assert(4, 'staff reaches record_payment business validation (4T: no role wall)',
      (v_err like 'record_payment: a non-empty allocation plan is required'),
      v_err);
  end;
  perform public.t_assert(4, 'the refused planless call wrote nothing (fail-closed)',
    (public.try_count_sensitive('select count(*) from public.payments where amount = 1234.56') = 0),
    'payments_with_amount=1234.56');

  -- Destructive financial RPC stays ADMIN-only (require_admin wall intact).
  -- Real BMR id via the definer helper, so the rejection is the ROLE wall and
  -- not an invisible-row artifact.
  begin
    perform public.cancel_bmr(v_bmr, '4T security test', '00000000-0000-0000-0000-000000000002');
    perform public.t_assert(4, 'staff cannot cancel a BMR (destructive RPC stays ADMIN-only)', false,
      'call succeeded');
  exception when others then
    v_err := sqlerrm;
    perform public.t_assert(4, 'staff cannot cancel a BMR (destructive RPC stays ADMIN-only)',
      (v_err like '%does not have ADMIN role%'), v_err);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 4: authenticated ADMIN — reads everything, writes directly, and
-- executes financial functions with the actor bound to auth.uid().
-- ---------------------------------------------------------------------------
create or replace function public.rls_scenario_admin() returns void
language plpgsql as $$
declare v_pay int; v_cust int; v_audit int; v_new_id uuid; v_pay2 uuid;
        v_bmr uuid; v_i25 uuid;
        v_project uuid; v_customer uuid; v_prop uuid; v_paid_bmr uuid; v_rem numeric;
begin
  v_pay   := public.try_count_sensitive('select count(*) from public.payments');
  v_cust  := public.try_count_sensitive('select count(*) from public.customers');
  v_audit := public.try_count_sensitive('select count(*) from public.audit_logs');
  perform public.t_assert(5, 'admin reads operational data AND audit_logs',
    (v_pay > 0 and v_cust > 0 and v_audit > 0),
    format('payments=%s customers=%s audit=%s', v_pay, v_cust, v_audit));

  begin
    insert into public.customers (full_name, phone) values ('RLS Admin Direct Insert', '01722222222')
    returning id into v_new_id;
    perform public.t_assert(5, 'admin can write directly', (v_new_id is not null), '');
  exception when others then
    perform public.t_assert(5, 'admin can write directly', false, sqlerrm);
  end;

  select id into v_bmr from public.bmr_accounts where bmr_number = '100';
  select id into v_i25 from public.installments where bmr_id = v_bmr and installment_no = 25;
  begin
    v_pay2 := public.record_payment(
      v_bmr, 2800.00, current_date, 'CASH',
      jsonb_build_array(jsonb_build_object('type','INSTALLMENT','target_id',v_i25,'amount',2800.00,'bmr_property_id',null)),
      '00000000-0000-0000-0000-000000000001',
      p_notes => 'rls test: admin payment');
    perform public.t_assert(5, 'admin executes record_payment (auth.uid() bound)',
      (v_pay2 is not null), '');
  exception when others then
    perform public.t_assert(5, 'admin executes record_payment (auth.uid() bound)', false, sqlerrm);
  end;

  -- 00055: the payment guard also applies to the admin. BMR 100 is partially
  -- paid, so a direct registration INSERT must be rejected.
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('ADMIN-LR-BLOCKED', current_date, v_bmr, 'Admin Buyer', 'Admin Seller', 5, 'katha',
      '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(5, 'unpaid BMR cannot be registered', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(5, 'unpaid BMR cannot be registered', true, sqlerrm);
  end;

  -- Fully settle a fresh BMR, then the direct write succeeds.
  select id into v_project from public.projects limit 1;
  select id into v_customer from public.customers limit 1;
  v_paid_bmr := public.create_bmr(v_customer, v_project, 2000.00,
    '00000000-0000-0000-0000-000000000001');
  insert into public.properties (plot_number, project_id, size, size_unit, price, status)
  values ('RLS-LR-PLOT', v_project, 5.00, 'katha', 100000, 'AVAILABLE')
  returning id into v_prop;
  perform public.link_plot_to_bmr(v_paid_bmr, v_prop, current_date, 50000.00,
    '00000000-0000-0000-0000-000000000001');
  select remaining into v_rem from public.v_bmr_ledger where bmr_id = v_paid_bmr;
  perform public.early_settlement(v_paid_bmr, v_rem, current_date, 'CASH',
    '00000000-0000-0000-0000-000000000001', 'rls test: settle before registration');
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('ADMIN-LR', current_date, v_paid_bmr, 'Admin Buyer', 'Admin Seller', 5, 'katha',
      '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(5, 'admin can write land_registrations (fully paid BMR)',
      (select count(*) from public.land_registrations where deed_number = 'ADMIN-LR') = 1, '');
  exception when others then
    perform public.t_assert(5, 'admin can write land_registrations (fully paid BMR)', false, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under the four identities
-- ---------------------------------------------------------------------------

-- 1) anon
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claim.role', '', false);
set role anon;
select public.rls_scenario_anon();

-- 2) authenticated, no profile
reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.rls_scenario_no_profile();

-- 3) authenticated staff
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.rls_scenario_staff();

-- 4) authenticated admin
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.rls_scenario_admin();

reset role;

-- ---------------------------------------------------------------------------
-- 6. RLS is enabled on every sensitive table (defense in depth)
-- ---------------------------------------------------------------------------
do $$
declare v_n int;
begin
  select count(*) into v_n
    from pg_tables t
    join pg_class c on c.oid = format('%I.%I', t.schemaname, t.tablename)::regclass
   where t.schemaname = 'public'
and t.tablename in (
         'profiles','customers','projects','properties','bmr_accounts','bmr_properties',
         'installments','development_charges','payments','payment_allocations',
         'refunds','refund_allocations','ownership_history','audit_logs','deleted_records',
         'land_registrations','land_registration_plots','notifications','settlement_cancellation_marker')
       and c.relrowsecurity;
   perform public.t_assert(6, 'RLS enabled on all sensitive tables', (v_n = 19), format('tables_with_rls=%s', v_n));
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
    raise exception 'SECURITY RLS TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % SECURITY RLS TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
