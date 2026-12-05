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
-- Setup: a FULLY PAID two-plot BMR owned by the dev admin, so the legal-facts
-- tests below satisfy the 00055 full-payment guard.
-- ---------------------------------------------------------------------------
create temp table lr_state (
  k     text primary key,
  bmr   uuid,
  bp1   uuid,
  bp2   uuid,
  prop1 uuid,
  prop2 uuid
);

do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_project uuid;
  v_customer uuid;
  v_bmr uuid;
  v_p1 uuid;
  v_p2 uuid;
  v_bp1 uuid;
  v_bp2 uuid;
begin
  select id into v_project from public.projects where owner_id = v_admin order by id limit 1;
  select id into v_customer from public.customers where owner_id = v_admin order by id limit 1;

  -- Two fresh plots. Property size is deliberately 5.00 katha while the deed
  -- records 4.80 katha: deed size is independent of inventory property size.
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('LR-TEST-A', v_project, 5.00, 'katha', 100000, 'AVAILABLE', v_admin)
  returning id into v_p1;
  insert into public.properties (plot_number, project_id, size, size_unit, price, status, owner_id)
  values ('LR-TEST-B', v_project, 3.00, 'katha', 60000, 'AVAILABLE', v_admin)
  returning id into v_p2;

  v_bmr := public.create_bmr(v_customer, v_project, 2000.00, v_admin);
  v_bp1 := public.link_plot_to_bmr(v_bmr, v_p1, current_date, 50000.00, v_admin);
  v_bp2 := public.link_plot_to_bmr(v_bmr, v_p2, current_date, 50000.00, v_admin);

  -- Zero the authoritative ledger: booking money (2 x 50,000) + installments
  -- (50 x 2,000). early_settlement validates the amount itself.
  perform public.early_settlement(
    v_bmr, 50000.00 + 50000.00 + 50 * 2000.00, current_date, 'CASH', v_admin,
    'lr-test: full settlement'
  );

  insert into lr_state (k, bmr, bp1, bp2, prop1, prop2)
  values ('paid', v_bmr, v_bp1, v_bp2, v_p1, v_p2);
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
  exception
    -- 00055: the BEFORE INSERT payment-guard trigger fires before the FK
    -- check, so the rejection surfaces as a custom exception; any error is a
    -- rejection for this test's purposes.
    when others then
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
  select bmr into v_bmr from lr_state where k = 'paid';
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
-- 9. PAYMENT BLOCKING: an unpaid BMR cannot be registered (BMR 101 has no
--    payments; ledger remaining > 0).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_remaining numeric;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = '101';
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-009', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin);
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(9, 'Unpaid BMR rejected (ledger remaining > 0)', v_blocked,
    format('blocked=%s remaining=%s', v_blocked, v_remaining));
end $$;

-- ---------------------------------------------------------------------------
-- 10. PAYMENT BLOCKING: a partially paid BMR cannot be registered (BMR 100).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_remaining numeric;
  v_blocked boolean := false;
begin
  select id into v_bmr from public.bmr_accounts where bmr_number = '100';
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-010', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin);
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(10, 'Partially paid BMR rejected', v_blocked,
    format('blocked=%s remaining=%s', v_blocked, v_remaining));
end $$;

-- ---------------------------------------------------------------------------
-- 11. FULLY PAID BMR: direct INSERT succeeds once the ledger remaining is 0.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_remaining numeric;
  v_rows int;
begin
  select bmr into v_bmr from lr_state where k = 'paid';
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-011', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin);
  select count(*) into v_rows from public.land_registrations where deed_number = 'LR-DEED-011';
  perform t_assert(11, 'Fully paid BMR accepted (remaining = 0)',
    (v_rows = 1 and v_remaining = 0), format('rows=%s remaining=%s', v_rows, v_remaining));
end $$;

-- ---------------------------------------------------------------------------
-- 12. CANCELLED BMR rejected even with a zero balance.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_project uuid;
  v_customer uuid;
  v_bmr uuid;
  v_remaining numeric;
  v_status text;
  v_blocked boolean := false;
begin
  select id into v_project from public.projects where owner_id = v_admin order by id limit 1;
  select id into v_customer from public.customers where owner_id = v_admin order by id limit 1;
  v_bmr := public.create_bmr(v_customer, v_project, 2000.00, v_admin);
  perform public.cancel_bmr(v_bmr, 'lr-test: cancelled before registration', v_admin);
  select status into v_status from public.bmr_accounts where id = v_bmr;
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = v_bmr;
  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-012', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin);
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(12, 'Cancelled BMR rejected', v_blocked,
    format('blocked=%s status=%s remaining=%s', v_blocked, v_status, v_remaining));
