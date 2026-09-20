
-- ---------------------------------------------------------------------------
-- 6. RLS: company-scoped UPDATE for normal operations; ADMIN-only DELETE;
--    ledger internals lose direct writes entirely.
-- ---------------------------------------------------------------------------
do $$
declare t text;
begin
  -- Root tables: UPDATE -> owner-or-company (the 4T enabling change); the
  -- company/owner immutability triggers above make the relaxed policy safe.
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
    execute format(
      'create policy %I on public.%I for update using (owner_id = auth.uid() or company_id = public.current_company_id()) with check (owner_id = auth.uid() or company_id = public.current_company_id())',
      t || '_update_own', t
    );
    -- DELETE -> destructive authority only (previously any owner could
    -- hard-delete their own rows over the direct channel). This REPLACES the
    -- owner-scoped policy <t>_delete_own with the ADMIN-gated
    -- <t>_delete_admin policy: the old name AND the final name are dropped
    -- first, so the block is re-runnable (a previous, partially applied 00070
    -- attempt must never abort the replay with "policy already exists").
    execute format('drop policy if exists %I on public.%I', t || '_delete_own', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete_admin', t);
    execute format(
      'create policy %I on public.%I for delete using (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()))',
      t || '_delete_admin', t
    );
  end loop;
end $$;

do $$
begin
  -- Customer contact attributes: normal company editing for members;
  -- the parent company scope decides.
  drop policy if exists customer_phone_numbers_update_own on public.customer_phone_numbers;
  create policy customer_phone_numbers_update_own on public.customer_phone_numbers
    for update using (exists (
      select 1 from public.customers c
       where c.id = customer_phone_numbers.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())))
    with check (exists (
      select 1 from public.customers c
       where c.id = customer_phone_numbers.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  -- Documents: attaching is normal company work; removing is destructive.
  drop policy if exists customer_documents_insert_own on public.customer_documents;
  create policy customer_documents_insert_own on public.customer_documents
    for insert with check (exists (
      select 1 from public.customers c
       where c.id = customer_documents.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));
  drop policy if exists bmr_documents_insert_own on public.bmr_documents;
  create policy bmr_documents_insert_own on public.bmr_documents
    for insert with check (exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_documents.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));
end $$;
