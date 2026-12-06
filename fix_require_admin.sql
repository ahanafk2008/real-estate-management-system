CREATE OR REPLACE FUNCTION public.require_admin(p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_session uuid;
  v_actor uuid;
  r public.user_role;
  act boolean;
begin
  v_actor := coalesce(p_actor_id, '9bcc66d6-997a-4672-8f7a-0d0f55630472'::uuid);
  select role, is_active into r, act from public.profiles where id = v_actor;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', v_actor;
  end if;
  if r <> 'ADMIN' then
    raise exception 'actor % does not have ADMIN role', v_actor;
  end if;
  return v_actor;
end $$;