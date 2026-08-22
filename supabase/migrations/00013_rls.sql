-- 00013: Row Level Security.
--
-- This is a company-internal system. Access rules:
--   * an authenticated session whose profile exists and is active (is_staff)
--     may READ operational data;
--   * WRITES to tables go through the SECURITY DEFINER financial functions
--     (which themselves require an active ADMIN) and are additionally gated
--     here to ADMIN-only for direct table access;
--   * audit_logs and deleted_records are admin-read only;
--   * there are deliberately NO permissive policies like USING (true) on any
--     sensitive table.
--
-- NOTE: the financial functions bypass RLS (SECURITY DEFINER) and enforce the
-- ADMIN role themselves via public.require_admin().

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.is_active
  );
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles p
     where p.id = auth.uid() and p.is_active and p.role = 'ADMIN'
  );
$$;

-- Security-definer helpers are not PUBLIC-callable; only authenticated sessions
-- (and the RLS policy machinery, which invokes them on the table owner's
-- behalf) may use them.
revoke all on function public.is_staff() from public;
revoke all on function public.is_admin() from public;
grant execute on function public.is_staff() to authenticated;
grant execute on function public.is_admin() to authenticated;

-- profiles: everyone may see the directory of their own row; staff may see the
-- staff directory; only admins may write (role changes stay admin-only).
create policy profiles_select on public.profiles
  for select using (id = auth.uid() or public.is_staff());
create policy profiles_insert_admin on public.profiles
  for insert with check (public.is_admin());
create policy profiles_update_admin on public.profiles
  for update using (public.is_admin()) with check (public.is_admin());
create policy profiles_delete_admin on public.profiles
  for delete using (public.is_admin());

-- Operational tables: staff read, admin write.
do $$
declare t text;
begin
  foreach t in array array[
    'customers', 'nominees', 'projects', 'properties',
    'bmr_accounts', 'bmr_properties', 'installments', 'development_charges',
    'payments', 'payment_allocations', 'refunds', 'refund_allocations',
    'ownership_history', 'customer_documents', 'bmr_documents'
  ]
  loop
    execute format('create policy %I on public.%I for select using (public.is_staff())', t || '_select', t);
    execute format('create policy %I on public.%I for insert with check (public.is_admin())', t || '_insert_admin', t);
    execute format('create policy %I on public.%I for update using (public.is_admin()) with check (public.is_admin())', t || '_update_admin', t);
    execute format('create policy %I on public.%I for delete using (public.is_admin())', t || '_delete_admin', t);
  end loop;
end $$;

-- audit_logs: admin-read only; appends happen through the SECURITY DEFINER
-- financial functions; no update/delete policies exist (immutability trigger
-- guards them as well).
create policy audit_logs_select_admin on public.audit_logs
  for select using (public.is_admin());
create policy audit_logs_insert_staff on public.audit_logs
  for insert with check (public.is_staff());

-- deleted_records: admin-only (both list/restore and purge).
create policy deleted_records_select_admin on public.deleted_records
  for select using (public.is_admin());
create policy deleted_records_insert_admin on public.deleted_records
  for insert with check (public.is_admin());
create policy deleted_records_update_admin on public.deleted_records
  for update using (public.is_admin()) with check (public.is_admin());
create policy deleted_records_delete_admin on public.deleted_records
  for delete using (public.is_admin());
