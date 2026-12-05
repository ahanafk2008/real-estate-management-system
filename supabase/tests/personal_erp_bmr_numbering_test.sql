-- personal_erp_bmr_numbering_test.sql — per-user BMR numbering (migration 00029).
--
-- Verifies that two users can each have their own BMR numbering series without
-- colliding. BMR numbers come from ONE global sequence (public.bmr_number_seq,
-- migration 00003) and uniqueness is per (owner_id, bmr_number), so:
--   * each number is still global and never reused across the whole database;
--   * two DIFFERENT users may legitimately hold the SAME number
--     (per-user workspaces, migration 00029);
--   * ONE user can never hold the same number twice.
--
-- This test is DETERMINISTIC and independently repeatable: it NEVER hardcodes
-- absolute numbers. The seed and the other suites advance bmr_number_seq, and
-- nextval() is NOT transactional (its effect survives a rollback), so a
-- hardcoded "100"/"101" would only hold on a fresh schema-only database.
-- Instead it captures (last_value, is_called) from pg_sequences at the start
-- and asserts the exact NEXT values, which are correct no matter how far the
-- sequence has already advanced.
--
-- Runs as the instance superuser in ONE transaction that ROLLS BACK (the
-- established suite pattern in bmr_test.sql / security_rls_test.sql), so it
-- never disturbs seed data or the other suites. The only residue is the
-- non-transactional sequence advance, which every assertion below is relative
-- to and therefore immune to.
--
--   psql -v ON_ERROR_STOP=1 -f personal_erp_bmr_numbering_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

-- Two synthetic users (same ids/emails as the isolation test). The 00026
-- trigger (on_auth_user_created) auto-creates an active ADMIN profile for each.
insert into auth.users (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'usera@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User A"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', ''),
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'userb@personal-erp.test', crypt('password123', gen_salt('bf')), now(),
   '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"User B"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
   '', '', '', '', '', '', '')
on conflict (id) do nothing;

do $$
declare
  v_last bigint; v_called boolean;
  v_next bigint;
  v_project_a uuid; v_customer_a uuid; v_bmr_a uuid; v_a_num bigint;
  v_project_b uuid; v_customer_b uuid; v_bmr_b uuid; v_b_num bigint;
  v_coexist int;
begin
  -- Capture the sequence state; the assertions below are relative to it.
  select last_value, is_called into v_last, v_called
    from public.bmr_number_seq;
  -- nextval() returns last_value when the sequence was never used, otherwise
  -- last_value + increment (this sequence increments by 1).
  v_next := v_last + case when v_called then 1 else 0 end;

  -- ----------------------------------------------------------------------
  -- 1. User A: their first BMR takes the exact next number of the global
  --    sequence (never a reused/colliding number).
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  v_project_a := gen_random_uuid();
  v_customer_a := gen_random_uuid();
  insert into public.projects (id, name, status, owner_id) values (v_project_a, 'A-Project', 'ACTIVE', auth.uid());
  insert into public.customers (id, full_name, phone, status, owner_id) values (v_customer_a, 'A-Cust', '017', 'ACTIVE', auth.uid());
  v_bmr_a := public.create_bmr(v_customer_a, v_project_a, 1000, auth.uid());
  select bmr_number::bigint into v_a_num from public.bmr_accounts where id = v_bmr_a;
  if v_a_num <> v_next then
    raise exception 'expected User A first BMR number to be % (next value of the global sequence), got %', v_next, v_a_num;
  end if;

  -- ----------------------------------------------------------------------
  -- 2. User B: the global sequence simply continues — a fresh number that
  --    cannot collide with User A's number.
  -- ----------------------------------------------------------------------
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  v_project_b := gen_random_uuid();
  v_customer_b := gen_random_uuid();
  insert into public.projects (id, name, status, owner_id) values (v_project_b, 'B-Project', 'ACTIVE', auth.uid());
  insert into public.customers (id, full_name, phone, status, owner_id) values (v_customer_b, 'B-Cust', '017', 'ACTIVE', auth.uid());
  v_bmr_b := public.create_bmr(v_customer_b, v_project_b, 1000, auth.uid());
  select bmr_number::bigint into v_b_num from public.bmr_accounts where id = v_bmr_b;
  if v_b_num <> v_next + 1 then
    raise exception 'expected User B first BMR number to be % (sequence continues), got %', v_next + 1, v_b_num;
  end if;

  -- ----------------------------------------------------------------------
  -- 3. Per-user coexistence (00029): the SAME number can legitimately exist
  --    under two different owners because uniqueness is per (owner_id,
  --    bmr_number), not global. Prove it: give User B a second row that
  --    carries User A's number — the per-user index must admit it.
  -- ----------------------------------------------------------------------
  insert into public.bmr_accounts (bmr_number, project_id, customer_id, installment_count, installment_amount, status, owner_id)
  values (v_a_num, v_project_b, v_customer_b, 50, 1000, 'ACTIVE', '22222222-2222-2222-2222-222222222222');
  select count(*) into v_coexist from public.bmr_accounts where bmr_number = v_a_num::text;
  if v_coexist <> 2 then
    raise exception 'expected BMR number % to coexist for two owners under the per-user model (found % rows)', v_a_num, v_coexist;
  end if;

  -- ----------------------------------------------------------------------
  -- 4. Per-user uniqueness is still enforced: the SAME owner cannot hold the
  --    same number twice (uq_bmr_number_per_user must reject it).
  -- ----------------------------------------------------------------------
  begin
    insert into public.bmr_accounts (bmr_number, project_id, customer_id, installment_count, installment_amount, status, owner_id)
    values (v_a_num, v_project_b, v_customer_b, 50, 1000, 'ACTIVE', '22222222-2222-2222-2222-222222222222');
    raise exception 'SECURITY LEAK: owner held duplicate BMR number % twice', v_a_num;
  exception when unique_violation then
    raise notice 'OK: duplicate BMR number rejected for the same owner (unique per owner_id, bmr_number)';
  end;

  raise notice 'Numbering verified relative to %: User A #%, User B #%', v_next, v_a_num, v_b_num;
end $$;

-- Explicit success marker: reachable only when every check above passed.
-- Failures raise exceptions and abort the transaction (ON_ERROR_STOP), so a
-- missing notice means failure.
do $$
begin
  raise notice 'ALL BMR NUMBERING TESTS PASSED';
end $$;

-- never commit test data
rollback;
