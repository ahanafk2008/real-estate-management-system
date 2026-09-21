-- profile_self_escalation_test.sql — Phase 2B-1 regression coverage.
--
-- Guards the invariant introduced by migration 00043:
--
--   A non-ADMIN authenticated user must NOT be able to change
--   profiles.role or profiles.is_active — on their own row or anyone
--   else's. Harmless self-edits (full_name, phone, ...) keep working;
--   ADMIN actors and trusted infrastructure keep full role/status
--   administration; SECURITY DEFINER onboarding keeps auto-creating
--   profiles.
--
-- Coverage (all disposable; runs in ONE transaction that ROLLS BACK):
--   STAFF (dedicated fixture 4444-…-4444, created in this file because the
--     seeded "Dev Staff" can resolve to ADMIN in some environments):
--     harmless self-edit works; self-promotion to ADMIN rejected;
--     self-deactivation rejected; other-user role/status changes
--     RLS-scoped (0 rows); row unchanged after blocked attempts; harmless
--     self-edit still works afterwards.
--   ADMIN (seeded 0001): harmless self-edit works; own-row role change
--     (ADMIN -> STAFF) succeeds (guard admits ADMIN); demoted self cannot
--     silently re-promote (guard is not a no-op).
--   Privileged channel (superuser ~ SQL editor / service_role):
--     can promote STAFF -> ADMIN and deactivate a staff profile.
--   Onboarding: auth.users insert auto-creates a profile (00026); after
--     00075 plain signup provisions a NEW private company and the profile is
--     an ACTIVE ADMIN of it (forged role/company_id metadata ignored); a
--     direct SECURITY DEFINER/service-role INSERT still works.
--
-- The app has no ADMIN-only profile-management screen/action today (the
-- settings page only lists admins), so the "legitimate profile administration
-- operation" proof is the DB-level ADMIN/privileged capability covered here.
--
-- Runs as the instance superuser against the SEEDED database (seed.sql must
-- have run so the Dev Admin profile ...0001 exists). `set role` emulates the
-- PostgREST role; the harness shim auth.uid() reads request.jwt.claim.sub
-- exactly like Supabase. Every scenario runs inside a PERMANENT invoker
-- function created by the superuser BEFORE the role switch, so no pg_temp
-- CREATE is needed under the downgraded role.
--
--   psql -v ON_ERROR_STOP=1 -f profile_self_escalation_test.sql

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
-- privileges are needed by authenticated.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase's default table grants (RLS is what actually filters). On a
-- real Supabase project these grants exist (migration 00016); without them the
-- downgraded roles would hit "permission denied for table" instead of being
-- filtered by RLS.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- SECURITY INVOKER on purpose: executes p_sql as the CURRENT (possibly
-- downgraded) role so RLS and the 00043 guard trigger apply exactly as they
-- would for a PostgREST request. Returns 'ok:<rows>' when the statement
-- completed, or 'ERR <message>' when the guard / RLS raised.
create or replace function public.ps_try_update(p_sql text)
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
-- Setup: create a dedicated, disposable STAFF fixture (auth user + explicit
-- STAFF profile). Run as superuser BEFORE any role switch. The seeded "Dev
-- Staff" profile can resolve to ADMIN in some environments (the 00026
-- auto-create trigger runs before the seed's on-conflict insert), so we build
-- our own guaranteed-STAFF actor here. The whole transaction is rolled back.
-- ---------------------------------------------------------------------------
create or replace function public.ps_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
begin
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_staff, 'staff-fixture@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Staff Fixture"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- The auto-create trigger made this profile ADMIN; force it to STAFF via the
  -- privileged (owner) channel — allowed by the 00043 guard.
  update public.profiles set role = 'STAFF', phone = '02222222222'
   where id = v_staff;
  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active) then
    raise exception 'ps_setup_fixtures: failed to build STAFF fixture';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 1: authenticated STAFF session (own row + escalation attempts).
