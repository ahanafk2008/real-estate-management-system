-- ============================================================================
-- 00086 rollback — drop the hash/approval/apply/rollback RPCs.
--
-- SAFE at any time structurally. DATA CAUTION: an IMPORTED batch is NOT rolled
-- back by this script; run rollback_import_batch first if that is the intent.
-- audit_logs rows (IMPORT_APPROVE / IMPORT_APPLY / IMPORT_ROLLBACK) are
-- immutable and intentionally remain.
-- ============================================================================

drop function if exists public.rollback_import_batch(text, uuid);
drop function if exists public.apply_import_batch(text, uuid);
drop function if exists public.approve_import_batch(text, text, uuid);
drop function if exists public.import_batch_payload_hash(text);
drop function if exists public.resolve_import_entity(text, text, text);

-- Gate columns (approved_by / approved_at / approved_payload_hash) stay: they
-- are part of 00085's table definitions and document batch history.
