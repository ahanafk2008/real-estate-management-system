-- 00019: Atomic removal functions for customers, projects, properties, documents.
-- Every removal runs as ONE PostgreSQL transaction: re-checks dependencies,
-- performs cascade removals, marks target removed, creates deleted_records,
-- and writes audit log. Full rollback on any failure.

-- ---------------------------------------------------------------------------
-- remove_customer — Atomic customer removal with dependency enforcement
-- ---------------------------------------------------------------------------
create or replace function public.remove_customer(
  p_customer_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_customer jsonb;
  v_bmr_active_count int;
  v_ownership_current_count int;
  v_nominee_active_count int;
  v_doc_current_count int;
  v_nominee_ids uuid[];
  v_doc_ids uuid[];
begin
  -- 1. Authenticate actor (must be active ADMIN matching auth.uid())
  v_actor := public.require_admin(p_actor_id);

  -- 2. Lock and load the target customer
  select to_jsonb(c) into v_customer
  from public.customers c
  where c.id = p_customer_id
  for update;

  if v_customer is null then
    raise exception 'remove_customer: customer % does not exist', p_customer_id;
  end if;

  if (v_customer->>'deleted_at') is not null then
    raise exception 'remove_customer: customer % is already removed', p_customer_id;
  end if;

  -- 3. RE-CHECK dependencies immediately before mutation (stale UI prevention)
  select count(*) into v_bmr_active_count
  from public.bmr_accounts
  where customer_id = p_customer_id and status = 'ACTIVE';

  if v_bmr_active_count > 0 then
    raise exception 'remove_customer: customer has % active BMR account(s); cannot remove', v_bmr_active_count;
  end if;

  select count(*) into v_ownership_current_count
  from public.ownership_history
  where owner_customer_id = p_customer_id and valid_to is null;

  if v_ownership_current_count > 0 then
    raise exception 'remove_customer: customer has % current ownership record(s); ownership must be transferred first', v_ownership_current_count;
  end if;

  -- 4. Capture cascade targets (active nominees and current documents)
  select array_agg(id) into v_nominee_ids
  from public.nominees
  where customer_id = p_customer_id and deleted_at is null;

  select array_agg(id) into v_doc_ids
  from public.customer_documents
  where customer_id = p_customer_id and is_current = true;

  -- 5. Perform cascade removals
  if v_nominee_ids is not null and array_length(v_nominee_ids, 1) > 0 then
    update public.nominees
    set deleted_at = now(), deleted_by = v_actor
    where id = any(v_nominee_ids);
  end if;

  if v_doc_ids is not null and array_length(v_doc_ids, 1) > 0 then
    update public.customer_documents
    set is_current = false, deleted_at = now(), deleted_by = v_actor
    where id = any(v_doc_ids);
  end if;

  -- 6. Mark customer as removed (soft-delete)
  update public.customers
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_actor
  where id = p_customer_id;

  -- 7. Create deleted_records restore payload (original data without deleted_at/deleted_by)
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  values ('customers', p_customer_id, v_customer - 'deleted_at' - 'deleted_by', v_actor);

  -- 8. Write audit log
  perform public.write_audit(
    v_actor, 'REMOVE', 'customers', p_customer_id,
    'customer ' || (v_customer->>'full_name') || ' removed',
    v_customer,
    jsonb_build_object(
      'status', 'ARCHIVED',
      'deleted_at', now(),
      'deleted_by', v_actor,
      'cascade_removed_nominees', coalesce(array_length(v_nominee_ids, 1), 0),
      'cascade_removed_documents', coalesce(array_length(v_doc_ids, 1), 0)
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- remove_project — Atomic project removal with dependency enforcement
-- ---------------------------------------------------------------------------
create or replace function public.remove_project(
  p_project_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_project jsonb;
  v_bmr_active_count int;
  v_prop_booked_count int;
  v_prop_sold_count int;
  v_prop_available_ids uuid[];
begin
  v_actor := public.require_admin(p_actor_id);

  select to_jsonb(p) into v_project
  from public.projects p
  where p.id = p_project_id
  for update;

  if v_project is null then
    raise exception 'remove_project: project % does not exist', p_project_id;
  end if;

  if (v_project->>'deleted_at') is not null then
    raise exception 'remove_project: project % is already removed', p_project_id;
  end if;

  if (v_project->>'status') = 'ARCHIVED' then
    raise exception 'remove_project: project % is already archived', p_project_id;
  end if;

  -- RE-CHECK dependencies immediately before mutation
  select count(*) into v_bmr_active_count
  from public.bmr_accounts
  where project_id = p_project_id and status = 'ACTIVE';

  if v_bmr_active_count > 0 then
    raise exception 'remove_project: project has % active BMR account(s); all BMRs must be cancelled first', v_bmr_active_count;
  end if;

  select count(*) into v_prop_booked_count
  from public.properties
  where project_id = p_project_id and status = 'BOOKED' and deleted_at is null;

  if v_prop_booked_count > 0 then
    raise exception 'remove_project: project has % booked propert(ies); linked BMRs must be cancelled first', v_prop_booked_count;
  end if;

  select count(*) into v_prop_sold_count
  from public.properties
  where project_id = p_project_id and status = 'SOLD' and deleted_at is null;

  if v_prop_sold_count > 0 then
    raise exception 'remove_project: project has % sold propert(ies) with completed BMRs; these are permanent records', v_prop_sold_count;
  end if;

  -- Capture available properties for cascade removal
  select array_agg(id) into v_prop_available_ids
  from public.properties
  where project_id = p_project_id and status = 'AVAILABLE' and deleted_at is null;

  -- Cascade remove available properties
  if v_prop_available_ids is not null and array_length(v_prop_available_ids, 1) > 0 then
    update public.properties
    set deleted_at = now(), deleted_by = v_actor
    where id = any(v_prop_available_ids);

    -- Create deleted_records for each cascade-removed property
    insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
    select 'properties', p.id, to_jsonb(p) - 'deleted_at' - 'deleted_by', v_actor
    from public.properties p
    where p.id = any(v_prop_available_ids);
  end if;

  -- Mark project as removed
  update public.projects
  set status = 'ARCHIVED', deleted_at = now(), deleted_by = v_actor
  where id = p_project_id;

  -- Create deleted_records restore payload
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  values ('projects', p_project_id, v_project - 'deleted_at' - 'deleted_by', v_actor);

  -- Write audit log
  perform public.write_audit(
    v_actor, 'REMOVE', 'projects', p_project_id,
    'project ' || (v_project->>'name') || ' removed',
    v_project,
    jsonb_build_object(
      'status', 'ARCHIVED',
      'deleted_at', now(),
      'deleted_by', v_actor,
      'cascade_removed_properties', coalesce(array_length(v_prop_available_ids, 1), 0)
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- remove_property — Atomic property removal with dependency enforcement
-- ---------------------------------------------------------------------------
create or replace function public.remove_property(
  p_property_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_property jsonb;
  v_bmr_active_link_count int;
  v_bmr_total_link_count int;
  v_prop_status text;
begin
  v_actor := public.require_admin(p_actor_id);

  select to_jsonb(p) into v_property
  from public.properties p
  where p.id = p_property_id
  for update;

  if v_property is null then
    raise exception 'remove_property: property % does not exist', p_property_id;
  end if;

  if (v_property->>'deleted_at') is not null then
    raise exception 'remove_property: property % is already removed', p_property_id;
  end if;

  v_prop_status := v_property->>'status';

  -- RE-CHECK: must be AVAILABLE
  if v_prop_status <> 'AVAILABLE' then
    raise exception 'remove_property: property % is % (only AVAILABLE properties can be removed)', p_property_id, v_prop_status;
  end if;

  -- RE-CHECK: no active BMR links
  select count(*) into v_bmr_active_link_count
  from public.bmr_properties
  where property_id = p_property_id and status = 'ACTIVE';

  if v_bmr_active_link_count > 0 then
    raise exception 'remove_property: property % has % active BMR link(s); BMR(s) must be cancelled first', p_property_id, v_bmr_active_link_count;
  end if;

  -- RE-CHECK: no BMR history at all (even cancelled/completed)
  select count(*) into v_bmr_total_link_count
  from public.bmr_properties
  where property_id = p_property_id;

  if v_bmr_total_link_count > 0 then
    raise exception 'remove_property: property % has BMR history (% link(s)); cannot be removed', p_property_id, v_bmr_total_link_count;
  end if;

  -- Mark property as removed (soft-delete)
  update public.properties
  set deleted_at = now(), deleted_by = v_actor
  where id = p_property_id;

  -- Create deleted_records restore payload
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  values ('properties', p_property_id, v_property - 'deleted_at' - 'deleted_by', v_actor);

  -- Write audit log
  perform public.write_audit(
    v_actor, 'REMOVE', 'properties', p_property_id,
    'property ' || (v_property->>'plot_number') || ' removed',
    v_property,
    jsonb_build_object('status', v_prop_status, 'deleted_at', now(), 'deleted_by', v_actor)
  );
end $$;

-- ---------------------------------------------------------------------------
-- remove_customer_document — Atomic customer document removal
-- ---------------------------------------------------------------------------
create or replace function public.remove_customer_document(
  p_document_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_document jsonb;
begin
  v_actor := public.require_admin(p_actor_id);

  select to_jsonb(d) into v_document
  from public.customer_documents d
  where d.id = p_document_id
  for update;

  if v_document is null then
    raise exception 'remove_customer_document: document % does not exist', p_document_id;
  end if;

  if (v_document->>'deleted_at') is not null then
    raise exception 'remove_customer_document: document % is already removed', p_document_id;
  end if;

  -- Mark document as removed (soft-delete, versioned)
  update public.customer_documents
  set is_current = false, deleted_at = now(), deleted_by = v_actor
  where id = p_document_id;

  -- Create deleted_records restore payload
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  values ('customer_documents', p_document_id, v_document - 'deleted_at' - 'deleted_by', v_actor);

  -- Write audit log
  perform public.write_audit(
    v_actor, 'REMOVE', 'customer_documents', p_document_id,
    'customer document ' || (v_document->>'original_filename') || ' removed',
    v_document,
    jsonb_build_object('is_current', false, 'deleted_at', now(), 'deleted_by', v_actor)
  );
end $$;

-- ---------------------------------------------------------------------------
-- remove_bmr_document — Atomic BMR document removal
-- ---------------------------------------------------------------------------
create or replace function public.remove_bmr_document(
  p_document_id uuid,
  p_actor_id uuid
)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_document jsonb;
begin
  v_actor := public.require_admin(p_actor_id);

  select to_jsonb(d) into v_document
  from public.bmr_documents d
  where d.id = p_document_id
  for update;

  if v_document is null then
    raise exception 'remove_bmr_document: document % does not exist', p_document_id;
  end if;

  if (v_document->>'deleted_at') is not null then
    raise exception 'remove_bmr_document: document % is already removed', p_document_id;
  end if;

  -- Mark document as removed (soft-delete, versioned)
  update public.bmr_documents
  set is_current = false, deleted_at = now(), deleted_by = v_actor
  where id = p_document_id;

  -- Create deleted_records restore payload
  insert into public.deleted_records (entity_type, entity_id, restore_payload, deleted_by)
  values ('bmr_documents', p_document_id, v_document - 'deleted_at' - 'deleted_by', v_actor);

  -- Write audit log
  perform public.write_audit(
    v_actor, 'REMOVE', 'bmr_documents', p_document_id,
    'bmr document ' || (v_document->>'original_filename') || ' removed',
    v_document,
    jsonb_build_object('is_current', false, 'deleted_at', now(), 'deleted_by', v_actor)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Execution permissions
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'remove_customer(uuid,uuid)',
    'remove_project(uuid,uuid)',
    'remove_property(uuid,uuid)',
    'remove_customer_document(uuid,uuid)',
    'remove_bmr_document(uuid,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;