DROP FUNCTION IF EXISTS public.write_audit(uuid,text,text,uuid,text,jsonb,jsonb);

CREATE FUNCTION public.write_audit(
  p_actor_id uuid,
  p_action text,
  p_entity_type text,
  p_entity_id uuid,
  p_summary text,
  p_old_values jsonb default null,
  p_new_values jsonb default null
)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $$
declare
  v_audit_id uuid;
  v_company_id uuid;
begin
  select company_id into v_company_id from public.profiles where id = p_actor_id;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, summary, old_values, new_values, owner_id, company_id)
  values (p_actor_id, p_action, p_entity_type, p_entity_id, p_summary, p_old_values, p_new_values, p_actor_id, v_company_id)
  returning id into v_audit_id;
  return v_audit_id;
end $$;