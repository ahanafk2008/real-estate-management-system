\pset pager off
\pset footer off

-- Derived normal-path batch for the disposable DB only.
-- It copies the eligible (VALIDATED/IMPORTED) records from the actual G2 batch
-- and adds one clearly marked synthetic PROJECT record because the source
-- project name is unresolved. The actual G2 batch payload is not modified.
begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

insert into public.import_batches
  (batch_id, source_filename, source_sha256, source_pages, status,
   owner_id, company_id, created_by, notes)
select
  'g2-derived-normal-20261113-01',
  'G2-DERIVED-NORMAL-PATH-20261113 (disposable only)',
  source_sha256 || '-derived-normal-20261113-01',
  source_pages,
  'DRAFT',
  owner_id,
  company_id,
  created_by,
  jsonb_build_object(
    'derived_from', 'import-batch-20261028',
    'purpose', 'exercise normal import path in disposable DB after customers-only apply',
    'synthetic_project_name', 'G2 DISPOSABLE SYNTHETIC PROJECT 20261113-01',
    'held_records_excluded', true,
    'actual_payload_modified', false
  )
from public.import_batches
where batch_id = 'import-batch-20261028';

insert into public.import_records
  (batch_id, import_ref, parent_ref, entity_type, source_pages, source_row_ref,
   payload, raw_payload, flags, uncertain, status, owner_id, company_id)
select
  'g2-derived-normal-20261113-01',
  import_ref,
  parent_ref,
  entity_type,
  source_pages,
  source_row_ref,
  payload,
  raw_payload || jsonb_build_object(
    'derived_from_batch', 'import-batch-20261028',
    'derived_for', 'normal-path reuse test in disposable DB'
  ),
  flags,
  uncertain,
  'STAGED',
  owner_id,
  company_id
from public.import_records
where batch_id = 'import-batch-20261028'
  and status in ('VALIDATED', 'IMPORTED')
order by entity_type, import_ref;

-- Synthetic project: same import_ref as the source project so every staged
-- property/BMR project_ref continues to resolve. This row exists only in this
-- disposable derived batch.
insert into public.import_records
  (batch_id, import_ref, parent_ref, entity_type, source_pages, source_row_ref,
   payload, raw_payload, flags, uncertain, status, owner_id, company_id)
select
  'g2-derived-normal-20261113-01',
  import_ref,
  parent_ref,
  'PROJECT',
  source_pages,
  'synthetic:project:disposable-only',
  jsonb_build_object(
    'name', 'G2 DISPOSABLE SYNTHETIC PROJECT 20261113-01',
    'location', 'DISPOSABLE TEST ONLY',
    'synthetic_test_marker', 'created only in g2_final_20261111 derived batch'
  ),
  raw_payload || jsonb_build_object(
    'derived_from_batch', 'import-batch-20261028',
    'synthetic_test_marker', 'created only in g2_final_20261111 derived batch'
  ),
  '{}'::text[],
  false,
  'STAGED',
  owner_id,
  company_id
from public.import_records
where batch_id = 'import-batch-20261028'
  and entity_type = 'PROJECT';

\echo '=== DERIVED BATCH ==='
select batch_id, status, source_filename, source_sha256, source_pages, notes
  from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';

\echo '=== DERIVED RECORD COUNTS ==='
select entity_type, status, count(*) as n
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
 group by entity_type, status
 order by entity_type, status;

\echo '=== HELD RECORDS MUST NOT BE COPIED ==='
select count(*) as held_or_error_copied
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
   and (status = 'ERROR' or exists (select 1 from unnest(flags) f where f like 'HELD%' or f like 'BLOCKED%'));

\echo '=== SYNTHETIC PROJECT ==='
select import_ref, source_row_ref, payload, flags
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
   and entity_type = 'PROJECT';

commit;
