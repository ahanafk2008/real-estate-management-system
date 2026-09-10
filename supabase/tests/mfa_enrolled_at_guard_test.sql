-- mfa_enrolled_at_guard_test.sql — MFA audit regression coverage (00063).
--
-- Guards the invariant introduced by migration 00063 (extension of the 00043
-- profiles guard):
--
--   An RLS-governed session — the PostgREST `authenticated` channel holding a
--   valid JWT — must NOT be able to change profiles.mfa_enrolled_at:
--     * not to NULL,
--     * not to any other value,
--     * not even when the session's actor is an ADMIN.
--   The marker is server-maintained and is written exclusively through the
--   trusted infrastructure channel (service-role client) used by
--   completeTotpEnrollment() and disableMfa().
--
--   The 00043 role/is_active protection keeps working UNCHANGED: STAFF are
--   still rejected with the original message; harmless self-edits still
--   work; ADMIN actors still keep 00043's role capability.
--
-- Coverage (all disposable; runs in ONE transaction that ROLLS BACK):
--   STAFF with MFA enabled (dedicated fixture 4444-…-4444, created in this
--     file because the seeded "Dev Staff" can resolve to ADMIN in some
--     environments): marker -> NULL rejected; marker -> now() rejected;
--     marker clear + role escalation combined rejected; other-user marker
--     change RLS-scoped; no-op marker write allowed; harmless self-edit
--     works; 00043 role/is_active rejections intact; row integrity.
--   ADMIN (seeded 0001): may not flip own marker either; harmless self-edit
--     still works.
--   Privileged channel (superuser ~ SQL editor / service_role): marker SET
--     and marker CLEAR both succeed (the enrollment/disable flows).
--
-- Runs as the instance superuser against the SEEDED database (seed.sql must
-- have run so the Dev Admin profile ...0001 exists). `set role` emulates the
-- PostgREST role; the harness shim auth.uid() reads request.jwt.claim.sub
-- exactly like Supabase. Every scenario runs inside a PERMANENT invoker
-- function created by the superuser BEFORE the role switch, so no pg_temp
-- CREATE is needed under the downgraded role.
--
--   psql -v ON_ERROR_STOP=1 -f mfa_enrolled_at_guard_test.sql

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
-- downgraded) role so RLS and the 00043/00063 guard trigger apply exactly as
-- they would for a PostgREST request. Returns 'ok:<rows>' when the statement
-- completed, or 'ERR <message>' when the guard / RLS raised.
create or replace function public.meg_try_update(p_sql text)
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
-- STAFF profile) and enable MFA on it exactly like the trusted channel does.
-- Run as superuser BEFORE any role switch. The whole transaction rolls back.
-- ---------------------------------------------------------------------------
create or replace function public.meg_setup_fixtures() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
begin
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_staff, 'staff-mfa-fixture@rems-dev.test', 'not-used-in-harness', now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"MFA Staff Fixture"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '');
  -- The auto-create trigger made this profile ADMIN; force it to STAFF via the
  -- privileged (owner) channel — allowed by the 00043 guard.
  update public.profiles set role = 'STAFF', phone = '02222222222'
   where id = v_staff;
  -- Simulate completeTotpEnrollment(): the trusted (service-role) channel
  -- sets the server-maintained enrollment marker.
  update public.profiles set mfa_enrolled_at = '2026-01-01T00:00:00Z'::timestamptz
   where id = v_staff;
  -- Enable MFA on the seeded ADMIN row as well (privileged channel), so the
  -- ADMIN scenario's own-marker-clear attempt is a REAL change. A no-op clear
  -- of an already-NULL marker is always allowed by the 00043 fast path —
  -- unchanged on purpose.
  update public.profiles set mfa_enrolled_at = '2026-01-01T00:00:00Z'::timestamptz
   where id = '00000000-0000-0000-0000-000000000001';
  if not exists (select 1 from public.profiles p
                  where p.id = v_staff and p.role = 'STAFF' and p.is_active
                    and p.mfa_enrolled_at = '2026-01-01T00:00:00Z'::timestamptz) then
    raise exception 'meg_setup_fixtures: failed to build STAFF+MFA fixture';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 1: authenticated STAFF session, MFA enabled (valid JWT), direct
-- PostgREST-shaped update attempts on mfa_enrolled_at.
-- ---------------------------------------------------------------------------
create or replace function public.meg_scenario_staff_mfa() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  v_other uuid := '00000000-0000-0000-0000-000000000001';
  r text;
