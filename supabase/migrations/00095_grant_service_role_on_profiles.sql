-- ---------------------------------------------------------------------------
-- 00095: Grant service_role permissions on profiles table for MFA enrollment.
-- ---------------------------------------------------------------------------
-- 
-- The service_role (used by server-side code via SUPABASE_SERVICE_ROLE_KEY)
-- needs explicit grants on the profiles table to update the mfa_enrolled_at
-- marker during MFA enrollment (completeTotpEnrollment) and MFA disable.
-- 
-- While service_role has BYPASSRLS which bypasses RLS, it still requires
-- base table privileges (SELECT, INSERT, UPDATE, DELETE) which are not
-- granted by default. The existing grants (00016) only cover the
-- authenticated role.
-- ---------------------------------------------------------------------------

grant select, insert, update, delete on public.profiles to service_role;

-- Also ensure service_role can execute the trigger function
grant execute on function public.profiles_role_is_active_guard() to service_role;
