-- ============================================================================
-- 00067: company boundary on the business root tables (Batch 4S).
--
-- Adds company_id to the ROOT business tables that carry owner_id (00020):
-- projects, properties, customers, bmr_accounts, land_registrations.
--
--   * Derived/child tables (nominees, bmr_properties, installments,
--     development_charges, payments, payment_allocations, refunds,
--     refund_allocations, ownership_history, customer_documents,
--     bmr_documents, land_registration_plots, registration_charges,
--     financial_adjustments, customer_phone_numbers) keep the existing
--     relationship model and inherit the company through their parent FK —
--     exactly how they inherit owner_id today (00020 header). A company
--     column there would be redundant state that could drift from the parent.
--
--   * audit_logs / deleted_records keep their owner_id scope in this batch;
--     company-scoping audit visibility belongs to the Activity batch (4R
--     classification C).
--
-- owner_id is NOT dropped (Batch 4S step 9): it remains as the historical
-- record and stays in place until the post-4T retirement audit.
--
-- Safety order (Batch 4S step 13): add nullable column -> backfill from the
-- owner's company -> assert completeness -> assert no company drift -> only
-- then make it self-filling. The transaction aborts rather than shipping a
-- half-migrated security model, and no policy change happens in this
-- migration — the RLS flip is 00068, so there is no window where a policy
-- reads an unbackfilled column.
--
-- WHY company_id IS NOT "NOT NULL" (a deliberate Batch 4S decision):
--   1. STEP 5 of the batch: the current signup lifecycle cannot yet determine a
--      company (00026/00062 auto-create a STAFF profile with no company), so a
--      company-less profile is a REAL, expected state until the signup flow is
--      wired to an organization in a follow-up batch.
--   2. 00068's INSERT policy deliberately admits the own-row fallback
--      `owner_id = auth.uid() AND (company_id IS NULL OR company_id = current_company_id())`,
--      i.e. pre-4S personal-scope behaviour for a company-less actor. NOT NULL
--      would delete that branch and make every company-less user unable to
--      create anything (a NEW failure mode, not a security win).
--   3. NULL is FAIL-CLOSED for other users: `company_id = current_company_id()`
--      is NULL (not true) when company_id is NULL, so only the owner can read
--      such a row — never a company, and never another company.
--   The assertions above still guarantee that every PRE-EXISTING business row
--   got a company, and every new row gets one whenever the actor has one.
--   Enforcing NOT NULL belongs to Batch 4T, together with mandatory company
--   membership at signup.
-- ============================================================================

do $$
declare
  t       text;
  v_rows  bigint;
  v_nulls bigint;
  v_bad   bigint;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    -- 1. Column (nullable until the backfill asserts below).
    execute format(
      'alter table public.%I add column if not exists company_id uuid references public.organizations(id) on delete restrict',
      t
    );

    -- 2. Backfill: existing business row -> existing owner -> owner's
    --    profile -> owner's company. No hard-coded company id, no
    --    role-derived assignment.
    execute format(
      'update public.%I t set company_id = p.company_id from public.profiles p where t.owner_id = p.id and t.company_id is null',
      t
    );

    -- 3. Assert every row now has a valid company reference.
    execute format('select count(*) from public.%I where company_id is null', t) into v_nulls;
    if v_nulls > 0 then
      raise exception 'company backfill: %.% row(s) have no company after backfill; aborting', t, v_nulls;
    end if;

    execute format(
      'select count(*) from public.%I t left join public.organizations o on o.id = t.company_id where o.id is null',
      t
    ) into v_bad;
    if v_bad > 0 then
      raise exception 'company backfill: %.% row(s) point to a missing organization; aborting', t, v_bad;
    end if;

    -- 4. Self-filling default (NOT NULL enforcement is deferred to 4T — see the
    --    header). Mirrors the owner_id default of 00021: an INSERT that omits
    --    company_id inherits the CALLER's company, which is also what makes the
    --    SECURITY DEFINER financial functions (create_bmr, link_plot_to_bmr,
    --    land-registration RPCs) company-correct without touching them.
    execute format('alter table public.%I alter column company_id set default public.current_company_id()', t);

    -- 5. Company predicate index (RLS read path).
    execute format('create index if not exists idx_%s_company on public.%I(company_id)', t, t);
  end loop;

  -- 6. Cross-check: within each root table, rows sharing one owner must now
  --    share one company (the backfill source). Any drift means the live
  --    database state differs from the audited model — abort.
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format(
      'select count(*) from (select owner_id from public.%I group by owner_id having count(distinct company_id) > 1) d',
      t
    ) into v_bad;
    if v_bad > 0 then
      raise exception 'company backfill: % owner(s) map to multiple companies in %; unexpected data state; aborting', v_bad, t;
    end if;
  end loop;

  select sum(n) into v_rows from (
    select count(*) n from public.projects union all
    select count(*) from public.properties union all
    select count(*) from public.customers union all
    select count(*) from public.bmr_accounts union all
    select count(*) from public.land_registrations
  ) s;
  raise notice 'company backfill complete: % business row(s) bound to a company', v_rows;