begin
  -- (1) The reported HIGH finding: clear the own marker -> must be rejected.
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = null where id = ''' || v_staff || '''');
  perform public.t_assert(1, 'STAFF+MFA: direct update mfa_enrolled_at = NULL rejected',
    (r like 'ERR%'), r);

  -- (2) Set the own marker to any value -> must be rejected.
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = now() where id = ''' || v_staff || '''');
  perform public.t_assert(2, 'STAFF+MFA: direct update mfa_enrolled_at = now() rejected',
    (r like 'ERR%'), r);

  -- (3) Marker clear + role escalation in one write -> must be rejected
  --     (a self-promoting user cannot ride the marker change through).
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = null, role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform public.t_assert(3, 'STAFF+MFA: marker clear + self-promotion combined rejected',
    (r like 'ERR%'), r);

  -- (4) Another user's marker change is RLS-scoped (0 rows) or guard-rejected.
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = null where id = ''' || v_other || '''');
  perform public.t_assert(4, 'STAFF+MFA: another user''s marker change rejected/RLS-scoped',
    (r = 'ok:0' or r like 'ERR%'), r);

  -- (5) No-op marker write (same value) keeps working — harmless writes are
  --     never blocked (00043 fast path, unchanged).
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = mfa_enrolled_at where id = ''' || v_staff || '''');
  perform public.t_assert(5, 'STAFF+MFA: no-op marker write allowed', (r = 'ok:1'), r);

  -- (6) Harmless self-edit still works.
  r := public.meg_try_update(
    'update public.profiles set full_name = ''MFA Fixture Renamed'' where id = ''' || v_staff || '''');
  perform public.t_assert(6, 'STAFF+MFA: harmless self-edit succeeds', (r = 'ok:1'), r);

  -- (7) 00043 protection UNCHANGED: role self-escalation still rejected with
  --     the original guard message.
  r := public.meg_try_update(
    'update public.profiles set role = ''ADMIN'' where id = ''' || v_staff || '''');
  perform public.t_assert(7, 'STAFF+MFA: role self-escalation still rejected (00043 intact)',
    (r like 'ERR %only an active ADMIN may change role or is_active%'), r);

  -- (8) 00043 protection UNCHANGED: self-deactivation still rejected.
  r := public.meg_try_update(
    'update public.profiles set is_active = false where id = ''' || v_staff || '''');
  perform public.t_assert(8, 'STAFF+MFA: self-deactivation still rejected (00043 intact)',
    (r like 'ERR %only an active ADMIN may change role or is_active%'), r);

  -- (9) Row integrity: marker, role and status unchanged after all blocked
  --     attempts.
  perform public.t_assert(9, 'STAFF+MFA: marker/role unchanged after blocked attempts',
    exists (select 1 from public.profiles p
             where p.id = v_staff and p.role = 'STAFF' and p.is_active
               and p.mfa_enrolled_at = '2026-01-01T00:00:00Z'::timestamptz), '');
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 2: authenticated ADMIN session — there is deliberately NO
-- ADMIN-actor exemption for the server-maintained marker.
-- ---------------------------------------------------------------------------
create or replace function public.meg_scenario_admin_mfa() returns void
language plpgsql as $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  r text;
begin
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = null where id = ''' || v_admin || '''');
  perform public.t_assert(10, 'ADMIN: authenticated ADMIN may not clear own marker', (r like 'ERR%'), r);

  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = now() where id = ''' || v_admin || '''');
  perform public.t_assert(11, 'ADMIN: authenticated ADMIN may not set own marker', (r like 'ERR%'), r);

  -- ADMIN keeps the 00043 capability: harmless self-edit still works.
  r := public.meg_try_update(
    'update public.profiles set full_name = ''Dev Admin MFA Renamed'' where id = ''' || v_admin || '''');
  perform public.t_assert(12, 'ADMIN: harmless self-edit still succeeds', (r = 'ok:1'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Scenario 3: privileged channel (superuser == SQL editor / service_role
-- equivalent). The trusted channel that completeTotpEnrollment() and
-- disableMfa() use through the service-role client must keep working.
-- ---------------------------------------------------------------------------
create or replace function public.meg_scenario_privileged_mfa() returns void
language plpgsql as $$
declare
  v_staff uuid := '44444444-4444-4444-4444-444444444444';
  r text;
begin
  -- ~ completeTotpEnrollment(): trusted channel SETS the marker.
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = ''2026-02-02T00:00:00Z''::timestamptz where id = ''' || v_staff || '''');
  perform public.t_assert(13, 'PRIVILEGED: trusted channel can set the marker (enrollment)',
    (r = 'ok:1'), r);

  -- ~ disableMfa(): trusted channel CLEARS the marker.
  r := public.meg_try_update(
    'update public.profiles set mfa_enrolled_at = null where id = ''' || v_staff || '''');
  perform public.t_assert(14, 'PRIVILEGED: trusted channel can clear the marker (disable)',
    (r = 'ok:1'), r);
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under each identity
-- ---------------------------------------------------------------------------

-- 0) build the disposable STAFF+MFA fixture (superuser, before any role switch)
reset role;
select public.meg_setup_fixtures();

-- 1) authenticated STAFF with MFA enabled
reset role;
select set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.meg_scenario_staff_mfa();

-- 2) authenticated ADMIN
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.meg_scenario_admin_mfa();

-- 3) privileged channel (runs as the migration/owner superuser)
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
select public.meg_scenario_privileged_mfa();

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
    raise exception 'MFA ENROLLED-AT GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % MFA ENROLLED-AT GUARD TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;


