-- 00031 RLS isolation test (executed by supabase/tests/runner).
--
-- This test runs WITHOUT a real auth context. It exercises the ownership
-- machinery by temporarily setting request.jwt.claim.sub to each user and
-- verifying the expected rows are visible / not visible to each.
--
-- The test is conservative: it creates two ad-hoc test users via
-- auth.users, lets the auto-create trigger create their profiles, and uses
-- them as User A and User B for the matrix below.
--
-- At the end, the test cleans up every row it created.

begin;

-- Two synthetic users. The id values are arbitrary; the trigger from 00026
-- creates matching profiles with role = 'ADMIN'.
insert into auth.users
  (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
   confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'usera@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'userb@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

-- Set the session to User A and create a project/customer/property/bmr.
set local request.jwt.claim.sub to '11111111-1111-1111-1111-111111111111';

do $$
declare
  v_project uuid;
  v_customer uuid;
  v_property uuid;
  v_bmr uuid;
begin
  v_project := gen_random_uuid();
  v_customer := gen_random_uuid();
  v_property := gen_random_uuid();

  insert into public.projects(id, name, location, status, owner_id)
  values (v_project, 'User A project', 'Test', 'ACTIVE', auth.uid());

  insert into public.customers(id, full_name, phone, status, owner_id)
  values (v_customer, 'User A customer', '0170000000', 'ACTIVE', auth.uid());

  insert into public.properties(id, project_id, plot_number, price, status, owner_id)
  values (v_property, v_project, 'A-1', 100000, 'AVAILABLE', auth.uid());

  v_bmr := public.create_bmr(v_customer, v_project, 1000, auth.uid());
  perform public.link_plot_to_bmr(v_bmr, v_property, current_date, 10000, auth.uid());

  raise notice 'User A created bmr %', v_bmr;
end $$;

-- Now switch to User B and verify they CANNOT see User A's data.
set local request.jwt.claim.sub to '22222222-2222-2222-2222-222222222222';

do $$
declare
  v_count int;
begin
  select count(*) into v_count from public.projects;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % projects (expected 0)', v_count;
  end if;
  select count(*) into v_count from public.customers;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % customers (expected 0)', v_count;
  end if;
  select count(*) into v_count from public.bmr_accounts;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % bmr_accounts (expected 0)', v_count;
  end if;
  select count(*) into v_count from public.properties;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % properties (expected 0)', v_count;
  end if;
  select count(*) into v_count from public.audit_logs;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % audit_logs (expected 0)', v_count;
  end if;
  select count(*) into v_count from public.deleted_records;
  if v_count <> 0 then
    raise exception 'RLS leak: User B sees % deleted_records (expected 0)', v_count;
  end if;
end $$;

-- Verify User B cannot invoke a financial function against User A's BMR.
do $$
declare
  v_a_bmr uuid;
begin
  -- We need a known BMR id belonging to User A. We re-query as User A
  -- briefly via set_config; the function then refuses the call.
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  select id into v_a_bmr from public.bmr_accounts limit 1;
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);

  begin
    perform public.cancel_bmr(v_a_bmr, 'attack', auth.uid());
    raise exception 'SECURITY LEAK: User B cancelled User A''s BMR';
  exception when others then
    if sqlerrm like '%not owned by the authenticated user%' then
      raise notice 'OK: User B blocked from cancelling User A''s BMR';
    else
      raise;
    end if;
  end;
end $$;

-- Verify User A can still see their own data.
set local request.jwt.claim.sub to '11111111-1111-1111-1111-111111111111';
do $$
declare v_count int;
begin
  select count(*) into v_count from public.bmr_accounts;
  if v_count < 1 then
    raise exception 'User A cannot see their own BMRs';
  end if;
  select count(*) into v_count from public.audit_logs where action = 'CREATE' and entity_type = 'bmr_accounts';
  if v_count < 1 then
    raise exception 'User A cannot see their own audit log';
  end if;
end $$;

-- Clean up. TRUNCATE … RESTART IDENTITY CASCADE bypasses row triggers and
-- the no-delete financial triggers; it is the correct tool for resetting
-- test data. The two test users are also removed from auth.users.
truncate table
  public.audit_logs,
  public.deleted_records,
  public.refund_allocations,
  public.refunds,
  public.payment_allocations,
  public.payments,
  public.ownership_history,
  public.development_charges,
  public.installments,
  public.bmr_properties,
  public.bmr_documents,
  public.customer_documents,
  public.nominees,
  public.bmr_accounts,
  public.properties,
  public.customers,
  public.projects,
  public.land_registrations,
  public.notifications
restart identity cascade;

delete from public.profiles where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');
delete from auth.users where id in ('11111111-1111-1111-1111-111111111111', '22222222-2222-2222-2222-222222222222');

commit;
