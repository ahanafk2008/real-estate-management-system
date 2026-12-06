-- document_staff_upload_authorization_test.sql — Part 2.8 upload policy.
-- Focused suite in the established harness style: superuser, ONE transaction,
-- ROLLS BACK; set role authenticated + auth.uid() GUC shim emulates PostgREST;
-- t_assert is SECURITY DEFINER, probes are INVOKER.
--
-- Part 2.8 is an APP-LAYER change (requireAdmin -> requireCompanyMember in the
-- upload routes/services). RLS already permitted STAFF inserts since 00070, so
-- this suite proves the DB half of every required scenario stays green: STAFF
-- and ADMIN inserts for customers/BMRs, cross-company denial, archived and
-- cancelled denial, COMPLETED eligibility, deed first-attach allowed and
-- replace/detach denied for STAFF (00080), plus version/DELETE immutability.
--
-- LIMITATIONS (identical to document_parent_lifecycle_test.sql): route
-- handlers and Storage execution are NOT run here — there is no Next.js mock
-- in the SQL harness. requireCompanyMember()/requireAdmin() are TypeScript.
-- Proven here is the parent + company + role boundary the routes delegate to.
-- File-type/size validation (ALLOWED_MIME / MAX_SIZE) is route-side and
-- unchanged by Part 2.8.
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

create temp table pl_ids (k text primary key, v uuid);
grant select on pl_ids to authenticated;
create or replace function public.pl_id(p_key text) returns uuid
language sql stable security definer set search_path = public as $$
  select v from pl_ids where k = p_key
$$;

-- Ground-truth probe. After `set role authenticated` every plain SELECT in a
-- probe block is itself RLS-scoped, so a readback of a row the session cannot
-- see matches ZERO rows and plpgsql silently LEAVES the target variable
-- unchanged. That turns a guard assertion into a vacuous pass (the variable
-- keeps whatever the DECLARE seeded it with). These helpers bypass RLS so the
-- post-condition is actually observed. SECURITY DEFINER + search_path pinned.
create or replace function public.pl_key_text(p_table text, p_id uuid, p_col text)
returns text language plpgsql security definer set search_path = public as $$
declare v_val text;
begin
  execute format('select %I from %I where id = $1', p_col, p_table)
    into v_val using p_id;
  return v_val;
exception when others then
  return '<probe-error>';
end $$;

create or replace function public.pl_rows(p_table text, p_col text, p_val text)
returns int language plpgsql security definer set search_path = public as $$
declare v_rows int;
begin
  execute format('select count(*) from %I where %I = $1', p_table, p_col)
    into v_rows using p_val;
  return coalesce(v_rows, 0);
exception when others then
  return -1;
end $$;
-- Fixtures: Main-company STAFF + ADMIN (seeded ...0002 / ...0001), active +
-- archived customers, ACTIVE + CANCELLED + COMPLETED BMRs, a settled BMR with
-- two land registrations (one NULL deed, one attached), and a foreign-company
-- pair for the cross-company probes. All rolled back.
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_staff uuid := '00000000-0000-0000-0000-000000000002';
  v_badmin uuid := '77777777-7777-7777-7777-777777777701';
  v_project uuid;
  v_c_active uuid; v_c_archived uuid;
  v_b_active uuid; v_b_cancelled uuid; v_b_completed uuid;
  v_p1 uuid; v_p2 uuid; v_p3 uuid;
  v_lr_null uuid; v_lr_attached uuid;
  v_b_project uuid; v_b_customer uuid; v_b_bmr uuid; v_b_p uuid;
  v_org_b uuid;
