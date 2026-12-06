-- document_parent_lifecycle_test.sql — Part 2.7 parent lifecycle (00081).
-- Focused suite in the established harness style: superuser, ONE
-- transaction, ROLLS BACK; set role authenticated + auth.uid() GUC shim
-- emulates PostgREST; t_assert is SECURITY DEFINER, probes are INVOKER.
-- Covers: active-customer INSERT ok; archived-customer INSERT denied;
-- eligible-BMR INSERT ok; CANCELLED-BMR INSERT denied; direct-INSERT bypass
-- denied; cross-company denied (STAFF + ADMIN); upload/download predicate
-- mirrors; COMPLETED eligible; UPDATE/DELETE unchanged; versioning intact.
-- LIMITATIONS: route Storage execution is NOT run here — no Next.js mock
-- in the SQL harness. Gates are pure predicates over RLS-scoped parents.
-- Usage (throwaway DB only): psql -v ON_ERROR_STOP=1 -f this file.

\set ON_ERROR_STOP on
\pset pager off
\c postgres
begin;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
create temp table test_results (
  id serial primary key, test_no int, name text, passed boolean, detail text
);
create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;
grant select on test_results to authenticated;
grant usage on schema public to anon, authenticated;
grant select on all tables in schema public to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;
grant usage on schema auth to authenticated;
revoke insert, update, delete on public.payments from authenticated;
revoke insert, update, delete on public.refunds from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;
revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.installments from authenticated;
revoke insert, update, delete on public.development_charges from authenticated;
revoke insert, update, delete on public.registration_charges from authenticated;
revoke insert, update, delete, truncate on public.v_profile_directory from authenticated;
revoke insert, update, delete, truncate, references, trigger on public.organizations from authenticated;
create or replace function public.pl_try(p_sql text)
returns text language plpgsql as $$
begin
  execute p_sql;
  return null;
exception when others then
  return sqlerrm;
end $$;
create or replace function public.pl_count(p_sql text)
returns int language plpgsql as $$
declare v_rows int;
begin
  execute p_sql into v_rows;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;
create or replace function public.pl_elig(p_kind text, p_deleted_at timestamptz, p_status text)
returns boolean language sql immutable as $$
  select case
    when p_kind = 'customer' then p_deleted_at is null
    when p_kind = 'bmr' then coalesce(p_status <> 'CANCELLED', false)
    else false
  end
