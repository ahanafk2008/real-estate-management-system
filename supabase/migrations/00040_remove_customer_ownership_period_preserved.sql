-- 00040: Customer removal — ownership periods are preserved history, not a blocker.
--
-- AUDIT (this replaces the WIP "reword" draft of this migration):
--   The "Current Ownership Records" blocker was NOT an independent constraint.
--   * bmr_accounts.customer_id is a cache of ownership_history's current owner
--     (00011: trg_sync_bmr_current_owner + trg_verify_bmr_customer_cache), so an
--     open ownership period is the SAME relationship as "customer is the account
--     holder of a BMR".
--   * For ACTIVE BMRs that fact is already enforced by the "active BMR" removal
--     check, so the ownership check was a duplicate of the real blocker.
--   * For CANCELLED/COMPLETED BMRs the ownership period stays open forever:
--     cancel_bmr / early_settlement never close a period, and the only closer was
--     the Ownership Transfer workflow, which the client has retired (Land
--     Registration is the registration/ownership workflow). Keeping the check
--     meant any customer who ever had a BMR could never be removed.
--   * Removal is a SOFT delete (status ARCHIVED + deleted_at + deleted_records +
--     audit). Ownership periods, BMRs, payments and land registrations all stay
--     intact and restore works, so removing the check breaks no FK or history.
--
-- Therefore remove_customer below drops the open-ownership check entirely.
-- Ownership records remain immutable financial/legal history (00011 no-delete
-- trigger, 00009 partial unique index) and are reported as PRESERVED by the
-- removal dependency UI.
--
-- Logic is otherwise identical to 00019/00024 (atomic transaction, cascade of
-- active nominees + current documents, deleted_records payload, audit row).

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

  -- 3. RE-CHECK dependencies immediately before mutation (stale UI prevention).
  -- The only customer-removal blocker is an ACTIVE BMR. Open ownership periods
  -- are preserved history (see header); ownership_history is immutable anyway.
  select count(*) into v_bmr_active_count
  from public.bmr_accounts
  where customer_id = p_customer_id and status = 'ACTIVE';

  if v_bmr_active_count > 0 then
    raise exception 'remove_customer: customer has % active BMR account(s); cannot remove', v_bmr_active_count;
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

  -- 7. Create deleted_records restore payload (original data w/o deleted columns)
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

-- Execution permissions (same rule as every other SECURITY DEFINER function).
do $$
declare f text;
begin
  foreach f in array array['remove_customer(uuid,uuid)']
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;