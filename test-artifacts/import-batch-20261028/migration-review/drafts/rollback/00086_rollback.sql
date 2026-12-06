-- 00086 rollback (DRAFT — REVIEW ONLY).
-- Always structurally safe: this layer stores no business data.

-- 1. RPCs.
drop function if exists public.rollback_import_batch(text, uuid);
drop function if exists public.apply_import_batch(text, uuid);
drop function if exists public.approve_import_batch(text, text, uuid);
drop function if exists public.import_batch_payload_hash(text);

-- 2. Gate columns on the batch (approval evidence is intentionally discarded
--    with the gate; the audit_logs history of approvals/refusals is immutable
--    and remains).
alter table public.import_batches
  drop column if exists approved_payload_hash;
-- approved_by / approved_at were created by 00085 and are kept (they document
-- the batch history even without the gate).

-- Audit rows written by the gate (IMPORT_APPROVE / IMPORT_APPLY /
-- IMPORT_ROLLBACK) are never deleted — audit_logs is immutable by design.
