-- personal_erp_isolation_test.sql — TRUE RLS isolation coverage for the
-- per-user ERP model (migrations 00020-00030).
--
-- Proves, by executing SQL under the `authenticated` role (exactly what
-- PostgREST does) with the auth.uid() shim:
--   * User A can create and read their own workspace rows (positive control).
--   * User B — an active ADMIN of their OWN ERP — sees ZERO rows of User A:
--       - root tables scoped by owner_id (projects, customers, properties,
--         bmr_accounts), policies 00022_*_select_own;
--       - derived tables scoped through the parent BMR (bmr_properties),
--         policy bmr_properties_select_own;
--       - audit_logs / deleted_records (audit_logs_select_own,
--         deleted_records_select_own). Under 00075 the audit category is
--         ownership-scoped: signup provisioning writes a COMPANY_BOOTSTRAP
--         audit row for B's own workspace, so the only audit row B can see is
--         that one provisioning row (owner_id = auth.uid()); every A-owned
--         audit row stays invisible.
--   * User B cannot UPDATE any row of User A: the RLS USING clause filters
--     the statement to 0 affected rows.
--   * User B cannot invoke the SECURITY DEFINER financial functions against
--     User A's BMR: cancel_bmr is rejected by the owns_bmr() boundary bound
--     to auth.uid() ('not owned by the authenticated user').
--   * User B CAN create and read their own rows (positive control: the
--     policies admit own rows while hiding them from everyone else).
--
-- Executes as the instance superuser in ONE transaction that ROLLS BACK.
-- `set role` emulates the PostgREST role; the harness shim auth.uid() reads
-- the request.jwt.claim.sub GUC exactly like Supabase. Scenario functions are
-- created by the superuser BEFORE the role switch (permanent objects, so no
-- pg_temp permissions are needed under the downgraded role); results are
-- recorded through the SECURITY DEFINER t_assert shim. This is the same
-- harness used by security_rls_test.sql / notification_test.sql /
-- profile_self_escalation_test.sql.
--
--   psql -v ON_ERROR_STOP=1 -f personal_erp_isolation_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

-- Two synthetic users. The 00026 trigger (on_auth_user_created, SECURITY
-- DEFINER) auto-creates an active ADMIN profile for each of them.
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'usera@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'userb@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

-- SECURITY DEFINER: called from inside the downgraded-role scenario functions;
-- it writes to the superuser-owned temp table as postgres, so no pg_temp
-- CREATE is needed under authenticated.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to anon, authenticated;

-- SECURITY INVOKER on purpose: executes p_sql as the CURRENT (downgraded)
-- role so RLS applies. Returns -1 when the query is blocked entirely.
create or replace function public.iso_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- Definer helpers resolve A's BMR/project ids regardless of the invoking
-- role's RLS visibility, so the cross-user probes always target a REAL row
-- and the rejection comes from RLS / the owns_* boundary (not from an
-- invisible-row no-op). Mirrors rls_admin_bmr_id() in security_rls_test.sql.
create or replace function public.iso_user_a_bmr_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.bmr_accounts where owner_id = '11111111-1111-1111-1111-111111111111' order by id limit 1
$$;

create or replace function public.iso_user_a_project_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.projects where owner_id = '11111111-1111-1111-1111-111111111111' order by id limit 1
$$;

-- ---------------------------------------------------------------------------
-- Scenario A - create: User A builds their workspace through the REAL app
-- paths: RLS-bound direct inserts (WITH CHECK owner_id = auth.uid()) plus the
-- SECURITY DEFINER functions create_bmr / link_plot_to_bmr with auth.uid()
-- bound to A.
-- ---------------------------------------------------------------------------
create or replace function public.iso_scenario_a_create() returns void
language plpgsql as $$
declare
  v_project uuid := gen_random_uuid();
  v_customer uuid := gen_random_uuid();
  v_property uuid := gen_random_uuid();
  v_bmr uuid;
begin
  insert into public.projects (id, name, location, status, owner_id)
  values (v_project, 'User A project', 'Test', 'ACTIVE', auth.uid());

  insert into public.customers (id, full_name, phone, status, owner_id)
  values (v_customer, 'User A customer', '0170000000', 'ACTIVE', auth.uid());

  insert into public.properties (id, project_id, plot_number, price, status, owner_id)
  values (v_property, v_project, 'A-1', 100000, 'AVAILABLE', auth.uid());

  v_bmr := public.create_bmr(v_customer, v_project, 1000, auth.uid());
  perform public.link_plot_to_bmr(v_bmr, v_property, current_date, 10000, auth.uid());

  -- the BMR and its BMR-property link must be owned by (and visible to) A
  if not exists (select 1 from public.bmr_accounts where id = v_bmr and owner_id = auth.uid())
     or not exists (select 1 from public.bmr_properties where bmr_id = v_bmr) then
    raise exception 'User A could not create/see their own BMR';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario B - attack + positive control: as User B (authenticated),
--   1. read matrix: every User A table returns 0 rows;
--   2. UPDATE on A's project affects 0 rows (RLS USING filter);
--   3. cancel_bmr on A's BMR is rejected by the owns_bmr boundary;
--   4. B CAN create and read their own project (own workspace works).
-- ---------------------------------------------------------------------------
create or replace function public.iso_scenario_b_attempt() returns void
language plpgsql as $$
declare
  v_a_bmr uuid;
  v_a_proj uuid;
  v_upd int;
