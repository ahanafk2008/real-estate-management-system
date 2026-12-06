CREATE OR REPLACE FUNCTION public.current_company_id()
 RETURNS uuid
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $$
  select company_id from public.profiles where id = '9bcc66d6-997a-4672-8f7a-0d0f55630472' and is_active
$$;