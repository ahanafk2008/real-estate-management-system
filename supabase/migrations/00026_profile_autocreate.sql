-- 00026: auto-create a profiles row for every new auth.users.
--
-- One trigger covers email/password signups AND Google OAuth, because both
-- land in auth.users. The trigger is SECURITY DEFINER so it can write to
-- public.profiles regardless of the calling session's role.
--
-- The profile is the single piece of data created at signup. The trigger
-- must NOT create any business rows (projects, customers, etc.). The
-- application keeps the profile updated (name, phone, etc.) after the
-- initial insert.
--
-- Conflict handling: if a profile already exists for the new auth user
-- (e.g. created by the application via service role before the trigger
-- fires), the trigger is a no-op. ON CONFLICT DO NOTHING enforces this.

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, full_name, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    'ADMIN',
    true
  )
  on conflict (id) do nothing;
  return new;
end $$;

-- The trigger must be created defensively (it lives in the auth schema,
-- which may not be present in plain PostgreSQL).
do $$
begin
  if to_regclass('auth.users') is not null then
    drop trigger if exists on_auth_user_created on auth.users;
    create trigger on_auth_user_created
      after insert on auth.users
      for each row execute function public.handle_new_user();
  end if;
end $$;
