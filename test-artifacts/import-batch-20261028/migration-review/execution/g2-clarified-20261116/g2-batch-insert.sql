
\encoding UTF8
insert into public.import_batches
  (batch_id, source_filename, source_sha256, source_pages,
   owner_id, company_id, created_by, notes)
values
  ('import-batch-20261028-clarified-20261116',
   $g2_src$CamScanner 10-27-2026 00.12.pdf$g2_src$,
   'e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2',
   15,
   '9bcc66d6-997a-4672-8f7a-0d0f55630472',
   'bbb0618c-60f7-4f16-8d1d-66c7b1e0008c',
   '9bcc66d6-997a-4672-8f7a-0d0f55630472',
   $g2_notes${"artifact":"G2 clarified record-level dry-run preview","clarification":"CLIENT-CLARIFICATION-20261116","derived_from":"import-batch-20261028","disposable_clone":"g2_clarified_20261116","property_model":"A_ONE_OPERATIONAL_PROPERTY_PER_BMR","approval_required":true,"note":"296-record clarified staging batch. It cannot be approved while 77 held records remain ERROR; the eligible subset is applied only in a disposable apply clone."}$g2_notes$::jsonb);

select jsonb_build_object(
  'batch_id', batch_id,
  'status', status,
  'records', (select count(*) from public.import_records r where r.batch_id = b.batch_id),
  'approved_by', approved_by,
  'approved_at', approved_at,
  'approved_payload_hash', approved_payload_hash
) from public.import_batches b where batch_id = 'import-batch-20261028-clarified-20261116';