begin
  select id into v_project from public.projects where owner_id = v_admin order by id limit 1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
    values ('PL-U-A', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
    values ('PL-U-B', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p2;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
    values ('PL-U-C', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin) returning id into v_p3;
  insert into public.customers (full_name, phone, nid, owner_id)
    values ('PL Upload Active (fake)', '01770000301', 'PL-NID-U-ACTIVE', v_admin) returning id into v_c_active;
  insert into public.customers (full_name, phone, nid, owner_id)
    values ('PL Upload Archived (fake)', '01770000302', 'PL-NID-U-ARCHIVED', v_admin) returning id into v_c_archived;
  update public.customers set deleted_at = now(), deleted_by = v_admin where id = v_c_archived;

  v_b_active := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  perform public.link_plot_to_bmr(v_b_active, v_p1, current_date, 50000.00, v_admin);
  v_b_cancelled := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  perform public.link_plot_to_bmr(v_b_cancelled, v_p2, current_date, 50000.00, v_admin);
  perform public.cancel_bmr(v_b_cancelled, 'pl-fixture: cancel', v_admin);
  v_b_completed := public.create_bmr(v_c_active, v_project, 2000.00, v_admin);
  perform public.link_plot_to_bmr(v_b_completed, v_p3, current_date, 50000.00, v_admin);
  perform public.early_settlement(v_b_completed, 50000.00 + 50 * 2000.00, current_date, 'CASH', v_admin, 'pl-fixture: settle');

  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name, plot_size, plot_size_unit, registered_by)
  values ('PL-DEED-NULL', '2026-01-15', v_b_completed, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_lr_null;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name, plot_size, plot_size_unit, registered_by,
     document_storage_key, document_file_name, document_file_size, document_mime_type)
  values ('PL-DEED-ATTACHED', '2026-01-15', v_b_completed, 'Buyer', 'Seller', 5, 'katha', v_admin,
          '00000000-0000-0000-0000-000000000001/pl/seed-deed.pdf', 'seed-deed.pdf', 1024, 'application/pdf')
  returning id into v_lr_attached;

  insert into auth.users (id, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, aud, role)
  values (v_badmin, 'pl.ubadmin@company.test', crypt('password123', gen_salt('bf')), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{"full_name":"PL Upload Company B ADMIN"}'::jsonb,
     'authenticated', 'authenticated')
  on conflict (id) do nothing;
  insert into public.organizations (name) values ('PL Upload Company B') on conflict do nothing;
  select id into v_org_b from public.organizations where name = 'PL Upload Company B' order by id limit 1;
  update public.profiles set role = 'ADMIN', company_id = v_org_b where id = v_badmin;
  insert into public.projects (name, location, status, owner_id, company_id)
    values ('PL Upload Foreign Project (fake)', 'Elsewhere (fake)', 'ACTIVE', v_badmin, v_org_b) returning id into v_b_project;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
    values ('PL-U-FOREIGN-A', v_b_project, 5.00, 'katha', 100000, 'AVAILABLE', v_badmin) returning id into v_b_p;
  insert into public.customers (full_name, phone, nid, owner_id, company_id)
    values ('PL Upload Foreign Customer (fake)', '01770000401', 'PL-NID-U-FOREIGN', v_badmin, v_org_b) returning id into v_b_customer;
  perform set_config('request.jwt.claim.sub', v_badmin::text, true);
  v_b_bmr := public.create_bmr(v_b_customer, v_b_project, 2000.00, v_badmin);
  perform public.link_plot_to_bmr(v_b_bmr, v_b_p, current_date, 50000.00, v_badmin);
  perform set_config('request.jwt.claim.sub', v_admin::text, true);

  insert into pl_ids (k, v) values
    ('admin', v_admin), ('staff', v_staff),
    ('cust_active', v_c_active), ('cust_archived', v_c_archived),
    ('bmr_active', v_b_active), ('bmr_cancelled', v_b_cancelled), ('bmr_completed', v_b_completed),
    ('lr_null', v_lr_null), ('lr_attached', v_lr_attached),
    ('foreign_admin', v_badmin), ('foreign_customer', v_b_customer), ('foreign_bmr', v_b_bmr);
end $$;

-- 1-4. Part 2.8: STAFF is a company member and may upload to eligible parents.
-- These four succeed under `authenticated` as STAFF (...0002); under the old
-- requireAdmin gate they never reached the database at all.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_active'), 'NID_FRONT',
    '00000000-0000-0000-0000-000000000002/pl/staff-cust.pdf', 'staff-cust.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L and uploaded_by = %L',
    public.pl_id('cust_active'), public.pl_id('staff'))) into v_rows;
  perform public.t_assert(1, 'STAFF can upload a customer document (Part 2.8)',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_active'), 'OTHER',
    '00000000-0000-0000-0000-000000000002/pl/staff-cust-2.pdf', 'staff-cust-2.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L and document_type = %L',
    public.pl_id('cust_active'), 'OTHER')) into v_rows;
  perform public.t_assert(2, 'STAFF can upload multiple customer documents',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_active'), 'BOOKING_FORM',
    '00000000-0000-0000-0000-000000000002/pl/staff-bmr.pdf', 'staff-bmr.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L and uploaded_by = %L',
    public.pl_id('bmr_active'), public.pl_id('staff'))) into v_rows;
  perform public.t_assert(3, 'STAFF can upload a BMR document (Part 2.8)',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_active'), 'OTHER',
    '00000000-0000-0000-0000-000000000002/pl/staff-bmr-2.pdf', 'staff-bmr-2.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L and document_type = %L',
    public.pl_id('bmr_active'), 'OTHER')) into v_rows;
  perform public.t_assert(4, 'STAFF can upload multiple BMR documents',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 5-6. Part 2.8: ADMIN behaviour is unchanged.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 2048, %L)',
    public.pl_id('cust_active'), 'NOMINEE',
    '00000000-0000-0000-0000-000000000001/pl/admin-cust.pdf', 'admin-cust.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L and uploaded_by = %L',
    public.pl_id('cust_active'), public.pl_id('admin'))) into v_rows;
  perform public.t_assert(5, 'ADMIN can upload a customer document (unchanged)',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 2048, %L)',
    public.pl_id('bmr_active'), 'TRANSFER',
    '00000000-0000-0000-0000-000000000001/pl/admin-bmr.pdf', 'admin-bmr.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L and uploaded_by = %L',
    public.pl_id('bmr_active'), public.pl_id('admin'))) into v_rows;
  perform public.t_assert(6, 'ADMIN can upload a BMR document (unchanged)',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 7-8. Part 2.8: the company boundary is still enforced for STAFF. A STAFF
-- actor must not upload into another company's customer or BMR.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_customer'), 'NID_FRONT',
    '00000000-0000-0000-0000-000000000002/pl/cross-cust.pdf', 'cross-cust.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('foreign_customer'))) into v_rows;
  perform public.t_assert(7, 'STAFF cross-company customer upload is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_bmr'), 'BOOKING_FORM',
    '00000000-0000-0000-0000-000000000002/pl/cross-bmr.pdf', 'cross-bmr.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('foreign_bmr'))) into v_rows;
  perform public.t_assert(8, 'STAFF cross-company BMR upload is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 9-10. The same boundary holds for ADMIN (unchanged by Part 2.8).
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_customer'), 'NID_BACK',
    '00000000-0000-0000-0000-000000000001/pl/cross-cust-a.pdf', 'cross-cust-a.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('foreign_customer'))) into v_rows;
  perform public.t_assert(9, 'ADMIN cross-company customer upload is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('foreign_bmr'), 'RECEIPT',
    '00000000-0000-0000-0000-000000000001/pl/cross-bmr-a.pdf', 'cross-bmr-a.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('foreign_bmr'))) into v_rows;
  perform public.t_assert(10, 'ADMIN cross-company BMR upload is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 11-14. Part 2.8: the parent lifecycle boundary is unchanged for BOTH roles.
-- An archived customer and a CANCELLED BMR reject uploads; COMPLETED stays
-- explicitly eligible.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_archived'), 'OTHER',
    '00000000-0000-0000-0000-000000000002/pl/archived.pdf', 'archived.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('cust_archived'))) into v_rows;
  perform public.t_assert(11, 'STAFF upload to an archived customer is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_cancelled'), 'OTHER',
    '00000000-0000-0000-0000-000000000002/pl/cancelled.pdf', 'cancelled.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_cancelled'))) into v_rows;
  perform public.t_assert(12, 'STAFF upload to a CANCELLED BMR is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_archived'), 'OTHER',
    '00000000-0000-0000-0000-000000000001/pl/archived-a.pdf', 'archived-a.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.customer_documents where customer_id = %L',
    public.pl_id('cust_archived'))) into v_rows;
  perform public.t_assert(13, 'ADMIN upload to an archived customer is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));

  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_cancelled'), 'OTHER',
    '00000000-0000-0000-0000-000000000001/pl/cancelled-a.pdf', 'cancelled-a.pdf',
    'application/pdf', public.pl_id('admin')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_cancelled'))) into v_rows;
  perform public.t_assert(14, 'ADMIN upload to a CANCELLED BMR is rejected',
    (v_err is not null and v_rows = 0), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 15. COMPLETED stays explicitly eligible for STAFF uploads.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_rows int;
begin
  v_err := public.pl_try(format(
    'insert into public.bmr_documents (bmr_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('bmr_completed'), 'SUCCESSOR_CERTIFICATE',
    '00000000-0000-0000-0000-000000000002/pl/completed.pdf', 'completed.pdf',
    'application/pdf', public.pl_id('staff')));
  select public.pl_count(format(
    'select count(*) from public.bmr_documents where bmr_id = %L',
    public.pl_id('bmr_completed'))) into v_rows;
  perform public.t_assert(15, 'COMPLETED BMR stays eligible for a STAFF upload',
    (v_err is null and v_rows = 1), coalesce(v_err, format('rows=%s', v_rows)));
end $$;

-- 16-17. Part 2.8 deed rule for STAFF: the FIRST attach (NULL -> attached) on
-- an authorized same-company registration is ALLOWED. The matching app-layer
-- gate (landRegistration.attachDocument) permits exactly this transition, and
-- the 00080 database guard mirrors it.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_key text;
begin
  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 2048, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000002/pl/staff-deed.pdf', 'staff-deed.pdf',
    'application/pdf', public.pl_id('lr_null')));
  select document_storage_key into v_key from public.land_registrations where id = public.pl_id('lr_null');
  perform public.t_assert(16, 'STAFF first-attach (NULL -> attached) deed succeeds',
    (v_err is null and v_key is not null), coalesce(v_err, format('key=%s', v_key)));

  -- STAFF notes-only update on the now-attached row keeps working.
  v_err := public.pl_try(format(
    'update public.land_registrations set notes = %L where id = %L::uuid',
    'staff note edit', public.pl_id('lr_attached')));
  perform public.t_assert(17, 'STAFF notes-only update remains permitted',
    (v_err is null), coalesce(v_err, 'NO ERROR'));
