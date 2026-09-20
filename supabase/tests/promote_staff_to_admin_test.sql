-- promote_staff_to_admin_test.sql — Batch 4Q regression coverage.
--
-- Guards the STAFF → ADMIN promotion contract introduced by migration 00065:
--
--   * Only an authenticated, active, MFA-enrolled ADMIN may promote (the
--     caller's session MFA state is additionally enforced at the app layer by
--     requireAdmin()/hasSatisfiedMfa()); a STAFF caller is rejected by
--     public.require_admin().
--   * The destination role is fixed inside the RPC — callers cannot pass a
--     role value (the function signature takes only the target id).
--   * Target must exist, be active, currently be STAFF, and have MFA enrolled.
--   * Self-promotion is rejected by the database operation itself.
--   * Mutation scope: the target profile's role column only. owner_id,
--     is_active, mfa_enrolled_at, full_name are untouched; business tables
--     are never touched (asserted via a sentinel customer row).
--   * One transactional public.write_audit row (ROLE_PROMOTE / profiles) per
--     successful transition, actor-attributed.
--   * The 00043/00063 self-service role guard remains intact for direct
--     RLS-governed profile updates and profiles RLS (profiles_update_self /
--     profiles_select_own) is unchanged.
--
-- Runs as the instance superuser against the SEEDED database (seed.sql must
-- have run). `set role` emulates the PostgREST authenticated role; the
-- harness shim auth.uid() reads request.jwt.claim.sub exactly like Supabase.
-- Fixture users are created before role switches and the whole run is
-- wrapped in one transaction that ROLLS BACK.
--
--   psql -v ON_ERROR_STOP=1 -f promote_staff_to_admin_test.sql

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

-- SECURITY DEFINER assert helper (same pattern as
-- profile_self_escalation_test.sql).
create or replace function public.pt_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Supabase parity grants (00016) so downgraded roles hit RLS, not "permission
-- denied for table"; authenticated must be able to execute the new RPC.
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant execute on function public.promote_staff_to_admin(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser)
--   a1 : ADMIN actor, MFA enrolled            (happy-path promoter)
--   a2 : ADMIN, MFA NOT enrolled              (caller-MFA negative)
--   a3 : ADMIN, inactive                      (caller-active negative)
--   s1 : STAFF target, active, MFA enrolled   (happy-path target)
--   s2 : STAFF target, active, MFA NOT enrolled (target-MFA negative)
--   s3 : STAFF target, inactive               (target-inactive negative)
--   st : STAFF caller                          (non-ADMIN caller negatives)
--   ad : ADMIN (audit attribution / concurrency actor)
--   sn : STAFF isolation sentinel              (stays STAFF; owns a customer)
-- ---------------------------------------------------------------------------
do $$
declare v uuid;
begin
  foreach v in array array[
    'a1000000-0000-0000-0000-000000000001',
    'a2000000-0000-0000-0000-000000000002',
    '51000000-0000-0000-0000-000000000003',
    '52000000-0000-0000-0000-000000000004',
    '53000000-0000-0000-0000-000000000005',
    'ad000000-0000-0000-0000-000000000006',
    '71000000-0000-0000-0000-000000000007',
    '72000000-0000-0000-0000-000000000008',
    'a3000000-0000-0000-0000-000000000009'
  ] loop
    insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at)
    values ('00000000-0000-0000-0000-000000000000', v, v || '@rems-dev.test', 'x', now(),
            '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
            'authenticated', 'authenticated', now(), now())
    on conflict (id) do nothing;
  end loop;
end $$;

insert into public.profiles (id, full_name, role, is_active, mfa_enrolled_at) values
  ('a1000000-0000-0000-0000-000000000001', 'Promo Admin MFA',       'ADMIN', true,  now()),
  ('a2000000-0000-0000-0000-000000000002', 'Promo Admin NoMFA',     'ADMIN', true,  null),
  ('a3000000-0000-0000-0000-000000000009', 'Promo Admin Inactive',  'ADMIN', false, now()),
  ('51000000-0000-0000-0000-000000000003', 'Promo Staff Target',    'STAFF', true,  now()),
  ('52000000-0000-0000-0000-000000000004', 'Promo Staff NoMFA',     'STAFF', true,  null),
  ('53000000-0000-0000-0000-000000000005', 'Promo Staff Inactive',  'STAFF', false, now()),
  ('ad000000-0000-0000-0000-000000000006', 'Promo Admin Second',    'ADMIN', true,  now()),
  ('71000000-0000-0000-0000-000000000007', 'Promo Caller Staff',    'STAFF', true,  now()),
  ('72000000-0000-0000-0000-000000000008', 'Promo Isolation Staff', 'STAFF', true,  now())
