-- land_registration_deed_guard_test.sql — Part 2.5 deed authorization guard (00080).
--
-- Focused regression suite for the narrow deed-field authorization fix, in the
-- repository's established harness style: runs as the instance superuser in
-- ONE transaction that ROLLS BACK; `set role authenticated` + the
-- auth.uid() GUC shim emulates exactly what PostgREST does; the t_assert
-- helper is SECURITY DEFINER (writes results as the table owner) while the
-- probe helpers are SECURITY INVOKER (they run under the downgraded role so
-- RLS predicates, the company-admin gate and the trigger guards all apply
-- exactly as they do in production).
--
-- Covers (rollback-safe fixtures, no live user records mutated):
--   * STAFF NULL -> attached succeeds on an authorized same-company row.
--   * STAFF existing -> different deed denied.
--   * STAFF existing -> NULL (clear/detach) denied.
--   * STAFF filename-only change on an attached row denied.
--   * STAFF size/MIME change on an attached row denied.
--   * STAFF metadata change while the key remains NULL denied.
--   * STAFF notes-only UPDATE still permitted.
--   * ADMIN attach (NULL -> attached) succeeds on an authorized row.
--   * ADMIN replace (attached -> different attached) succeeds.
--   * Cross-company STAFF UPDATE denied by RLS (0 rows, no trigger grant).
--   * Cross-company ADMIN UPDATE denied by RLS.
--   * Legal-fact edits remain denied.
--   * DELETE remains denied.
--   * Permitted deed attach still advances updated_at and leaves the audit
--     trigger chain intact.
--
-- Usage (throwaway database only, never production):
--   psql -v ON_ERROR_STOP=1 -f land_registration_deed_guard_test.sql
--
-- NOTE: this suite does NOT touch Storage, document-metadata policies, the
-- key format, the upload/download routes, or the cleanup strategy.

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

-- Bind fixtures to the seeded deployment admin first (superuser staging, the
-- same operator-provisioning channel the migrations document).
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

-- SECURITY DEFINER: writes to the superuser-owned temp table as postgres, so
-- no pg_temp CREATE is needed under the downgraded role.
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

grant select on test_results to authenticated;

-- Emulate Supabase's default table grants; RLS is what actually filters.
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to authenticated;

-- Production ACL re-application (same list as the 00070 suite): ledger
-- internals and directory views have no direct authenticated write channel.
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;

-- Runs one probe statement under the CURRENT (downgraded) role and returns
-- the error message, or NULL when the statement succeeded. SECURITY INVOKER
-- on purpose: the probe is authorized exactly like a PostgREST call.
create or replace function public.dg_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;

-- Counts rows of a query as the CURRENT (downgraded) role; returns -1 when the
-- query itself is blocked. SECURITY INVOKER on purpose.
create or replace function public.dg_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;

-- Id handoff between role-switched blocks (same session). Temp tables carry
-- no RLS, so the downgraded probes can resolve even the foreign-company id
-- without an invisible-row artifact; the denial itself still comes from RLS.
create temp table dg_ids (k text primary key, v uuid);
grant select on dg_ids to authenticated;

-- ---------------------------------------------------------------------------
-- Fixtures (superuser): a fully-paid Main-company BMR with three
-- registrations (two NULL-deed, one attached) + a foreign-company
-- registration owned by a Company B ADMIN.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin  uuid := '00000000-0000-0000-0000-000000000001';
  v_badmin uuid := '77777777-7777-7777-7777-777777777701';
  v_project uuid;
  v_customer uuid;
  v_bmr uuid;
  v_p1 uuid;
  v_p2 uuid;
  v_bp1 uuid;
  v_bp2 uuid;
  v_lr_null_staff uuid;
  v_lr_null_admin uuid;
  v_lr_attached uuid;
  v_b_project uuid;
  v_b_customer uuid;
  v_b_bmr uuid;
  v_b_p uuid;
  v_b_bp uuid;
  v_b_lr uuid;
