-- 00085 rollback (DRAFT — REVIEW ONLY).
-- Structurally safe at any time (purely additive layer). The caution is DATA:
-- dropping the staging tables destroys staged provenance (page refs, raw
-- printed strings, flags, review state). EXPORT/DUMP the staged rows first.

do $$
begin
  if exists (select 1 from public.import_records)
  then
    raise notice '00085 rollback: staged rows exist — export provenance before dropping (or restore the backup)';
  end if;
end $$;

-- 1. RPCs.
drop function if exists public.preview_import_batch(text, uuid);
drop function if exists public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid);

-- 2. View.
drop view if exists public.v_import_schedule_rows;

-- 3. Tables (records cascade from batches).
drop table if exists public.import_runs;
drop table if exists public.import_records;
drop table if exists public.import_batches;

-- No existing object was modified by 00085; nothing else to restore.
