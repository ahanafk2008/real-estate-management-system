-- security_rls_test.sql — real RLS / role authorization tests (Stage 3.5
-- audit #14).
--
-- Exercises four identities against the seeded database:
--   * anon               : no session, no profile        -> sees nothing, cannot run functions
--   * authenticated      : session but NO profile row    -> sees nothing, cannot run functions
--   * authenticated staff: profile role=STAFF, is_active -> reads operational data, cannot write/execute functions
--   * authenticated admin: profile role=ADMIN, is_active -> reads, writes, executes financial functions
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
      (select id from public.bmr_accounts where bmr_number = 100),
      2800.00, current_date, 'CASH',
      jsonb_build_array(),
      '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(2, 'anon cannot execute financial functions', false, 'call succeeded');
  exception when others then
    perform public.t_assert(2, 'anon cannot execute financial functions', true, sqlerrm);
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
      (select id from public.bmr_accounts where bmr_number = 100),
      2800.00, current_date, 'CASH',
      jsonb_build_array(),
      '11111111-1111-1111-1111-111111111111');
    perform public.t_assert(3, 'authenticated without profile cannot run functions', false, 'call succeeded');
  exception when others then
    perform public.t_assert(3, 'authenticated without profile cannot run functions', true, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 3: authenticated STAFF — reads operational data, cannot write,
-- cannot execute financial functions.
-- ---------------------------------------------------------------------------
create or replace function public.rls_scenario_staff() returns void
language plpgsql as $$
declare v_pay int; v_cust int; v_audit int; v_lr int;
begin
  v_pay   := public.try_count_sensitive('select count(*) from public.payments');
  v_cust  := public.try_count_sensitive('select count(*) from public.customers');
  v_audit := public.try_count_sensitive('select count(*) from public.audit_logs');
  v_lr    := public.try_count_sensitive('select count(*) from public.land_registrations');
  perform public.t_assert(4, 'staff reads operational data, not audit_logs',
    (v_pay > 0 and v_cust > 0 and v_audit in (0, -1) and v_lr = 0),
    format('payments=%s customers=%s audit=%s land_registrations=%s', v_pay, v_cust, v_audit, v_lr));

  begin
    insert into public.customers (full_name, phone) values ('Unauthorized Staff Write', '000');
    perform public.t_assert(4, 'staff cannot write directly (admin-only policy)', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(4, 'staff cannot write directly (admin-only policy)', true, sqlerrm);
  end;

  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('STAFF-UNATH', current_date,
      (select id from public.bmr_accounts where bmr_number = 100),
      'Staff Buyer', 'Staff Seller', 5, 'katha',
      '00000000-0000-0000-0000-000000000002');
    perform public.t_assert(4, 'staff cannot write land_registrations (admin-only policy)', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(4, 'staff cannot write land_registrations (admin-only policy)', true, sqlerrm);
  end;

  begin
    perform public.record_payment(
      (select id from public.bmr_accounts where bmr_number = 100),
      2800.00, current_date, 'CASH',
      jsonb_build_array(),
      '00000000-0000-0000-0000-000000000002');
    perform public.t_assert(4, 'staff cannot execute financial functions (needs ADMIN)', false, 'call succeeded');
  exception when others then
    perform public.t_assert(4, 'staff cannot execute financial functions (needs ADMIN)', true, sqlerrm);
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

  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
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

  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('ADMIN-LR', current_date, v_bmr, 'Admin Buyer', 'Admin Seller', 5, 'katha',
      '00000000-0000-0000-0000-000000000001');
    perform public.t_assert(5, 'admin can write land_registrations',
      (select count(*) from public.land_registrations where deed_number = 'ADMIN-LR') = 1, '');
  exception when others then
    perform public.t_assert(5, 'admin can write land_registrations', false, sqlerrm);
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
        'land_registrations','notifications')
      and c.relrowsecurity;
  perform public.t_assert(6, 'RLS enabled on all sensitive tables', (v_n = 17), format('tables_with_rls=%s', v_n));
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
