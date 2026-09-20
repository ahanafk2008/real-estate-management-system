-- acts_fixtures.sql — shared fixtures for the Batch 4W record_activity scope
-- regression (00072) and the before/after leak demo.
--
-- Runs INSIDE the caller's transaction (the suite wraps everything in begin;
-- ... rollback;). Provisions two companies with one member each, one customer
-- per company, one project per member, one BMR per customer (created through
-- the real create_bmr RPC path), one payment on Company A's BMR (through the
-- real record_payment RPC path), and explicit audit rows written through the
-- PRODUCTION write_audit() so attribution is exact.
--
-- Why explicit write_audit() calls for customers/projects: the deferred
-- master-data audit triggers (00071) fire only at COMMIT, and a rolled-back
-- harness transaction never commits — so in this harness the triggers never
-- fire. write_audit() is the same production write path the trigger delegates
-- to (actor = auth.uid(), company stamped by current_company_id()).
--
-- Fixture map (all ids fixed for determinism):
--   Company A = seeded 'Main Company';  member 4a44...0a01 (STAFF)
--   Company B = 'Scope Company B';      member 4b44...0b01 (ADMIN)
--   custA 4c44...00a1 (Company A)   custB 4c44...00b1 (Company B)
--   projA 4d44...00a1 (Company A)   projB 4d44...00b2 (Company B)
--   bmrA / bmrB = created via create_bmr (ids resolved by accessors)
--   payA        = created via record_payment on bmrA
--
-- Audit rows present at probe time (all through write_audit / RPC paths):
--   Company A: customers(custA), projects(projA), bmr_accounts(bmrA via RPC),
--              payments(payA via RPC)
--   Company B: customers(custB), projects(projB), bmr_accounts(bmrB via RPC),
--              profiles(compb uid)  <- the MFA/system-style NOISE row
--
-- Expected timelines AFTER 00072 (strict record scoping):
--   ('customers', custA)   -> {custA, bmrA, payA} rows  (projA row EXCLUDED)
--   ('bmr_accounts', bmrA) -> {bmrA, payA}              (custA row EXCLUDED)
--   ('payments', payA)     -> {payA, bmrA}
--   ('projects', projA)    -> {projA}
--   ('customers', custB)   -> {custB, bmrB}             (noise row EXCLUDED)
--   ('bmr_accounts', bmrB) -> {bmrB}                    (noise row EXCLUDED)
--   any cross-company id or bogus uuid -> empty

\set ON_ERROR_STOP on

-- ---------------------------------------------------------------------------
-- ACL setup (idempotent; also lets the standalone before/after demo run).
-- Blanket Supabase-parity grants first, then the production revocations.
-- ---------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.audit_logs from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
grant usage on schema auth to authenticated;

-- ---------------------------------------------------------------------------
-- Harness helpers (SECURITY DEFINER: usable while the role is downgraded).
-- ---------------------------------------------------------------------------
create or replace function public.acts_set_session(p_uid uuid)
returns void language sql security definer set search_path = public as $$
  select set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), false)
$$;

create or replace function public.acts_compa_uid() returns uuid
language sql security definer set search_path = public as $$
  select '4a444444-4444-4444-4444-444444440a01'::uuid
$$;

create or replace function public.acts_compb_uid() returns uuid
language sql security definer set search_path = public as $$
  select '4b444444-4444-4444-4444-444444440b01'::uuid
$$;

create or replace function public.acts_cust_a() returns uuid
language sql security definer set search_path = public as $$
  select '4c444444-4444-4444-4444-4444444400a1'::uuid
$$;

create or replace function public.acts_cust_b() returns uuid
language sql security definer set search_path = public as $$
  select '4c444444-4444-4444-4444-4444444400b1'::uuid
$$;

create or replace function public.acts_proj_a() returns uuid
language sql security definer set search_path = public as $$
  select '4d444444-4444-4444-4444-4444444400a1'::uuid
$$;

create or replace function public.acts_proj_b() returns uuid
language sql security definer set search_path = public as $$
  select '4d444444-4444-4444-4444-4444444400b2'::uuid
$$;

create or replace function public.acts_bmr_a() returns uuid
language sql security definer set search_path = public as $$
  select id from public.bmr_accounts where customer_id = public.acts_cust_a()
$$;

create or replace function public.acts_bmr_b() returns uuid
language sql security definer set search_path = public as $$
  select id from public.bmr_accounts where customer_id = public.acts_cust_b()
$$;

create or replace function public.acts_pay_a() returns uuid
language sql security definer set search_path = public as $$
  select id from public.payments where bmr_id = public.acts_bmr_a()
$$;

-- ---------------------------------------------------------------------------
-- Members. Company A is the seeded 'Main Company'; Company B is provisioned
-- here (the documented privileged operator step, as in 00066).
-- ---------------------------------------------------------------------------
insert into public.organizations (name) values ('Scope Company B')
on conflict do nothing;

insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '4a444444-4444-4444-4444-444444440a01', 'acts-staff@companya.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Acts Company A Staff"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '4b444444-4444-4444-4444-444444440b01', 'acts-admin@companyb.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Acts Company B Admin"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

update public.profiles
   set role = 'STAFF', company_id = (select id from public.organizations where name = 'Main Company')
 where id = '4a444444-4444-4444-4444-444444440a01';

update public.profiles
   set role = 'ADMIN', company_id = (select id from public.organizations where name = 'Scope Company B')
 where id = '4b444444-4444-4444-4444-444444440b01';

-- ---------------------------------------------------------------------------
-- Business rows (superuser inserts; the deferred audit triggers never fire in
-- a rolled-back transaction, so audit rows are written explicitly below).
-- ---------------------------------------------------------------------------
insert into public.customers (id, full_name, phone, owner_id) values
  ('4c444444-4444-4444-4444-4444444400a1', 'CompA Customer Alpha', '+8801700000001', '4a444444-4444-4444-4444-444444440a01'),
  ('4c444444-4444-4444-4444-4444444400b1', 'CompB Customer Bravo', '+8801700000002', '4b444444-4444-4444-4444-444444440b01');

insert into public.projects (id, name, owner_id) values
  ('4d444444-4444-4444-4444-4444444400a1', 'Scope Project Alpha', '4a444444-4444-4444-4444-444444440a01'),
  ('4d444444-4444-4444-4444-4444444400b2', 'Scope Project Bravo', '4b444444-4444-4444-4444-444444440b01');

-- ---------------------------------------------------------------------------
-- Audit rows through the PRODUCTION write path (write_audit), attributed
-- exactly: Company A rows by the Company A member, Company B rows by the
-- Company B member. The 'profiles' row is the MFA/system-style noise entry
-- that must NEVER surface on any record timeline.
-- ---------------------------------------------------------------------------
select public.acts_set_session('4a444444-4444-4444-4444-444444440a01');
select public.write_audit(
  '4a444444-4444-4444-4444-444444440a01', 'CREATE', 'customers',
  '4c444444-4444-4444-4444-4444444400a1',
  'Added customer CompA Customer Alpha', null,
  jsonb_build_object('full_name', 'CompA Customer Alpha'));
select public.write_audit(
  '4a444444-4444-4444-4444-444444440a01', 'CREATE', 'projects',
  '4d444444-4444-4444-4444-4444444400a1',
  'Added project Scope Project Alpha', null,
  jsonb_build_object('name', 'Scope Project Alpha'));

select public.acts_set_session('4b444444-4444-4444-4444-444444440b01');
select public.write_audit(
  '4b444444-4444-4444-4444-444444440b01', 'CREATE', 'customers',
  '4c444444-4444-4444-4444-4444444400b1',
  'Added customer CompB Customer Bravo', null,
  jsonb_build_object('full_name', 'CompB Customer Bravo'));
select public.write_audit(
  '4b444444-4444-4444-4444-444444440b01', 'CREATE', 'projects',
  '4d444444-4444-4444-4444-4444444400b2',
  'Added project Scope Project Bravo', null,
  jsonb_build_object('name', 'Scope Project Bravo'));
-- The noise row: a company-B profile/MFA event, entity_id = the member's own
-- profile id. Company-visible (RLS), but never part of a record's scope.
select public.write_audit(
  '4b444444-4444-4444-4444-444444440b01', 'CREATE', 'profiles',
  '4b444444-4444-4444-4444-444444440b01',
  'MFA enrolled for Acts Company B Admin', null,
  jsonb_build_object('mfa', 'TOTP'));

select public.acts_set_session(null);

-- ---------------------------------------------------------------------------
-- BMRs through the real create_bmr RPC path (each writes its own richer audit
-- entry; the deferred bmr_accounts trigger is duplicate-safe in production and
-- never fires in this rolled-back harness).
-- Payment through the real record_payment RPC path (one audit row, entity_id
-- = the payment id, allocated against installment 1).
-- ---------------------------------------------------------------------------
select public.acts_set_session('4a444444-4444-4444-4444-444444440a01');
set role authenticated;
select public.create_bmr(
  public.acts_cust_a(), public.acts_proj_a(), 5000.00, auth.uid()) as compa_bmr;
select public.record_payment(
  public.acts_bmr_a(), 5000.00, current_date, 'CASH',
  jsonb_build_array(jsonb_build_object(
    'type', 'INSTALLMENT',
    'target_id', (select id from public.installments
                   where bmr_id = public.acts_bmr_a() and installment_no = 1),
    'amount', 5000.00, 'bmr_property_id', null)),
  auth.uid()) as compa_payment;
reset role;

select public.acts_set_session('4b444444-4444-4444-4444-444444440b01');
set role authenticated;
select public.create_bmr(
  public.acts_cust_b(), public.acts_proj_b(), 4000.00, auth.uid()) as compb_bmr;
reset role;

select public.acts_set_session(null);
