-- Throwaway probe (Batch 4X): bootstrap path + fail-closed signup, run in a
-- transaction that is rolled back. Not part of any suite.
-- Supabase-parity grants (the suites apply the same shims).
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on schema auth to authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
begin;

insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '9a000000-0000-0000-0000-0000000000a1', 'probe.google@test', 'x', now(),
   '{"provider":"google","providers":["google"]}'::jsonb, '{"full_name":"Probe Google User","role":"ADMIN","company_id":"deadbeef-0000-0000-0000-000000000000"}'::jsonb,
   'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '');

\echo '--- 1. new signup profile (metadata carried a forged role/company id) ---'
select id, full_name, role, is_active, company_id
  from public.profiles where id = '9a000000-0000-0000-0000-0000000000a1';

set local role authenticated;
select set_config('request.jwt.claim.sub', '9a000000-0000-0000-0000-0000000000a1', true);

\echo '--- 2. company-less new user sees zero business rows ---'
select (select count(*) from public.customers) as customers_visible,
       (select count(*) from public.projects) as projects_visible,
       (select count(*) from public.organizations) as organizations_visible;

\echo '--- 3. bootstrap_company(own new company) ---'
select public.bootstrap_company('  Probe Google Company  ') as new_company;
select id, role, company_id from public.profiles where id = '9a000000-0000-0000-0000-0000000000a1';

\echo '--- 4. second bootstrap is refused (already a member) ---'
do $$
begin
  perform public.bootstrap_company('Second Company');
  raise notice 'UNEXPECTED: second bootstrap succeeded';
exception when others then
  raise notice 'refused as expected: %', sqlerrm;
end $$;

reset role;
\echo '--- 5. the new ADMIN sees only its own (empty) company ---'
select (select count(*) from public.customers) as customers_visible,
       (select count(*) from public.projects) as projects_visible;
\echo '--- 6. no company was leaked: organizations created in this tx ---'
select name from public.organizations where name like '%Probe%' or name like '%Second%';

rollback;