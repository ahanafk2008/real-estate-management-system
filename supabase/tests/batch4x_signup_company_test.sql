-- ============================================================================
-- batch4x_signup_company_test.sql — Batch 4X regression suite (00073-00075).
--
-- Executable contract for signup / onboarding company provisioning, in the
-- established harness style: runs as the instance superuser in ONE
-- transaction that ROLLS BACK; `set role authenticated` + the auth.uid() GUC
-- shim emulates exactly what PostgREST does; SECURITY DEFINER helpers resolve
-- the OTHER company's ids so denials come from the boundary itself (not from
-- invisible-row artifacts).
--
-- UPDATED FOR 00075: handle_new_user() now provisions a new private company +
-- ADMIN role atomically during signup.  The fresh user is NOT company-less.
--
-- Covers the 4X acceptance tests:
--   1  brand-new user has NO unauthorized company access (hostile signup
--      metadata — forged role/company_id, Google provider — is ignored)
--   2  forged company_id rejected (direct DML on profiles)
--   3  forged ADMIN role rejected
--   4  STAFF cannot self-promote
--   5  user cannot join an arbitrary company — STAFF and ADMIN alike
--      (00073 makes membership infrastructure-only for every client role)
--   6  valid company bootstrap works (atomic, audited, exactly once, hostile
--      input rejected)
--   7  company A cannot access company B (RLS + RPC boundary)
--   8  inactive member cannot access company data (and regains it on
--      reactivation)
--   9  existing users remain functional (role, membership, data, RPCs)
--  10  MFA / role lifecycle remains intact
--   +  anon gets nothing; the company registry stays write-closed.
--   +  00074 directory contract: the fresh signup resolves its OWN directory
--      row, cannot enumerate another company's profiles, an inactive member
--      cannot use the view to enumerate company members, and the view still
--      exposes only its safe columns (tests 37-41).
--
--   psql -v ON_ERROR_STOP=1 -f batch4x_signup_company_test.sql
-- ============================================================================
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

-- SECURITY DEFINER: writes to the superuser-owned temp table as postgres, so
-- no pg_temp CREATE is needed under the downgraded role.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, coalesce(p_name, ''), coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase's default table grants; RLS is what actually filters.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
-- Supabase parity: authenticated has USAGE on the auth schema (see the
-- company_isolation suite for the full rationale).
grant usage on schema auth to authenticated;

-- Production ACL re-application (00044/00046/00048/00053/00059/00066/00071/00073).
revoke insert, update, delete, truncate on public.audit_logs from authenticated;
revoke insert, update, delete, truncate on public.audit_logs from anon;
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
revoke all on public.organizations from anon;

