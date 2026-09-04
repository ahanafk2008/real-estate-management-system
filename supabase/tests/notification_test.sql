-- notification_test.sql — in-app notification table, RLS and read-state tests.
--
-- Exercises the same identities as security_rls_test.sql against the seeded
-- database (per-user notification model, migration 00030):
--   * anon / profile-less authenticated -> see nothing
--   * authenticated staff               -> sees ONLY own rows; marks OWN read;
--                                          can append to their OWN inbox,
--                                          cannot append to another user's,
--                                          cannot touch or delete others' rows
--   * authenticated admin               -> same own-inbox-only rules; may
--                                          append for THEMSELVES only, yet
--                                          still reads ONLY their own inbox
--
-- Harness conventions follow security_rls_test.sql: scenario functions are
-- created by the superuser, invoked under `set role` + the auth.uid() shim,
-- results recorded through the SECURITY DEFINER t_assert into a temp table,
-- everything wrapped in one transaction that ROLLS BACK.
--
-- Run AFTER seed.sql against a throwaway DB:
--   psql -v ON_ERROR_STOP=1 -f notification_test.sql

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
create or replace function public.try_count_notifications(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

create or replace function public.try_insert_notification(p_recipient uuid)
returns int language plpgsql as $$
declare v_id uuid;
begin
  insert into public.notifications (recipient_id, type, title, message)
  values (p_recipient, 'PAYMENT_RECEIVED', 'NT-PROBE', 'NT-PROBE')
  returning id into v_id;
  return 1;
exception when others then
  return -1;
end $$;

create or replace function public.try_update_notification(p_id uuid)
returns int language plpgsql as $$
begin
  update public.notifications set read_at = now() where id = p_id and read_at is null;
  if found then return 1; else return 0; end if;
exception when others then
  return -1;
end $$;

create or replace function public.try_delete_notification(p_id uuid)
returns int language plpgsql as $$
begin
  delete from public.notifications where id = p_id;
  if found then return 1; else return 0; end if;
exception when others then
  return -1;
end $$;

-- Resolves the TRUE global id of a seeded notification regardless of the
-- invoking role's RLS visibility (definer = postgres bypasses RLS), so
-- ownership tests always target an actual existing row.
create or replace function public.notif_id(p_title text)
returns uuid language sql stable security definer set search_path = public as $$
  select id from public.notifications where title = p_title order by created_at limit 1
$$;

-- ---------------------------------------------------------------------------
-- 1. Schema shape: RLS on, exactly the three intended policies exist, unread
--    partial index present, CHECK constraints reject bad rows.
-- ---------------------------------------------------------------------------
do $$
declare
  v_rls boolean;
  v_policies text[];
  v_unread_idx boolean;
  v_bad_link int := 0; v_empty_title int := 0;
begin
  select c.relrowsecurity into v_rls from pg_class c where c.oid = 'public.notifications'::regclass;
  select array_agg(policyname order by policyname) into v_policies from pg_policies
    where schemaname = 'public' and tablename = 'notifications';
  select count(*) > 0 into v_unread_idx from pg_indexes
    where schemaname = 'public' and tablename = 'notifications'
      and indexdef ilike '%where (read_at is null)%';

  begin
    insert into public.notifications (recipient_id, type, title, message, link_path)
    values ('00000000-0000-0000-0000-000000000002', 'PAYMENT_RECEIVED', 'NT-CHECK', 'x', 'bmrs/1');
  exception when check_violation then v_bad_link := 1;
  end;

  begin
    insert into public.notifications (recipient_id, type, title, message)
    values ('00000000-0000-0000-0000-000000000002', 'PAYMENT_RECEIVED', '  ', 'x');
  exception when check_violation then v_empty_title := 1;
  end;

  perform t_assert(1, 'schema: RLS enabled + exact policies + unread index + checks',
    (v_rls
     and v_policies = array['notifications_insert_own','notifications_select_own','notifications_update_own']
     and v_unread_idx and v_bad_link = 1 and v_empty_title = 1),
    format('rls=%s policies=%s idx=%s bad_link=%s empty_title=%s', v_rls, v_policies, v_unread_idx, v_bad_link, v_empty_title));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Per-user model (00030): each identity appends ONLY to its OWN inbox
--    through the RLS-gated API path; cross-user inserts are RLS-rejected.
-- ---------------------------------------------------------------------------
do $$
declare v_n int;
begin
  perform public.t_assert(2, 'seed state: no pre-existing notifications', 
    (public.try_count_notifications('select count(*) from public.notifications') = 0),
    format('rows=%s', public.try_count_notifications('select count(*) from public.notifications')));
end $$;

-- STAFF appends the two rows for their own inbox.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;

do $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_bmr   uuid := '00000000-0000-0000-0000-000000000001';
  v_ok boolean;
begin
  -- own inbox: two unread rows, one deep-linked to an existing BMR page
  insert into public.notifications (recipient_id, type, title, message, link_path, entity_type, entity_id)
    values (v_staff, 'INSTALLMENT_DUE_SOON', 'NT-STAFF-DUE', 'Installment approaching its due date.',
            '/bmrs/' || v_bmr::text, 'bmr_accounts', v_bmr);
  insert into public.notifications (recipient_id, type, title, message)
    values (v_staff, 'BMR_STATUS_CHANGED', 'NT-STAFF-STATUS', 'BMR status changed.');

  select (public.notif_id('NT-STAFF-DUE') is not null
      and public.notif_id('NT-STAFF-STATUS') is not null)
    into v_ok;
  perform public.t_assert(2, 'staff appends notifications to their OWN inbox',
    v_ok, '');
end $$;

reset role;

-- ADMIN appends one row for their own inbox; an attempt to append into the
-- STAFF inbox must fail with an RLS violation.
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;

do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_ok boolean;
begin
  -- own inbox: one row
  insert into public.notifications (recipient_id, type, title, message)
    values (v_admin, 'DOCUMENT_DEADLINE', 'NT-ADMIN-DOC', 'A document deadline is approaching.');

  -- cross-user insert: rejected by notifications_insert_own
  begin
    insert into public.notifications (recipient_id, type, title, message)
      values (v_staff, 'INSTALLMENT_DUE_SOON', 'NT-CROSS', 'Should never persist.');
    perform public.t_assert(2, 'admin cannot append into ANOTHER user''s inbox', false, 'insert succeeded');
  exception when others then
    perform public.t_assert(2, 'admin cannot append into ANOTHER user''s inbox',
      sqlerrm like 'new row violates row-level security policy%', sqlerrm);
  end;

  select (public.notif_id('NT-ADMIN-DOC') is not null
      and public.notif_id('NT-CROSS') is null)
    into v_ok;
  perform public.t_assert(2, 'admin appends notifications to their OWN inbox only',
    v_ok, '');
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Scenario functions (created as superuser, invoked as STAFF below).
-- ---------------------------------------------------------------------------
create or replace function public.notif_scenario_staff() returns void
language plpgsql as $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_mine int; v_ins int; v_upd_other int; v_del int;
  v_own_due uuid; v_read_set int;
begin
  -- 3a. Sees exactly his two rows; the admin-addressed row is invisible even
  --     though it exists (3 rows total globally, verified via definer helper).
  v_mine := public.try_count_notifications('select count(*) from public.notifications');
  perform public.t_assert(3, 'staff sees only OWN notifications (2 of 3 actual rows)',
    (v_mine = 2 and public.notif_id('NT-ADMIN-DOC') is not null),
    format('visible=%s total_rows_exist=%s', v_mine, (public.notif_id('NT-ADMIN-DOC') is not null)));

  -- 3b. Per-user insert rules (00030): staff CAN append to their own inbox,
  --     but NOT into another user's inbox (RLS violation).
  v_ins := public.try_insert_notification(v_staff);
  perform public.t_assert(3, 'staff can insert OWN notifications (per-user policy)',
    (v_ins = 1), format('insert_result=%s', v_ins));
  v_ins := public.try_insert_notification(v_admin);
  perform public.t_assert(3, 'staff cannot insert into ANOTHER user''s inbox',
    (v_ins = -1), format('insert_result=%s', v_ins));

  -- 3c. Marks HIS OWN row read by id; change must actually persist.
  v_own_due := public.notif_id('NT-STAFF-DUE');
  begin
    update public.notifications set read_at = now()
      where id = v_own_due and recipient_id = v_staff and read_at is null;
    select case when read_at is not null then 1 else 0 end into v_read_set
      from public.notifications where id = v_own_due;
  exception when others then
    v_read_set := -1;
  end;
  perform public.t_assert(3, 'staff marks OWN notification read (persisted)',
    (v_read_set = 1), format('read_set=%s', v_read_set));

  -- 3d. Cannot mark the ADMIN-owned row read (real id; invisible under RLS).
  v_upd_other := public.try_update_notification(public.notif_id('NT-ADMIN-DOC'));
  perform public.t_assert(3, 'staff cannot update ANOTHER user''s notification',
    (v_upd_other = 0), format('update_result=%s', v_upd_other));

  -- 3e. Delete is not permitted for anyone through the API (no policy/grant).
  v_del := public.try_delete_notification(v_own_due);
  perform public.t_assert(3, 'staff cannot delete notifications (no delete policy)',
    (v_del = -1), format('delete_result=%s', v_del));
end $$;

create or replace function public.notif_scenario_counts() returns void
language plpgsql as $$
declare
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_before int; v_after_all int; v_total int;
begin
  -- 4a. Two unread remain: NT-STAFF-STATUS, plus the 3b self-insert probe
  --     (scenario 3c consumed precisely one row's unread state).
  execute 'select count(*) from public.notifications where recipient_id = $1 and read_at is null'
    into v_before using v_staff;
  perform public.t_assert(4, 'unread count reflects earlier mark-read plus self-insert (2 unread)',
    (v_before = 2), format('unread=%s', v_before));

  -- 4b. Mark ALL as read -> badge drains to zero.
  update public.notifications set read_at = now()
    where recipient_id = v_staff and read_at is null;
  execute 'select count(*) from public.notifications where recipient_id = $1 and read_at is null'
    into v_after_all using v_staff;
  perform public.t_assert(4, 'mark-all-as-read leaves 0 unread',
    (v_after_all = 0), format('unread=%s', v_after_all));

  -- 4c. Persistence: reading never deletes; all staff-inbox rows remain
  --     queryable (2 scenario rows + the 3b self-insert probe = 3).
  execute 'select count(*) from public.notifications where recipient_id = $1'
    into v_total using v_staff;
  perform public.t_assert(4, 'persistence: all inbox rows remain after being read',
    (v_total = 3), format('total=%s', v_total));
end $$;

-- invoke staff scenarios under the staff identity
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.notif_scenario_staff();
select public.notif_scenario_counts();
reset role;

-- ---------------------------------------------------------------------------
-- 5. anon and profile-less authenticated sessions see nothing.
-- ---------------------------------------------------------------------------
do $$
declare v_anon int; v_noprofile int;
begin
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', '', false);
  set role anon;
  v_anon := public.try_count_notifications('select count(*) from public.notifications');
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  set role authenticated;
  v_noprofile := public.try_count_notifications('select count(*) from public.notifications');
  reset role;

  perform t_assert(5, 'anon / profile-less sessions see no notifications',
    (v_anon in (0, -1) and v_noprofile in (0, -1)),
    format('anon=%s noprofile=%s', v_anon, v_noprofile));
end $$;

-- ---------------------------------------------------------------------------
-- 6. ADMIN visibility is ALSO own-inbox-only: despite having authored all
--    three rows, the admin reads exactly his one row back.
-- ---------------------------------------------------------------------------
do $$
declare v_admin_visible int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  set role authenticated;
  v_admin_visible := public.try_count_notifications('select count(*) from public.notifications');
  reset role;

  perform t_assert(6, 'admin reads only OWN inbox (1 of 3 rows)',
    (v_admin_visible = 1), format('visible=%s', v_admin_visible));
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
    raise exception 'NOTIFICATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % NOTIFICATION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
