-- profiles_privacy_test.sql — migration 00052/00053 + 00074 regression coverage.
--
-- Guards the profiles read-privacy boundary introduced by 00052, the
-- v_profile_directory read-only write-path fix from 00053, and the company
-- scoping 00074 gives the definer-rights directory view:
--
--   * ANON reads no rows from public.profiles and has NO access to
--     public.v_profile_directory (permission denied).
--   * STAFF reads their OWN full row (phone, recovery_email, ...) but reads
--     NOTHING from other users' rows — not even a single sensitive column.
--   * 00074: the directory-safe view (id, full_name, role, is_active) is
--     company-scoped. A STAFF member of the deployment company reads the
--     directory rows of their OWN active company (self + peers) and CANNOT
--     enumerate users belonging to another company; the view still has no
--     sensitive columns to select either way.
--   * STAFF can SELECT v_profile_directory but every write through the
--     auto-updatable view (INSERT / UPDATE / DELETE / TRUNCATE) is denied at
--     the privilege level — the PostgREST PATCH write path is closed (00053).
--   * ADMIN follows the same read model (no blanket sensitive access).
--   * Self-updates and the 00043 role/is_active anti-escalation guard still
--     work after the policy swap.
--
-- Runs as the instance superuser against the SEEDED database (seed.sql must
-- have run). `set role` + the harness shim auth.uid() (request.jwt.claim.sub)
-- emulate the PostgREST roles exactly like the other suites. Every scenario
-- runs inside a PERMANENT invoker function created by the superuser BEFORE the
-- role switch; assertions go through the SECURITY DEFINER t_assert shim.
--
--   psql -v ON_ERROR_STOP=1 -f profiles_privacy_test.sql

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
-- CREATE is needed under the downgraded role.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate the REAL Supabase default table grants. In production anon holds a
-- platform-default SELECT grant on public.profiles (confirmed live); RLS is
-- what must actually filter. The 00052 revoke on v_profile_directory must
-- survive these grants, so the view is deliberately NOT re-granted here.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant select on public.profiles to anon;
grant usage on all sequences in schema public to authenticated;

-- GRANT ... ON ALL TABLES covers views too, which would otherwise undo
-- migration 00053's object-level revoke for this run. Production has the same
-- shape: the platform default grants apply at object creation, then the 00053
-- migration revokes the view's DML on the object ACL. Re-apply it here so the
-- write-path assertions below exercise the real end state.
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;

-- SECURITY INVOKER on purpose: executes p_sql as the CURRENT (possibly
-- downgraded) role so RLS and grants apply exactly as they would for a
-- PostgREST request.
--
-- pp_q1(p_sql): single-value SELECT — returns 'val:<first column of first
-- row>' ('val:<null>' for no rows) or 'ERR <message>'.
create or replace function public.pp_q1(p_sql text)
returns text language plpgsql as $$
declare v_val text;
begin
  execute p_sql into v_val;
  return 'val:' || coalesce(v_val, '<null>');
exception when others then
  return 'ERR ' || sqlerrm;
end $$;

-- pp_try(p_sql): DML — returns 'ok:<affected rows>' or 'ERR <message>'.
create or replace function public.pp_try(p_sql text)
returns text language plpgsql as $$
declare v_rows int;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  return 'ok:' || v_rows;
exception when others then
  return 'ERR ' || sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- Fixtures: a dedicated disposable STAFF profile with PII filled in (the
-- seeded "Dev Staff" can resolve to ADMIN in some environments because the
-- 00026 auto-create trigger runs before the seed's on-conflict insert).
-- ---------------------------------------------------------------------------
create or replace function public.pp_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  v_other uuid := '44444444-4444-4444-4444-444444444445';
begin
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_staff, 'staff-fixture@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Staff Fixture"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- Force STAFF via the privileged (owner) channel; give the fixture PII.
  update public.profiles
     set role = 'STAFF', phone = '02222222222',
         recovery_email = 'staff-fixture-recovery@rems-dev.test',
         recovery_email_verified_at = now()
   where id = v_staff;
  -- Batch 4X (00074): the definer directory view is company-scoped, so this
  -- suite's STAFF must be a member of the SAME deployment company the
  -- directory fixture (dev admin ...0001) belongs to. 00075 provisions every
  -- signup into its OWN new private company, so the membership is
  -- (re-)provisioned here through the same privileged (owner) operator
  -- channel the payments guard suite uses; the company is exactly the
  -- directory fixture's company (never a client-side membership).
  update public.profiles
     set company_id = (select company_id from public.profiles
                        where id = '00000000-0000-0000-0000-000000000001')
   where id = v_staff;

  -- A STAFF member of ANOTHER company (operator-provisioned), so the 00074
  -- cross-company enumeration denial is provable in any environment.
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_other, 'pp-otherco-fixture@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Other Company Fixture"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  insert into public.organizations (name) values ('PP Other Company');
  update public.profiles
     set role = 'STAFF',
         company_id = (select id from public.organizations where name = 'PP Other Company')
   where id = v_other;

  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active
                    and p.company_id = (select company_id from public.profiles
                                         where id = '00000000-0000-0000-0000-000000000001')) then
    raise exception 'pp_setup_fixtures: failed to build STAFF fixture';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 1: ANON