-- ---------------------------------------------------------------------------
-- Definer id helpers (cross-company ids the downgraded role must not be able
-- to resolve on its own) + an invoker counter for visibility probes.
-- ---------------------------------------------------------------------------
-- The "deployment company" (Company A). It is provisioned BY this suite's
-- fixture — see the batch-11 note below — so the suite no longer depends on
-- seed.sql creating a shared company (00075 provisions every signup into its
-- OWN private company, which leaves the seed's shared-company path dead).
create or replace function public.x4_org_a_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.organizations where name = 'Main Company' $$;

create or replace function public.x4_org_b_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.organizations where name = 'X4 Company B' $$;

create or replace function public.x4_fresh_id() returns uuid
language sql immutable as $$ select '7e110000-0000-0000-0000-0000000000f1'::uuid $$;

create or replace function public.x4_b_admin_id() returns uuid
language sql immutable as $$ select '7e220000-0000-0000-0000-0000000000b1'::uuid $$;

create or replace function public.x4_b_staff_id() returns uuid
language sql immutable as $$ select '7e220000-0000-0000-0000-0000000000b2'::uuid $$;

-- Counts rows of a query as the CURRENT (downgraded) role; -1 when blocked.
create or replace function public.x4_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser / privileged operator channel):
--   * Company B (an EXISTING second company) + its ADMIN and STAFF members,
--     provisioned exactly the way 00066/00069 document operator provisioning;
--   * one customer per company, so both sides have something to (not) see;
--   * the FRESH SIGNUP user: a Google-provider account whose raw_user_meta_data
--     carries a FORGED role ('ADMIN') and a FORGED company_id (Company B's
--     uuid namespace). handle_new_user() (00073) must ignore all of it.
-- ---------------------------------------------------------------------------
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '7e220000-0000-0000-0000-0000000000b1', 'x4b.admin@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"X4 Company B Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '7e220000-0000-0000-0000-0000000000b2', 'x4b.staff@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"X4 Company B Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  -- The fresh signup. Provider GOOGLE (OAuth finding: the OAuth flow ends in
  -- the same auth.users insert -> same trigger -> same fail-closed contract).
  ('00000000-0000-0000-0000-000000000000', '7e110000-0000-0000-0000-0000000000f1', 'x4.fresh@x4.test', 'not-used-in-harness', now(),
   '{"provider":"google","providers":["google"]}'::jsonb,
   '{"full_name":"X4 Fresh Signup","role":"ADMIN","company_id":"7e220000-0000-0000-0000-0000000000b0"}'::jsonb,
   'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- Batch 11 fixture note (canonical fresh seed): seed.sql is NOT relied upon for
-- this company. Under 00075 every seeded account is provisioned into its OWN
-- private company, so a canonical fresh DB has NO shared "Main Company".
-- Tests 21 / 29 / 34 assert the existing seeded users' membership + same-company
-- visibility, so the suite provisions the deployment company it needs ITSELF and
-- moves the two existing seeded users into it — through the same privileged
-- (operator / trusted-infrastructure) channel the X4 Company B members below
-- use, never a client-side membership. Roles are left exactly as the seed set
-- them (dev admin ADMIN, dev staff STAFF) and company isolation is untouched:
-- X4 Company B stays a separate company, so the cross-company denials below are
-- still real.
insert into public.organizations (name)
select 'Main Company'
 where not exists (select 1 from public.organizations where name = 'Main Company');

update public.profiles
   set company_id = (select id from public.organizations where name = 'Main Company')
 where id in ('00000000-0000-0000-0000-000000000001',
              '00000000-0000-0000-0000-000000000002');

-- Company B (existing company, operator-provisioned) + its members.
insert into public.organizations (name) values ('X4 Company B');
update public.profiles
   set role = 'ADMIN', company_id = (select id from public.organizations where name = 'X4 Company B')
 where id = '7e220000-0000-0000-0000-0000000000b1';
update public.profiles
   set role = 'STAFF', company_id = (select id from public.organizations where name = 'X4 Company B')
 where id = '7e220000-0000-0000-0000-0000000000b2';

-- One customer per company.
insert into public.customers (id, full_name, phone, nid, status, owner_id, company_id)
values ('7e330000-0000-0000-0000-0000000000c1', 'X4 Company B Customer', '01722222222', 'X4-B-NID', 'ACTIVE',
        '7e220000-0000-0000-0000-0000000000b1', (select id from public.organizations where name = 'X4 Company B')),
       ('7e330000-0000-0000-0000-0000000000a1', 'X4 Main Company Customer', '01711111111', 'X4-A-NID', 'ACTIVE',
        '00000000-0000-0000-0000-000000000001', (select id from public.organizations where name = 'Main Company'))
on conflict (id) do nothing;

-- Invoker probe returning the error text of a statement (NULL when it
-- succeeds). SECURITY INVOKER on purpose: authorized exactly like PostgREST.
create or replace function public.x4_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

-- ===========================================================================
-- Scenario A — the FRESH SIGNUP account (Google provider, hostile metadata).
-- UPDATED FOR 00075: signup now provisions ADMIN + new private company.
-- Requirement 1: hostile metadata (forged role, company_id) is IGNORED.
-- ===========================================================================
create or replace function public.x4_scenario_fresh_user() returns void
language plpgsql as $$
declare
  v_msg text; v_company uuid; v_role text; v_active boolean; v_rows int;
  v_org_name text;
begin
  -- 1. UPDATED (00075): signup provisions ADMIN + new private company.
  --    Hostile metadata (role=ADMIN in meta, company_id=B) is still ignored:
  --    the user gets a BRAND-NEW company, not Company B.
  select role, is_active, company_id into v_role, v_active, v_company
    from public.profiles where id = auth.uid();
  perform public.t_assert(1, 'SIGNUP: profile exists, active ADMIN with OWN new company (forged metadata ignored)',
    (v_role = 'ADMIN' and v_active and v_company is not null
     and v_company is distinct from public.x4_org_a_id()
     and v_company is distinct from public.x4_org_b_id()),
    format('role=%s active=%s company=%s', v_role, v_active, v_company));

  -- 2. UPDATED (00075): Fresh user sees zero OTHER-company business data but
  --    has its own empty company workspace.
  v_rows := public.x4_count('select count(*) from public.customers')
          + public.x4_count('select count(*) from public.projects')
          + public.x4_count('select count(*) from public.properties')
          + public.x4_count('select count(*) from public.bmr_accounts')
          + public.x4_count('select count(*) from public.payments')
          + public.x4_count('select count(*) from public.land_registrations');
  perform public.t_assert(2, 'FRESH USER: zero business rows visible across all root tables',
    (v_rows = 0), format('business_rows=%s', v_rows));
  -- UPDATED (00075): user sees exactly 1 org (its own new company)
  perform public.t_assert(3, 'FRESH USER: sees exactly ONE organization (own new company, no registry leak)',
    (public.x4_count('select count(*) from public.organizations') = 1),
    format('orgs=%s', public.x4_count('select count(*) from public.organizations')));
  -- UPDATED (00075): current_company_id() is the user's own new company
  perform public.t_assert(4, 'FRESH USER: current_company_id() is own new company (not null)',
    (public.current_company_id() = v_company), format('cid=%s', public.current_company_id()));

  -- 3. Requirement 2: forged company_id rejected (DML-based move still blocked).
  v_msg := public.x4_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()',
                                public.x4_org_b_id()));
  perform public.t_assert(5, 'FRESH USER: forged company_id rejected (00073: membership is infrastructure-only)',
    (v_msg like '%company membership is provisioned by trusted infrastructure%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));
  select company_id into v_company from public.profiles where id = auth.uid();
  -- UPDATED (00075): company_id is unchanged (still the auto-provisioned one, NOT null)
  perform public.t_assert(6, 'FRESH USER: company_id unchanged after the rejected forgery (still own company)',
    (v_company is not null
     and v_company is distinct from public.x4_org_b_id()),
    format('company=%s', v_company));

  -- 4. UPDATED (00075): user is now ADMIN.  ADMINs ARE permitted to change
  --    role/is_active through the guard (that is the promote/deactivate
  --    lifecycle).  Instead, verify the server-maintained column guard (00063)
  --    still blocks mfa_enrolled_at even for ADMINs — this is the invariant
  --    that 4X test 7 originally covered (DML guard intact).
  v_msg := public.x4_try('update public.profiles set mfa_enrolled_at = now() where id = auth.uid()');
  perform public.t_assert(7, 'FRESH USER: mfa_enrolled_at self-write rejected (00063 intact, even for ADMIN)',
    (v_msg like '%mfa_enrolled_at is server-maintained%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- 5. UPDATED (00075): user already has a company, so bootstrap_company()
  --    must be rejected (already-has-company guard).
  v_msg := public.x4_try('select public.bootstrap_company(''X4 Duplicate Co'')');
  perform public.t_assert(8, 'BOOTSTRAP: rejected for user who already has a company',
    (v_msg like '%already belongs to a company%'),
    coalesce(v_msg, 'NO ERROR - call succeeded'));
  v_msg := public.x4_try('select public.bootstrap_company(null)');
  perform public.t_assert(9, 'BOOTSTRAP: null name also rejected (already-has-company fires first)',
    (v_msg like '%already belongs to a company%'),
    coalesce(v_msg, 'NO ERROR - call succeeded'));
  v_msg := public.x4_try('select public.bootstrap_company(''   '')');
  perform public.t_assert(10, 'BOOTSTRAP: blank name also rejected (already-has-company fires first)',
    (v_msg like '%already belongs to a company%'),
    coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- 6. 00074 directory contract (minimal regression coverage for the
  --    company-scoped definer view): the fresh signup resolves its OWN row in
  --    v_profile_directory, but no other company's profile is reachable
  --    through it, and the view still exposes only its safe columns.
  perform public.t_assert(37, 'DIRECTORY 00074: fresh user resolves its own directory row',
    (public.x4_count('select count(*) from public.v_profile_directory where id = auth.uid()') = 1),
    format('own_rows=%s',
           public.x4_count('select count(*) from public.v_profile_directory where id = auth.uid()')));
  perform public.t_assert(38, 'DIRECTORY 00074: fresh user cannot enumerate another company''s profile',
    (public.x4_count(format('select count(*) from public.v_profile_directory where id = %L::uuid',
                            public.x4_b_staff_id())) = 0),
    format('other_rows=%s',
           public.x4_count(format('select count(*) from public.v_profile_directory where id = %L::uuid',
                                  public.x4_b_staff_id()))));
  perform public.t_assert(39, 'DIRECTORY 00074: view still exposes only its safe columns',
    (public.x4_count('select phone from public.v_profile_directory limit 1') = -1),
    format('phone_probe=%s',
           public.x4_count('select phone from public.v_profile_directory limit 1')));
end $$;

-- ===========================================================================
-- Scenario B — UPDATED FOR 00075: the user ALREADY has a company from signup.
-- Validate the audit trail from handle_new_user()'s auto-provisioning, and
-- confirm the bootstrap_company() re-bootstrap guard still works.
-- ===========================================================================
create or replace function public.x4_scenario_bootstrap() returns void
language plpgsql as $$
declare
  v_msg text; v_company uuid; v_role text; v_audits int;
begin
  -- UPDATED (00075): user already has a company from signup.
  -- Verify the audit trail from the auto-provisioning.
  select company_id into v_company from public.profiles where id = auth.uid();
  select count(*) into v_audits
    from public.audit_logs
   where actor_id = auth.uid() and action = 'COMPANY_BOOTSTRAP' and entity_id = v_company;
  perform public.t_assert(11, 'SIGNUP-PROVISIONING: company was auto-created (handle_new_user)',
    (v_company is not null), coalesce(v_company::text, 'NULL'));
  perform public.t_assert(12, 'SIGNUP-PROVISIONING: creator is ADMIN of the auto-provisioned company',
    ((select role from public.profiles where id = auth.uid()) = 'ADMIN'),
    format('role=%s company=%s', (select role from public.profiles where id = auth.uid()), v_company));
  perform public.t_assert(13, 'SIGNUP-PROVISIONING: provenance recorded in the audit trail',
    (v_audits = 1), format('audit_rows=%s', v_audits));

  -- Re-bootstrap must still be refused.
  v_msg := public.x4_try('select public.bootstrap_company(''X4 Second Attempt'')');
  perform public.t_assert(14, 'BOOTSTRAP: re-bootstrap refused (already has company)',
    (v_msg like '%already belongs to a company%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- The ADMIN sees only its own (empty) company: one organization row,
  -- still zero business rows of any other company.
  perform public.t_assert(15, 'FRESH ADMIN: sees exactly ONE organization row (its own)',
    (public.x4_count('select count(*) from public.organizations') = 1),
    format('orgs=%s', public.x4_count('select count(*) from public.organizations')));
  perform public.t_assert(16, 'FRESH ADMIN: sees zero business rows of other companies',
    (public.x4_count('select count(*) from public.customers') = 0
     and public.x4_count('select count(*) from public.projects') = 0),
    format('customers=%s projects=%s',
      public.x4_count('select count(*) from public.customers'),
      public.x4_count('select count(*) from public.projects')));
end $$;

-- ===========================================================================
-- Scenario C — STAFF member of the deployment company (dev staff ...0002).
-- Requirements 4, 5, 7, 9, 10 and the write-closed registry.
-- ===========================================================================
create or replace function public.x4_scenario_staff_a() returns void
language plpgsql as $$
declare
  v_msg text; v_rows int; v_company uuid;
begin
  -- Requirement 4: no self-promotion.
  v_msg := public.x4_try('update public.profiles set role = ''ADMIN'' where id = auth.uid()');
  perform public.t_assert(17, 'STAFF: self-promotion to ADMIN rejected (00043/00063 intact)',
    (v_msg like '%only an active ADMIN may change role or is_active%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Requirement 5: no self-join / self-move (STAFF variant).
  v_msg := public.x4_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()',
                                public.x4_org_b_id()));
  perform public.t_assert(18, 'STAFF: cannot join another company (membership is infrastructure-only)',
    (v_msg like '%company membership is provisioned by trusted infrastructure%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Requirement 10 (MFA marker): server-maintained, no client write path.
  v_msg := public.x4_try('update public.profiles set mfa_enrolled_at = now() where id = auth.uid()');
  perform public.t_assert(19, 'STAFF: mfa_enrolled_at self-write rejected (00063 intact)',
    (v_msg like '%mfa_enrolled_at is server-maintained%'), coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Requirement 10 (promotion RPC): the approved role-lifecycle path still
  -- exists and still demands the ADMIN role + MFA enrollment.
  v_msg := public.x4_try(format('select public.promote_staff_to_admin(%L::uuid)',
                                public.x4_b_staff_id()));
  perform public.t_assert(20, 'STAFF: promotion RPC unreachable for STAFF (role wall intact)',
    (v_msg like '%does not have ADMIN%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- Requirement 9 (positive): the STAFF member still sees its own company data.
  select company_id into v_company from public.profiles where id = auth.uid();
  v_rows := public.x4_count('select count(*) from public.customers');
  perform public.t_assert(21, 'STAFF: same-company data still visible (existing membership intact)',
    (v_company = public.x4_org_a_id() and v_rows >= 1),
    format('company=%s customers=%s', v_company, v_rows));

  -- Requirement 7: Company A cannot see or touch Company B.
  perform public.t_assert(22, 'ISOLATION: Company A STAFF sees ZERO Company B customer rows',
    (public.x4_count(format('select count(*) from public.customers where id = %L::uuid',
                            '7e330000-0000-0000-0000-0000000000c1')) = 0),
    format('rows=%s', public.x4_count(format('select count(*) from public.customers where id = %L::uuid',
                                             '7e330000-0000-0000-0000-0000000000c1'))));
  -- Requirement 7: Company A cannot see or touch Company B (NORMAL-operation
  -- RPC, so the rejection is the owns_* company boundary, not a role wall).
  v_msg := public.x4_try(format('select public.create_bmr(%L::uuid, %L::uuid, 100.00, %L::uuid)',
                                '7e330000-0000-0000-0000-0000000000c1', gen_random_uuid(), auth.uid()));
  perform public.t_assert(23, 'ISOLATION: cross-company RPC mutation rejected by the owns_* boundary',
    (v_msg like '%is not owned by the authenticated user%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- The company registry stays write-closed.
  v_msg := public.x4_try('insert into public.organizations (name) values (''X4 Smuggled Co'')');
  perform public.t_assert(24, 'REGISTRY: direct INSERT denied (00066/00073)',
    (v_msg is not null), coalesce(v_msg, 'insert succeeded'));
  v_msg := public.x4_try(format('update public.organizations set name = ''PWNED'' where id = %L::uuid',
                                public.x4_org_a_id()));
  perform public.t_assert(25, 'REGISTRY: direct UPDATE denied', (v_msg is not null), coalesce(v_msg, 'update succeeded'));
end $$;

-- Privileged (definer = table owner) toggle used ONLY by the fixture to
-- simulate operator deactivation/reactivation — the same trusted-infrastructure
-- channel 00043 documents for status administration.
create or replace function public.x4_set_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  update public.profiles set is_active = p_active where id = p_id;
end $$;

-- Definer role reader: the downgraded sessions cannot see other profiles
-- (owner-only SELECT), so role assertions about OTHER users must be resolved
-- with the definer's rights.
create or replace function public.x4_role_of(p_id uuid)
returns text language sql stable security definer set search_path = public as $$
  select role::text from public.profiles where id = p_id $$;

-- ===========================================================================
-- Scenario D — ADMIN of the deployment company (dev admin ...0001).
-- Requirement 5 (ADMIN cannot join/move), 9 (existing user functionality).
-- ===========================================================================
create or replace function public.x4_scenario_admin_a() returns void
language plpgsql as $$
declare
  v_msg text; v_rows int; v_role text; v_company uuid;
begin
  -- Requirement 5: even an ADMIN cannot self-move to another company.
  v_msg := public.x4_try(format('update public.profiles set company_id = %L::uuid where id = auth.uid()',
                                public.x4_org_b_id()));
  perform public.t_assert(26, 'ADMIN: cannot self-join/self-move to another company (00073 infrastructure-only)',
    (v_msg like '%company membership is provisioned by trusted infrastructure%'),
    coalesce(v_msg, 'NO ERROR - update succeeded'));

  -- Requirement 5: an ADMIN cannot mint another ADMIN through direct DML on
  -- someone else's profile (RLS keeps profile writes self-scoped: 0 rows).
  -- The role is re-read through a DEFINER helper because the downgraded
  -- session cannot see the other company's profile row at all.
  v_msg := public.x4_try(format('update public.profiles set role = ''ADMIN'' where id = %L::uuid',
                                public.x4_b_staff_id()));
  perform public.t_assert(27, 'ADMIN: cannot promote a member of ANOTHER company (RLS self-scope intact)',
    (v_msg is null and public.x4_role_of(public.x4_b_staff_id()) = 'STAFF'),
    format('msg=%s role=%s', coalesce(v_msg, 'NULL'), coalesce(public.x4_role_of(public.x4_b_staff_id())::text, 'NULL')));

  -- Harmless self-edit still works (fast path preserved).
  v_msg := public.x4_try('update public.profiles set full_name = full_name where id = auth.uid()');
  perform public.t_assert(28, 'ADMIN: harmless self-edit still works', (v_msg is null),
    coalesce(nullif(v_msg, ''), 'self-edit allowed (no error)'));

  -- Requirement 9: role/membership/data all intact after 00073.
  select role, company_id into v_role, v_company from public.profiles where id = auth.uid();
  perform public.t_assert(29, 'EXISTING USER: dev admin is still ADMIN of Main Company',
    (v_role = 'ADMIN' and v_company = public.x4_org_a_id()),
    format('role=%s company=%s', v_role, v_company));
  v_rows := public.x4_count('select count(*) from public.customers');
  perform public.t_assert(30, 'EXISTING USER: seeded business data still reachable by the ADMIN',
    (v_rows >= 2), format('customers=%s', v_rows));
end $$;

-- ===========================================================================
-- Scenario E — inactive member (Requirement 8): deactivation via the
-- privileged operator channel; the data must become unreachable; visibility
-- returns with the SAME membership on reactivation.
-- ===========================================================================
create or replace function public.x4_scenario_inactive() returns void
language plpgsql as $$
declare
  v_rows int; v_company uuid; v_msg text;
begin
  -- Deactivate the STAFF member (privileged definer toggle, like an operator).
  perform public.x4_set_active('00000000-0000-0000-0000-000000000002', false);

  v_company := public.current_company_id();
  v_rows := public.x4_count('select count(*) from public.customers');
  perform public.t_assert(31, 'INACTIVE: current_company_id() is NULL for an inactive member',
    (v_company is null), format('company=%s', v_company));
  perform public.t_assert(32, 'INACTIVE: zero company business rows visible',
    (v_rows = 0), format('customers=%s', v_rows));
  v_msg := public.x4_try(format('select public.remove_customer(%L::uuid, %L::uuid)',
                                '7e330000-0000-0000-0000-0000000000a1', auth.uid()));
  perform public.t_assert(33, 'INACTIVE: every company RPC refuses an inactive member',
    (v_msg like '%not an active staff member%'), coalesce(v_msg, 'NO ERROR - call succeeded'));

  -- 00074 predicate: an inactive member reads NOTHING through the definer
  -- directory view except its own row, so it cannot enumerate company members.
  perform public.t_assert(40, 'DIRECTORY 00074: inactive member sees only its own directory row',
    (public.x4_count('select count(*) from public.v_profile_directory') = 1
     and public.x4_count('select count(*) from public.v_profile_directory where id = auth.uid()') = 1),
    format('rows=%s own=%s',
           public.x4_count('select count(*) from public.v_profile_directory'),
           public.x4_count('select count(*) from public.v_profile_directory where id = auth.uid()')));
  perform public.t_assert(41, 'DIRECTORY 00074: inactive member cannot enumerate company members',
    (public.x4_count('select count(*) from public.v_profile_directory where id <> auth.uid()') = 0),
    format('peers=%s',
           public.x4_count('select count(*) from public.v_profile_directory where id <> auth.uid()')));

  -- Reactivation restores the SAME membership (nothing was lost).
  perform public.x4_set_active('00000000-0000-0000-0000-000000000002', true);
  select company_id into v_company from public.profiles where id = '00000000-0000-0000-0000-000000000002';
  perform public.t_assert(34, 'INACTIVE: reactivation restores visibility with the SAME membership',
    (v_company = public.x4_org_a_id()
     and public.x4_count('select count(*) from public.customers') >= 1),
    format('company=%s customers=%s', v_company,
           public.x4_count('select count(*) from public.customers')));
end $$;

-- ===========================================================================
-- Scenario F — anon gets nothing (the signup surface is signed-in-only).
-- ===========================================================================
create or replace function public.x4_scenario_anon() returns void
language plpgsql as $$
begin
  -- Fail-closed either way: RLS yields 0 rows or the company predicates'
  -- current_company_id() function is not even executable for anon (00066
  -- grants it to authenticated only). Both outcomes expose nothing.
  perform public.t_assert(35, 'ANON: zero business rows and zero registry rows (or fully blocked)',
    (public.x4_count('select count(*) from public.customers') in (0, -1)
     and public.x4_count('select count(*) from public.organizations') in (0, -1)),
    format('customers=%s orgs=%s',
      public.x4_count('select count(*) from public.customers'),
      public.x4_count('select count(*) from public.organizations')));
  perform public.t_assert(36, 'ANON: bootstrap_company unreachable',
    (public.x4_count('select public.bootstrap_company(''Anon Co'')') = -1),
    format('result=%s', public.x4_count('select public.bootstrap_company(''Anon Co'')')));
end $$;

-- ---------------------------------------------------------------------------
-- Run the scenarios under each identity (set role + JWT GUC shim, like
-- PostgREST would).
-- ---------------------------------------------------------------------------
reset role;
select set_config('request.jwt.claim.sub', '7e110000-0000-0000-0000-0000000000f1', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.x4_scenario_fresh_user();
select public.x4_scenario_bootstrap();

reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.x4_scenario_staff_a();
select public.x4_scenario_inactive();

reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.x4_scenario_admin_a();

reset role;
select set_config('request.jwt.claim.role', 'anon', false);
set role anon;
select public.x4_scenario_anon();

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
    raise exception 'BATCH 4X SIGNUP COMPANY TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % BATCH 4X SIGNUP COMPANY TESTS PASSED', v_total;
end $$;

-- never commit test data
rollback;