end $$;

-- ---------------------------------------------------------------------------
-- 13. COMBINED REGISTRATION: one deed for a two-plot BMR via the 00055 RPC,
--     with per-plot Mouza / Khatian / Dag. Deed size (4.80) differs from the
--     inventory property size (5.00) — no equality validation exists.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_bp1 uuid;
  v_bp2 uuid;
  v_prop1 uuid;
  v_id uuid;
  v_count int;
  v_ok boolean;
  v_deed_size numeric;
  v_prop_size numeric;
begin
  select bmr, bp1, bp2, prop1 into v_bmr, v_bp1, v_bp2, v_prop1 from lr_state where k = 'paid';
  v_id := public.create_land_registration(
    'LR-DEED-COMBO', '2026-02-01', v_bmr, 'Combo Buyer', 'Combo Seller',
    4.80, 'katha', 'combined deed',
    jsonb_build_array(
      jsonb_build_object('bmr_property_id', v_bp1, 'mouza', 'Mouza A', 'khatian', 'Khatian A', 'dag_number', 'Dag A'),
      jsonb_build_object('bmr_property_id', v_bp2, 'mouza', 'Mouza B', 'khatian', 'Khatian B', 'dag_number', 'Dag B')
    ),
    v_admin
  );
  select count(*) into v_count from public.land_registration_plots where land_registration_id = v_id;
  select plot_size into v_deed_size from public.land_registrations where id = v_id;
  select size into v_prop_size from public.properties where id = v_prop1;
  select (count(*) = 2
      and bool_or(bmr_property_id = v_bp1 and mouza = 'Mouza A' and khatian = 'Khatian A' and dag_number = 'Dag A')
      and bool_or(bmr_property_id = v_bp2 and mouza = 'Mouza B' and khatian = 'Khatian B' and dag_number = 'Dag B')
      and (select count(*) from audit_logs where entity_type = 'land_registrations' and entity_id = v_id) = 1)
    into v_ok
    from public.land_registration_plots where land_registration_id = v_id;
  perform t_assert(13, 'Combined registration stores per-plot identifiers + audit',
    (v_ok and v_deed_size = 4.80 and v_prop_size = 5.00 and v_deed_size <> v_prop_size),
    format('id=%s plots=%s deed_size=%s prop_size=%s', v_id, v_count, v_deed_size, v_prop_size));
end $$;

-- ---------------------------------------------------------------------------
-- 14. A plot from ANOTHER BMR is rejected by the creation RPC (and the whole
--     RPC transaction rolls back — no registration row survives).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_foreign_bp uuid;
  v_blocked boolean := false;
begin
  select bmr into v_bmr from lr_state where k = 'paid';
  select bp.id into v_foreign_bp
    from public.bmr_properties bp
    join public.bmr_accounts b on b.id = bp.bmr_id
   where b.bmr_number = '100'
   limit 1;
  begin
    perform public.create_land_registration(
      'LR-DEED-014', '2026-02-01', v_bmr, 'Buyer', 'Seller', 4.80, 'katha', null,
      jsonb_build_array(
        jsonb_build_object('bmr_property_id', v_foreign_bp, 'mouza', 'M', 'khatian', 'K', 'dag_number', 'D')
      ),
      v_admin
    );
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(14, 'Foreign-BMR plot rejected and RPC rolled back', v_blocked,
    format('blocked=%s foreign_bp=%s', v_blocked, v_foreign_bp));
end $$;

-- ---------------------------------------------------------------------------
-- 15. Direct child-row INSERT with a foreign-BMR plot is rejected by the
--     land_registration_plots guard.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_lr uuid;
  v_foreign_bp uuid;
  v_blocked boolean := false;
