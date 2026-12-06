-- 00083 rollback (DRAFT — REVIEW ONLY).
-- SAFE only while no LEGACY_PENDING header exists.
-- After legacy headers exist, restoring NOT NULL on the term columns is
-- IMPOSSIBLE without inventing terms — restore the backup or keep the schema.

do $$
begin
  if exists (select 1 from public.bmr_accounts where schedule_source = 'LEGACY_PENDING') then
    raise exception '00083 rollback: LEGACY_PENDING headers exist; restore the pre-migration backup or keep the schema (see README section 4)';
  end if;
end $$;

-- 1. RPCs added by 00083.
drop function if exists public.create_legacy_bmr_header(uuid, uuid, text, date, uuid);

-- 2. View back to the pre-00083 definition (00082's recreation — no
--    schedule_source column).
drop view if exists public.v_bmr_ledger;
-- (recreate from drafts/00082_bmr_number_text.sql section B1, verbatim)

-- 3. Constraints and column.
alter table public.bmr_accounts drop constraint if exists bmr_schedule_terms;
alter table public.bmr_accounts drop column if exists schedule_source;
alter table public.bmr_accounts
  alter column installment_count set not null,
  alter column installment_amount set not null;
-- (defaults 50 / none are unchanged by 00083 and need no restore)

-- 4. Guard/RPC definitions back to their pre-00083 state (00070:306/723 bodies
--    + the D3-D6 prechecks removed). GENERATED AT ROLLBACK TIME from the
--    pre-00082 baseline (00070/00076 definitions with integer bmr_number
--    locals per 00082 rollback step 5).
