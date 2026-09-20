\set ON_ERROR_STOP on
\pset pager off
\c postgres
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

-- Nadia fixture (mirrors the suite order)
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '55555555-5555-5555-5555-555555555501', 'nadia.staff@company.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Nadia STAFF"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

reset role;
\echo '=== profiles after Nadia signup ==='
select id, role, company_id, status from public.profiles order by id::text;
\echo '=== organizations ==='
select id, name, status from public.organizations order by name;
\echo '=== rahim (0002) profile ==='
select id, role, company_id, status from public.profiles where id = '00000000-0000-0000-0000-000000000002';

-- Rahim works as STAFF
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
\echo '=== rahim: create customer via RPC ==='
select public.create_customer('STAFF 4T Customer', '01700000000', null::text, 'probe address', null::text, null::text, null::numeric, null::text, null::text, null::text, null::text, null::text, null::uuid) as cust_id;
\echo '=== rahim: create BMR ==='
select public.create_bmr(public.sno_customer_id(), 50000.00, 100000.00, 12, 1000.00, null, null, null::text, null::text, null::text, null::text, null::uuid) as bmr_id;
reset role;
\echo '=== customers (superuser view) ==='
select id, full_name, company_id, owner_id, deleted_at from public.customers order by created_at;
\echo '=== bmr_accounts (superuser view) ==='
select id, bmr_number, customer_id, company_id, owner_id, status, installment_amount from public.bmr_accounts order by created_at;
\echo '=== helper under DEFINER (as postgres) ==='
select public.sno_bmr_id() as helper_bmr;

-- Nadia session
select set_config('request.jwt.claim.sub', '55555555-5555-5555-5555-555555555501', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
\echo '=== nadia: helper value ==='
select public.sno_bmr_id() as helper_bmr;
\echo '=== nadia: direct count of bmr_accounts (invoker RLS) ==='
select count(*) as nadia_sees_bmrs from public.bmr_accounts;
\echo '=== nadia: direct count of customers ==='
select count(*) as nadia_sees_customers from public.customers;
\echo '=== nadia profile ==='
select id, role, company_id, status from public.profiles where id = '55555555-5555-5555-5555-555555555501';
rollback;
