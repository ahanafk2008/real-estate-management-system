-- notification_preferences_test.sql — per-user notification preference table,
-- RLS isolation, persistence and default-on semantics (migration 00060).
--
-- Exercises the same identities as notification_test.sql against the seeded
-- database:
--   * schema shape: RLS on, exactly the three intended per-user policies, PK
--     on (user_id, type)
--   * authenticated staff  -> reads/inserts/updates ONLY own rows; missing row
--                              means ENABLED (default-on)
--   * authenticated admin  -> same own-rows-only rules
--   * cross-user writes are RLS-rejected; delete has no policy/grant
--   * anon / profile-less authenticated -> see nothing
--
-- Harness conventions follow notification_test.sql / security_rls_test.sql:
-- scenario functions created by the superuser, invoked under `set role` +
-- the auth.uid() shim, results recorded through the SECURITY DEFINER t_assert
-- into a temp table, everything wrapped in one transaction that ROLLS BACK.
--
-- Run AFTER seed.sql against a throwaway DB:
--   psql -v ON_ERROR_STOP=1 -f notification_preferences_test.sql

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

-- SECURITY DEFINER so downgraded-role scenario functions can record results.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Row count under the CURRENT (invoker) role; -1 when blocked entirely.
create or replace function public.try_count_prefs(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

create or replace function public.try_insert_pref(p_user uuid, p_type text, p_enabled boolean)
returns int language plpgsql as $$
begin
  insert into public.notification_preferences (user_id, type, enabled)
  values (p_user, p_type, p_enabled);
  return 1;
exception when others then
  return -1;
end $$;

create or replace function public.try_update_pref(p_user uuid, p_type text, p_enabled boolean)
returns int language plpgsql as $$
begin
  update public.notification_preferences set enabled = p_enabled, updated_at = now()
    where user_id = p_user and type = p_type;
  if found then return 1; else return 0; end if;
exception when others then
  return -1;
end $$;

create or replace function public.try_delete_pref(p_user uuid, p_type text)
returns int language plpgsql as $$
begin
  delete from public.notification_preferences where user_id = p_user and type = p_type;
  if found then return 1; else return 0; end if;
exception when others then
  return -1;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Schema shape: RLS enabled, exactly the three intended per-user policies,
--    primary key on (user_id, type), FK to profiles.
-- ---------------------------------------------------------------------------
do $$
declare
  v_rls boolean;
  v_policies text[];
  v_pk_cols text[];
  v_fk_ok boolean;
begin
  select c.relrowsecurity into v_rls from pg_class c where c.oid = 'public.notification_preferences'::regclass;
  select array_agg(policyname order by policyname) into v_policies from pg_policies
    where schemaname = 'public' and tablename = 'notification_preferences';
  select array_agg(kcu.column_name order by kcu.ordinal_position) into v_pk_cols
    from information_schema.table_constraints tc
    join information_schema.key_column_usage kcu
      on tc.constraint_name = kcu.constraint_name and tc.table_schema = kcu.table_schema
    where tc.table_schema = 'public' and tc.table_name = 'notification_preferences'
      and tc.constraint_type = 'PRIMARY KEY';
  select count(*) > 0 into v_fk_ok from information_schema.table_constraints
    where table_schema = 'public' and table_name = 'notification_preferences'
      and constraint_type = 'FOREIGN KEY';

  perform t_assert(1, 'schema: RLS enabled + exact per-user policies + PK (user_id,type) + FK',
    (v_rls
     and v_policies = array['notification_preferences_insert_own','notification_preferences_select_own','notification_preferences_update_own']
     and v_pk_cols = array['user_id','type'] and v_fk_ok),
    format('rls=%s policies=%s pk=%s fk=%s', v_rls, v_policies, v_pk_cols, v_fk_ok));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Seed state: no preference rows exist -> every category is effectively
--    ENABLED (default-on; application merges missing rows as enabled).
-- ---------------------------------------------------------------------------
do $$
begin
  perform public.t_assert(2, 'seed state: no stored overrides (default-on)',
    (public.try_count_prefs('select count(*) from public.notification_preferences') = 0),
    format('rows=%s', public.try_count_prefs('select count(*) from public.notification_preferences')));
end $$;

-- ---------------------------------------------------------------------------
-- 3. ADMIN writes one own-row override (INSTALLMENT_OVERDUE = false).
-- ---------------------------------------------------------------------------
do $$
declare v_admin uuid := '00000000-0000-0000-0000-000000000001';
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  set role authenticated;
  perform public.t_assert(3, 'admin inserts OWN preference override',
    (public.try_insert_pref(v_admin, 'INSTALLMENT_OVERDUE', false) = 1), '');
  reset role;
end $$;

-- ---------------------------------------------------------------------------
-- 4. STAFF scenarios: read/change/persist OWN preferences; cross-user writes
--    rejected; PK duplicate rejected; delete not permitted.
-- ---------------------------------------------------------------------------
create or replace function public.pref_scenario_staff() returns void
language plpgsql as $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_ins int; v_upd int; v_del int;
  v_enabled boolean;
begin
  -- 4a. Insert own override (PAYMENT_RECEIVED = false) and read it back.
  v_ins := public.try_insert_pref(v_staff, 'PAYMENT_RECEIVED', false);
  perform public.t_assert(4, 'staff inserts OWN preference (PAYMENT_RECEIVED=false)',
    (v_ins = 1), format('insert_result=%s', v_ins));
  select np.enabled into v_enabled from public.notification_preferences np
    where np.user_id = v_staff and np.type = 'PAYMENT_RECEIVED';
  perform public.t_assert(4, 'staff reads OWN preference back (persisted=false)',
    (v_enabled = false), format('enabled=%s', v_enabled));

  -- 4b. Change own preference (false -> true); change must actually persist.
  v_upd := public.try_update_pref(v_staff, 'PAYMENT_RECEIVED', true);
  select np.enabled into v_enabled from public.notification_preferences np
    where np.user_id = v_staff and np.type = 'PAYMENT_RECEIVED';
  perform public.t_assert(4, 'staff changes OWN preference (persisted=true)',
    (v_upd = 1 and v_enabled = true), format('update_result=%s enabled=%s', v_upd, v_enabled));

  -- 4c. PK (user_id, type): duplicate insert for the same category is rejected.
  perform public.t_assert(4, 'duplicate insert for same (user_id,type) rejected by PK',
    (public.try_insert_pref(v_staff, 'PAYMENT_RECEIVED', true) = -1), '');

  -- 4d. Cross-user writes are RLS-rejected: staff cannot insert into, or
  --     update, the ADMIN's preference row (real, existing row).
  perform public.t_assert(4, 'staff cannot insert ANOTHER user''s preference',
    (public.try_insert_pref(v_admin, 'PAYMENT_RECEIVED', true) = -1), '');
  v_upd := public.try_update_pref(v_admin, 'INSTALLMENT_OVERDUE', true);
  perform public.t_assert(4, 'staff cannot modify ANOTHER user''s preference',
    (v_upd = 0), format('update_result=%s', v_upd));

  -- 4e. No delete policy/grant: API clients cannot remove override rows.
  v_del := public.try_delete_pref(v_staff, 'PAYMENT_RECEIVED');
  perform public.t_assert(4, 'staff cannot delete preferences (no delete policy)',
    (v_del = -1), format('delete_result=%s', v_del));

  -- 4f. Visibility: staff sees exactly his one row (admin's row invisible).
  perform public.t_assert(4, 'staff sees only OWN preference rows',
    (public.try_count_prefs('select count(*) from public.notification_preferences') = 1), '');
end $$;

-- invoke staff scenarios under the staff identity
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.pref_scenario_staff();
reset role;

-- ---------------------------------------------------------------------------
-- 5. ADMIN visibility is ALSO own-rows-only, and his override survived the
--    staff session's attempted modification (isolation + persistence).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_visible int; v_enabled boolean;
begin
  perform set_config('request.jwt.claim.sub', v_admin::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  set role authenticated;
  v_visible := public.try_count_prefs('select count(*) from public.notification_preferences');
  select np.enabled into v_enabled from public.notification_preferences np
    where np.user_id = v_admin and np.type = 'INSTALLMENT_OVERDUE';
  reset role;

  perform t_assert(5, 'admin reads only OWN row and its value survived staff attempts',
    (v_visible = 1 and v_enabled = false), format('visible=%s enabled=%s', v_visible, v_enabled));
end $$;

-- ---------------------------------------------------------------------------
-- 6. anon and profile-less authenticated sessions see nothing.
-- ---------------------------------------------------------------------------
do $$
declare v_anon int; v_noprofile int;
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', '', false);
  set role anon;
  v_anon := public.try_count_prefs('select count(*) from public.notification_preferences');
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  set role authenticated;
  v_noprofile := public.try_count_prefs('select count(*) from public.notification_preferences');
  reset role;

  perform t_assert(6, 'anon / profile-less sessions see no preferences',
    (v_anon in (0, -1) and v_noprofile in (0, -1)),
    format('anon=%s noprofile=%s', v_anon, v_noprofile));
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
    raise exception 'NOTIFICATION PREFERENCE TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % NOTIFICATION PREFERENCE TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;