begin
  select bmr into v_bmr from lr_state where k = 'paid';
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-015', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_lr;
  select bp.id into v_foreign_bp
    from public.bmr_properties bp
    join public.bmr_accounts b on b.id = bp.bmr_id
   where b.bmr_number = '101'
   limit 1;
  begin
    insert into public.land_registration_plots
      (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
    values (v_lr, v_foreign_bp, 'Mouza X', 'Khatian X', 'Dag X');
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(15, 'Child plot must belong to the registration''s BMR', v_blocked,
    format('blocked=%s foreign_bp=%s', v_blocked, v_foreign_bp));
end $$;

-- ---------------------------------------------------------------------------
-- 16. One identifier row per plot per registration (unique).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_bp1 uuid;
  v_lr uuid;
  v_blocked boolean := false;
begin
  select bmr, bp1 into v_bmr, v_bp1 from lr_state where k = 'paid';
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-016', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_lr;
  insert into public.land_registration_plots
    (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
  values (v_lr, v_bp1, 'Mouza A', 'Khatian A', 'Dag A');
  begin
    insert into public.land_registration_plots
      (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
    values (v_lr, v_bp1, 'Mouza Dup', 'Khatian Dup', 'Dag Dup');
  exception when unique_violation then
    v_blocked := true;
  end;
  perform t_assert(16, 'Duplicate plot row per registration rejected', v_blocked,
    format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 17. Land identifiers are immutable after creation (legal facts).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_bp1 uuid;
  v_lr uuid;
  v_plot uuid;
  v_blocked boolean := false;
begin
  select bmr, bp1 into v_bmr, v_bp1 from lr_state where k = 'paid';
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-017', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_lr;
  insert into public.land_registration_plots
    (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
  values (v_lr, v_bp1, 'Mouza A', 'Khatian A', 'Dag A')
  returning id into v_plot;
  begin
    update public.land_registration_plots set mouza = 'Hacked' where id = v_plot;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(17, 'Land identifiers immutable', v_blocked, format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 18. Identifier rows can never be physically deleted (legal record).
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_bp1 uuid;
  v_lr uuid;
  v_plot uuid;
  v_blocked boolean := false;
begin
  select bmr, bp1 into v_bmr, v_bp1 from lr_state where k = 'paid';
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, registered_by)
  values ('LR-DEED-018', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin)
  returning id into v_lr;
  insert into public.land_registration_plots
    (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
  values (v_lr, v_bp1, 'Mouza A', 'Khatian A', 'Dag A')
  returning id into v_plot;
  begin
    delete from public.land_registration_plots where id = v_plot;
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(18, 'DELETE forbidden on land_registration_plots', v_blocked,
    format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 19. The creation RPC requires at least one plot entry.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_blocked boolean := false;
begin
  select bmr into v_bmr from lr_state where k = 'paid';
  begin
    perform public.create_land_registration(
      'LR-DEED-019', '2026-02-01', v_bmr, 'Buyer', 'Seller', 4.80, 'katha', null,
      '[]'::jsonb, v_admin
    );
  exception when others then
    v_blocked := true;
  end;
  perform t_assert(19, 'RPC requires a non-empty plot list', v_blocked,
    format('blocked=%s', v_blocked));
end $$;

-- ---------------------------------------------------------------------------
-- 20. REGRESSION (00055): the full-payment prerequisite includes outstanding
--     company/development charges. The shared BMR's property price (booking
--     money + installments) is fully paid — v_bmr_ledger.remaining is 0 — but
--     once an applicable development charge is left outstanding, the
--     authoritative ledger reports remaining > 0 and land registration
--     creation is rejected by the payment guard.
-- ---------------------------------------------------------------------------
do $$
declare
  v_admin uuid := '00000000-0000-0000-0000-000000000001';
  v_bmr uuid;
  v_remaining_before numeric;
  v_remaining_after numeric;
  v_blocked boolean := false;
begin
  select bmr into v_bmr from lr_state where k = 'paid';

  -- Price fully paid: the authoritative ledger is settled at exactly zero.
  select remaining into v_remaining_before from public.v_bmr_ledger where bmr_id = v_bmr;

  -- An applicable company/development charge is added and left UNPAID
  -- (same direct-insert synthetic-data convention as seed.sql).
  insert into public.development_charges (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values (v_bmr, null, 'LR guard-test road development (fake)', 12000.00, 0, 'ACTIVE');

  -- The outstanding charge flows into the authoritative ledger balance.
  select remaining into v_remaining_after from public.v_bmr_ledger where bmr_id = v_bmr;

  begin
    insert into public.land_registrations
      (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
       plot_size, plot_size_unit, registered_by)
    values ('LR-DEED-020', '2026-01-15', v_bmr, 'Buyer', 'Seller', 5, 'katha', v_admin);
    v_blocked := false;
  exception when others then
    v_blocked := true;
  end;

  perform t_assert(20, 'Outstanding development charge blocks registration (price fully paid)',
    (v_remaining_before = 0 and v_remaining_after = 12000.00 and v_blocked),
    format('remaining_before=%s remaining_after=%s blocked=%s',
           v_remaining_before, v_remaining_after, v_blocked));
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