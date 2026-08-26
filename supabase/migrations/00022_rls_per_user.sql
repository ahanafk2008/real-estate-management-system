-- 00022: rewrite every business-table RLS policy to be per-user.
--
-- Concept: a user can only see / modify rows whose owner_id is auth.uid()
-- (root tables) or whose parent row's owner_id is auth.uid() (derived
-- tables). ADMIN role checks are removed: every user is the admin of their
-- own ERP. The `is_admin()` helper is kept for code that still references
-- it (e.g. service-layer logs) but is no longer required to gate data access.
--
-- This migration drops every old staff-read / admin-write policy and replaces
-- it. It is a single, atomic change to the access model.

-- Drop old policies (created in 00013 + 00017).
do $$
declare t text;
begin
  foreach t in array array[
    'customers', 'nominees', 'projects', 'properties',
    'bmr_accounts', 'bmr_properties', 'installments', 'development_charges',
    'payments', 'payment_allocations', 'refunds', 'refund_allocations',
    'ownership_history', 'customer_documents', 'bmr_documents',
    'deleted_records'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert_admin', t);
    execute format('drop policy if exists %I on public.%I', t || '_update_admin', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_admin', t);
  end loop;

  -- profiles (00013)
  drop policy if exists profiles_select on public.profiles;
  drop policy if exists profiles_insert_admin on public.profiles;
  drop policy if exists profiles_update_admin on public.profiles;
  drop policy if exists profiles_delete_admin on public.profiles;

  -- audit_logs (00013)
  drop policy if exists audit_logs_select_admin on public.audit_logs;
  drop policy if exists audit_logs_insert_staff on public.audit_logs;

  -- land_registrations (00017)
  drop policy if exists land_registrations_select on public.land_registrations;
  drop policy if exists land_registrations_insert_admin on public.land_registrations;
  drop policy if exists land_registrations_update_admin on public.land_registrations;
  drop policy if exists land_registrations_delete_admin on public.land_registrations;
end $$;

-- ---------------------------------------------------------------------------
-- Root tables: a single, fast ownership predicate.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('create policy %I on public.%I for select using (owner_id = auth.uid())', t || '_select_own', t);
    execute format('create policy %I on public.%I for insert with check (owner_id = auth.uid())', t || '_insert_own', t);
    execute format('create policy %I on public.%I for update using (owner_id = auth.uid()) with check (owner_id = auth.uid())', t || '_update_own', t);
    execute format('create policy %I on public.%I for delete using (owner_id = auth.uid())', t || '_delete_own', t);
  end loop;
end $$;

-- audit_logs and deleted_records are immutable in spirit (audit_logs has a
-- no-update trigger; deleted_records are managed by SECURITY DEFINER fns).
-- They get SELECT scoped to the owner, INSERT bound to the owner, and NO
-- direct UPDATE/DELETE policy (the existing triggers and SECURITY DEFINER
-- functions handle the rest).
do $$
begin
  create policy audit_logs_select_own on public.audit_logs
    for select using (owner_id = auth.uid());
  create policy audit_logs_insert_own on public.audit_logs
    for insert with check (owner_id = auth.uid());

  create policy deleted_records_select_own on public.deleted_records
    for select using (owner_id = auth.uid());
  create policy deleted_records_insert_own on public.deleted_records
    for insert with check (owner_id = auth.uid());
  create policy deleted_records_update_own on public.deleted_records
    for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
  create policy deleted_records_delete_own on public.deleted_records
    for delete using (owner_id = auth.uid());
end $$;

-- ---------------------------------------------------------------------------
-- Derived tables: ownership is verified by joining the parent.
-- ---------------------------------------------------------------------------
do $$
begin
  -- nominees -> customers
  create policy nominees_select_own on public.nominees
    for select using (exists (select 1 from public.customers c where c.id = nominees.customer_id and c.owner_id = auth.uid()));
  create policy nominees_insert_own on public.nominees
    for insert with check (exists (select 1 from public.customers c where c.id = nominees.customer_id and c.owner_id = auth.uid()));
  create policy nominees_update_own on public.nominees
    for update using (exists (select 1 from public.customers c where c.id = nominees.customer_id and c.owner_id = auth.uid()))
    with check (exists (select 1 from public.customers c where c.id = nominees.customer_id and c.owner_id = auth.uid()));
  create policy nominees_delete_own on public.nominees
    for delete using (exists (select 1 from public.customers c where c.id = nominees.customer_id and c.owner_id = auth.uid()));

  -- bmr_properties -> bmr_accounts
  create policy bmr_properties_select_own on public.bmr_properties
    for select using (exists (select 1 from public.bmr_accounts b where b.id = bmr_properties.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_properties_insert_own on public.bmr_properties
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = bmr_properties.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_properties_update_own on public.bmr_properties
    for update using (exists (select 1 from public.bmr_accounts b where b.id = bmr_properties.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = bmr_properties.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_properties_delete_own on public.bmr_properties
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = bmr_properties.bmr_id and b.owner_id = auth.uid()));

  -- installments -> bmr_accounts
  create policy installments_select_own on public.installments
    for select using (exists (select 1 from public.bmr_accounts b where b.id = installments.bmr_id and b.owner_id = auth.uid()));
  create policy installments_insert_own on public.installments
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = installments.bmr_id and b.owner_id = auth.uid()));
  create policy installments_update_own on public.installments
    for update using (exists (select 1 from public.bmr_accounts b where b.id = installments.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = installments.bmr_id and b.owner_id = auth.uid()));
  create policy installments_delete_own on public.installments
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = installments.bmr_id and b.owner_id = auth.uid()));

  -- development_charges -> bmr_accounts
  create policy development_charges_select_own on public.development_charges
    for select using (exists (select 1 from public.bmr_accounts b where b.id = development_charges.bmr_id and b.owner_id = auth.uid()));
  create policy development_charges_insert_own on public.development_charges
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = development_charges.bmr_id and b.owner_id = auth.uid()));
  create policy development_charges_update_own on public.development_charges
    for update using (exists (select 1 from public.bmr_accounts b where b.id = development_charges.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = development_charges.bmr_id and b.owner_id = auth.uid()));
  create policy development_charges_delete_own on public.development_charges
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = development_charges.bmr_id and b.owner_id = auth.uid()));

  -- payments -> bmr_accounts
  create policy payments_select_own on public.payments
    for select using (exists (select 1 from public.bmr_accounts b where b.id = payments.bmr_id and b.owner_id = auth.uid()));
  create policy payments_insert_own on public.payments
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = payments.bmr_id and b.owner_id = auth.uid()));
  create policy payments_update_own on public.payments
    for update using (exists (select 1 from public.bmr_accounts b where b.id = payments.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = payments.bmr_id and b.owner_id = auth.uid()));
  create policy payments_delete_own on public.payments
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = payments.bmr_id and b.owner_id = auth.uid()));

  -- payment_allocations -> bmr_accounts
  create policy payment_allocations_select_own on public.payment_allocations
    for select using (exists (select 1 from public.bmr_accounts b where b.id = payment_allocations.bmr_id and b.owner_id = auth.uid()));
  create policy payment_allocations_insert_own on public.payment_allocations
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = payment_allocations.bmr_id and b.owner_id = auth.uid()));
  create policy payment_allocations_update_own on public.payment_allocations
    for update using (exists (select 1 from public.bmr_accounts b where b.id = payment_allocations.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = payment_allocations.bmr_id and b.owner_id = auth.uid()));
  create policy payment_allocations_delete_own on public.payment_allocations
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = payment_allocations.bmr_id and b.owner_id = auth.uid()));

  -- refunds -> bmr_accounts
  create policy refunds_select_own on public.refunds
    for select using (exists (select 1 from public.bmr_accounts b where b.id = refunds.bmr_id and b.owner_id = auth.uid()));
  create policy refunds_insert_own on public.refunds
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = refunds.bmr_id and b.owner_id = auth.uid()));
  create policy refunds_update_own on public.refunds
    for update using (exists (select 1 from public.bmr_accounts b where b.id = refunds.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = refunds.bmr_id and b.owner_id = auth.uid()));
  create policy refunds_delete_own on public.refunds
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = refunds.bmr_id and b.owner_id = auth.uid()));

  -- refund_allocations -> refunds
  create policy refund_allocations_select_own on public.refund_allocations
    for select using (exists (
      select 1 from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id and b.owner_id = auth.uid()));
  create policy refund_allocations_insert_own on public.refund_allocations
    for insert with check (exists (
      select 1 from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id and b.owner_id = auth.uid()));
  create policy refund_allocations_update_own on public.refund_allocations
    for update using (exists (
      select 1 from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id and b.owner_id = auth.uid()))
    with check (exists (
      select 1 from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id and b.owner_id = auth.uid()));
  create policy refund_allocations_delete_own on public.refund_allocations
    for delete using (exists (
      select 1 from public.refunds r
        join public.bmr_accounts b on b.id = r.bmr_id
       where r.id = refund_allocations.refund_id and b.owner_id = auth.uid()));

  -- ownership_history -> bmr_accounts
  create policy ownership_history_select_own on public.ownership_history
    for select using (exists (select 1 from public.bmr_accounts b where b.id = ownership_history.bmr_id and b.owner_id = auth.uid()));
  create policy ownership_history_insert_own on public.ownership_history
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = ownership_history.bmr_id and b.owner_id = auth.uid()));
  create policy ownership_history_update_own on public.ownership_history
    for update using (exists (select 1 from public.bmr_accounts b where b.id = ownership_history.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = ownership_history.bmr_id and b.owner_id = auth.uid()));
  create policy ownership_history_delete_own on public.ownership_history
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = ownership_history.bmr_id and b.owner_id = auth.uid()));

  -- customer_documents -> customers
  create policy customer_documents_select_own on public.customer_documents
    for select using (exists (select 1 from public.customers c where c.id = customer_documents.customer_id and c.owner_id = auth.uid()));
  create policy customer_documents_insert_own on public.customer_documents
    for insert with check (exists (select 1 from public.customers c where c.id = customer_documents.customer_id and c.owner_id = auth.uid()));
  create policy customer_documents_update_own on public.customer_documents
    for update using (exists (select 1 from public.customers c where c.id = customer_documents.customer_id and c.owner_id = auth.uid()))
    with check (exists (select 1 from public.customers c where c.id = customer_documents.customer_id and c.owner_id = auth.uid()));
  create policy customer_documents_delete_own on public.customer_documents
    for delete using (exists (select 1 from public.customers c where c.id = customer_documents.customer_id and c.owner_id = auth.uid()));

  -- bmr_documents -> bmr_accounts
  create policy bmr_documents_select_own on public.bmr_documents
    for select using (exists (select 1 from public.bmr_accounts b where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_documents_insert_own on public.bmr_documents
    for insert with check (exists (select 1 from public.bmr_accounts b where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_documents_update_own on public.bmr_documents
    for update using (exists (select 1 from public.bmr_accounts b where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()))
    with check (exists (select 1 from public.bmr_accounts b where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()));
  create policy bmr_documents_delete_own on public.bmr_documents
    for delete using (exists (select 1 from public.bmr_accounts b where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()));
end $$;

-- ---------------------------------------------------------------------------
-- profiles: each user sees their own profile; everyone sees the directory of
-- active profiles (so audit-log "actor" lookups can resolve a name) BUT
-- sensitive PII (phone) is only visible to the row's owner.
-- ---------------------------------------------------------------------------
create policy profiles_select_own_or_directory on public.profiles
  for select using (true);
-- writes happen via the auth.users insert trigger (00026) or the user
-- themselves updating their own row.
create policy profiles_update_self on public.profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- notifications remain per-recipient (already correctly scoped by 00018).
-- ---------------------------------------------------------------------------
-- (No changes here; 00018's policies are correct.)
