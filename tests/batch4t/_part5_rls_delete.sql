
-- ---------------------------------------------------------------------------
-- 6b. Direct DELETE channels become ADMIN-only (destructive authority).
-- ---------------------------------------------------------------------------
do $$
begin
  drop policy if exists customer_phone_numbers_delete_own on public.customer_phone_numbers;
  drop policy if exists customer_phone_numbers_delete_admin on public.customer_phone_numbers;
  create policy customer_phone_numbers_delete_admin on public.customer_phone_numbers
    for delete using (public.is_company_admin() and exists (
      select 1 from public.customers c
       where c.id = customer_phone_numbers.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  drop policy if exists customer_documents_delete_own on public.customer_documents;
  drop policy if exists customer_documents_delete_admin on public.customer_documents;
  create policy customer_documents_delete_admin on public.customer_documents
    for delete using (public.is_company_admin() and exists (
      select 1 from public.customers c
       where c.id = customer_documents.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  drop policy if exists bmr_documents_delete_own on public.bmr_documents;
  drop policy if exists bmr_documents_delete_admin on public.bmr_documents;
  create policy bmr_documents_delete_admin on public.bmr_documents
    for delete using (public.is_company_admin() and exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_documents.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  drop policy if exists bmr_properties_delete_own on public.bmr_properties;
  drop policy if exists bmr_properties_delete_admin on public.bmr_properties;
  create policy bmr_properties_delete_admin on public.bmr_properties
    for delete using (public.is_company_admin() and exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_properties.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  drop policy if exists land_registration_plots_delete_own on public.land_registration_plots;
  drop policy if exists land_registration_plots_delete_admin on public.land_registration_plots;
  create policy land_registration_plots_delete_admin on public.land_registration_plots
    for delete using (public.is_company_admin() and exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and (lr.owner_id = auth.uid() or lr.company_id = public.current_company_id())));

  drop policy if exists ownership_history_delete_own on public.ownership_history;
  drop policy if exists ownership_history_delete_admin on public.ownership_history;
  create policy ownership_history_delete_admin on public.ownership_history
    for delete using (public.is_company_admin() and exists (
      select 1 from public.bmr_accounts b
       where b.id = ownership_history.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  drop policy if exists refunds_delete_own on public.refunds;
  drop policy if exists refunds_delete_admin on public.refunds;
  create policy refunds_delete_admin on public.refunds
    for delete using (public.is_company_admin() and exists (
      select 1 from public.bmr_accounts b
       where b.id = refunds.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())));

  -- nominees -> customers: the LAST owner-scoped business-table DELETE policy.
  -- Removing a nominee destroys a live business row, and the application never
  -- uses this channel (nominees are only ever archived together with their
  -- customer by the definer removal RPCs), so it takes the same ADMIN +
  -- in-scope predicate as its siblings. Replacing the old policy, not adding a
  -- second one: the owner-scoped name is dropped first.
  drop policy if exists nominees_delete_own on public.nominees;
  drop policy if exists nominees_delete_admin on public.nominees;
  create policy nominees_delete_admin on public.nominees
    for delete using (public.is_company_admin() and exists (
      select 1 from public.customers c
       where c.id = nominees.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())));

  -- deleted_records: purge/trash removal is a destructive operation, so the
  -- direct DELETE channel is ADMIN-only too. This is a TIGHTENING only (an
  -- ADMIN could previously delete exactly its own rows, and still can); the
  -- trash UI is already requireAdmin(). deleted_records has no company_id
  -- (00067 scoped only the root business tables), so the predicate pairs
  -- is_company_admin() with the existing owner scope. Its SELECT policy stays
  -- owner-scoped as 00068/4S deliberately left the audit/trash internals to the
  -- Activity batch — visibility is unchanged here, only delete authority.
  drop policy if exists deleted_records_delete_own on public.deleted_records;
  drop policy if exists deleted_records_delete_admin on public.deleted_records;
  create policy deleted_records_delete_admin on public.deleted_records
    for delete using (public.is_company_admin() and owner_id = auth.uid());

  -- payment_allocations / refund_allocations: ledger internals written
  -- exclusively by the definer RPCs — the last direct authenticated write
  -- channel closes (00048/00059 pattern).
  drop policy if exists payment_allocations_insert_own on public.payment_allocations;
  drop policy if exists payment_allocations_update_own on public.payment_allocations;
  drop policy if exists payment_allocations_delete_own on public.payment_allocations;
  drop policy if exists refund_allocations_insert_own on public.refund_allocations;
  drop policy if exists refund_allocations_update_own on public.refund_allocations;
  drop policy if exists refund_allocations_delete_own on public.refund_allocations;
end $$;

revoke insert, update, delete on public.payment_allocations from authenticated;
revoke insert, update, delete on public.refund_allocations from authenticated;

-- ---------------------------------------------------------------------------
-- 7. The retired ownership-transfer workflow becomes unreachable through the
--    API surface (it was never called by the application; its require_admin
--    wall stays as the last line of defense for any future operator use).
-- ---------------------------------------------------------------------------
-- The signature is the one created in 00024:
--     transfer_ownership(p_bmr_id uuid, p_new_owner_customer_id uuid,
--                        p_transfer_date date, p_actor_id uuid, p_notes text)
-- The first 4T draft revoked (uuid, uuid, date, text, uuid) — an overload that
-- has never existed — which aborted every clean replay with
-- "ERROR: function public.transfer_ownership(uuid, uuid, date, text, uuid) does not exist".
-- The revocation is guarded so a database where the retired function was never
-- created (or has already been removed by an operator) still replays cleanly.
do $$
begin
  if to_regprocedure('public.transfer_ownership(uuid, uuid, date, uuid, text)') is not null then
    revoke execute on function public.transfer_ownership(uuid, uuid, date, uuid, text) from authenticated;
    revoke execute on function public.transfer_ownership(uuid, uuid, date, uuid, text) from anon;
  else
    raise notice 'transfer_ownership(uuid,uuid,date,uuid,text) is absent; the retired workflow has no API surface to remove';
  end if;
end $$;
