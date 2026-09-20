
-- ---------------------------------------------------------------------------
-- 8. SIGNUP -> COMPANY MEMBERSHIP (STEP 12).
--    A new profile joins the SOLE ACTIVE organization when exactly one
--    exists; otherwise it stays company_id NULL (fail-closed). No
--    client-supplied company id is ever consulted.
-- ---------------------------------------------------------------------------
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
  v_count int;
begin
  -- The smallest safe company-provisioning mechanism for a single-company
  -- deployment: when the database has EXACTLY ONE active organization, a new
  -- signup is a member of it (the deployment's operator provisioned that one
  -- company; signup cannot create or choose companies). With zero active
  -- companies (fresh database) or several (future multi-company deployment)
  -- the profile stays company-less and fail-closed until an operator or a
  -- future invitation flow assigns membership — never an automatic guess.
  select count(*) into v_count from public.organizations where is_active;
  if v_count = 1 then
    select id into v_org from public.organizations where is_active;
    insert into public.profiles (id, full_name, role, is_active, company_id)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
      'STAFF',
      true,
      v_org
    )
    on conflict (id) do nothing;
  else
    insert into public.profiles (id, full_name, role, is_active)
    values (
      new.id,
      coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
      'STAFF',
      true
    )
    on conflict (id) do nothing;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 9. RPC redefinitions (generated): NORMAL operations only.
--    Each body below is the live definition of the function at migration
--    time with exactly ONE line changed:
--        v_actor := public.require_admin(p_actor_id)
--      -> v_actor := public.require_company_member(p_actor_id)
--    (for early_settlement the assert_active_admin approver check is likewise
--    company-scoped; see its section comment). Destructive RPCs are NOT
--    redefined here — their require_admin() walls stay untouched.
-- ---------------------------------------------------------------------------