end $$;

-- ---------------------------------------------------------------------------
-- Company immutability on the root tables: a record cannot be re-pointed at
-- another company by any UPDATE, so the company boundary is a permanent
-- property of the row (the same guarantee 00021 gives owner_id).
--
-- Implemented as ONE shared BEFORE UPDATE trigger rather than by redefining
-- each table's existing guard function. That is deliberate: the root tables
-- already carry owner-immutability guards (00021 / 00047) whose bodies encode
-- live financial and lifecycle invariants, and re-creating any of them risks
-- silently dropping a clause — exactly the defect this batch caught while
-- re-reading 00047's bmr_accounts_guard. Redefining a trigger function is not
-- required to add a check, so this migration adds none.
--
-- Rules:
--   * unchanged company_id                  -> allowed (also the whole-row
--                                              no-op path, e.g. `set company_id
--                                              = company_id`);
--   * trusted infrastructure                -> allowed. Superusers, BYPASSRLS
--                                              roles (service_role on Supabase)
--                                              and the table owner are the
--                                              legitimate channel for moving a
--                                              record between companies, and
--                                              they can already do anything to
--                                              the table. Mirrors the trusted-
--                                              infrastructure bypass established
--                                              in 00063.
--   * NULL -> a company (adoption)          -> allowed. A company-less actor's
--                                              own pre-migration row may be
--                                              adopted into a company; RLS's
--                                              WITH CHECK still confines the
--                                              value to the actor's own company.
--   * company -> a DIFFERENT company, or
--     company -> NULL                       -> REJECTED.
-- ---------------------------------------------------------------------------
create or replace function public.company_id_immutable_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
declare
  v_privileged boolean;
begin
  if new.company_id is not distinct from old.company_id then
    return new;
  end if;

  select (p.rolsuper
          or p.rolbypassrls
          or p.oid = (select c.relowner
                        from pg_catalog.pg_class c
                       where c.oid = tg_relid))
    into v_privileged
    from pg_catalog.pg_roles p
   where p.rolname = current_user;

  if coalesce(v_privileged, false) then
    return new;
  end if;

  -- Adopting a still-company-less row into a company is the one permitted
  -- transition; everything else would be a company transfer.
  if old.company_id is null then
    return new;
  end if;

  raise exception '%: company_id is immutable; a record cannot be transferred between companies', tg_table_name;
end $$;

-- ---------------------------------------------------------------------------
-- Attach the shared guard to every root table that carries company_id,
-- including bmr_accounts: its own guard is deliberately left untouched, so the
-- company rule lives in exactly one place.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop trigger if exists trg_%s_company_immutable on public.%I', t, t);
    execute format(
      'create trigger trg_%s_company_immutable before update on public.%I for each row execute function public.company_id_immutable_guard()',
      t, t
    );
  end loop;
end $$;