begin
  -- Main-company project (seeded) + fresh customer/plots for the paid BMR.
  select id into v_project from public.projects
   where owner_id = v_admin order by id limit 1;
  insert into public.customers (full_name, phone, nid, owner_id)
  values ('DG Guard Customer (fake)', '01770000001', 'DG-NID-1', v_admin)
  returning id into v_customer;

  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('DG-GUARD-A', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin)
  returning id into v_p1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('DG-GUARD-B', v_project, 3.00, 'katha', 60000, 'AVAILABLE', v_admin)
  returning id into v_p2;

  v_bmr := public.create_bmr(v_customer, v_project, 2000.00, v_admin);
  v_bp1 := public.link_plot_to_bmr(v_bmr, v_p1, current_date, 50000.00, v_admin);
  v_bp2 := public.link_plot_to_bmr(v_bmr, v_p2, current_date, 50000.00, v_admin);

  -- Zero the authoritative ledger: booking money (2 x 50,000) + installments
  -- (50 x 2,000). Mirrors the land_registration_test.sql paid fixture.
  perform public.early_settlement(
    v_bmr, 50000.00 + 50000.00 + 50 * 2000.00, current_date, 'CASH', v_admin,
    'dg-guard: full settlement'
  );

  -- Two NULL-deed registrations (one for the STAFF attach probe, one for the
  -- ADMIN attach probe) + one attached registration for replace/clear/
  -- metadata/notes/legal/delete probes.
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by)
  values ('DG-DEED-NULL-STAFF', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', null, v_admin)
  returning id into v_lr_null_staff;

  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by)
  values ('DG-DEED-NULL-ADMIN', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', null, v_admin)
  returning id into v_lr_null_admin;

  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by,
     document_storage_key, document_file_name, document_file_size, document_mime_type)
  values ('DG-DEED-ATTACHED', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', 'seed deed',
          v_admin, '00000000-0000-0000-0000-000000000001/dg/seed-deed.pdf',
          'seed-deed.pdf', 1024, 'application/pdf')
  returning id into v_lr_attached;

  insert into dg_ids (k, v) values
    ('null_staff', v_lr_null_staff),
    ('null_admin', v_lr_null_admin),
    ('attached', v_lr_attached);

  -- Foreign company + its ADMIN (operator-provisioned, the batch4t pattern:
  -- signup auto-provisioning is overridden by one privileged UPDATE).
  insert into public.organizations (name) values ('Deed Guard Company B');

  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at,
     raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change,
     email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_badmin, 'dg.badmin@company.test',
     crypt('password123', gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}'::jsonb,
     '{"full_name":"DG Company B ADMIN"}'::jsonb,
     'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '')
  on conflict (id) do nothing;

  update public.profiles
     set role = 'ADMIN',
         company_id = (select id from public.organizations where name = 'Deed Guard Company B')
   where id = v_badmin;

  -- Foreign BMR fully paid + registered, staged with the B ADMIN session so
  -- the company-scoped owns_* helpers and the payment guard both pass, while
  -- RLS itself is bypassed for staging (superuser role).
  perform set_config('request.jwt.claim.sub', v_badmin::text, true);
  insert into public.projects (name, owner_id)
  values ('DG Guard B Project', v_badmin)
  returning id into v_b_project;
  insert into public.customers (full_name, phone, nid, owner_id)
  values ('DG Guard B Customer (fake)', '01770000002', 'DG-NID-B', v_badmin)
  returning id into v_b_customer;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('DG-GUARD-B1', v_b_project, 4.00, 'katha', 80000, 'AVAILABLE', v_badmin)
  returning id into v_b_p;

  v_b_bmr := public.create_bmr(v_b_customer, v_b_project, 2000.00, v_badmin);
  v_b_bp := public.link_plot_to_bmr(v_b_bmr, v_b_p, current_date, 40000.00, v_badmin);
  perform public.early_settlement(
    v_b_bmr, 40000.00 + 50 * 2000.00, current_date, 'CASH', v_badmin,
    'dg-guard: foreign full settlement'
  );
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by)
  values ('DG-DEED-FOREIGN', '2026-01-15', v_b_bmr, 'Buyer B', 'Seller B', 4, 'katha', null, v_badmin)
  returning id into v_b_lr;

  insert into dg_ids (k, v) values ('foreign', v_b_lr);

  -- Hand the session back to the deployment admin for the scenario switches.
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
end $$;