-- The on_auth_user_created trigger (00026/00062) has already auto-created a
-- STAFF profile row for each fixture auth.users row above; upsert the fixture
-- shape over it (same pattern as the dev seed).
on conflict (id) do update
  set full_name       = excluded.full_name,
      role            = excluded.role,
      is_active       = excluded.is_active,
      mfa_enrolled_at = excluded.mfa_enrolled_at;

-- Business-data isolation sentinel: a customer owned by the isolation STAFF.
insert into public.customers (id, full_name, owner_id, status)
values ('c0000000-0000-0000-0000-000000000010', 'Promo Sentinel Customer',
        '72000000-0000-0000-0000-000000000008', 'ACTIVE');

-- ---------------------------------------------------------------------------
-- Definer read helpers (same convention as iso_user_a_bmr_id() in
-- personal_erp_isolation_test.sql / rls_admin_bmr_id() in security_rls_test.sql):
-- they resolve cross-user state regardless of the INVOKING role's RLS
-- visibility, so a verdict is about the RPC / guard behaviour and never about
-- whether the actor happens to be able to see the other user's row.
-- `updated_at` is excluded from pt_snapshot() because the schema's standard
-- trg_*_updated_at trigger (00011) necessarily bumps it on any UPDATE; the
-- promotion contract is "role changes, everything else does not".
-- ---------------------------------------------------------------------------
create or replace function public.pt_role(p_user uuid) returns text
language sql stable security definer set search_path = public as $$
  select role::text from public.profiles where id = p_user
$$;

create or replace function public.pt_snapshot(p_user uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(p) - 'role' - 'updated_at' from public.profiles p where p.id = p_user
$$;

create or replace function public.pt_updated_at(p_user uuid) returns timestamptz
language sql stable security definer set search_path = public as $$
  select updated_at from public.profiles where id = p_user
$$;

create or replace function public.pt_customer_snapshot(p_customer uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select to_jsonb(c) from public.customers c where c.id = p_customer
$$;

create or replace function public.pt_customer_named(p_name text) returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.customers where full_name = p_name
$$;

-- SECURITY INVOKER row-count probe (mirrors ps_try_update in
-- profile_self_escalation_test.sql): executes p_sql as the CURRENT role so RLS
-- and the 00043/00063 guard apply exactly as they would for a PostgREST
-- request, and reports 'ok:<rows>' or 'ERR <message>'.
create or replace function public.pt_try_update(p_sql text) returns text
language plpgsql as $$
declare v_rows int;
begin
  execute p_sql;
  get diagnostics v_rows = row_count;
  return 'ok:' || v_rows;
exception when others then
  return 'ERR ' || sqlerrm;
end $$;

grant execute on function public.pt_role(uuid), public.pt_snapshot(uuid),
  public.pt_updated_at(uuid), public.pt_customer_snapshot(uuid),
  public.pt_customer_named(text), public.pt_try_update(text) to authenticated;

-- Audit-row counter for a target.
create or replace function public.pt_promote_audits(p_target uuid) returns bigint
language sql stable security definer set search_path = public as $$
  select count(*) from public.audit_logs
   where action = 'ROLE_PROMOTE' and entity_type = 'profiles' and entity_id = p_target;
$$;

-- ---------------------------------------------------------------------------
-- POSITIVE
-- ---------------------------------------------------------------------------
reset role;
-- Pre-state captured through the definer helpers (cross-user read), stored in
-- session GUCs so the before/after comparison works from any role.
select set_config('batch4q.pre_profile',  public.pt_snapshot('51000000-0000-0000-0000-000000000003')::text, false);
select set_config('batch4q.pre_updated',  public.pt_updated_at('51000000-0000-0000-0000-000000000003')::text, false);
select set_config('batch4q.pre_customer', public.pt_customer_snapshot('c0000000-0000-0000-0000-000000000010')::text, false);
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;

-- 1) Valid MFA-enrolled active ADMIN promotes active STAFF.
do $$ begin
  perform public.promote_staff_to_admin('51000000-0000-0000-0000-000000000003');
  perform public.pt_assert(1, 'POSITIVE: MFA-enrolled active ADMIN promotes active STAFF',
    public.pt_role('51000000-0000-0000-0000-000000000003') = 'ADMIN');
exception when others then
  perform public.pt_assert(1, 'POSITIVE: MFA-enrolled active ADMIN promotes active STAFF', false, SQLERRM);
end $$;

-- 2) Audit event exists, actor-attributed, old/new roles recorded.
do $$ begin
  perform public.pt_assert(2, 'POSITIVE: ROLE_PROMOTE audit row recorded with actor + role transition',
    public.pt_promote_audits('51000000-0000-0000-0000-000000000003') = 1
    and exists (select 1 from public.audit_logs
                 where action = 'ROLE_PROMOTE' and entity_type = 'profiles'
                   and entity_id = '51000000-0000-0000-0000-000000000003'
                   and actor_id = 'a1000000-0000-0000-0000-000000000001'
                   and old_values = jsonb_build_object('role','STAFF')
                   and new_values = jsonb_build_object('role','ADMIN')
                   and created_at is not null));
