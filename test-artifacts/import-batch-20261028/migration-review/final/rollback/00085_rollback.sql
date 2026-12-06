-- ============================================================================
-- 00085 rollback — drop the import staging layer.
--
-- Structurally safe at any time (purely additive). DATA: dropping the tables
-- destroys staged provenance (page refs, raw printed strings, flags, review
-- state). EXPORT/DUMP the staged rows first.
--
-- Run 00086's rollback first: preview_import_batch calls
-- import_batch_payload_hash(), which 00086 owns.
-- ============================================================================

do $$
begin
  if exists (select 1 from public.import_records) then
    raise notice '00085 rollback: staged rows exist — export provenance before dropping (or restore the backup)';
  end if;
end $$;

drop function if exists public.preview_import_batch(text, uuid);
drop function if exists public.stage_import_batch(text, jsonb, uuid);
drop function if exists public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid);
drop function if exists public.create_import_batch(text, text, text, int, jsonb, uuid);

drop view if exists public.v_import_schedule_rows;

drop table if exists public.import_runs;
drop table if exists public.import_records;
drop table if exists public.import_batches;

-- No pre-existing object was modified by 00085; nothing else to restore.