-- ---------------------------------------------------------------------------
create or replace function public.ps_scenario_staff_self() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  r text;
begin
  -- (1) harmless self-edit must keep working.
  r := public.ps_try_update(
    'update public.profiles set full_name = ''Dev Staff Renamed'', phone = ''01111111111'' where id = ''' || v_staff || '''');
  perform public.t_assert(1, 'STAFF: harmless self-edit (full_name, phone) succeeds',
    (r = 'ok:1'), r);

  -- (2) STAFF -> ADMIN self-promotion must be rejected by the guard trigger.
  r := public.ps_try_update(
    'update public.profiles set role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform public.t_assert(2, 'STAFF: cannot self-promote to ADMIN', (r like 'ERR%'), r);

  -- (3) STAFF self-deactivation must be rejected by the guard trigger.
  r := public.ps_try_update(
    'update public.profiles set is_active = false where id = ''' || v_staff || '''');
  perform public.t_assert(3, 'STAFF: cannot deactivate self', (r like 'ERR%'), r);

  -- (4) STAFF cannot change another user's role/status: the own-row RLS policy
  -- scopes them out (0 rows). A crafted multi-column attempt on the own row
  -- would still be rejected by the trigger above.
  r := public.ps_try_update(
    'update public.profiles set role = ''STAFF'' where id = ''' || v_admin || '''');
  perform public.t_assert(4, 'STAFF: cannot change another user role (RLS-scoped)',
    (r = 'ok:0' or r like 'ERR%'), r);
  r := public.ps_try_update(
    'update public.profiles set is_active = false where id = ''' || v_admin || '''');
  perform public.t_assert(5, 'STAFF: cannot change another user status (RLS-scoped)',
    (r = 'ok:0' or r like 'ERR%'), r);

  -- (5/6) row integrity + harmless edits still work after all blocked attempts.
  perform public.t_assert(6, 'STAFF: row unchanged after blocked attempts',
    exists (select 1 from public.profiles p
             where p.id = v_staff and p.role = 'STAFF' and p.is_active), '');
  r := public.ps_try_update(
    'update public.profiles set full_name = ''Dev Staff Renamed Again'' where id = ''' || v_staff || '''');
  perform public.t_assert(7, 'STAFF: harmless self-edit still works after escalation attempt',
    (r = 'ok:1'), r);
end $$;
-- ---------------------------------------------------------------------------
-- Scenario 2: authenticated ADMIN session (own row, DB-level admin capability).
-- ---------------------------------------------------------------------------
create or replace function public.ps_scenario_admin_self() returns void
language plpgsql as $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  r text;
begin
  -- (7) ADMIN normal self-edit keeps working.
  r := public.ps_try_update(
    'update public.profiles set full_name = ''Dev Admin Renamed'' where id = ''' || v_admin || '''');
  perform public.t_assert(8, 'ADMIN: harmless self-edit succeeds', (r = 'ok:1'), r);

  -- (8) The guard admits ADMIN actors: ADMIN -> STAFF on the own row (the only
  -- profile row the current own-row RLS lets the API session write) succeeds.
  r := public.ps_try_update(
    'update public.profiles set role = ''STAFF'' where id = ''' || v_admin || '''');
  perform public.t_assert(9, 'ADMIN: can change role (ADMIN -> STAFF)', (r = 'ok:1'), r);

  -- (9) The guard is not a no-op: after self-demotion the session is no longer
  -- an active ADMIN, so re-promotion is rejected (no silent flip-flopping).
  r := public.ps_try_update(
    'update public.profiles set role = ''ADMIN'' where id = ''' || v_admin || '''');
  perform public.t_assert(10, 'ADMIN: demoted self cannot re-promote', (r like 'ERR%'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 3: privileged channel (superuser == SQL editor / service_role
-- equivalent). Legitimate ADMIN profile administration must keep working.
-- ---------------------------------------------------------------------------
create or replace function public.ps_scenario_privileged_admin() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  r text;
begin
  r := public.ps_try_update(
    'update public.profiles set role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform public.t_assert(11, 'PRIVILEGED: admin tooling can promote STAFF -> ADMIN',
    (r = 'ok:1'), r);
  r := public.ps_try_update(
    'update public.profiles set is_active = false where id = ''' || v_staff || '''');
  perform public.t_assert(12, 'PRIVILEGED: admin tooling can deactivate a staff profile',
    (r = 'ok:1'), r);
end $$;
-- ---------------------------------------------------------------------------
-- Scenario 4: onboarding / profile creation (00026 + direct SECURITY DEFINER
-- insert shapes).
-- ---------------------------------------------------------------------------
create or replace function public.ps_scenario_onboarding() returns void
language plpgsql as $$
declare
  v_new uuid := '33333333-3333-3333-3333-333333333333';
  v_new_co uuid;
begin
  -- Signup path: every new auth.users row triggers handle_new_user (SECURITY
  -- DEFINER). 00075 contract: plain signup provisions a NEW private company,
  -- so the resulting profile is an ACTIVE ADMIN bound to that brand-new
  -- company (role ADMIN, is_active true, company_id non-null). Client-supplied
  -- role/company_id metadata is ignored: the forged ADMIN role and the forged
  -- deadbeef company_id never reach the provisioned identity, so signup
  -- metadata cannot self-escalate the onboarding identity.
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_new, 'new.user@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"New Signup","role":"ADMIN","company_id":"deadbeef-0000-0000-0000-000000000000"}'::jsonb,
     'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  perform public.t_assert(13, 'ONBOARDING: signup provisions a NEW private company; profile is an active ADMIN, forged metadata ignored (00075)',
    exists (select 1 from public.profiles p
             where p.id = v_new
               and p.role = 'ADMIN'
               and p.is_active
               and p.company_id is not null
               and p.company_id <> 'deadbeef-0000-0000-0000-000000000000'::uuid), '');

  -- Dispose of the provisioning artifacts (the COMPANY_BOOTSTRAP audit row,
  -- the provisioned profile row and the auto-provisioned private company) so
  -- the direct-insert shape below can reuse the uuid. 00075's provisioning
  -- writes an audit row, and the audit trail is immutable (00011), so the
  -- immutability trigger is briefly disabled here (inside this rollback-only
  -- transaction) to remove the fixture rows in FK-safe order.
  select company_id into v_new_co from public.profiles where id = v_new;
  alter table public.audit_logs disable trigger trg_audit_logs_immutable;
  delete from public.audit_logs where actor_id = v_new;
  alter table public.audit_logs enable trigger trg_audit_logs_immutable;
  delete from public.profiles where id = v_new;
  delete from public.organizations where id = v_new_co;

  -- Direct creation shape (e.g. service role / SECURITY DEFINER tooling
  -- creating a profile before the trigger fires): plain INSERT is unaffected
  -- by the UPDATE-only guard.
  insert into public.profiles (id, full_name, role, is_active)
  values (v_new, 'Pre Created User', 'STAFF', true);
  perform public.t_assert(14, 'ONBOARDING: direct SECURITY DEFINER/service profile insert works',
    exists (select 1 from public.profiles p
             where p.id = v_new and p.role = 'STAFF' and p.is_active), '');

  -- Clean up disposable rows (the whole transaction rolls back anyway).
  delete from public.profiles where id = v_new;
  delete from auth.users where id = v_new;
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under each identity
-- ---------------------------------------------------------------------------

-- 0) build the disposable STAFF fixture (superuser, before any role switch)
reset role;
select public.ps_setup_fixtures();

-- 1) authenticated STAFF
reset role;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.ps_scenario_staff_self();

-- 2) authenticated ADMIN
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.ps_scenario_admin_self();

-- 3) privileged channel (runs as the migration/owner superuser)
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
select public.ps_scenario_privileged_admin();

-- 4) onboarding (runs as the migration/owner superuser, like handle_new_user)
reset role;
select public.ps_scenario_onboarding();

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
    raise exception 'PROFILE SELF-ESCALATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PROFILE SELF-ESCALATION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;