exception when others then
  perform public.pt_assert(2, 'POSITIVE: ROLE_PROMOTE audit row recorded with actor + role transition', false, SQLERRM);
end $$;

-- 3) Profile mutation scope: only `role` changed (plus the schema's standard
--    updated_at touch); every other column is byte-for-byte identical.
do $$ begin
  perform public.pt_assert(3, 'POSITIVE: only the target role changed (name/active/mfa/created untouched)',
    public.pt_snapshot('51000000-0000-0000-0000-000000000003')::text
      = current_setting('batch4q.pre_profile', true)
    and public.pt_updated_at('51000000-0000-0000-0000-000000000003')
      >= current_setting('batch4q.pre_updated', true)::timestamptz);
exception when others then
  perform public.pt_assert(3, 'POSITIVE: only the target role changed (name/active/mfa/created untouched)', false, SQLERRM);
end $$;

-- 4) Target ownership + business data unchanged (no promotion side effect on
--    business tables; owner_id remains the target's own uid).
do $$ begin
  perform public.pt_assert(4, 'POSITIVE: target ownership unchanged; business tables untouched',
    public.pt_customer_snapshot('c0000000-0000-0000-0000-000000000010')::text
      = current_setting('batch4q.pre_customer', true)
    and public.pt_customer_named('Promo Sentinel Customer') = 1);
exception when others then
  perform public.pt_assert(4, 'POSITIVE: target ownership unchanged; business tables untouched', false, SQLERRM);
end $$;

-- ---------------------------------------------------------------------------
-- NEGATIVE
-- ---------------------------------------------------------------------------

-- 5) STAFF cannot promote (require_admin rejects the caller role).
select set_config('request.jwt.claim.sub', '71000000-0000-0000-0000-000000000007', false);
do $$ begin
  perform public.promote_staff_to_admin('72000000-0000-0000-0000-000000000008');
  perform public.pt_assert(5, 'NEGATIVE: STAFF cannot promote STAFF', false, 'call unexpectedly succeeded');
exception when insufficient_privilege then
  perform public.pt_assert(5, 'NEGATIVE: STAFF cannot promote STAFF',
    public.pt_role('72000000-0000-0000-0000-000000000008') = 'STAFF');
when others then
  perform public.pt_assert(5, 'NEGATIVE: STAFF cannot promote STAFF',
    public.pt_role('72000000-0000-0000-0000-000000000008') = 'STAFF', SQLERRM);
end $$;