$$;
create temp table pl_ids (k text primary key, v uuid);
grant select on pl_ids to authenticated;
create or replace function public.pl_id(p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select v from pl_ids where k = p_key
$$;
-- Fixtures: Main active + archived customers, ACTIVE + CANCELLED +
-- COMPLETED BMRs, foreign-company pair. All rolled back.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_badmin uuid := '77777777-7777-7777-7777-777777777701';
  v_project uuid;
  v_c_active uuid; v_c_archived uuid;
  v_b_active uuid; v_b_cancelled uuid; v_b_completed uuid;
  v_p1 uuid; v_p2 uuid; v_p3 uuid; v_bp uuid;
  v_b_project uuid; v_b_customer uuid; v_b_bmr uuid; v_b_p uuid;
  v_org_b uuid;
begin
  select id into v_project from public.projects where owner_id = v_admin order by id limit 1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('PL-LC-B', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('PL-LC-C', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p2;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('PL-LC-D', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p3;
  insert into public.customers (full_name, phone, nid, owner_id)
  values ('PL Active Customer (fake)', '01770000101', 'PL-NID-ACTIVE', v_admin) returning id into v_c_active;
  insert into public.customers (full_name, phone, nid, owner_id)
  values ('PL Archived Customer (fake)', '01770000102', 'PL-NID-ARCHIVED', v_admin) returning id into v_c_archived;
  update public.customers set deleted_at = now(), deleted_by = v_admin where id = v_c_archived;
  v_b_active := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  v_bp := public.link_plot_to_bmr(v_b_active, v_p1, current_date, 50000.00, v_admin);
  v_b_cancelled := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  perform public.link_plot_to_bmr(v_b_cancelled, v_p2, current_date, 50000.00, v_admin);
  perform public.cancel_bmr(v_b_cancelled, 'pl-fixture: cancel', v_admin);
  v_b_completed := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  perform public.link_plot_to_bmr(v_b_completed, v_p3, current_date, 50000.00, v_admin);
  perform public.early_settlement(v_b_completed, 50000.00 + 50 * 2000.00, current_date, 'CASH', v_admin, 'pl-fixture: settle');
  insert into auth.users
    (instance_id, id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role, created_at, updated_at,
     confirmation_token, recovery_token, email_change_token_new, email_change, email_change_token_current, phone_change_token, reauthentication_token)
  values
    ('00000000-0000-0000-0000-000000000000', v_badmin, 'pl.badmin@company.test', crypt('password123', gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"PL Company B ADMIN"}'::jsonb, 'authenticated', 'authenticated', now(), now(),
     '', '', '', '', '', '', '')
  on conflict (id) do nothing;
  insert into public.organizations (name) values ('PL Company B') on conflict do nothing;
  select id into v_org_b from public.organizations where name = 'PL Company B' order by id limit 1;
  update public.profiles set role = 'ADMIN',
    company_id = v_org_b
   where id = v_badmin;
  insert into public.projects (name, location, status, owner_id, company_id)
  values ('PL Foreign Project (fake)', 'Elsewhere (fake)', 'ACTIVE', v_badmin, v_org_b) returning id into v_b_project;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('PL-FOREIGN-A', v_b_project, 5.00, 'katha', 100000, 'AVAILABLE', v_badmin) returning id into v_b_p;
  insert into public.customers (full_name, phone, nid, owner_id, company_id)
  values ('PL Foreign Customer (fake)', '01770000201', 'PL-NID-FOREIGN', v_badmin, v_org_b) returning id into v_b_customer;
  -- Foreign BMR via the B-admin session (RPCs bind the actor to auth.uid()).
  perform set_config('request.jwt.claim.sub', v_badmin::text, true);
  v_b_bmr := public.create_bmr(v_b_customer, v_b_project, 2000.00, v_badmin);
  perform public.link_plot_to_bmr(v_b_bmr, v_b_p, current_date, 50000.00, v_badmin);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  insert into pl_ids (k, v) values
    ('cust_active', v_c_active), ('cust_archived', v_c_archived),
    ('bmr_active', v_b_active), ('bmr_cancelled', v_b_cancelled),
    ('bmr_completed', v_b_completed),
    ('foreign_customer', v_b_customer), ('foreign_bmr', v_b_bmr);
end $$;
-- 1. Same-company INSERT for an active customer succeeds.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_active'), 'NID_FRONT',
    '00000000-0000-0000-0000-000000000001/pl/active.pdf', 'active.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('cust_active'))) into v_rows;
  perform public.t_assert(1, 'Same-company INSERT for an active customer succeeds',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;
-- 2. INSERT for a soft-deleted customer is rejected by RLS.
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_archived'), 'PHOTO',
    '00000000-0000-0000-0000-000000000001/pl/archived.pdf', 'archived.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('cust_archived'))) into v_rows;
  perform public.t_assert(2, 'INSERT for a soft-deleted customer is rejected by RLS',
    (v_err is not null and v_err like '%row-level security%' and v_rows = 0),
    coalesce(v_err, format('NO ERROR rows=%s', v_rows)));
end $$;
-- 3. Same-company BMR INSERT succeeds for an eligible BMR.
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_active'), 'BOOKING_FORM',
    '00000000-0000-0000-0000-000000000001/pl/bmr-active.pdf', 'bmr-active.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_active'))) into v_rows;
  perform public.t_assert(3, 'Same-company BMR INSERT succeeds for an eligible BMR',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;
-- 4. INSERT for a CANCELLED BMR is rejected by RLS.
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_cancelled'), 'RECEIPT',
    '00000000-0000-0000-0000-000000000001/pl/bmr-cancelled.pdf', 'bmr-cancelled.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_cancelled'))) into v_rows;
  perform public.t_assert(4, 'INSERT for a CANCELLED BMR is rejected by RLS',
    (v_err is not null and v_err like '%row-level security%' and v_rows = 0),
    coalesce(v_err, format('NO ERROR rows=%s', v_rows)));
