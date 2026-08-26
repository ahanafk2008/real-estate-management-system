-- 00023: ownership helpers (security definer, granted to authenticated).
--
-- Every financial SECURITY DEFINER function calls one of these helpers at the
-- very top, before any write. They are the only thing standing between a
-- malicious authenticated user and another user's rows once a function is
-- invoked.

create or replace function public.owns_bmr(p_bmr_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.bmr_accounts where id = p_bmr_id and owner_id = auth.uid());
$$;

create or replace function public.owns_customer(p_customer_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.customers where id = p_customer_id and owner_id = auth.uid());
$$;

create or replace function public.owns_project(p_project_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects where id = p_project_id and owner_id = auth.uid());
$$;

create or replace function public.owns_property(p_property_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.properties where id = p_property_id and owner_id = auth.uid());
$$;

create or replace function public.owns_land_registration(p_land_registration_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.land_registrations where id = p_land_registration_id and owner_id = auth.uid());
$$;

create or replace function public.owns_deleted_record(p_deleted_record_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.deleted_records where id = p_deleted_record_id and owner_id = auth.uid());
$$;

-- Generic ownership check by entity: used by the trash restore flow which
-- receives a deleted_records row and a target table name. Resolves the owner
-- by reading the source row's owner_id directly.
create or replace function public.owns_source_row(p_entity_type text, p_entity_id uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_owned boolean;
begin
  if p_entity_type = 'customers' then
    select exists(select 1 from public.customers where id = p_entity_id and owner_id = auth.uid()) into v_owned;
  elsif p_entity_type = 'projects' then
    select exists(select 1 from public.projects where id = p_entity_id and owner_id = auth.uid()) into v_owned;
  elsif p_entity_type = 'properties' then
    select exists(select 1 from public.properties where id = p_entity_id and owner_id = auth.uid()) into v_owned;
  elsif p_entity_type = 'customer_documents' then
    select exists(
      select 1 from public.customer_documents d
        join public.customers c on c.id = d.customer_id
       where d.id = p_entity_id and c.owner_id = auth.uid()
    ) into v_owned;
  elsif p_entity_type = 'bmr_documents' then
    select exists(
      select 1 from public.bmr_documents d
        join public.bmr_accounts b on b.id = d.bmr_id
       where d.id = p_entity_id and b.owner_id = auth.uid()
    ) into v_owned;
  else
    v_owned := false;
  end if;
  return v_owned;
end $$;

-- Restrict to authenticated, deny anon.
do $$
declare f text;
begin
  foreach f in array array[
    'owns_bmr(uuid)',
    'owns_customer(uuid)',
    'owns_project(uuid)',
    'owns_property(uuid)',
    'owns_land_registration(uuid)',
    'owns_deleted_record(uuid)',
    'owns_source_row(text,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;