-- 6) STAFF cannot promote themselves (self + non-ADMIN caller).
do $$ begin
  perform public.promote_staff_to_admin('71000000-0000-0000-0000-000000000007');
  perform public.pt_assert(6, 'NEGATIVE: STAFF cannot promote themselves', false, 'call unexpectedly succeeded');
exception when insufficient_privilege then
  perform public.pt_assert(6, 'NEGATIVE: STAFF cannot promote themselves',
    public.pt_role('71000000-0000-0000-0000-000000000007') = 'STAFF');
when others then
  perform public.pt_assert(6, 'NEGATIVE: STAFF cannot promote themselves',
    public.pt_role('71000000-0000-0000-0000-000000000007') = 'STAFF', SQLERRM);
end $$;

-- 7) ADMIN without MFA enrollment cannot promote.
select set_config('request.jwt.claim.sub', 'a2000000-0000-0000-0000-000000000002', false);
do $$ begin
  perform public.promote_staff_to_admin('72000000-0000-0000-0000-000000000008');
  perform public.pt_assert(7, 'NEGATIVE: ADMIN without MFA enrollment cannot promote', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(7, 'NEGATIVE: ADMIN without MFA enrollment cannot promote',
    public.pt_role('72000000-0000-0000-0000-000000000008') = 'STAFF', SQLERRM);
end $$;

-- 8) Inactive ADMIN cannot promote.
select set_config('request.jwt.claim.sub', 'a3000000-0000-0000-0000-000000000009', false);
do $$ begin
  perform public.promote_staff_to_admin('72000000-0000-0000-0000-000000000008');
  perform public.pt_assert(8, 'NEGATIVE: inactive ADMIN cannot promote', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(8, 'NEGATIVE: inactive ADMIN cannot promote',
    public.pt_role('72000000-0000-0000-0000-000000000008') = 'STAFF', SQLERRM);
end $$;

-- 9) Target nonexistent.
select set_config('request.jwt.claim.sub', 'a1000000-0000-0000-0000-000000000001', false);
do $$ begin
  perform public.promote_staff_to_admin('00000000-0000-0000-0000-0000000000ff');
  perform public.pt_assert(9, 'NEGATIVE: nonexistent target rejected', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(9, 'NEGATIVE: nonexistent target rejected', true, SQLERRM);
end $$;

-- 10) Target inactive.
do $$ begin
  perform public.promote_staff_to_admin('53000000-0000-0000-0000-000000000005');
  perform public.pt_assert(10, 'NEGATIVE: inactive target rejected', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(10, 'NEGATIVE: inactive target rejected',
    public.pt_role('53000000-0000-0000-0000-000000000005') = 'STAFF', SQLERRM);
end $$;

-- 11) Target already ADMIN (re-promotion attempt on the earlier success).
do $$ begin
  perform public.promote_staff_to_admin('51000000-0000-0000-0000-000000000003');
  perform public.pt_assert(11, 'NEGATIVE: target already ADMIN rejected (no second transition)', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(11, 'NEGATIVE: target already ADMIN rejected (no second transition)',
    public.pt_role('51000000-0000-0000-0000-000000000003') = 'ADMIN', SQLERRM);
end $$;

-- 12) Target without MFA enrollment rejected (4O/4P target contract).
do $$ begin
  perform public.promote_staff_to_admin('52000000-0000-0000-0000-000000000004');
  perform public.pt_assert(12, 'NEGATIVE: target without MFA enrollment rejected', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(12, 'NEGATIVE: target without MFA enrollment rejected',
    public.pt_role('52000000-0000-0000-0000-000000000004') = 'STAFF', SQLERRM);
end $$;

-- 13) Exactly one audit row for the single successful transition (no
--     duplicate from the rejected attempts).
do $$ begin
  perform public.pt_assert(13, 'NEGATIVE: rejected attempts produce no audit row',
    public.pt_promote_audits('51000000-0000-0000-0000-000000000003') = 1
    and public.pt_promote_audits('72000000-0000-0000-0000-000000000008') = 0);
exception when others then
  perform public.pt_assert(13, 'NEGATIVE: rejected attempts produce no audit row', false, SQLERRM);
end $$;

