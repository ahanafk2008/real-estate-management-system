-- ============================================================================
-- 00081_rollback.sql
--
-- Reverts 00081_document_parent_lifecycle_guard.sql by restoring the exact
-- pre-00081 INSERT policies from
-- 00070_company_staff_normal_operations.sql:455-467.
--
-- After this rollback:
--   * customer_documents INSERT is owner/company-scoped again, without the
--     live-parent (deleted_at IS NULL) guard;
--   * bmr_documents INSERT is owner/company-scoped again, without the
--     CANCELLED-status guard.
--
-- Safe/idempotent: policies are dropped with IF EXISTS before recreation.
-- No data is modified. Re-apply 00081 to restore the stricter guards.
-- ============================================================================

do $$
begin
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