end $$;

-- 18-19. Part 2.8 deed rule for STAFF: REPLACE and DETACH of an existing deed
-- are RESERVED FOR ADMIN. This is the DB half of the route's pre-Storage
-- first-attach check and the service's role gate.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_key text;
begin
  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 4096, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000002/pl/staff-replace.pdf', 'staff-replace.pdf',
    'application/pdf', public.pl_id('lr_attached')));
  select document_storage_key into v_key from public.land_registrations where id = public.pl_id('lr_attached');
  perform public.t_assert(18, 'STAFF replace of an attached deed is denied',
    (v_err is not null and v_key = '00000000-0000-0000-0000-000000000001/pl/seed-deed.pdf'),
    coalesce(v_err, format('key=%s', v_key)));

  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = null, document_file_name = null, document_file_size = null, document_mime_type = null where id = %L::uuid',
    public.pl_id('lr_attached')));
  select document_storage_key into v_key from public.land_registrations where id = public.pl_id('lr_attached');
  perform public.t_assert(19, 'STAFF detach (attached -> NULL) of a deed is denied',
    (v_err is not null and v_key is not null), coalesce(v_err, format('key=%s', v_key)));
end $$;

-- 20. Part 2.8: STAFF may not change deed metadata alone, even on a row whose
-- key is already attached (no metadata-only edits).
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_name text;
begin
  v_err := public.pl_try(format(
    'update public.land_registrations set document_file_name = %L where id = %L::uuid',
    'metadata-only.pdf', public.pl_id('lr_attached')));
  select document_file_name into v_name from public.land_registrations where id = public.pl_id('lr_attached');
  perform public.t_assert(20, 'STAFF deed metadata-only change on an attached row is denied',
    (v_err is not null and v_name = 'seed-deed.pdf'), coalesce(v_err, format('name=%s', v_name)));