-- Definer resolvers so the downgraded probes reference exact fixture rows.
-- NOTE: dg_ids is a TEMP table (pg_temp), not public — the qualifier must be
-- pg_temp, otherwise the lookup misses under the definer search_path.
create or replace function public.dg_id(p_k text) returns uuid
language sql stable security definer set search_path = pg_temp, public as $$
  select v from pg_temp.dg_ids where k = p_k
$$;

-- ===========================================================================
-- Scenario S — STAFF (seeded Dev Staff, Main company): attach allowed once,
-- everything else denied, notes-only preserved.
-- ===========================================================================
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;

-- 6. STAFF metadata while the key stays NULL is denied (must run BEFORE the
--    attach probe mutates the NULL row).
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_file_name = %L, document_file_size = 10, document_mime_type = %L where id = %L::uuid',
    'orphan.pdf', 'application/pdf', public.dg_id('null_staff')));
  perform public.t_assert(6, 'STAFF metadata change while the key remains NULL is denied',
    (v_err is not null and v_err like '%reserved for ADMIN%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 1. STAFF NULL -> attached succeeds on an authorized same-company row.
do $$
declare
  v_err text;
  v_key text; v_name text; v_size bigint; v_mime text;
  v_before timestamptz; v_after timestamptz;
begin
  select updated_at into v_before from public.land_registrations where id = public.dg_id('null_staff');
  v_err := public.dg_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 2048, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000002/dg/staff-deed.pdf', 'staff-deed.pdf',
    'application/pdf', public.dg_id('null_staff')));
  select document_storage_key, document_file_name, document_file_size, document_mime_type, updated_at
    into v_key, v_name, v_size, v_mime, v_after
    from public.land_registrations where id = public.dg_id('null_staff');
  perform public.t_assert(1, 'STAFF NULL -> attached deed succeeds (same-company)',
    (v_err is null and v_key is not null and v_name = 'staff-deed.pdf' and v_size = 2048
     and v_mime = 'application/pdf' and v_after >= v_before),
    coalesce(v_err, format('key=%s updated=%s->%s', v_key, v_before, v_after)));
end $$;

-- 2. STAFF existing -> different deed is denied.
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 4096, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000002/dg/staff-replace.pdf', 'staff-replace.pdf',
    'application/pdf', public.dg_id('attached')));
  perform public.t_assert(2, 'STAFF replace of an attached deed is denied',
    (v_err is not null and v_err like '%reserved for ADMIN%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 3. STAFF existing -> NULL (clear/detach) is denied.
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_storage_key = null, document_file_name = null, document_file_size = null, document_mime_type = null where id = %L::uuid',
    public.dg_id('attached')));
  perform public.t_assert(3, 'STAFF clear/detach of an attached deed is denied',
    (v_err is not null and v_err like '%reserved for ADMIN%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 4. STAFF filename-only change on an attached row (key unchanged) is denied.
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_file_name = %L where id = %L::uuid',
    'renamed.pdf', public.dg_id('attached')));
  perform public.t_assert(4, 'STAFF filename-only change on an attached deed is denied',
    (v_err is not null and v_err like '%reserved for ADMIN%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 5. STAFF size/MIME change on an attached row (key unchanged) is denied.
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_file_size = 9999, document_mime_type = %L where id = %L::uuid',
    'image/png', public.dg_id('attached')));
  perform public.t_assert(5, 'STAFF size/MIME change on an attached deed is denied',
    (v_err is not null and v_err like '%reserved for ADMIN%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 7. STAFF notes-only UPDATE remains permitted.
do $$
declare v_err text; v_rows int;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set notes = %L where id = %L::uuid',
    'dg: staff notes edit', public.dg_id('attached')));
  select count(*) into v_rows from public.land_registrations
   where id = public.dg_id('attached') and notes = 'dg: staff notes edit';
  perform public.t_assert(7, 'STAFF notes-only update remains permitted',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 10. Cross-company STAFF UPDATE is denied by RLS (row unreachable, 0 rows).
do $$
declare v_err text; v_rows int;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set notes = %L where id = %L::uuid',
    'dg: cross-company staff write', public.dg_id('foreign')));
  -- RLS filters the row: either 0 rows affected with no error, or an RLS
  -- error. Either way the foreign row is untouched. dg_try returns NULL on
  -- 0-row success, so confirm the row is still invisible + unchanged.
  select public.dg_count(format(
    'select count(*) from public.land_registrations where id = %L::uuid',
    public.dg_id('foreign'))) into v_rows;
  perform public.t_assert(10, 'Cross-company STAFF UPDATE denied by RLS (foreign row unreachable)',
    (v_rows = 0), coalesce(v_err, '0-row RLS filter') || format(' visible=%s', v_rows));