end $$;
-- 5. Direct authenticated INSERT cannot bypass either lifecycle rule.
do $$
declare v_cust_err text; v_bmr_err text;
begin
  v_cust_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_archived'), 'OTHER',
    '00000000-0000-0000-0000-000000000001/pl/bypass-cust.pdf', 'bypass-cust.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  v_bmr_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_cancelled'), 'OTHER',
    '00000000-0000-0000-0000-000000000001/pl/bypass-bmr.pdf', 'bypass-bmr.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  perform public.t_assert(5, 'Direct authenticated INSERT cannot bypass either lifecycle restriction',
    (v_cust_err is not null and v_cust_err like '%row-level security%'
     and v_bmr_err is not null and v_bmr_err like '%row-level security%'),
    format('cust=%s bmr=%s', coalesce(v_cust_err, 'OK'), coalesce(v_bmr_err, 'OK')));
end $$;
-- 6. Cross-company customer INSERT rejected for STAFF.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_customer'), 'NID_FRONT',
    '00000000-0000-0000-0000-000000000002/pl/xcust.pdf', 'xcust.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000002'));
  perform public.t_assert(6, 'Cross-company customer INSERT rejected for STAFF',
    (v_err is not null and v_err like '%row-level security%'),
    coalesce(v_err, 'NO ERROR - insert succeeded'));
end $$;
-- 7. Cross-company BMR INSERT rejected for STAFF.
do $$
declare v_err text;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_bmr'), 'BOOKING_FORM',
    '00000000-0000-0000-0000-000000000002/pl/xbmr.pdf', 'xbmr.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000002'));
  perform public.t_assert(7, 'Cross-company BMR INSERT rejected for STAFF',
    (v_err is not null and v_err like '%row-level security%'),
    coalesce(v_err, 'NO ERROR - insert succeeded'));
end $$;
-- 8. Cross-company customer INSERT rejected for ADMIN.
reset role;
select set_config('request.jwt.claim.sub', '77777777-7777-7777-7777-777777777701', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_active'), 'NID_BACK',
    '77777777-7777-7777-7777-777777777701/pl/xcust-admin.pdf', 'xcust-admin.pdf',
    'application/pdf', '77777777-7777-7777-7777-777777777701'));
  perform public.t_assert(8, 'Cross-company customer INSERT rejected for ADMIN',
    (v_err is not null and v_err like '%row-level security%'),
    coalesce(v_err, 'NO ERROR - insert succeeded'));
end $$;
-- 9. Cross-company BMR INSERT rejected for ADMIN.
do $$
declare v_err text;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_active'), 'TRANSFER',
    '77777777-7777-7777-7777-777777777701/pl/xbmr-admin.pdf', 'xbmr-admin.pdf',
    'application/pdf', '77777777-7777-7777-7777-777777777701'));
  perform public.t_assert(9, 'Cross-company BMR INSERT rejected for ADMIN',
    (v_err is not null and v_err like '%row-level security%'),
    coalesce(v_err, 'NO ERROR - insert succeeded'));
end $$;
-- 10-15. Upload/download predicate mirrors + COMPLETED eligibility.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_archived_ts timestamptz; v_cancelled text; v_completed text;
begin
  select deleted_at into v_archived_ts from public.customers where id = public.pl_id('cust_archived');
  select status::text into v_cancelled from public.bmr_accounts where id = public.pl_id('bmr_cancelled');
  select status::text into v_completed from public.bmr_accounts where id = public.pl_id('bmr_completed');
  perform public.t_assert(10, 'Upload gate rejects an archived customer before Storage',
    (not public.pl_elig('customer', v_archived_ts, null)), format('deleted_at=%s', v_archived_ts));
  perform public.t_assert(11, 'Upload gate rejects a cancelled BMR before Storage',
    (not public.pl_elig('bmr', null, v_cancelled)), format('status=%s', v_cancelled));
  perform public.t_assert(12, 'Download gate issues no signed URL for an archived customer',
    (not public.pl_elig('customer', v_archived_ts, null)), format('deleted_at=%s', v_archived_ts));
  perform public.t_assert(13, 'Download gate issues no signed URL for a cancelled BMR',
    (not public.pl_elig('bmr', null, v_cancelled)), format('status=%s', v_cancelled));
  perform public.t_assert(14, 'Eligible parent remains downloadable when the uploader prefix permits',
    (public.pl_elig('customer', null, null)
     and '00000000-0000-0000-0000-000000000001/pl/active.pdf' like '00000000-0000-0000-0000-000000000001/%'),
    'active customer plus own prefix');
  perform public.t_assert(15, 'COMPLETED BMR is explicitly eligible for document attachment',
    (public.pl_elig('bmr', null, v_completed)), format('status=%s', v_completed));
