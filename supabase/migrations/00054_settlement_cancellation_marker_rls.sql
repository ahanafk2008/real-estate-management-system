-- 00054: Enable RLS on settlement_cancellation_marker (security remediation).
--
-- The settlement_cancellation_marker table is a transaction-scoped control table
-- used exclusively by the SECURITY DEFINER cancel_settlement function. It is
-- inserted at transaction start, read by trigger guards (bmr_accounts_guard,
-- bmr_properties_guard, properties_guard) to permit the narrow COMPLETED->ACTIVE
-- and SOLD->BOOKED exception transitions, and deleted before the function returns.
-- The table never persists data and is not business data.
--
-- Current state (from 00047):
--   * relrowsecurity = false
--   * GRANT SELECT to authenticated, service_role
--   * No RLS policies
--   * Only the table owner (postgres) writes via cancel_settlement (SECURITY DEFINER)
--
-- Fix:
--   * Enable RLS
--   * Add SELECT policy for authenticated users matching the existing grant and
--     the per-user RLS model (is_staff()). Triggers fired by direct authenticated
--     writes (e.g., ADMIN updating properties via column grant) run as the
--     authenticated user and need to read the marker.
--   * No INSERT/UPDATE/DELETE policies for authenticated - the SECURITY DEFINER
--     cancel_settlement function (owned by postgres) bypasses RLS entirely.
--   * postgres / service_role (BYPASSRLS) / table owner retain full access.

alter table public.settlement_cancellation_marker enable row level security;

-- SELECT policy: triggers run as the role performing DML on guarded tables.
-- Only staff (active ADMIN/STAFF profiles) can trigger the guards that read
-- this marker (via property UPDATE column grant, which is admin-gated in the
-- service layer). This matches the operational table pattern in 00013.
create policy settlement_cancellation_marker_select_staff
  on public.settlement_cancellation_marker
  for select
  using (public.is_staff());

-- No write policies for authenticated: cancel_settlement is SECURITY DEFINER
-- owned by postgres, which bypasses RLS. Direct authenticated writes must
-- remain impossible (defense in depth if privileges are ever re-granted).