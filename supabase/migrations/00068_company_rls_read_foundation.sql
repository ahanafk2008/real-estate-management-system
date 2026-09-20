-- ============================================================================
-- 00068: company-scoped read foundation (Batch 4S).
--
-- Flips the READ side of the business tables to the company boundary and
-- re-points the owns_*() RPC helpers at company membership:
--
--   READ (root + derived business tables):
--     visible when (row.owner_id = auth.uid())              -- own row
--              OR (row.company_id = current_company_id())   -- same company
--
--     The owner clause is kept ON PURPOSE:
--       - it preserves today's access for a user's own rows, including rows
--         created by a company-less (new-signup) user after this migration;
--       - it is identity-bound (auth.uid()), so it can never leak another
--         company's data. Cross-company exposure stays impossible.
--
--   WRITE: NOT relaxed. INSERT/UPDATE stay owner-scoped (owner_id =
--   auth.uid()), so STAFF mutation abilities are unchanged (Batch 4T
--   decision). The only write-policy change is a TIGHTENING: root-table
--   INSERT/UPDATE additionally require (company_id IS NULL OR company_id =
--   current_company_id()) so a member can never forge another company's id
--   onto a row (direct PostgREST path).
--
--   RPCs: owns_*() now answer "same company (or own row)?" instead of
--   "same user?". Every mutating RPC still begins with require_admin(), so
--   the ADMIN mutation wall is untouched — STAFF still cannot reach any of
--   them. The change only lets an ADMIN operate on same-company rows created
--   by other members (the confirmed shared-company requirement: STAFF
--   creates, ADMIN manages), without weakening destructive-operation
--   protection.
--
--   Deliberately NOT changed here:
--     * audit_logs / deleted_records SELECT (owner-scoped until the Activity
--       batch),
--     * notifications / profiles / settlement_cancellation_marker policies,
--     * require_admin() gates inside every mutating RPC,
--     * per-user unique constraints (00028/00029) and storage path prefixes
--       (00025) — documented Batch 4T follow-ups.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. owns_*() helpers: ownership -> company membership (+ own rows).
--    Same names and signatures as 00023, so every SECURITY DEFINER financial
--    function keeps working; only the predicate changes.
-- ---------------------------------------------------------------------------
create or replace function public.owns_bmr(p_bmr_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.bmr_accounts
     where id = p_bmr_id
       and (owner_id = auth.uid() or company_id = public.current_company_id())
  );
$$;

create or replace function public.owns_customer(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.customers
     where id = p_customer_id
       and (owner_id = auth.uid() or company_id = public.current_company_id())
  );
$$;

create or replace function public.owns_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.projects
     where id = p_project_id
       and (owner_id = auth.uid() or company_id = public.current_company_id())
  );
$$;

create or replace function public.owns_property(p_property_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.properties
     where id = p_property_id
       and (owner_id = auth.uid() or company_id = public.current_company_id())
  );
$$;

create or replace function public.owns_land_registration(p_land_registration_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.land_registrations
     where id = p_land_registration_id
       and (owner_id = auth.uid() or company_id = public.current_company_id())
  );
$$;

-- Generic entity check (trash restore flow): resolves the entity's company
-- through its source row / parent. deleted_records rows themselves stay
-- owner-scoped (owns_deleted_record is unchanged).
create or replace function public.owns_source_row(p_entity_type text, p_entity_id uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_owned boolean;
begin
  if p_entity_type = 'customers' then
    select exists(
      select 1 from public.customers
       where id = p_entity_id
         and (owner_id = auth.uid() or company_id = public.current_company_id())
    ) into v_owned;
  elsif p_entity_type = 'projects' then
    select exists(
      select 1 from public.projects
       where id = p_entity_id
         and (owner_id = auth.uid() or company_id = public.current_company_id())
    ) into v_owned;
  elsif p_entity_type = 'properties' then
    select exists(
      select 1 from public.properties
       where id = p_entity_id
         and (owner_id = auth.uid() or company_id = public.current_company_id())
    ) into v_owned;
  elsif p_entity_type = 'customer_documents' then
    select exists(
      select 1
        from public.customer_documents d
        join public.customers c on c.id = d.customer_id
       where d.id = p_entity_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())
    ) into v_owned;
  elsif p_entity_type = 'bmr_documents' then
    select exists(
      select 1
        from public.bmr_documents d
        join public.bmr_accounts b on b.id = d.bmr_id
       where d.id = p_entity_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())
    ) into v_owned;
  else
    v_owned := false;
  end if;
  return v_owned;
end $$;

