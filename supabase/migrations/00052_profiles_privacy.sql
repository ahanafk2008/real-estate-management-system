-- 00052: profiles read-privacy hardening — close the sensitive-PII exposure.
--
-- PROBLEM (confirmed by the security investigation):
--   * 00022 replaced the original staff-directory SELECT policy with
--     profiles_select_own_or_directory ... for select using (true).
--     Combined with the platform default SELECT grants for anon and
--     authenticated, EVERY profiles column — including owner-only PII
--     (phone, recovery_email, recovery_email_verified_at) and lifecycle
--     timestamps — became readable by any anon or authenticated client.
--   * The intended model (docs + the application's own queries, which select
--     only id/full_name/role for directory operations) is: a directory-safe
--     subset for signed-in staff, and owner-only access to sensitive columns.
--
-- ARCHITECTURE — PostgreSQL RLS is row-level, not column-level, so a single
-- policy cannot make phone owner-only while keeping the directory readable.
-- Two explicit access paths therefore replace the blanket USING (true):
--
--   1. OWNER-ONLY path (base table): profiles_select_own binds SELECT to
--      id = auth.uid(). The identity comes from the session JWT (auth.uid()),
--      never from a caller-supplied ID, so no ID spoofing is possible. This
--      already supports every owner-self consumer without further app changes:
--      lib/server/auth.ts (session/account/settings loading), proxy.ts,
--      app/auth/password-verify and app/auth/reset-password all filter
--      .eq("id", <server-resolved session user>), and RLS additionally scopes
--      the result to the owner.
--
--   2. DIRECTORY-SAFE path (view): public.v_profile_directory exposes ONLY
--      id, full_name, role, is_active. A plain (security-definer semantics)
--      view executes with its owner's privileges, so it bypasses the base
--      table's RLS — but the column projection is the privacy boundary:
--      phone / recovery_email / recovery_email_verified_at / created_at /
--      updated_at are physically unreachable through it.
--      security_invoker = true is deliberately NOT used: together with the
--      owner-only SELECT policy above it would collapse the directory to the
--      caller's own row and break audit-actor resolution and the
--      active-admin directory (Settings, refund approval).
--      is_active IS required by an existing caller: listActiveAdmins() filters
--      the active-admin directory on it.
--
--   3. ANON loses every path: no SELECT on the base table, no grant on the
--      view. No legitimate anonymous profile requirement exists in the app.
--
-- UNCHANGED SECURITY CONTROLS (verified intact by the profiles_privacy_test
-- and profile_self_escalation_test suites):
--   * profiles_update_self — self-only profile updates (00022).
--   * trg_profiles_role_is_active_guard — role/is_active anti-escalation
--     trigger (00043).
--   * authenticated DML grants (00016) — the SELECT grant is retained because
--     UPDATE ... WHERE id = auth.uid() requires SELECT on the referenced
--     columns and the owner reads their own row through the base table; RLS
--     scopes every visible row to the owner, so the grant is not broad.

-- 1. Owner-only base-table SELECT ------------------------------------------------
drop policy if exists profiles_select_own_or_directory on public.profiles;
create policy profiles_select_own on public.profiles
  for select using (id = auth.uid());

-- Anonymous callers lose direct access to the base table (authenticated keeps
-- its existing grants; RLS now limits them to the caller's own row).
revoke select on public.profiles from anon;

-- 2. Directory-safe access path ---------------------------------------------------
-- Name checked against the live schema before this migration: the identifier
-- v_profile_directory did not exist (no table, view, or function collision).
drop view if exists public.v_profile_directory;
create view public.v_profile_directory
as
select id, full_name, role, is_active
  from public.profiles;

revoke all on public.v_profile_directory from anon;
grant select on public.v_profile_directory to authenticated;
