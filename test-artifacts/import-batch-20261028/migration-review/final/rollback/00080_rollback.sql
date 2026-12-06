-- ============================================================================
-- 00080_rollback.sql
--
-- Reverts 00080_land_registration_deed_authorization_guard.sql.
--
-- Removes the deed-field authorization trigger and its function. The prior
-- transaction UPDATE RLS policy is untouched by 00080 and remains in force.
--
-- Safe/idempotent: drops use IF EXISTS. No data is modified.
-- ============================================================================

drop trigger if exists trg_land_registrations_deed_guard
  on public.land_registrations;

drop function if exists public.land_registrations_deed_guard();
