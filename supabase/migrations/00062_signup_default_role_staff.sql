-- 00062: new signups default to STAFF (fixes MFA rollout problem).
--
-- Migration 00026's handle_new_user() inserted every auto-created profile as
-- 'ADMIN'. Because ADMIN accounts are mandatorily routed into MFA enrollment
-- (proxy.ts / requireAdmin), every Google OAuth or email signup was
-- immediately forced into MFA setup.
--
-- This migration changes ONLY the default role for NEW signups:
--   * new users default to 'STAFF' (MFA optional, promoted explicitly)
--   * existing profiles (including the seeded admin account) are untouched
--   * requireAdmin() protection is untouched — ADMIN remains a promoted role
-- The trigger itself (on_auth_user_created) already exists from 00026 and is
-- left as-is.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'STAFF',
    true
  )
  on conflict (id) do nothing;
  return new;
end $$;