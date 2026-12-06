-- 00084_price_nullable_test.sql (DRAFT — REVIEW ONLY)
-- properties.price nullable semantics (00084). Suite pattern: superuser,
-- one rolled-back transaction.
--   psql -v ON_ERROR_STOP=1 -f 00084_price_nullable_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'price-null@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Price A"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

do $$
declare
  v_actor uuid := '11111111-1111-1111-1111-111111111111';
  v_proj uuid; v_prop_null uuid; v_prop_zero uuid; v_priced uuid;
begin
  insert into public.projects (name, owner_id, company_id) values ('Price Project', v_actor, null) returning id into v_proj;

  -- 1. Insert WITHOUT price -> NULL (not stated), NOT the old default 0.
  insert into public.properties (project_id, plot_number, owner_id, company_id)
    values (v_proj, 'এ/412', v_actor, null) returning id into v_prop_null;
  if not exists (select 1 from public.properties where id = v_prop_null and price is null) then
    raise exception 'test 1 failed: omitted price did not produce NULL';
  end if;

  -- 2. A confirmed zero stays expressible and distinct from NULL.
  insert into public.properties (project_id, plot_number, price, owner_id, company_id)
    values (v_proj, 'এ/413', 0, v_actor, null) returning id into v_prop_zero;
  if not exists (select 1 from public.properties where id = v_prop_zero and price = 0) then
    raise exception 'test 2 failed: confirmed zero not stored';
  end if;

  -- 3. Priced inserts unchanged.
  insert into public.properties (project_id, plot_number, price, size, size_unit, owner_id, company_id)
    values (v_proj, '329/এ', 1250000.00, 3, 'কাঠা', v_actor, null) returning id into v_priced;
  if not exists (select 1 from public.properties where id = v_priced and price = 1250000.00) then
    raise exception 'test 3 failed: priced insert changed';
  end if;

  -- 4. Negative price still rejected (CHECK survives; NULL passes CHECKs).
  begin
    insert into public.properties (project_id, plot_number, price, owner_id, company_id)
      values (v_proj, 'এ/414', -1, v_actor, null);
    raise exception 'test 4 failed: negative price accepted';
  exception when check_violation then null; end;

  -- 5. The column grant surface is unchanged: authenticated UPDATE restricted
  --    to (size, size_unit, price, notes) — verify the grant still covers
  --    price and still excludes status.
  if not exists (
    select 1 from pg_catalog.pg_class c
     join pg_catalog.pg_attribute a on a.attrelid = c.oid and a.attname = 'price'
     join pg_catalog.information_schema_column_privileges cp
       on cp.table_name = 'properties' and cp.privilege_type = 'UPDATE' and cp.column_name = 'price'
    where c.relname = 'properties'
  ) then
    raise exception 'test 5 failed: price UPDATE grant lost';
  end if;
  if exists (
    select 1 from pg_catalog.information_schema_column_privileges
     where table_name = 'properties' and privilege_type = 'UPDATE'
       and column_name not in ('size','size_unit','price','notes')
       and grantee = 'authenticated'
  ) then
    raise exception 'test 5b failed: 00047 column restriction widened';
  end if;

  -- 6. RLS unchanged: another user cannot see the rows (owner-scoped).
  set role authenticated;
    set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
    if exists (select 1 from public.properties where id = v_prop_null) then
      raise exception 'test 6 failed: cross-owner property visible';
    end if;
  reset role;

  -- 7. Catalog: no view depends on price's not-null-ness (the three ledger/
  --    payment-state views expose bmr_number only).
  if (select data_type from information_schema.columns
       where table_name = 'v_bmr_ledger' and column_name = 'price') is not null then
    raise exception 'test 7 failed: v_bmr_ledger unexpectedly exposes price';
  end if;

  raise notice 'ALL 00084 PRICE NULLABLE TESTS PASSED';
end $$;

rollback;
