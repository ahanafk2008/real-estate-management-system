-- 00082_bmr_number_text_test.sql
-- Behavior of bmr_accounts.bmr_number after the text conversion (00082).
-- Runs as superuser in ONE rolled-back transaction (suite pattern).
--
-- A1 (conversion of pre-existing values) is verified by the review runner's
-- before/after checksum protocol around the actual 00082 apply; this suite
-- starts from the post-migration schema and exercises every code path.
--
--   psql -v ON_ERROR_STOP=1 -f 00082_bmr_number_text_test.sql

\set ON_ERROR_STOP on
\pset pager off
\c postgres

begin;

-- Fixtures: two synthetic users (00075 auto-provisions ADMIN + own company).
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
  v_proj_a uuid; v_cust_a uuid; v_bmr_a uuid; v_bmr_manual uuid; v_bmr_zero uuid;
  v_proj_b uuid; v_cust_b uuid; v_bmr_b uuid; v_bmr_auto uuid;
  v_txt text; v_next bigint; v_called boolean; v_auto bigint; v_manual text;
begin
  -- Non-trusted probe role for the immutability guard (test 8). Policies are
  -- created before any bmr_accounts DML: ALTER TABLE is not allowed once the
  -- transaction has pending trigger events.
  drop role if exists rems_guard_probe;
  create role rems_guard_probe nologin;
  grant usage on schema public to rems_guard_probe;
  grant select, update on public.bmr_accounts to rems_guard_probe;
  grant execute on function public.is_trusted_infra(oid) to rems_guard_probe;
  create policy rems_guard_probe_sel on public.bmr_accounts
    for select to rems_guard_probe using (true);
  create policy rems_guard_probe_upd on public.bmr_accounts
    for update to rems_guard_probe using (true) with check (true);

  -- Seed values converted by 00082 stay exactly '100' / '101' as text.
  if not exists (select 1 from public.bmr_accounts where bmr_number = '100')
  or not exists (select 1 from public.bmr_accounts where bmr_number = '101') then
    raise exception 'test 0 failed: seeded BMR numbers are not the expected text values';
  end if;

  -- Arrange (direct superuser inserts, company-less owner scope as the suite
  -- pattern; RLS is bypassed for fixtures).
  insert into public.projects (name, owner_id) values ('BMRText Project A', v_actor_a) returning id into v_proj_a;
  insert into public.customers (full_name, owner_id) values ('পরীক্ষা কাস্টমার', v_actor_a) returning id into v_cust_a;

  -- 1. 4-arg create_bmr still works and produces a numeric-text number.
  perform set_config('request.jwt.claim.sub', v_actor_a::text, true);
  set local role authenticated;
  v_bmr_a := public.create_bmr(v_cust_a, v_proj_a, 2800.00, v_actor_a);
  reset role;
  select bmr_number into v_txt from public.bmr_accounts where id = v_bmr_a;
  if v_txt is null or v_txt !~ '^[0-9]+$' then
    raise exception 'test 1 failed: auto number % is not numeric text', v_txt;
  end if;

  -- 2. Identity preserved: owner, status, terms, 50 installments.
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_a and owner_id = v_actor_a and status = 'ACTIVE'
                    and schedule_source = 'GENERATED'
                    and installment_count = 50 and installment_amount = 2800.00)
  or (select count(*) from public.installments where bmr_id = v_bmr_a) <> 50 then
    raise exception 'test 2 failed: fixture BMR identity/terms changed';
  end if;

  -- 3. Manual legacy number stored EXACTLY (slash preserved, no rewriting).
  perform set_config('request.jwt.claim.sub', v_actor_a::text, true);
  set local role authenticated;
  v_bmr_manual := public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315/1908');
  v_bmr_zero   := public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => ' 0042 ');
  reset role;
  if (select bmr_number from public.bmr_accounts where id = v_bmr_manual) <> '315/1908' then
    raise exception 'test 3 failed: manual number not stored exactly';
  end if;

  -- 4. Leading zeros preserved; key keeps them; outer trim only.
  if not exists (select 1 from public.bmr_accounts
                  where id = v_bmr_zero and bmr_number = '0042' and bmr_number_key = '0042') then
    raise exception 'test 4 failed: 0042 was not preserved / key wrong';
  end if;

  -- 5. Whitespace variant conflicts (key normalization), SQLSTATE 23505.
  perform set_config('request.jwt.claim.sub', v_actor_a::text, true);
  set local role authenticated;
  begin
    perform public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315 / 1908');
    raise exception 'test 5 failed: 315 / 1908 did not conflict';
  exception when unique_violation then null; -- expected
  end;
  reset role;

  -- 6. Exact duplicate same owner conflicts; same value different owner allowed.
  perform set_config('request.jwt.claim.sub', v_actor_a::text, true);
  set local role authenticated;
  begin
    perform public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => '315/1908');
    raise exception 'test 6a failed: exact duplicate allowed';
  exception when unique_violation then null; end;
  reset role;

  insert into public.projects (name, owner_id) values ('BMRText Project B', v_actor_b) returning id into v_proj_b;
  insert into public.customers (full_name, owner_id) values ('Other Owner Customer', v_actor_b) returning id into v_cust_b;
  perform set_config('request.jwt.claim.sub', v_actor_b::text, true);
  set local role authenticated;
  v_bmr_b := public.create_bmr(v_cust_b, v_proj_b, 1000.00, v_actor_b, p_bmr_number => '315/1908');
  reset role;
  if (select bmr_number from public.bmr_accounts where id = v_bmr_b) <> '315/1908' then
    raise exception 'test 6b failed: cross-owner manual number was rewritten';
  end if;

  -- 7. Auto numbering skips a key already used by this owner. Consume the
  --    sequence's next value as a MANUAL number first, then auto-create: the
  --    manual number must be skipped and the value must be unique for owner A.
  select last_value, is_called into v_next, v_called from public.bmr_number_seq;
  v_next := v_next + case when v_called then 1 else 0 end;
  v_manual := v_next::text;
  perform set_config('request.jwt.claim.sub', v_actor_a::text, true);
  set local role authenticated;
  perform public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a, p_bmr_number => v_manual);
  v_bmr_auto := public.create_bmr(v_cust_a, v_proj_a, 1000.00, v_actor_a);
  reset role;
  select bmr_number::bigint into v_auto from public.bmr_accounts where id = v_bmr_auto;
  if v_auto <= v_next then
    raise exception 'test 7 failed: auto number % did not skip manual %', v_auto, v_next;
  end if;
  if exists (select 1 from public.bmr_accounts b
              where b.owner_id = v_actor_a and b.id <> v_bmr_auto
                and b.bmr_number_key = (select bmr_number_key from public.bmr_accounts where id = v_bmr_auto)) then
    raise exception 'test 7b failed: auto numbering produced a duplicate key';
  end if;

  -- 8. Guard still rejects bmr_number mutation for a NON-trusted role. The
  --    probe role (not owner / not superuser) must reach the guard's
  --    immutability branch, not only the table privilege check.
  set local role rems_guard_probe;
  begin
    update public.bmr_accounts set bmr_number = 'changed' where id = v_bmr_a;
    raise exception 'test 8 failed: guard did not fire for non-trusted role';
  exception when others then
    if position('immutable' in sqlerrm) = 0 then
      raise exception 'test 8 failed with unexpected error: %', sqlerrm;
    end if;
  end;
  reset role;
  -- Role/policies are removed by the transaction rollback at the end.

  -- 9. Views expose text and preserve calculations.
  if (select data_type from information_schema.columns
       where table_name = 'v_bmr_ledger' and column_name = 'bmr_number') <> 'text'
  or (select data_type from information_schema.columns
       where table_name = 'v_installments_with_payment_state' and column_name = 'bmr_number') <> 'text'
  or (select data_type from information_schema.columns
       where table_name = 'v_development_charges_with_payment_state' and column_name = 'bmr_number') <> 'text' then
    raise exception 'test 9 failed: a view still exposes a non-text bmr_number';
  end if;
  if not exists (select 1 from public.v_bmr_ledger
                  where bmr_id = v_bmr_a and bmr_number = (select bmr_number from public.bmr_accounts where id = v_bmr_a)
                    and installments_payable = 50 * 2800.00 and total_paid = 0
                    and total_payable = 50 * 2800.00 and remaining = 50 * 2800.00) then
    raise exception 'test 9b failed: v_bmr_ledger calculations changed';
  end if;
  if not exists (select 1 from public.v_installments_with_payment_state
                  where bmr_id = v_bmr_a and bmr_number = (select bmr_number from public.bmr_accounts where id = v_bmr_a)
                    and payment_state = 'UNPAID') then
    raise exception 'test 10 failed: v_installments_with_payment_state changed';
  end if;

  -- 11. 4-arg overload removed; 5-arg (defaulted) present.
  if to_regprocedure('public.create_bmr(uuid,uuid,numeric,uuid)') is not null then
    raise exception 'test 11 failed: 4-arg create_bmr still present (overload ambiguity)';
  end if;
  if to_regprocedure('public.create_bmr(uuid,uuid,numeric,uuid,text)') is null then
    raise exception 'test 11b failed: text-aware create_bmr signature missing';
  end if;

  -- 12. No function named correct_bmr_number exists (R4).
  if exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid = p.pronamespace
              where n.nspname = 'public' and p.proname = 'correct_bmr_number') then
    raise exception 'test 12 failed: correct_bmr_number unexpectedly exists (deferred)';
  end if;

  raise notice 'ALL 00082 BMR NUMBER TEXT TESTS PASSED';
end $$;

rollback;
