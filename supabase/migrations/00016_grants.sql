-- 00016: base table privileges for the `authenticated` role.
--
-- The RLS policies in 00013 gate row access, but PostgREST runs as the
-- `authenticated` role and PostgreSQL requires that role to also hold base
-- DML privileges for policies to take effect. Writes remain ADMIN-only
-- because the 00013 RLS policies use `is_admin()` for insert/update/delete.

grant select, insert, update, delete on
  public.customers, public.nominees, public.projects, public.properties,
  public.bmr_accounts, public.bmr_properties, public.installments,
  public.development_charges, public.payments, public.payment_allocations,
  public.refunds, public.refund_allocations, public.ownership_history,
  public.customer_documents, public.bmr_documents
  to authenticated;

grant select, insert, update, delete on public.profiles to authenticated;

grant select, insert on public.audit_logs to authenticated;

grant select, insert, update, delete on public.deleted_records to authenticated;

grant select on public.v_bmr_ledger, public.v_bmr_refunds, public.v_payment_refunds to authenticated;

grant usage on all sequences in schema public to authenticated;