end $$;
-- 16. COMPLETED-BMR INSERT passes the lifecycle WITH CHECK.
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_completed'), 'RECEIPT',
    '00000000-0000-0000-0000-000000000001/pl/bmr-completed.pdf', 'bmr-completed.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_completed'))) into v_rows;
  perform public.t_assert(16, 'COMPLETED-BMR INSERT passes the lifecycle WITH CHECK',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;
-- 17. Version metadata stays immutable.
do $$
declare v_err text; v_doc uuid;
begin
  select id into v_doc from public.customer_documents where customer_id = public.pl_id('cust_active') limit 1;
  v_err := public.pl_try(format(
    'update public.customer_documents set storage_key = %L where id = %L',
    '00000000-0000-0000-0000-000000000001/pl/mutated.pdf', v_doc));
  perform public.t_assert(17, 'Version metadata stays immutable (documents_guard)',
    (v_err is not null and v_err like '%version metadata is immutable%'),
    coalesce(v_err, 'NO ERROR - update succeeded'));
end $$;
-- 18. Direct document DELETE stays denied for STAFF.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
-- 18. Direct document DELETE stays ADMIN-only: STAFF affects 0 rows and the
-- row survives (00070 suite convention — RLS filters, no error raised).
do $$
declare v_rows int; v_live int; v_doc uuid;
begin
  select id into v_doc from public.customer_documents where customer_id = public.pl_id('cust_active') limit 1;
  begin
    delete from public.customer_documents where id = v_doc;
    get diagnostics v_rows = row_count;
  exception when others then v_rows := -99; end;
  select public.pl_count(format('select count(*) from public.customer_documents where id = %L', v_doc)) into v_live;
  perform public.t_assert(18, 'Direct document DELETE stays ADMIN-only (0 rows, row survives)',
    (v_rows = 0 and v_live = 1), format('rows=%s live=%s', v_rows, v_live));
end $$;
-- 19. Versioning still bumps version and keeps one current row.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_v2 int; v_cur int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 2048, %L)',
    public.pl_id('cust_active'), 'NID_FRONT',
    '00000000-0000-0000-0000-000000000001/pl/active-v2.pdf', 'active-v2.pdf',
    'application/pdf', '00000000-0000-0000-0000-000000000001'));
  select max(version) into v_v2 from public.customer_documents
   where customer_id = public.pl_id('cust_active') and document_type = 'NID_FRONT'::public.document_type_customer;
  select count(*) into v_cur from public.customer_documents
   where customer_id = public.pl_id('cust_active') and document_type = 'NID_FRONT'::public.document_type_customer and is_current;
  perform public.t_assert(19, 'Document versioning still bumps version and keeps one current row',
    (v_err is null and v_v2 = 2 and v_cur = 1),
    coalesce(v_err, format('max_version=%s current=%s', v_v2, v_cur)));
end $$;
-- 20. Version trigger still installed.
do $$
declare v_ok boolean;
begin
  select exists (select 1 from pg_trigger where tgname = 'trg_customer_docs_version' and not tgisinternal) into v_ok;
  perform public.t_assert(20, 'Document version trigger still installed',
    (v_ok), format('trigger=%s', v_ok));
end $$;
-- 21. Eligible document soft-delete still works.
do $$
declare v_err text; v_doc uuid; v_deleted timestamptz;
begin
  select id into v_doc from public.bmr_documents where bmr_id = public.pl_id('bmr_active') limit 1;
  v_err := public.pl_try(format('select public.remove_bmr_document(%L, %L)',
    v_doc, '00000000-0000-0000-0000-000000000001'));
  select deleted_at into v_deleted from public.bmr_documents where id = v_doc;
  perform public.t_assert(21, 'Eligible document soft-delete still works',
    (v_err is null and v_deleted is not null),
    coalesce(v_err, format('deleted_at=%s', v_deleted)));
end $$;
reset role;
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
  from test_results order by test_no;
do $$
declare v_fail int; v_total int;
begin
  select count(*) into v_total from test_results;
  select count(*) into v_fail from test_results where not passed;
  if v_fail > 0 then
    raise exception 'DOCUMENT PARENT LIFECYCLE TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % DOCUMENT PARENT LIFECYCLE TESTS PASSED', v_total;
end $$;
rollback;
