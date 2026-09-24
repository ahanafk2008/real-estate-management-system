-- =============================================================================
-- demo_cleanup.sql — removes ONLY the DEMO dataset created by demo_seed.sql.
-- Never touches the base development seed ('Fake Alpha', BMRs 100/101) or any
-- production data. Audit-log rows are append-only and are intentionally left
-- in place (the architecture has no audit delete path).
--
-- Identification: DEMO projects are named 'DEMO %'; DEMO customers have
-- NID 'DEMO-%'. All deletions cascade from those two markers by FK, so
-- nothing outside the DEMO universe can be affected.
--
-- Safety: development-only. The script refuses to run unless the database GUC
-- app.environment is 'development' (same gate as seed.sql / demo_seed.sql);
-- see the DO block inside the transaction below.
--
-- NOTE: the schema forbids direct DELETE on bmr_accounts (no-delete triggers)
-- and several caches are trigger-guarded. A dev-only cleanup therefore runs
-- with session_replication_role = replica (triggers disabled) for the duration
-- of the deletes, in strict FK-dependency order. Requires the postgres
-- superuser that local development uses. Run with:
--   Get-Content supabase/seed/demo_cleanup.sql -Raw | docker exec -i `
--     supabase_db_real-estate-management-system psql -U postgres -d postgres
-- =============================================================================

begin;

-- Safety gate (same contract as seed.sql / demo_seed.sql): refuse to run
-- unless the database GUC app.environment is 'development'. Deliberately kept
-- INSIDE the transaction so the refusal aborts every following statement even
-- when psql is invoked without ON_ERROR_STOP — no delete can execute after
-- the gate fires.
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'demo cleanup blocked: app.environment is not ''development'' (current=%)', current_setting('app.environment', true);
  end if;
end $$;

-- Dev-only trigger bypass (restored at the end).
set session_replication_role = replica;

create temp table demo_bmrs as
  select b.id from public.bmr_accounts b
   where b.project_id in (select id from public.projects where name like 'DEMO %');

create temp table demo_customers as
  select id from public.customers where nid like 'DEMO-%';

create temp table demo_projects as
  select id from public.projects where name like 'DEMO %';

create temp table demo_properties as
  select id from public.properties where project_id in (select id from demo_projects);

-- 1. DEMO storage objects — remove exactly the objects referenced by the
--    current DEMO metadata rows (canonical owner-scoped keys). Runs FIRST
--    because those metadata rows are deleted below and are required to
--    resolve the exact (bucket_id, name) pairs; the join guarantees that
--    unrelated real/non-DEMO documents are never touched.
delete from storage.objects o
 where (o.bucket_id = 'customer-documents'
        and exists (select 1 from public.customer_documents d
                     where d.storage_key = o.name
                       and d.storage_key like '%/DEMO-%'))
    or (o.bucket_id = 'bmr-documents'
        and exists (select 1 from public.bmr_documents d
                     where d.storage_key = o.name
                       and d.storage_key like '%/DEMO-%'))
    or (o.bucket_id = 'land-registration-documents'
        and exists (select 1 from public.land_registrations l
                     where l.document_storage_key = o.name
                       and l.document_storage_key like '%/DEMO-%'));

-- 2. refunds (children first)
delete from public.refund_allocations ra
 where ra.refund_id in (select r.id from public.refunds r where r.bmr_id in (select id from demo_bmrs));
delete from public.refunds where bmr_id in (select id from demo_bmrs);

-- 3. payments + allocations
delete from public.payment_allocations where bmr_id in (select id from demo_bmrs);
delete from public.payments where bmr_id in (select id from demo_bmrs);

-- 4. installments / charges
delete from public.installments        where bmr_id in (select id from demo_bmrs);
delete from public.development_charges where bmr_id in (select id from demo_bmrs);
delete from public.registration_charges where bmr_id in (select id from demo_bmrs);

-- 5. BMR documents / ownership / plot links / land registrations
delete from public.bmr_documents        where bmr_id in (select id from demo_bmrs);
delete from public.ownership_history    where bmr_id in (select id from demo_bmrs);
delete from public.bmr_properties       where bmr_id in (select id from demo_bmrs);
delete from public.land_registrations   where bmr_id in (select id from demo_bmrs);

-- 6. BMRs themselves
delete from public.bmr_accounts where id in (select id from demo_bmrs);

-- 7. customer-scoped rows
delete from public.customer_documents      where customer_id in (select id from demo_customers);
delete from public.customer_phone_numbers  where customer_id in (select id from demo_customers);
delete from public.nominees                where customer_id in (select id from demo_customers);
delete from public.customers               where id in (select id from demo_customers);

-- 8. trash-registry rows that point at DEMO entities (including already-purged
--    payloads and the DEMO customer/property soft-deletes)
delete from public.deleted_records
 where (entity_type = 'customers'  and entity_id in (select id from demo_customers))
    or (entity_type = 'properties' and entity_id in (select id from demo_properties));

-- 9. properties + projects
delete from public.properties where id in (select id from demo_properties);
delete from public.projects   where id in (select id from demo_projects);

set session_replication_role = DEFAULT;

commit;