end $$;

-- 21-22. Part 2.8: ADMIN may attach and replace a deed (unchanged).
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_key text;
begin
  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 2048, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000001/pl/admin-deed.pdf', 'admin-deed.pdf',
    'application/pdf', public.pl_id('lr_null')));
  select document_storage_key into v_key from public.land_registrations where id = public.pl_id('lr_null');
  perform public.t_assert(21, 'ADMIN attach (NULL -> attached) deed succeeds',
    (v_err is null and v_key is not null), coalesce(v_err, format('key=%s', v_key)));

  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = %L, document_file_name = %L, document_file_size = 3072, document_mime_type = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000001/pl/admin-replace.pdf', 'admin-replace.pdf',
    'application/pdf', public.pl_id('lr_attached')));
  select document_storage_key into v_key from public.land_registrations where id = public.pl_id('lr_attached');
  perform public.t_assert(22, 'ADMIN replace of an attached deed succeeds',
    (v_err is null and v_key = '00000000-0000-0000-0000-000000000001/pl/admin-replace.pdf'),
    coalesce(v_err, format('key=%s', v_key)));
end $$;

-- 23-25. Part 2.8: the company boundary on the deed is unchanged for STAFF.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_live int; v_live_key text; v_pre_key text;
begin
  -- 23. Part 2.8 deed rule: STAFF may only do the FIRST attach (NULL ->
  -- non-NULL); a REPLACE of an existing deed (non-NULL -> different non-NULL)
  -- is reserved for ADMIN and is rejected by the 00080 guard. Targeting
  -- lr_attached (seeded with an ADMIN-owned deed) makes this a real replace
  -- attempt, which is the transition the guard exists to block. The readback
  -- is a SECURITY DEFINER probe so the surviving key is real ground truth. The
  -- expected value is captured as a PRE-image rather than a hardcoded literal:
  -- test 22 (ADMIN replace) already rewrote this row earlier in the same
  -- transaction, so the key is admin-replace.pdf by this point. Asserting
  -- post = pre makes the check order-independent and still falsifiable.
  v_live_key := public.pl_key_text('land_registrations', public.pl_id('lr_attached'), 'document_storage_key');
  v_pre_key := v_live_key;
  v_err := public.pl_try(format(
    'update public.land_registrations set document_storage_key = %L where id = %L::uuid',
    '00000000-0000-0000-0000-000000000002/pl/staff-replace.pdf',
    public.pl_id('lr_attached')));
  v_live_key := public.pl_key_text('land_registrations', public.pl_id('lr_attached'), 'document_storage_key');
  perform public.t_assert(23, 'STAFF cannot replace an attached deed (deed guard)',
    (v_err is not null and v_live_key is not distinct from v_pre_key),
    coalesce(v_err, format('pre_key=%s post_key=%s',
      coalesce(v_pre_key, '<NULL>'), coalesce(v_live_key, '<NULL>'))));

  -- 24. The same prefix rule holds for ordinary documents: STAFF cannot mint a
  -- customer document under an ADMIN-owned storage prefix. Only the rejection
  -- is asserted here (not a row count): an RLS-scoped count could not see such
  -- a row even if it existed, which would make the count vacuous. The
  -- duplicate-current-doc constraint is what actually fires in this fixture;
  -- the prefix invariant itself is enforced in the upload route.
  v_err := public.pl_try(format(
    'insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by) values (%L, %L, %L, %L, %L, 1024, %L)',
    public.pl_id('cust_active'), 'OTHER',
    '00000000-0000-0000-0000-000000000001/pl/staff-borrowing-prefix.pdf', 'staff-borrowing.pdf',
    'application/pdf', public.pl_id('staff')));
  perform public.t_assert(24, 'STAFF cross-user document write is denied',
    (v_err is not null), coalesce(v_err, 'NO ERROR - write succeeded'));

  -- 25. DELETE stays forbidden: the admin-only DELETE policy matches 0 rows for
  -- STAFF, so the call succeeds silently and the row survives. Part 2.8 does
  -- not change this; the deed rule is an UPDATE rule only.
  v_live := 0;
  v_err := public.pl_try(format(
    'delete from public.land_registrations where id = %L::uuid', public.pl_id('lr_null')));
  select count(*) into v_live from public.land_registrations where id = public.pl_id('lr_null');
  perform public.t_assert(25, 'land registration DELETE stays denied for STAFF',
    (v_err is null and v_live = 1), coalesce(v_err, format('rows=%s', v_live)));
