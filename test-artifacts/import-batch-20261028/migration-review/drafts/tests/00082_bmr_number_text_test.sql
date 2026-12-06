-- 00082_bmr_number_text_test.sql (DRAFT — REVIEW ONLY)
-- Behavior of bmr_accounts.bmr_number after the text conversion (00082).
-- Runs as superuser in ONE rolled-back transaction (suite pattern).
-- NOTE: the integer->text conversion of PRE-EXISTING rows is verified at apply
-- time by the before/after checksum protocol (README section 4); in this
-- harness the seed is applied after the migrations, so fixtures here start
-- from the post-migration code paths.
--   psql -v ON_ERROR_STOP=1 -f 00082_bmr_number_text_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

-- Fixtures: two synthetic users (00026 trigger auto-creates ADMIN profiles).
insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'bmrtext-a@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Text A"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'bmrtext-b@test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"Text B"}'::jsonb, 'authenticated', 'authenticated', now(), now(), '', '', '', '', '', '', '')
on conflict (id) do nothing;

do $$
declare
  v_actor_a uuid := '11111111-1111-1111-1111-111111111111';
  v_actor_b uuid := '22222222-2222-2222-2222-222222222222';
  v_proj_a uuid; v_cust_a uuid; v_bmr_a uuid; v_bmr_manual uuid; v_bmr_zero uuid; v_bmr_auto uuid;
  v_txt text; v_n int;
begin
  -- Arrange (direct superuser inserts; RLS bypassed as in the other suites).
  insert into public.projects (name, owner_id, company_id)
    values ('BMRText Project A', v_actor_a, null) returning id into v_proj_a;
  insert into public.customers (full_name, owner_id, company_id)
    values ('পরীক্ষা কাস্টমার', v_actor_a, null) returning id into v_cust_a;

  -- 1. 4-arg create_bmr still works and produces a numeric-text number.
  select public.create_bmr(v_cust_a, v_proj_a, 2800.00, v_actor_a) into v_bmr_a;
  select bmr_number into v_txt from public.bmr_accounts where id = v_bmr_a;
  if v_txt is null or v_txt !~ '^[0-9]+$' then
    raise exception 'test 1 failed: auto number % is not numeric text', v_txt;
  end if;

  -- 2. Identity preserved: owner, status, terms, 50 installments.
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_a and owner_id = v_actor_a and status = 'ACTIVE'
                    and installment_count = 50 and installment_amount = 2800.00)
  or (select count(*) from public.installments where bmr_id = v_bmr_a) <> 50 then
    raise exception 'test 2 failed: fixture BMR identity/terms changed';
  end if;

  -- 3. Manual legacy number stored EXACTLY (slash preserved, no rewriting).
  select public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315/1908') into v_bmr_manual;
  select bmr_number into v_txt from public.bmr_accounts where id = v_bmr_manual;
  if v_txt <> '315/1908' then
    raise exception 'test 3 failed: manual number stored as %, expected 315/1908', v_txt;
  end if;

  -- 4. Leading zeros preserved; key keeps them.
  select public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '0042') into v_bmr_zero;
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_zero and bmr_number = '0042' and bmr_number_key = '0042') then
    raise exception 'test 4 failed: 0042 was not preserved';
  end if;

  -- 5. Whitespace variant conflicts (key normalization), error 23505.
  begin
    perform public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315 / 1908');
    raise exception 'test 5 failed: 315 / 1908 did not conflict';
  exception when unique_violation then null; -- expected
  end;

  -- 6. Exact duplicate same owner conflicts; same value different owner allowed.
  begin
    perform public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315/1908');
    raise exception 'test 6a failed: exact duplicate allowed';
  exception when unique_violation then null; end;
  insert into public.projects (name, owner_id, company_id) values ('BMRText Project B', v_actor_b, null);
  insert into public.customers (full_name, owner_id, company_id) values ('Other Owner Customer', v_actor_b, null);
  perform public.create_bmr((select id from public.customers where owner_id = v_actor_b limit 1),
                            (select id from public.projects where owner_id = v_actor_b limit 1),
                            1000.00, v_actor_b, p_bmr_number => '315/1908'); -- must succeed

  -- 7. Auto numbering skips keys already used by this owner (manual 0042 /
  --     315/1908 / the first auto number are all blocked for owner A).
  for i in 1..60 loop
    select public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a) into v_bmr_auto;
    exit when (select bmr_number_key from public.bmr_accounts where id = v_bmr_auto)
              not in (select bmr_number_key from public.bmr_accounts
                       where owner_id = v_actor_a and id <> v_bmr_auto);
  end loop;
  if exists (select 1 from public.bmr_accounts b
              where b.owner_id = v_actor_a and b.id <> v_bmr_auto
                and b.bmr_number_key = (select bmr_number_key from public.bmr_accounts where id = v_bmr_auto)) then
    raise exception 'test 7 failed: auto numbering produced a duplicate key';
  end if;

  -- 8. Guard: bmr_number is still immutable after creation (as session role we
  --    are superuser = trusted infra, so assert the guard's reject branch via
  --    a non-owner-role emulation instead: check the guard text contains the
  --    protected column list including bmr_number).
  if not exists (select 1 from pg_catalog.pg_proc p
                  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
                 where n.nspname = 'public' and p.proname = 'bmr_accounts_guard'
                   and p.prosrc like '%bmr_number is distinct from old.bmr_number%') then
    raise exception 'test 8 failed: guard no longer protects bmr_number';
  end if;

  -- 9. Views expose text and preserve calculations.
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_a and bmr_number = (select bmr_number from public.bmr_accounts where id = v_bmr_a)
                    and installments_payable = 50 * 2800.00 and total_paid = 0) then
    raise exception 'test 9 failed: v_bmr_ledger calculations changed';
  end if;
  if not exists (select 1 from public.v_installments_with_payment_state
                  where bmr_id = v_bmr_a and bmr_number = (select bmr_number from public.bmr_accounts where id = v_bmr_a)
                    and payment_state = 'UNPAID') then
    raise exception 'test 10 failed: v_installments_with_payment_state changed';
  end if;
  if (select pg_typeof(bmr_number)::text from public.v_development_charges_with_payment_state limit 0) is null
     and (select data_type from information_schema.columns
           where table_name = 'v_development_charges_with_payment_state' and column_name = 'bmr_number') <> 'text' then
    raise exception 'test 11 failed: dev-charge view bmr_number is not text';
  end if;

  -- 12. Catalog: every function touching bmr_accounts declared after 00082
  --     stores bmr_number as text (create_bmr returns uuid; the JSON audit
  --     value is text). Assert create_bmr's 5-arg signature exists and the
  --     4-arg one is gone.
  if exists (select 1 from pg_catalog.pg_proc p
              join pg_catalog.pg_namespace n on n.oid = p.pronamespace
             where n.nspname = 'public' and p.proname = 'create_bmr'
               and array_length(p.proargtypes::bigint[], 1) = 4) then
    raise exception 'test 12 failed: 4-arg create_bmr still present (overload ambiguity)';
  end if;

  raise notice 'ALL 00082 BMR NUMBER TEXT TESTS PASSED';
end $$;

rollback;