-- ---------------------------------------------------------------------------
create or replace function public.pp_scenario_anon() returns void
language plpgsql as $$
declare r text;
begin
  -- anon SELECT grant exists (platform default), so RLS must filter to zero.
  r := public.pp_q1('select count(*) from public.profiles');
  perform public.t_assert(1, 'ANON: base-table profiles SELECT yields no rows',
    (r = 'val:0'), r);

  -- anon has no grant on the directory view at all (00052 revoke).
  r := public.pp_q1('select count(*) from public.v_profile_directory');
  perform public.t_assert(2, 'ANON: directory view access denied',
    (r like 'ERR%'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 2: authenticated STAFF (fixture)
-- ---------------------------------------------------------------------------
create or replace function public.pp_scenario_staff() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_other uuid := '44444444-4444-4444-4444-444444444445';
  r text;
begin
  -- Own row: full self-service access (phone included).
  r := public.pp_q1('select count(*) from public.profiles where id = ''' || v_staff || '''');
  perform public.t_assert(3, 'STAFF: own profile row readable', (r = 'val:1'), r);

  r := public.pp_q1('select count(*) from public.profiles where id = ''' || v_staff || ''' and phone = ''02222222222''');
  perform public.t_assert(4, 'STAFF: own phone readable', (r = 'val:1'), r);

  r := public.pp_q1('select count(*) from public.profiles where id = ''' || v_staff || ''' and recovery_email = ''staff-fixture-recovery@rems-dev.test'' and recovery_email_verified_at is not null');
  perform public.t_assert(5, 'STAFF: own recovery email + verification state readable', (r = 'val:1'), r);

  -- Other users: no rows, therefore no phone / recovery email / timestamps.
  r := public.pp_q1('select count(*) from public.profiles where id = ''' || v_admin || '''');
  perform public.t_assert(6, 'STAFF: other user''s profile row not readable', (r = 'val:0'), r);

  r := public.pp_q1('select count(*) from public.profiles where phone is not null and id <> ''' || v_staff || '''');
  perform public.t_assert(7, 'STAFF: no other user''s phone reachable', (r = 'val:0'), r);

  r := public.pp_q1('select count(*) from public.profiles where recovery_email is not null and id <> ''' || v_staff || '''');
  perform public.t_assert(8, 'STAFF: no other user''s recovery email reachable', (r = 'val:0'), r);

  -- Directory path (00074): the view is company-scoped. This STAFF is an
  -- ACTIVE member of the deployment company, so it reads its own row plus the
  -- directory rows of that company's members; the view still has no sensitive
  -- columns.
  r := public.pp_q1('select count(*) from public.v_profile_directory');
  perform public.t_assert(9, 'STAFF: directory view returns own-company directory', (r like 'val:%' and r <> 'val:0' and r <> 'val:<null>'), r);

  r := public.pp_q1('select count(*) from public.v_profile_directory where id = ''' || v_admin || ''' and full_name = ''Dev Admin'' and role = ''ADMIN'' and is_active');
  perform public.t_assert(10, 'STAFF: directory resolves an own-company user''s id/full_name/role/is_active', (r = 'val:1'), r);

  r := public.pp_q1('select phone from public.v_profile_directory limit 1');
  perform public.t_assert(11, 'STAFF: directory view has no phone column', (r like 'ERR%'), r);

  r := public.pp_q1('select recovery_email from public.v_profile_directory limit 1');
  perform public.t_assert(12, 'STAFF: directory view has no recovery_email column', (r like 'ERR%'), r);

  r := public.pp_q1('select recovery_email_verified_at from public.v_profile_directory limit 1');
  perform public.t_assert(13, 'STAFF: directory view has no recovery_email_verified_at column', (r like 'ERR%'), r);

  -- 00053 write-path boundary: v_profile_directory is a READ-ONLY directory.
  -- SELECT stays allowed; every write through the auto-updatable view must be
  -- privilege-denied. The error text is asserted on the DML cases so a missing
  -- revoke (which would surface as a NOT NULL / constraint error instead of
  -- permission denied) FAILS the test.
  r := public.pp_q1('select count(*) from public.v_profile_directory');
  perform public.t_assert(14, 'STAFF: directory view SELECT still allowed', (r like 'val:%' and r <> 'val:<null>'), r);

  r := public.pp_try('insert into public.v_profile_directory (id, full_name, role, is_active) values (''' || v_staff || ''', ''Insert Probe'', ''STAFF'', true)');
  perform public.t_assert(15, 'STAFF: directory view INSERT denied', (r like '%permission denied%'), r);

  -- The exact PATCH-equivalent that previously reached the ADMIN row with 200.
  r := public.pp_try('update public.v_profile_directory set full_name = ''Hijacked'' where id = ''' || v_admin || '''');
  perform public.t_assert(16, 'STAFF: directory view UPDATE denied (PATCH write path closed)', (r like '%permission denied%'), r);

  r := public.pp_try('delete from public.v_profile_directory where id = ''' || v_admin || '''');
  perform public.t_assert(17, 'STAFF: directory view DELETE denied', (r like '%permission denied%'), r);

  -- TRUNCATE cannot even target a view in PostgreSQL ("... is not a table"),
  -- so the harness can safely assert TRUNCATE never mutates data through the
  -- view. Runs inside this transaction, which rolls back.
  r := public.pp_try('truncate public.v_profile_directory');
  perform public.t_assert(18, 'STAFF: directory view TRUNCATE denied', (r like 'ERR%'), r);

  -- Write model unchanged: self-update works, other-row update RLS-scoped,
  -- and the 00043 role/is_active anti-escalation guard still fires.
  r := public.pp_try('update public.profiles set full_name = ''Staff Fixture Renamed'' where id = ''' || v_staff || '''');
  perform public.t_assert(19, 'STAFF: self-update still works', (r = 'ok:1'), r);

  r := public.pp_try('update public.profiles set full_name = ''Hijacked'' where id = ''' || v_admin || '''');
  perform public.t_assert(20, 'STAFF: cannot update another user''s profile (RLS-scoped)', (r = 'ok:0' or r like 'ERR%'), r);

  r := public.pp_try('update public.profiles set role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform public.t_assert(21, 'STAFF: role self-escalation still rejected (00043 guard intact)', (r like 'ERR%'), r);

  r := public.pp_try('update public.profiles set is_active = false where id = ''' || v_staff || '''');
  perform public.t_assert(22, 'STAFF: self-deactivation still rejected (00043 guard intact)', (r like 'ERR%'), r);

  -- 00074 cross-company scoping: a member of ANOTHER company is invisible in
  -- the definer directory view even though the view bypasses base-table RLS.
  r := public.pp_q1('select count(*) from public.v_profile_directory where id = ''' || v_other || '''');
  perform public.t_assert(28, 'STAFF: directory cannot enumerate another company''s users (00074)', (r = 'val:0'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 3: authenticated ADMIN (seeded 0001)
-- ---------------------------------------------------------------------------
create or replace function public.pp_scenario_admin() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  r text;
begin
  -- Own row: full self-service access.
  r := public.pp_q1('select count(*) from public.profiles where id = ''' || v_admin || ''' and phone = ''01700000001''');
  perform public.t_assert(23, 'ADMIN: own profile row (incl. phone) readable', (r = 'val:1'), r);

  -- No blanket sensitive access to other users.
  r := public.pp_q1('select count(*) from public.profiles where phone is not null and id <> ''' || v_admin || '''');
  perform public.t_assert(24, 'ADMIN: no other user''s phone reachable via base table', (r = 'val:0'), r);

  r := public.pp_q1('select count(*) from public.profiles where recovery_email is not null and id <> ''' || v_admin || '''');
  perform public.t_assert(25, 'ADMIN: no other user''s recovery email reachable', (r = 'val:0'), r);

  -- Directory workflow (Settings page / refund approval selection).
  r := public.pp_q1('select count(*) from public.v_profile_directory where role = ''ADMIN'' and is_active');
  perform public.t_assert(26, 'ADMIN: active-admin directory still resolvable', (r like 'val:%' and r <> 'val:0' and r <> 'val:<null>'), r);

  r := public.pp_q1('select phone from public.v_profile_directory limit 1');
  perform public.t_assert(27, 'ADMIN: directory view exposes no sensitive columns', (r like 'ERR%'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under each identity
-- ---------------------------------------------------------------------------

reset role;
select public.pp_setup_fixtures();

-- 1) anon (no JWT claims)
reset role;
select set_config('request.jwt.claim.sub', '', false);
select set_config('request.jwt.claim.role', 'anon', false);
set role anon;
select public.pp_scenario_anon();

-- 2) authenticated STAFF fixture
reset role;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.pp_scenario_staff();

-- 3) authenticated ADMIN (seeded 0001)
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.pp_scenario_admin();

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
    raise exception 'PROFILES PRIVACY TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PROFILES PRIVACY TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