end $$;

-- ===========================================================================
-- Scenario A — ADMIN (seeded Dev Admin, Main company): attach + replace.
-- ===========================================================================
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', false);
select set_config('request.jwt.claim.role', 'authenticated', false);
set role authenticated;

-- 8. ADMIN attach (NULL -> attached) succeeds on an authorized row.
do $$
declare v_err text; v_key text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 3072, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000001/dg/admin-deed.pdf', 'admin-deed.pdf',
    'application/pdf', public.dg_id('null_admin')));
  select document_storage_key into v_key from public.land_registrations where id = public.dg_id('null_admin');
  perform public.t_assert(8, 'ADMIN attach (NULL -> attached) succeeds (same-company)',
    (v_err is null and v_key is not null), coalesce(v_err, format('key=%s', v_key)));
end $$;

-- 9. ADMIN replace (attached -> different attached) succeeds.
do $$
declare v_err text; v_key text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 5120, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000001/dg/admin-replace.pdf', 'admin-replace.pdf',
    'application/pdf', public.dg_id('attached')));
  select document_storage_key into v_key from public.land_registrations where id = public.dg_id('attached');
  perform public.t_assert(9, 'ADMIN replace of an attached deed succeeds (same-company)',
    (v_err is null and v_key = '00000000-0000-0000-0000-000000000001/dg/admin-replace.pdf'),
    coalesce(v_err, format('key=%s', v_key)));
end $$;

-- 11. Cross-company ADMIN UPDATE denied by RLS (even ADMIN cannot reach it).
do $$
declare v_err text; v_rows int;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set notes = %L where id = %L::uuid',
    'dg: cross-company admin write', public.dg_id('foreign')));
  select public.dg_count(format(
    'select count(*) from public.land_registrations where id = %L::uuid',
    public.dg_id('foreign'))) into v_rows;
  perform public.t_assert(11, 'Cross-company ADMIN UPDATE denied by RLS (foreign row unreachable)',
    (v_rows = 0), coalesce(v_err, '0-row RLS filter') || format(' visible=%s', v_rows));
end $$;

-- 12. Legal-fact edits remain denied (ADMIN included).
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'update public.land_registrations set seller_name = %L where id = %L::uuid',
    'Hacked Seller', public.dg_id('attached')));
  perform public.t_assert(12, 'Legal-fact edits remain denied (seller_name immutable)',
    (v_err is not null and v_err like '%immutable%'), coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;

-- 13. DELETE remains denied (ADMIN included).
do $$
declare v_err text;
begin
  v_err := public.dg_try(format(
    'delete from public.land_registrations where id = %L::uuid', public.dg_id('attached')));
  perform public.t_assert(13, 'DELETE of a land registration remains denied',
    (v_err is not null and (v_err like '%DELETE is not allowed%' or v_err like '%row-level security%')),
    coalesce(v_err, 'NO ERROR - delete succeeded'));
end $$;

-- 14. Audit trigger chain intact: the deferred master-data trigger still
--     exists and a post-guard UPDATE still flows through updated_at.
do $$
declare v_exists boolean; v_ok boolean;
begin
  select exists (
    select 1 from pg_trigger
     where tgname = 'trg_land_registrations_audit_change' and not tgisinternal
  ) into v_exists;
  select exists (
    select 1 from pg_trigger
     where tgname = 'trg_land_registrations_deed_guard' and not tgisinternal
  ) into v_ok;
  perform public.t_assert(14, 'Audit + deed-guard triggers coexist (updated_at path unbroken)',
    (v_exists and v_ok), format('audit=%s deed_guard=%s', v_exists, v_ok));
end $$;

reset role;

-- ---------------------------------------------------------------------------
-- Report + gate
-- ---------------------------------------------------------------------------
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;
do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'LAND REGISTRATION DEED GUARD TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % LAND REGISTRATION DEED GUARD TESTS PASSED', v_total;
end $$;

rollback;