-- ---------------------------------------------------------------------------
-- 2. Root business tables: SELECT -> company scope; INSERT/UPDATE keep the
--    owner gate and gain a company WITH CHECK (forged-company defense).
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select using (owner_id = auth.uid() or company_id = public.current_company_id())', t || '_select_own', t);

    execute format('drop policy if exists %I on public.%I', t || '_insert_own', t);
    execute format('create policy %I on public.%I for insert with check (owner_id = auth.uid() and (company_id is null or company_id = public.current_company_id()))', t || '_insert_own', t);

    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format('create policy %I on public.%I for update using (owner_id = auth.uid()) with check (owner_id = auth.uid() and (company_id is null or company_id = public.current_company_id()))', t || '_update_own', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 3. Derived tables: SELECT follows the PARENT's company (single-parent
--    subquery, mirroring 00022's parent-join shape). Their mutation policies
--    are untouched (owner-scoped, and financial children are direct-write
--    guarded by 00044/00046/00048/00059 regardless).
-- ---------------------------------------------------------------------------
do $$
begin
  -- nominees -> customers
  drop policy if exists nominees_select_own on public.nominees;
  create policy nominees_select_own on public.nominees
    for select using (exists (
      select 1 from public.customers c
       where c.id = nominees.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  -- bmr_properties -> bmr_accounts
  drop policy if exists bmr_properties_select_own on public.bmr_properties;
  create policy bmr_properties_select_own on public.bmr_properties
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_properties.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- installments -> bmr_accounts
  drop policy if exists installments_select_own on public.installments;
  create policy installments_select_own on public.installments
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = installments.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- development_charges -> bmr_accounts
  drop policy if exists development_charges_select_own on public.development_charges;
  create policy development_charges_select_own on public.development_charges
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = development_charges.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- payments -> bmr_accounts
  drop policy if exists payments_select_own on public.payments;
  create policy payments_select_own on public.payments
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = payments.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- payment_allocations -> bmr_accounts
  drop policy if exists payment_allocations_select_own on public.payment_allocations;
  create policy payment_allocations_select_own on public.payment_allocations
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = payment_allocations.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- refunds -> bmr_accounts
  drop policy if exists refunds_select_own on public.refunds;
  create policy refunds_select_own on public.refunds
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = refunds.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- refund_allocations -> refunds -> bmr_accounts
  drop policy if exists refund_allocations_select_own on public.refund_allocations;
  create policy refund_allocations_select_own on public.refund_allocations
    for select using (exists (
      select 1
        from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- ownership_history -> bmr_accounts
  drop policy if exists ownership_history_select_own on public.ownership_history;
  create policy ownership_history_select_own on public.ownership_history
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = ownership_history.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));
end $$;

do $$
begin
  -- customer_documents -> customers
  drop policy if exists customer_documents_select_own on public.customer_documents;
  create policy customer_documents_select_own on public.customer_documents
    for select using (exists (
      select 1 from public.customers c
       where c.id = customer_documents.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  -- bmr_documents -> bmr_accounts
  drop policy if exists bmr_documents_select_own on public.bmr_documents;
  create policy bmr_documents_select_own on public.bmr_documents
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_documents.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- customer_phone_numbers -> customers (00038)
  drop policy if exists customer_phone_numbers_select_own on public.customer_phone_numbers;
  create policy customer_phone_numbers_select_own on public.customer_phone_numbers
    for select using (exists (
      select 1 from public.customers c
       where c.id = customer_phone_numbers.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  -- land_registration_plots -> land_registrations (00017/00055)
  drop policy if exists land_registration_plots_select_own on public.land_registration_plots;
  create policy land_registration_plots_select_own on public.land_registration_plots
    for select using (exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and (lr.owner_id = auth.uid() or lr.company_id = public.current_company_id())));

  -- registration_charges -> bmr_accounts (00036)
  drop policy if exists registration_charges_select_own on public.registration_charges;
  create policy registration_charges_select_own on public.registration_charges
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = registration_charges.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- financial_adjustments -> bmr_accounts (00039)
  drop policy if exists financial_adjustments_select_own on public.financial_adjustments;
  create policy financial_adjustments_select_own on public.financial_adjustments
    for select using (exists (
      select 1 from public.bmr_accounts b
       where b.id = financial_adjustments.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));
end $$;

-- ---------------------------------------------------------------------------
-- 4. Deliberately unchanged (see header):
--    audit_logs, deleted_records, notifications, notification_preferences,
--    profiles, settlement_cancellation_marker policies;
--    all root DELETE policies; all derived mutation policies;
--    require_admin() inside every mutating RPC.
-- ---------------------------------------------------------------------------