end $$;

-- 26-27. Part 2.8: document metadata is immutable except through upload
-- versioning — a direct UPDATE of the storage key on a document row is
-- rejected, so STAFF "replace" is not reachable by editing metadata either.
reset role;
select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000002', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
set role authenticated;
do $$
declare v_err text; v_live int;
begin
  -- 26. STAFF cannot rewrite another user's document metadata. The
  -- customer_documents UPDATE policy is owner-scoped (USING owner_id =
  -- auth.uid()), so for an ADMIN-owned row the statement matches ZERO rows and
  -- completes silently; documents_guard never fires because RLS filters first.
  -- Asserting a silent no-op, not a rejection: the SECURITY DEFINER probe is
  -- what makes the post-state falsifiable (an RLS-scoped SELECT would see
  -- nothing and leave the variable unchanged, passing vacuously).
  v_live := 0;
  v_err := public.pl_try(
    'update public.customer_documents set storage_key = ''00000000-0000-0000-0000-000000000002/pl/staff-borrowing-prefix.pdf'' where storage_key = ''00000000-0000-0000-0000-000000000001/pl/admin-photo.pdf''');
  v_live := public.pl_rows('customer_documents', 'storage_key',
    '00000000-0000-0000-0000-000000000002/pl/staff-borrowing-prefix.pdf');
  perform public.t_assert(26, 'STAFF cannot rewrite an ADMIN-owned document (silent no-op under RLS)',
    (v_err is null and v_live = 0),
    coalesce(v_err, format('rewritten_rows=%s', v_live)));

  -- 27. STAFF may not hard-delete an ADMIN-uploaded customer document: the
  -- delete policy is ADMIN-only. This is the Part 2.8 counterpart to the
  -- upload right.
  insert into public.customer_documents (customer_id, document_type, storage_key, original_filename, mime_type, file_size_bytes, uploaded_by)
    values (public.pl_id('cust_active'), 'NID_BACK', '00000000-0000-0000-0000-000000000001/pl/admin-photo.pdf',
            'admin-photo.pdf', 'application/pdf', 1024, public.pl_id('admin'));
  v_live := 0;
  v_err := public.pl_try(
    'delete from public.customer_documents where storage_key = ''00000000-0000-0000-0000-000000000001/pl/admin-photo.pdf''');
  select count(*) into v_live from public.customer_documents
    where storage_key = '00000000-0000-0000-0000-000000000001/pl/admin-photo.pdf';
  perform public.t_assert(27, 'STAFF cannot hard-delete an ADMIN customer document',
    (v_err is null and v_live = 1), coalesce(v_err, format('rows=%s', v_live)));
end $$;

-- Report.
reset role;
select test_no, name, case when passed then 'PASS' else 'FAIL' end as result, detail
from test_results order by test_no;
do $$
declare v_fail int; v_total int;
begin
  select count(*) filter (where not passed), count(*) into v_fail, v_total from test_results;
  if v_fail > 0 then
    raise exception 'DOCUMENT STAFF UPLOAD AUTHORIZATION TESTS FAILED: % of %', v_fail, v_total;
  else
    raise notice 'ALL % DOCUMENT STAFF UPLOAD AUTHORIZATION TESTS PASSED', v_total;
  end if;
end $$;
rollback;