-- 14) ADMIN self-promotion (actor = target) — the explicit contract.
do $$ begin
  perform public.promote_staff_to_admin('a1000000-0000-0000-0000-000000000001');
  perform public.pt_assert(14, 'NEGATIVE: ADMIN self-promotion rejected', false, 'call unexpectedly succeeded');
exception when others then
  perform public.pt_assert(14, 'NEGATIVE: ADMIN self-promotion rejected', true, SQLERRM);
end $$;

-- 15) Ownership immutability: a cross-user owner_id write on a business table
--     changes 0 rows for the ADMIN-bound session (customers is owner-scoped by
--     RLS; bmr_accounts additionally carries the 00021 owner_id immutability
--     trigger). Owner_id must remain the target's own uid.
--     (profiles carries no owner_id — ownership lives on business tables keyed
--     to the target's own uid; promotion never touches any of them.)
do $$
declare v_r text;
begin
  v_r := public.pt_try_update($q$update public.customers
                                 set owner_id = 'a1000000-0000-0000-0000-000000000001'
                               where id = 'c0000000-0000-0000-0000-000000000010'$q$);
  perform public.pt_assert(15, 'NEGATIVE: caller cannot modify another user''s ownership (0 rows, owner_id intact)',
    (v_r like 'ok:0' or v_r like 'ERR %')
    and public.pt_customer_snapshot('c0000000-0000-0000-0000-000000000010')::text
        = current_setting('batch4q.pre_customer', true),
    v_r);
end $$;

-- 16) Direct cross-user profile role write via the RLS channel still changes 0
--     rows (profiles_update_self stays self-scoped and the 00043/00063 guard
--     still rejects role writes; the RPC signature accepts no role parameter,
--     so no arbitrary destination role can be supplied).
do $$
declare v_r text;
begin
  v_r := public.pt_try_update($q$update public.profiles
                                 set role = 'STAFF'
                               where id = '51000000-0000-0000-0000-000000000003'$q$);
  perform public.pt_assert(16, 'NEGATIVE: direct cross-user profile role write rejected (RLS/guard intact)',
    (v_r like 'ok:0' or v_r like 'ERR %')
    and public.pt_role('51000000-0000-0000-0000-000000000003') = 'ADMIN',
    v_r);
end $$;

-- 17) Direct SELF-service role write by a STAFF session is still rejected by
--     the 00043/00063 guard (guard intact for ordinary profile updates).
select set_config('request.jwt.claim.sub', '71000000-0000-0000-0000-000000000007', false);
do $$ begin
  update public.profiles set role = 'ADMIN' where id = '71000000-0000-0000-0000-000000000007';
  perform public.pt_assert(17, 'NEGATIVE: STAFF direct self role-write rejected by 00043/00063 guard',
    false, 'guard did not reject the self role write');
exception when others then
  perform public.pt_assert(17, 'NEGATIVE: STAFF direct self role-write rejected by 00043/00063 guard',
    public.pt_role('71000000-0000-0000-0000-000000000007') = 'STAFF', SQLERRM);
end $$;

-- 18) RLS unchanged: STAFF still sees only its own profile row and its own
--     business rows under the current policies.
select set_config('request.jwt.claim.sub', '72000000-0000-0000-0000-000000000008', false);
do $$ begin
  perform public.pt_assert(18, 'RLS: STAFF sees only its own profile row and its own business rows',
    (select count(*) from public.profiles) = 1
    and (select count(*) from public.customers) = 1
    and exists (select 1 from public.customers
                 where id = 'c0000000-0000-0000-0000-000000000010'
                   and owner_id = '72000000-0000-0000-0000-000000000008'));
exception when others then
  perform public.pt_assert(18, 'RLS: STAFF sees only its own profile row and its own business rows', false, SQLERRM);
end $$;

-- 19) FINAL: the isolation target remains STAFF after every negative attempt.
do $$ begin
  perform public.pt_assert(19, 'FINAL: isolation target remains STAFF after every negative attempt',
    public.pt_role('72000000-0000-0000-0000-000000000008') = 'STAFF');
exception when others then
  perform public.pt_assert(19, 'FINAL: isolation target remains STAFF after every negative attempt', false, SQLERRM);
end $$;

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
    raise exception 'PROMOTION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % PROMOTION TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;
