-- land_registration_test.sql — land registration module database tests.
--
-- Exercises the 00017 table directly (same shape the repository uses): valid
-- creation bound to a real BMR, uniqueness of deed numbers, plot size
-- validation, FK integrity, immutability of legal facts, document metadata
-- updates, and the DELETE guard. Runs in a single transaction that ROLLS BACK.
--
-- Run AFTER seed.sql:
--   psql -v ON_ERROR_STOP=1 -f land_registration_test.sql

\set ON_ERROR_STOP on
\pset pager off

\c postgres

begin;

select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

create temp table test_results (
  id      serial primary key,
  test_no int,
  name    text,
  passed  boolean,
  detail  text
);

create or replace function public.t_assert(p_test_no int, p_name text, p_condition boolean, p_detail text default '')
returns void language plpgsql as $$
begin
  insert into test_results (test_no, name, passed, detail)
  values (p_test_no, p_name, coalesce(p_condition, false), coalesce(p_detail, ''));
end $$;

-- ---------------------------------------------------------------------------
-- 1. Valid registration: stored against a real BMR with all legal fields.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_id uuid;
  v_row public.land_registrations%rowtype;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by)
  values ('LR-DEED-001', '2026-01-15', v_bmr, 'Asif Rahman (fake)', 'Dev Seller', 5.50, 'katha', 'test deed', v_admin)
  returning id into v_id;
  select * into v_row from public.land_registrations where id = v_id;
  perform t_assert(1, 'Valid registration stored with all legal fields',
    (v_row.deed_number = 'LR-DEED-001' and v_row.registration_date = '2026-01-15'
     and v_row.bmr_id = v_bmr and v_row.purchaser_name = 'Asif Rahman (fake)'
     and v_row.seller_name = 'Dev Seller' and v_row.plot_size = 5.50
     and v_row.plot_size_unit = 'katha' and v_row.registered_by = v_admin
     and v_row.created_at is not null and v_row.updated_at is not null),
    format('id=%s bmr=%s', v_id, v_bmr));
end $$;

-- ---------------------------------------------------------------------------
-- 2. Duplicate deed numbers are rejected (one deed = one registration).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-002', '2026-01-15', v_bmr, 'Buyer A', 'Seller A', 5, 'katha', v_admin);
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-002', '2026-02-01', v_bmr, 'Buyer B', 'Seller B', 5, 'katha', v_admin);
    v_blocked := false;
  exception when unique_violation then
    v_blocked := true;
  end;
  perform t_assert(2, 'Duplicate deed number rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 3. Non-positive plot size rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-003', '2026-01-15', v_bmr, 'Buyer', 'Seller', 0, 'katha', v_admin);
    v_blocked := false;
  exception when check_violation then
    v_blocked := true;
  end;
  perform t_assert(3, 'Non-positive plot size rejected', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Registration referencing a nonexistent BMR rejected.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_blocked boolean := false;
begin
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-004', '2026-01-15', '11111111-1111-1111-1111-111111111111',
            'Buyer', 'Seller', 5, 'katha', v_admin);
    v_blocked := false;
  exception when foreign_key_violation then
    v_blocked := true;
  end;
  perform t_assert(4, 'Nonexistent BMR rejected (FK)', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 5. Legal facts are immutable once written.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_id uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-005', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_id;
  begin
    update public.land_registrations set seller_name = 'Hacked Seller' where id = v_id;
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(5, 'Legal facts (parties) immutable', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 6. Document metadata and notes are editable (deed attach/refresh).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_id uuid;
  v_ok boolean := false;
  v_updated_at timestamptz;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-006', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_id;
  update public.land_registrations
     set document_storage_key = 'lr/doc.pdf', document_file_name = 'deed.pdf',
         document_file_size = 1024, document_mime_type = 'application/pdf',
         notes = 'updated'
   where id = v_id
  returning updated_at into v_updated_at;
  v_ok := (v_updated_at is not null
           and (select document_file_name from public.land_registrations where id = v_id) = 'deed.pdf'
           and (select notes from public.land_registrations where id = v_id) = 'updated');
  perform t_assert(6, 'Document metadata and notes editable', v_ok, format('ok=%s', v_ok));
end $$;

-- ---------------------------------------------------------------------------
-- 7. Physical DELETE is forbidden (legal history).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_id uuid;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = 100;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-007', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_id;
  begin
    delete from public.land_registrations where id = v_id;
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(7, 'DELETE forbidden', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 8. Private storage bucket for deed documents is configured.
-- ---------------------------------------------------------------------------
do $$
declare v_rows int; v_limit bigint;
begin
  select count(*) into v_rows from storage.buckets where id = 'land-registration-documents' and not public;
  select file_size_limit into v_limit from storage.buckets where id = 'land-registration-documents';
  perform t_assert(8, 'land-registration-documents bucket private with 5 MB limit',
    (v_rows = 1 and v_limit = 5242880),
    format('buckets=%s limit=%s', v_rows, v_limit));
end $$;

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
    raise exception 'LAND REGISTRATION TESTS FAILED: % of %', v_fail, v_total;
  end if;
  raise notice 'ALL % LAND REGISTRATION TESTS PASSED', v_total;
end $$;

rollback;