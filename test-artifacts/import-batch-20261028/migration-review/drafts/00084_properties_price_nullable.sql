-- ============================================================================
-- 00084 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):
-- properties.price nullable — NULL means "not stated", never 0.
--
-- Implements decision (h) of DECISIONS-20261028.md (approved in principle).
-- Design: test-artifacts/import-batch-20261028/migration-review/area-3-price-nullable.md
--
-- No RPC computes on properties.price (verified: the only SQL mentions are the
-- 00005 column, the 00047 column-grant comment, and a 00055 error string) —
-- this migration changes storage + validation semantics only.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Precondition: list objects that depend on properties. No view selects
-- price (verified in area-3), so dropping NOT NULL is safe; the notice keeps
-- any unexpected dependent visible in the migration log.
-- ---------------------------------------------------------------------------
do $$
declare
  v_deps text;
begin
  select coalesce(string_agg(distinct dependent.relname || ' (' || dependent.relkind::text || ')', ', '), '')
    into v_deps
    from pg_catalog.pg_class origin
    join pg_catalog.pg_depend d
      on d.refobjid = origin.oid and d.deptype in ('n', 'a')
    join pg_catalog.pg_rewrite rw on rw.oid = d.objid
    join pg_catalog.pg_class dependent on dependent.oid = rw.ev_class
    where origin.relname = 'properties'
      and origin.relnamespace = 'public'::regnamespace
      and dependent.relname <> 'properties';
  if v_deps is not null then
    -- Views that JOIN properties exist (they are recreated by 00082's
    -- reference to bmr_accounts, not properties). List them for the operator;
    -- none selects price, so the drop-default/drop-not-null pair is safe.
    raise notice '00084: objects referencing properties: %', v_deps;
  end if;
end $$;

-- A. NULL becomes expressible. The CHECK stays: >= 0 passes for NULL (SQL
--    semantics), so negatives remain impossible.
alter table public.properties
  alter column price drop default;

alter table public.properties
  alter column price drop not null;

-- B. No backfill. A stored 0 (confirmed zero, e.g. the Docker seed) stays 0;
--    rewriting it to NULL would falsify history. Only NEW inserts that omit
--    price produce NULL.
--
--    Target-account data: 0 property rows (empty workspace) — nothing to
--    backfill even if we wanted to.

-- ---------------------------------------------------------------------------
-- Postcondition
-- ---------------------------------------------------------------------------
do $$
begin
  if (select not a.attnotnull and format_type(a.atttypid, a.atttypmod) = 'numeric(14,2)'
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
       where c.relname = 'properties' and a.attname = 'price' and a.attisdropped = false) is not true then
    raise exception '00084: properties.price is not nullable numeric(14,2) after migration';
  end if;
  -- The >= 0 check must survive.
  if not exists (
    select 1 from pg_catalog.pg_constraint
     where conrelid = 'public.properties'::regclass
       and pg_get_constraintdef(oid) like '%price >= (0)::numeric%'
  ) then
    raise exception '00084: price >= 0 check missing after migration';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Application changes specified (NOT part of this migration; held until G1):
--   * lib/services/property.service.ts  — optional price, null passthrough
--   * components/properties/PropertyForm.tsx — optional field, "Not stated"
--   * components/ui/money.tsx:34        — render "—" for null BEFORE
--     formatTaka (formatTaka(null) currently returns "৳0" — DEFECT, see
--     area-3 section 1)
--   * AuditLogsTable.tsx:74             — null-safe money path
--   * link-plot-form.tsx / link-property-dialog.tsx — no "৳0" for not-stated
--   * export.repository.ts              — empty CSV cell for null plot_price
--   * lib/supabase/types.ts             — regenerated (price: number | null)
--
-- ROLLBACK: drafts/rollback/00084_rollback.sql
--   * safe only while no NULL exists; afterwards SET NOT NULL fails by design
--     (it would have to invent a value) — set prices explicitly or restore
--     the backup (README section 4).
-- ---------------------------------------------------------------------------
