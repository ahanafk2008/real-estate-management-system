-- ============================================================================
-- 00081: document parent lifecycle authorization (Part 2.7, narrow).
--
-- Tightens the existing document INSERT policies so the DATABASE enforces
-- the approved parent-lifecycle rules even for direct authenticated
-- PostgREST INSERTs that bypass the application routes:
--
--   * customer_documents: the parent customer must exist, be authorized by
--     the existing owner/company rule, AND have deleted_at IS NULL.
--     Soft-deleted customers must not receive new document metadata.
--   * bmr_documents: the parent BMR must exist, be authorized by the
--     existing owner/company rule, AND have status <> 'CANCELLED'.
--     CANCELLED BMRs must not receive new document metadata. COMPLETED BMRs
--     remain eligible (only CANCELLED is excluded).
--
-- Preservation (explicit non-goals):
--   * Owner/company semantics are unchanged: the existing predicate
--     (owner_id = auth.uid() OR company_id = current_company_id()) is kept
--     verbatim; only the lifecycle conjunct is added.
--   * NULL status safety: `b.status <> 'CANCELLED'` evaluates to NULL (not
--     true) when status is NULL, so a NULL status can never pass the WITH
--     CHECK. The column is NOT NULL in practice; this is defense in depth.
--     `IS DISTINCT FROM` is deliberately NOT used because it would let NULL
--     pass.
--   * No SELECT/UPDATE/DELETE policy is touched. UPDATE stays owner-scoped
--     (00022), DELETE stays ADMIN-only (00070), SELECT stays company-scoped
--     (00068). Versioning (set_document_version), metadata immutability
--     (documents_guard), removal RPCs and audit/trash behavior are untouched.
--   * Storage key format, Storage RLS, uploader-prefix checks and cleanup
--     strategy are untouched in this stage.
-- ============================================================================

do $$
begin
  -- customer_documents: existing owner/company rule + live-parent guard.
  drop policy if exists customer_documents_insert_own on public.customer_documents;
  create policy customer_documents_insert_own on public.customer_documents
    for insert with check (exists (
      select 1 from public.customers c
       where c.id = customer_documents.customer_id
         and (c.owner_id = auth.uid() or c.company_id = public.current_company_id())
         and c.deleted_at is null));

  -- bmr_documents: existing owner/company rule + not-cancelled guard.
  -- COMPLETED (and ACTIVE) pass; CANCELLED and NULL fail.
  drop policy if exists bmr_documents_insert_own on public.bmr_documents;
  create policy bmr_documents_insert_own on public.bmr_documents
    for insert with check (exists (
      select 1 from public.bmr_accounts b
       where b.id = bmr_documents.bmr_id
         and (b.owner_id = auth.uid() or b.company_id = public.current_company_id())
         and b.status <> 'CANCELLED'));
end $$;
