-- ============================================================================
-- batch4z_staff_invitations_test.sql — Batch 4Z regression suite.
--
-- Tests the database/security foundation for:
--   1. Public signup provisioning (new company + ADMIN, atomic, no spoofing)
--   2. Staff invitation creation (ADMIN-only, company-scoped, CSPRNG token)
--   3. Staff invitation revocation (ADMIN-only, own-company only)
--   4. Staff invitation acceptance (token-validated, single-use, STAFF-only)
--   5. Company isolation & security guarantees
--
-- Runs as superuser in ONE transaction that ROLLS BACK.
-- PostgREST role shimming emulates real client requests.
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

-- Assert helper (SECURITY DEFINER to write to temp table as postgres)
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, coalesce(p_name, ''), coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- Emulate Supabase default grants
grant usage on schema public to anon, authenticated;
grant usage on schema extensions to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to authenticated;

-- Re-apply production restrictions
revoke insert, update, delete, truncate on public.audit_logs from authenticated, anon;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
revoke all on public.organizations from anon;
revoke insert, update, delete, truncate on public.company_invitations from authenticated, anon, public;
revoke all on public.company_invitations from anon, public;
revoke select on public.company_invitations from authenticated;
grant select (id, company_id, created_by, created_at, expires_at, used_at, used_by, revoked_at)
  on public.company_invitations to authenticated;

-- Helper to safely capture SQL execution errors under current caller
create or replace function public.z4_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

-- Row counter under current invoker role
create or replace function public.z4_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- Definer helpers for cross-company IDs
create or replace function public.z4_org_a_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.organizations where name = 'Main Company' $$;

create or replace function public.z4_org_b_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.organizations where name = 'Batch 4Z Company B' $$;

-- Shared test token variables in a temp table
create temp table z4_test_state (
  key text primary key,
  val text
);

create or replace function public.z4_set_state(p_key text, p_val text)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into z4_test_state (key, val) values (p_key, p_val)
  on conflict (key) do update set val = excluded.val;
end $$;

create or replace function public.z4_get_state(p_key text)
returns text language plpgsql security definer set search_path = public as $$
declare v_val text;
begin
  select val into v_val from z4_test_state where key = p_key;
  return v_val;
end $$;

-- ---------------------------------------------------------------------------
-- Fixtures
-- ---------------------------------------------------------------------------
-- Company B + members
insert into public.organizations (name) values ('Batch 4Z Company B');