begin
  v_a_bmr  := public.iso_user_a_bmr_id();
  v_a_proj := public.iso_user_a_project_id();
  if v_a_bmr is null or v_a_proj is null then
    raise exception 'setup: could not resolve User A rows (test defect)';
  end if;

  -- 1. read matrix: RLS must hide every User A row from User B. The audit
  --    category is ownership-scoped (00075 writes a COMPANY_BOOTSTRAP row for
  --    B's OWN signup, which B legitimately sees): B must see ZERO audit rows
  --    owned by anybody else — A's rows included — and the only audit row
  --    visible to B at all must be that one provisioning row.
  perform public.t_assert(1, 'B sees 0 rows of A''s data across all tables (audit matrix ownership-scoped)',
    (public.iso_count('select count(*) from public.projects') = 0)
    and (public.iso_count('select count(*) from public.customers') = 0)
    and (public.iso_count('select count(*) from public.bmr_accounts') = 0)
    and (public.iso_count('select count(*) from public.properties') = 0)
    and (public.iso_count('select count(*) from public.bmr_properties') = 0)
    -- zero A-owned (or otherwise foreign-owned) audit rows are visible
    and (public.iso_count('select count(*) from public.audit_logs where owner_id is distinct from auth.uid()') = 0)
    and (public.iso_count('select count(*) from public.audit_logs where owner_id = ''11111111-1111-1111-1111-111111111111''::uuid') = 0)
    -- the ONLY audit row visible to B is B's own signup provisioning row
    and (public.iso_count('select count(*) from public.audit_logs') =
         public.iso_count('select count(*) from public.audit_logs where owner_id = auth.uid() and action = ''COMPANY_BOOTSTRAP'''))
    and (public.iso_count('select count(*) from public.audit_logs where owner_id = auth.uid() and action = ''COMPANY_BOOTSTRAP''') = 1)
    and (public.iso_count('select count(*) from public.deleted_records') = 0),
    format('projects=%s customers=%s bmrs=%s properties=%s bmr_properties=%s audit_foreign=%s audit_a_owned=%s audit_own_bootstrap=%s deleted=%s',
      public.iso_count('select count(*) from public.projects'),
      public.iso_count('select count(*) from public.customers'),
      public.iso_count('select count(*) from public.bmr_accounts'),
      public.iso_count('select count(*) from public.properties'),
      public.iso_count('select count(*) from public.bmr_properties'),
      public.iso_count('select count(*) from public.audit_logs where owner_id is distinct from auth.uid()'),
      public.iso_count('select count(*) from public.audit_logs where owner_id = ''11111111-1111-1111-1111-111111111111''::uuid'),
      public.iso_count('select count(*) from public.audit_logs where owner_id = auth.uid() and action = ''COMPANY_BOOTSTRAP'''),
      public.iso_count('select count(*) from public.deleted_records')));

  -- 2. direct UPDATE against A's project: RLS filters it to 0 rows.
  begin
    update public.projects set name = 'hacked' where id = v_a_proj;
    get diagnostics v_upd = row_count;
    perform public.t_assert(2, 'B cannot update A''s project (RLS: 0 rows)',
      (v_upd = 0), format('rows_updated=%s', v_upd));
  exception when others then
    perform public.t_assert(2, 'B cannot update A''s project (RLS: 0 rows)', false, sqlerrm);
  end;

  -- 3. SECURITY DEFINER function boundary: cancel_bmr refuses A's BMR.
  begin
    perform public.cancel_bmr(v_a_bmr, 'cross-user cancel attempt', auth.uid());
    perform public.t_assert(3, 'B cannot cancel A''s BMR (owns_bmr boundary)', false, 'call succeeded');
  exception when others then
    perform public.t_assert(3, 'B cannot cancel A''s BMR (owns_bmr boundary)',
      (sqlerrm like '%not owned by the authenticated user%'), sqlerrm);
  end;

  -- 4. positive control: B's own workspace works (create + read back).
  begin
    insert into public.projects (id, name, location, status, owner_id)
    values (gen_random_uuid(), 'User B own project', 'Test', 'ACTIVE', auth.uid());
    perform public.t_assert(4, 'B can create and read their own project',
      (public.iso_count('select count(*) from public.projects') = 1), '');
  exception when others then
    perform public.t_assert(4, 'B can create and read their own project', false, sqlerrm);
  end;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario A - read-back: A still reads their own workspace after B's probes.
-- ---------------------------------------------------------------------------
create or replace function public.iso_scenario_a_readback() returns void
language plpgsql as $$
declare v_bmr int; v_inst int; v_audit int;
begin
  v_bmr   := public.iso_count('select count(*) from public.bmr_accounts');
  v_inst  := public.iso_count('select count(*) from public.installments');
  v_audit := public.iso_count('select count(*) from public.audit_logs where action = ''CREATE'' and entity_type = ''bmr_accounts''');
  perform public.t_assert(5, 'A still reads own BMR, installments and audit',
    (v_bmr >= 1 and v_inst >= 1 and v_audit >= 1),
    format('bmrs=%s installments=%s audit_create=%s', v_bmr, v_inst, v_audit));
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under the identities
-- ---------------------------------------------------------------------------

-- 1) User A creates their workspace
reset role;
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.iso_scenario_a_create();
reset role;

-- 2) User B attempts to breach; then creates their own row
select set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.iso_scenario_b_attempt();
reset role;

-- 3) User A read-back
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.iso_scenario_a_readback();
reset role;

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
    raise exception 'PERSONAL ERP ISOLATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PERSONAL ERP ISOLATION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
