\pset pager off
\pset footer off
\timing on

begin;

select set_config('request.jwt.claim.sub', '9bcc66d6-997a-4672-8f7a-0d0f55630472', true);
select set_config('request.jwt.claims', '{"sub":"9bcc66d6-997a-4672-8f7a-0d0f55630472","role":"authenticated"}', true);

\echo '=== APPROVE DERIVED BATCH ==='
select public.approve_import_batch(
  'g2-derived-normal-20261113-01',
  '442437f8e079ddc73f86d49f48e70f4cc88ad286ba86dd09debe5610c637db04',
  '9bcc66d6-997a-4672-8f7a-0d0f55630472'
);

\echo '=== DERIVED BATCH AFTER APPROVAL ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash, updated_at
  from public.import_batches
 where batch_id = 'g2-derived-normal-20261113-01';

\echo '=== DERIVED RECORD STATUS COUNTS AFTER APPROVAL ==='
select entity_type, status, count(*) as n
  from public.import_records
 where batch_id = 'g2-derived-normal-20261113-01'
 group by entity_type, status
 order by entity_type, status;

\echo '=== MAIN BATCH REMAINS DRAFT ==='
select batch_id, status, approved_by, approved_at, approved_payload_hash
  from public.import_batches
 where batch_id = 'import-batch-20261028';

commit;
