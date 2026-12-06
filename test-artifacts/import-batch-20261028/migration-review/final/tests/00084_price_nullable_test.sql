-- 00084_price_nullable_test.sql
-- properties.price nullable semantics (00084). Suite pattern: superuser,
-- one rolled-back transaction.
--
--   psql -v ON_ERROR_STOP=1 -f 00084_price_nullable_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'price-a@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Price A"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'price-b@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Price B"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

do $$
declare
  v_actor uuid := '11111111-1111-1111-1111-111111111111';
  v_other uuid := '22222222-2222-2222-2222-222222222222';
  v_proj uuid; v_prop_null uuid; v_prop_zero uuid; v_priced uuid;
  v_visible int; v_changed int;
begin
  insert into public.projects (name, owner_id) values ('Price Project', v_actor) returning id into v_proj;

  -- 1. Insert WITHOUT price -> NULL (not stated), NOT the old default 0.
  insert into public.properties (project_id, plot_number, owner_id)
    values (v_proj, 'এ/412', v_actor) returning id into v_prop_null;
  if not exists (select 1 from public.properties where id = v_prop_null and price is null) then
    raise exception 'test 1 failed: omitted price did not produce NULL';
  end if;
  if (select column_default from information_schema.columns
       where table_schema = 'public' and table_name = 'properties' and column_name = 'price') is not null then
    raise exception 'test 1b failed: price still has a column default';
  end if;

  -- 2. A confirmed zero stays expressible and distinct from NULL.
  insert into public.properties (project_id, plot_number, price, owner_id)
    values (v_proj, 'এ/413', 0, v_actor) returning id into v_prop_zero;
  if not exists (select 1 from public.properties where id = v_prop_zero and price = 0) then
    raise exception 'test 2 failed: confirmed zero not stored';
  end if;

  -- 3. Priced inserts unchanged.
  insert into public.properties (project_id, plot_number, price, size, size_unit, owner_id)
    values (v_proj, '329/এ', 1250000.00, 3, 'কাঠা', v_actor) returning id into v_priced;
  if not exists (select 1 from public.properties where id = v_priced and price = 1250000.00) then
    raise exception 'test 3 failed: priced insert changed';
  end if;

  -- 4. Negative price still rejected (CHECK survives; NULL passes CHECKs).
  begin
    insert into public.properties (project_id, plot_number, price, owner_id)
      values (v_proj, 'এ/414', -1, v_actor);
    raise exception 'test 4 failed: negative price accepted';
  exception when check_violation then null; end;

  -- 5. The column grant surface is unchanged: authenticated may UPDATE only
  --    (size, size_unit, price, notes); status and all other columns stay
  --    closed, and price keeps its UPDATE grant.
  if not exists (select 1 from information_schema.column_privileges
                  where table_schema = 'public' and table_name = 'properties'
                    and grantee = 'authenticated' and privilege_type = 'UPDATE'
                    and column_name = 'price') then
    raise exception 'test 5 failed: price UPDATE grant lost';
  end if;
  if exists (select 1 from information_schema.column_privileges
              where table_schema = 'public' and table_name = 'properties'
                and grantee = 'authenticated' and privilege_type = 'UPDATE'
                and column_name not in ('size', 'size_unit', 'price', 'notes')) then
    raise exception 'test 5b failed: 00047 column restriction widened';
  end if;

  -- 6. RLS owner scoping unchanged + optional price can be cleared through the
  --    authenticated UPDATE grant.
  perform set_config('request.jwt.claim.sub', v_actor::text, true);
  set local role authenticated;
  select count(*) into v_visible from public.properties where id = v_prop_null;
  update public.properties set price = null where id = v_priced;
  get diagnostics v_changed = row_count;
  reset role;
  if v_visible <> 1 or v_changed <> 1 then
    raise exception 'test 6 failed: owner could not see/update own property (% / %)', v_visible, v_changed;
  end if;
  if (select price from public.properties where id = v_priced) is not null then
    raise exception 'test 6b failed: price could not be cleared';
  end if;

  perform set_config('request.jwt.claim.sub', v_other::text, true);
  set local role authenticated;
  select count(*) into v_visible from public.properties where id = v_prop_null;
  update public.properties set price = 1 where id = v_priced;
  get diagnostics v_changed = row_count;
  reset role;
  if v_visible <> 0 or v_changed <> 0 then
    raise exception 'test 6c failed: cross-owner property visible/updatable (% / %)', v_visible, v_changed;
  end if;

  -- 7. No public view exposes properties.price, so no view semantics change.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and column_name = 'price'
       and table_name in (select table_name from information_schema.views where table_schema = 'public')
  ) then
    raise exception 'test 7 failed: a public view exposes price';
  end if;

  -- 8. The property CHECK constraints on price (if any) still allow NULL.
  if not exists (select 1 from pg_constraint
                  where conrelid = 'public.properties'::regclass and contype = 'c'
                    and pg_get_constraintdef(oid) ilike '%price%') then
    raise exception 'test 8 failed: expected a price CHECK constraint';
  end if;

  raise notice 'ALL 00084 PRICE NULLABLE TESTS PASSED';
end $$;

rollback;