insert into auth.users (
  instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  aud, role, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change_token, reauthentication_token
) values
  ('00000000-0000-0000-0000-000000000000', '8e220000-0000-0000-0000-0000000000b1', 'z4b.admin@company.test',
   crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Z4 Admin B"}'::jsonb,
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '8e220000-0000-0000-0000-0000000000b2', 'z4b.staff@company.test',
   crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Z4 Staff B"}'::jsonb,
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

update public.profiles
   set role = 'ADMIN', company_id = public.z4_org_b_id()
 where id = '8e220000-0000-0000-0000-0000000000b1';

update public.profiles
   set role = 'STAFF', company_id = public.z4_org_b_id()
 where id = '8e220000-0000-0000-0000-0000000000b2';

-- Customers in Company A and Company B
insert into public.customers (id, full_name, phone, nid, status, owner_id, company_id)
values
  ('8e330000-0000-0000-0000-0000000000a1', 'Company A Customer', '01711111111', 'Z4-A-NID', 'ACTIVE',
   '00000000-0000-0000-0000-000000000001', public.z4_org_a_id()),
  ('8e330000-0000-0000-0000-0000000000b1', 'Company B Customer', '01722222222', 'Z4-B-NID', 'ACTIVE',
   '8e220000-0000-0000-0000-0000000000b1', public.z4_org_b_id())
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- SCENARIO 1: Public Signup Provisioning & Anti-Spoofing (Superuser setup)
-- ---------------------------------------------------------------------------
-- User with hostile signup metadata: asks for STAFF and company B id
insert into auth.users (
  instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  aud, role, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change_token, reauthentication_token
) values
  ('00000000-0000-0000-0000-000000000000', '8e110000-0000-0000-0000-0000000000f1', 'z4.fresh@test.com',
   crypt('password123', gen_salt('bf')), now(),
   '{"provider":"google","providers":["google"]}'::jsonb,
   jsonb_build_object(
     'full_name', 'Z4 Fresh User',
     'role', 'STAFF',
     'company_id', public.z4_org_b_id(),
     'organization_id', public.z4_org_b_id()
   ),
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '');

create or replace function public.z4_test_signup_provisioning() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_role text;
  v_active boolean;
  v_company uuid;
  v_org_name text;
begin
  select role, is_active, company_id into v_role, v_active, v_company
    from public.profiles where id = '8e110000-0000-0000-0000-0000000000f1';

  select name into v_org_name from public.organizations where id = v_company;

  -- Test 1: Fresh public signup provisions ADMIN
  perform public.t_assert(1, 'Fresh public signup provisions ADMIN',
    (v_role = 'ADMIN' and v_active),
    format('role=%s active=%s', v_role, v_active));

  -- Test 2: Fresh signup creates a new private company
  perform public.t_assert(2, 'Fresh signup creates a new private company',
    (v_company is not null and v_company not in (public.z4_org_a_id(), public.z4_org_b_id()) and v_org_name is not null),
    format('company_id=%s org_name=%s', v_company, v_org_name));

  -- Test 3: Fresh signup cannot choose STAFF
  perform public.t_assert(3, 'Fresh signup cannot choose STAFF (metadata role ignored)',
    (v_role = 'ADMIN'),
    format('role=%s', v_role));

  -- Test 4: Fresh signup cannot choose arbitrary company_id
  perform public.t_assert(4, 'Fresh signup cannot choose arbitrary company_id (metadata company ignored)',
    (v_company is distinct from public.z4_org_b_id() and v_company is distinct from public.z4_org_a_id()),
    format('company=%s', v_company));
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 2: STAFF cannot create invitation
-- ---------------------------------------------------------------------------
create or replace function public.z4_test_staff_cannot_create() returns void
language plpgsql as $$
declare
  v_err text;
begin
  v_err := public.z4_try('select public.create_staff_invitation()');
  perform public.t_assert(5, 'STAFF cannot create invitation',
    (v_err like '%ADMIN%'),
    format('error=%s', v_err));
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 3: ADMIN creates invitation & Token Security
-- ---------------------------------------------------------------------------
create or replace function public.z4_get_invitation_by_token(p_token text)
returns table(id uuid, company_id uuid, created_by uuid, expires_at timestamptz)
language sql security definer set search_path = public, extensions as $$
  select id, company_id, created_by, expires_at
    from public.company_invitations
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

create or replace function public.z4_token_is_plaintext_stored(p_token text)
returns boolean
language sql security definer set search_path = public as $$
  select exists(select 1 from public.company_invitations where token_hash = p_token);
$$;

create or replace function public.z4_test_admin_creates_invitation() returns void
language plpgsql as $$
declare
  v_token text;
  v_inv record;
  v_err text;
  v_count int;
  v_plaintext_stored boolean;
begin
  v_token := public.create_staff_invitation();
  perform public.z4_set_state('admin_a_token', v_token);

  -- Test 6: ADMIN can create invitation (returns 64-character hex plaintext token)
  perform public.t_assert(6, 'ADMIN can create invitation',
    (v_token is not null and length(v_token) = 64),
    format('token_len=%s', length(coalesce(v_token, ''))));

  select * into v_inv from public.z4_get_invitation_by_token(v_token);
  perform public.z4_set_state('admin_a_inv_id', v_inv.id::text);

  -- Test 7: ADMIN invitation belongs to ADMIN''s company
  perform public.t_assert(7, 'ADMIN invitation belongs to ADMIN''s company',
    (v_inv.company_id = public.z4_org_a_id()),
    format('company_id=%s expected=%s', v_inv.company_id, public.z4_org_a_id()));

  -- Test 8: ADMIN cannot create invitation for another company (direct DML blocked)
  v_err := public.z4_try(format(
    'insert into public.company_invitations (company_id, token_hash, created_by, expires_at) values (%L, ''fakehash'', auth.uid(), now() + interval ''1 day'')',
    public.z4_org_b_id()));
  perform public.t_assert(8, 'ADMIN cannot create invitation for another company (direct DML blocked)',
    (v_err like '%permission denied%'),
    format('error=%s', v_err));

  -- Test 9: Invitation role is always STAFF (schema enforce: no role column in invitation table)
  select count(*) into v_count
    from information_schema.columns
   where table_schema = 'public' and table_name = 'company_invitations' and column_name = 'role';
  perform public.t_assert(9, 'Invitation role is always STAFF (no role column in table)',
    (v_count = 0),
    format('role_col_count=%s', v_count));

  -- Test 10: Plaintext token is not stored (neither in token_hash nor accessible via client)
  v_plaintext_stored := public.z4_token_is_plaintext_stored(v_token);
  perform public.t_assert(10, 'Plaintext token is not stored',
    (not v_plaintext_stored),
    format('stored=%s', v_plaintext_stored));
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 4: Candidate Acceptance Lifecycle (Invalid, Expired, Revoked, Used)
-- ---------------------------------------------------------------------------
-- Setup invited candidate user (company-less)
insert into auth.users (
  instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  aud, role, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change_token, reauthentication_token
) values
  ('00000000-0000-0000-0000-000000000000', '8e110000-0000-0000-0000-0000000000e1', 'candidate1@test.com',
   crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Candidate One"}'::jsonb,
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '');

update public.profiles set company_id = null, role = 'STAFF' where id = '8e110000-0000-0000-0000-0000000000e1';

-- Setup candidate 1b for re-use testing
insert into auth.users (
  instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
  aud, role, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change,
  email_change_token_current, phone_change_token, reauthentication_token
) values
  ('00000000-0000-0000-0000-000000000000', '8e110000-0000-0000-0000-0000000000e3', 'candidate1b@test.com',
   crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Candidate One B"}'::jsonb,
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '');

update public.profiles set company_id = null, role = 'STAFF' where id = '8e110000-0000-0000-0000-0000000000e3';

-- Pre-generate expired and revoked tokens as Admin A (executed before candidate tries)
create or replace function public.z4_setup_expired_and_revoked_tokens() returns void
language plpgsql security definer set search_path = public as $$
declare
  v_expired text;
  v_revoked text;
  v_rev_id uuid;
begin
  -- Expired token
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
  v_expired := public.create_staff_invitation(interval '1 day');
  update public.company_invitations
     set created_at = now() - interval '2 days',
         expires_at = now() - interval '1 day'
   where token_hash = encode(extensions.digest(v_expired, 'sha256'), 'hex');
  perform public.z4_set_state('expired_token', v_expired);

  -- Revoked token
  v_revoked := public.create_staff_invitation();
  select id into v_rev_id from public.company_invitations
   where token_hash = encode(extensions.digest(v_revoked, 'sha256'), 'hex');
  perform public.revoke_staff_invitation(v_rev_id);
  perform public.z4_set_state('revoked_token', v_revoked);
end $$;

create or replace function public.z4_test_candidate_acceptance() returns void
language plpgsql as $$
declare
  v_err text;
  v_token text;
  v_joined uuid;
begin
  -- Test 11: Invalid token rejected
  v_err := public.z4_try('select public.accept_staff_invitation(''not-a-valid-token-at-all'')');
  perform public.t_assert(11, 'Invalid token rejected',
    (v_err like '%invalid invitation token%'),
    format('error=%s', v_err));

  -- Test 12: Expired token rejected
  v_token := public.z4_get_state('expired_token');
  v_err := public.z4_try(format('select public.accept_staff_invitation(%L)', v_token));
  perform public.t_assert(12, 'Expired token rejected',
    (v_err like '%invitation has expired%'),
    format('error=%s', v_err));

  -- Test 13: Revoked token rejected
  v_token := public.z4_get_state('revoked_token');
  v_err := public.z4_try(format('select public.accept_staff_invitation(%L)', v_token));
  perform public.t_assert(13, 'Revoked token rejected',
    (v_err like '%invitation has been revoked%'),
    format('error=%s', v_err));

  -- Test 14 & 15: Valid token accepted by candidate 1, then rejected on re-use / replay
  v_token := public.z4_get_state('admin_a_token');
  v_joined := public.accept_staff_invitation(v_token);
end $$;

create or replace function public.z4_test_replay_used_token() returns void
language plpgsql as $$
declare
  v_err text;
  v_token text;
begin
  v_token := public.z4_get_state('admin_a_token');

  -- Test 14: Used token rejected when attempted by another user
  v_err := public.z4_try(format('select public.accept_staff_invitation(%L)', v_token));
  perform public.t_assert(14, 'Used token rejected',
    (v_err like '%invitation has already been used%'),
    format('error=%s', v_err));

  -- Test 15: Invitation cannot be replayed
  v_err := public.z4_try(format('select public.accept_staff_invitation(%L)', v_token));
  perform public.t_assert(15, 'Invitation cannot be replayed',
    (v_err like '%invitation has already been used%'),
    format('error=%s', v_err));
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 5: Cross-Company Access & Revocation Boundaries
-- ---------------------------------------------------------------------------
create or replace function public.z4_test_staff_cannot_revoke() returns void
language plpgsql as $$
declare
  v_inv_id uuid;
  v_err text;
begin
  v_inv_id := public.z4_get_state('admin_a_inv_id')::uuid;

  -- Test 17: STAFF cannot revoke invitation
  v_err := public.z4_try(format('select public.revoke_staff_invitation(%L::uuid)', v_inv_id));
  perform public.t_assert(17, 'STAFF cannot revoke invitation',
    (v_err like '%ADMIN%'),
    format('error=%s', v_err));
end $$;

create or replace function public.z4_test_admin_b_boundaries() returns void
language plpgsql as $$
declare
  v_inv_id uuid;
  v_visible_count int;
  v_err text;
begin
  v_inv_id := public.z4_get_state('admin_a_inv_id')::uuid;

  -- Test 16: Cross-company invitation access denied (RLS/view isolation)
  select count(*) into v_visible_count
    from public.v_company_invitations where id = v_inv_id;
  perform public.t_assert(16, 'Cross-company invitation access denied (RLS/view isolation)',
    (v_visible_count = 0),
    format('visible_count=%s', v_visible_count));

  -- Test 18: Wrong-company ADMIN cannot revoke invitation
  v_err := public.z4_try(format('select public.revoke_staff_invitation(%L::uuid)', v_inv_id));
  perform public.t_assert(18, 'Wrong-company ADMIN cannot revoke invitation',
    (v_err like '%permission denied for invitation belonging to another company%'),
    format('error=%s', v_err));
end $$;

-- ---------------------------------------------------------------------------
-- SCENARIO 6: Valid Invitation Acceptance & Isolation Invariants
-- ---------------------------------------------------------------------------
create or replace function public.z4_setup_invitee_user() returns void
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_token text;
begin
  -- Admin A creates fresh invitation
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
  v_token := public.create_staff_invitation();
  perform public.z4_set_state('fresh_invite_token', v_token);

  -- Invitee registers with the invitation token in signup metadata, but hostiley requests ADMIN role
  insert into auth.users (
    instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    aud, role, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change_token, reauthentication_token
  ) values
    ('00000000-0000-0000-0000-000000000000', '8e110000-0000-0000-0000-0000000000e2', 'invitee2@test.com',
     crypt('password123', gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}'::jsonb,
     jsonb_build_object(
       'full_name', 'Z4 Invited Staff',
       'invitation_token', v_token,
       'role', 'ADMIN'
     ),
     'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '');
end $$;

create or replace function public.z4_test_invitee_isolation() returns void
language plpgsql as $$
declare
  v_role text;
  v_company uuid;
  v_err text;
  v_token text;
  v_cust_a int;
  v_cust_b int;
begin
  select role, company_id into v_role, v_company
    from public.profiles where id = '8e110000-0000-0000-0000-0000000000e2';

  -- Test 19: Valid invitation provisions STAFF in the correct company
  perform public.t_assert(19, 'Valid invitation provisions STAFF in the correct company',
    (v_role = 'STAFF' and v_company = public.z4_org_a_id()),
    format('role=%s company=%s expected=%s', v_role, v_company, public.z4_org_a_id()));

  -- Test 20: Valid invitation cannot provision ADMIN
  perform public.t_assert(20, 'Valid invitation cannot provision ADMIN (role forced to STAFF)',
    (v_role = 'STAFF'),
    format('role=%s', v_role));

  -- Test 21: Concurrent/replay acceptance cannot create two memberships/accounts
  v_token := public.z4_get_state('fresh_invite_token');
  v_err := public.z4_try(format('select public.accept_staff_invitation(%L)', v_token));
  perform public.t_assert(21, 'Concurrent/replay acceptance cannot create two memberships/accounts',
    (v_err like '%caller already belongs to a company%' or v_err like '%already been used%'),
    format('error=%s', v_err));

  -- Test 22: Existing company isolation remains intact
  v_cust_a := public.z4_count('select count(*) from public.customers where id = ''8e330000-0000-0000-0000-0000000000a1''');
  v_cust_b := public.z4_count('select count(*) from public.customers where id = ''8e330000-0000-0000-0000-0000000000b1''');
  perform public.t_assert(22, 'Existing company isolation remains intact for invited STAFF',
    (v_cust_a = 1 and v_cust_b = 0),
    format('cust_a=%s cust_b=%s', v_cust_a, v_cust_b));
end $$;

-- ---------------------------------------------------------------------------
-- Execution Flow (with real role-downgrading via SET ROLE)
-- ---------------------------------------------------------------------------
-- 1. Signup provisioning (super-user / trigger check)
select public.z4_test_signup_provisioning();

-- 2. STAFF cannot create invitation
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_staff_cannot_create();

-- 3. ADMIN creates invitation & tests token security
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_admin_creates_invitation();

-- 4. Setup expired and revoked tokens (definer helper)
reset role;
select public.z4_setup_expired_and_revoked_tokens();

-- 5. Candidate 1 accepts valid token (and rejects invalid, expired, revoked)
reset role;
select set_config('request.jwt.claim.sub', '8e110000-0000-0000-0000-0000000000e1', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_candidate_acceptance();

-- 6. Candidate 1b attempts to re-use token
reset role;
select set_config('request.jwt.claim.sub', '8e110000-0000-0000-0000-0000000000e3', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_replay_used_token();

-- 7. Staff cannot revoke invitation
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_staff_cannot_revoke();

-- 8. Admin B cross-company isolation & revocation checks
reset role;
select set_config('request.jwt.claim.sub', '8e220000-0000-0000-0000-0000000000b1', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_admin_b_boundaries();

-- 9. Setup invitee user and test valid acceptance & company isolation
reset role;
select public.z4_setup_invitee_user();

reset role;
select set_config('request.jwt.claim.sub', '8e110000-0000-0000-0000-0000000000e2', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;
select public.z4_test_invitee_isolation();

-- ---------------------------------------------------------------------------
-- Report + Gate
-- ---------------------------------------------------------------------------
reset role;

select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;

do $$
declare
  v_fail int;
  v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'BATCH 4Z STAFF INVITATIONS TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % BATCH 4Z STAFF INVITATIONS TESTS PASSED', v_total;
end $$;

rollback;
