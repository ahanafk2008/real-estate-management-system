-- 00037: edit financials — server-authoritative edit functions for each
-- ledger payable category. Follows the exact architecture of
-- edit_registration_charge (00036): definitions editable, paid_amount preserved,
-- amount cannot drop below paid_amount, every change audited.
--
-- Categories:
--   * Booking Money        → bmr_properties.booking_money_amount (per plot)
--   * Development Charges  → development_charges.amount_due
--   * Installments         → installment schedule (regenerate unpaid)
--   * Registration Charges → registration_charges.amount (already has edit_registration_charge)

-- ---------------------------------------------------------------------------
-- edit_development_charge — charge DEFINITIONS are re-editable (mirrors
-- edit_registration_charge). Posted payments are never touched; existing
-- allocations are never rewritten; the paid_amount cache is preserved and the
-- outstanding balance is re-derived from the authoritative ledger. An amount
-- below the already-paid amount is rejected — lowering a payable after money
-- arrived requires the controlled correction/refund workflow. Every edit
-- records previous value, new value, actor and reason in audit_logs.
-- ---------------------------------------------------------------------------
create or replace function public.edit_development_charge(
  p_charge_id uuid,
  p_label text,
  p_amount_due numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_old jsonb;
  v_bmr_id uuid;
  v_number integer;
  v_paid numeric(14, 2);
begin
  v_actor := public.require_admin(p_actor_id);
  select bmr_id, paid_amount, to_jsonb(dc) into v_bmr_id, v_paid, v_old
    from public.development_charges dc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'edit_development_charge: development charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_development_charge: development charge % is not owned by the authenticated user', p_charge_id;
  end if;
  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_amount_due is null or p_amount_due <= 0 then
    raise exception 'edit_development_charge: amount must be positive';
  end if;
  if p_amount_due < v_paid then
    raise exception 'edit_development_charge: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_amount_due, v_paid;
  end if;

  update public.development_charges
     set label = p_label,
         amount_due = p_amount_due,
         updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'development_charges', p_charge_id,
    'development charge on BMR ' || v_number || ' updated'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    v_old,
    jsonb_build_object('label', p_label, 'amount_due', p_amount_due)
  );
end $$;

-- ---------------------------------------------------------------------------
-- edit_bmr_property_booking_money — booking money amount per plot link.
-- The bmr_properties.booking_money_amount is immutable by guard (00011) to
-- protect payment allocation integrity. This function provides the controlled
-- pathway: it cancels the existing link (only if unpaid) and creates a new
-- one with the corrected amount. If payments exist, the amount cannot be
-- reduced below paid; increasing is allowed. Every change is audited.
-- ---------------------------------------------------------------------------
create or replace function public.edit_bmr_property_booking_money(
  p_bmr_property_id uuid,
  p_booking_money_amount numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_old jsonb;
  v_bmr_id uuid;
  v_number integer;
  v_paid numeric(14, 2);
  v_property_id uuid;
  v_booking_date date;
  v_new_bp_id uuid;
  v_new_property_status text;
begin
  v_actor := public.require_admin(p_actor_id);
  select bmr_id, property_id, booking_date, booking_money_amount, booking_money_received, to_jsonb(bp)
    into v_bmr_id, v_property_id, v_booking_date, v_paid, v_old
    from public.bmr_properties bp where id = p_bmr_property_id for update;
  if v_bmr_id is null then
    raise exception 'edit_bmr_property_booking_money: bmr_property % does not exist', p_bmr_property_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_bmr_property_booking_money: bmr_property % is not owned by the authenticated user', p_bmr_property_id;
  end if;
  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_booking_money_amount is null or p_booking_money_amount <= 0 then
    raise exception 'edit_bmr_property_booking_money: amount must be positive';
  end if;
  if p_booking_money_amount < v_paid then
    raise exception 'edit_bmr_property_booking_money: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_booking_money_amount, v_paid;
  end if;

  -- If amount is unchanged, just update notes/audit and return same id
  if p_booking_money_amount = (v_old->>'booking_money_amount')::numeric then
    update public.bmr_properties
       set notes = coalesce(notes, '') || case when p_reason is null or p_reason = '' then '' else ' | ' || p_reason end,
           updated_by = v_actor
     where id = p_bmr_property_id;
    perform public.write_audit(
      v_actor, 'UPDATE', 'bmr_properties', p_bmr_property_id,
      'booking money on BMR ' || v_number || ' reaffirmed'
        || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
      v_old,
      jsonb_build_object('booking_money_amount', p_booking_money_amount)
    );
    return p_bmr_property_id;
  end if;

  -- Cancel the old link (status -> CANCELLED). This is only allowed if no
  -- payments have been allocated, OR if the new amount >= paid (validated above).
  -- The guard (00011) allows status change to CANCELLED.
  update public.bmr_properties
     set status = 'CANCELLED', updated_by = v_actor
   where id = p_bmr_property_id;

  -- Create new link with corrected amount
  insert into public.bmr_properties (bmr_id, property_id, status, booking_date, booking_money_amount, booking_money_received, notes)
  values (v_bmr_id, v_property_id, 'ACTIVE', v_booking_date, p_booking_money_amount, v_paid,
          'Corrected from ' || (v_old->>'booking_money_amount') || ' to ' || p_booking_money_amount
          || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end)
  returning id into v_new_bp_id;

  -- Property status remains BOOKED (it was already BOOKED from the original link)

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_properties', v_new_bp_id,
    'booking money on BMR ' || v_number || ' corrected'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    v_old,
    jsonb_build_object('booking_money_amount', p_booking_money_amount, 'previous_bp_id', p_bmr_property_id, 'new_bp_id', v_new_bp_id)
  );

  return v_new_bp_id;
end $$;

-- ---------------------------------------------------------------------------
-- edit_installment_schedule — change the installment amount for a BMR.
-- The installments.amount column is immutable by guard (00011) to protect
-- payment allocation integrity. This function provides the controlled
-- pathway: it cancels all UNPAID installments and regenerates the schedule
-- with the new amount. Paid installments are preserved with their original
-- amounts. The BMR's installment_amount column is updated to the new value.
-- Every change is audited.
-- ---------------------------------------------------------------------------
create or replace function public.edit_installment_schedule(
  p_bmr_id uuid,
  p_installment_amount numeric(14, 2),
  p_reason text default null,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bmr jsonb;
  v_number integer;
  v_old_amount numeric(14, 2);
  v_paid_count int;
  v_unpaid_count int;
  i int;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'edit_installment_schedule: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select to_jsonb(b), installment_amount into v_bmr, v_old_amount
    from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'edit_installment_schedule: BMR % does not exist', p_bmr_id;
  end if;
  v_number := v_bmr->>'bmr_number';
  if p_installment_amount is null or p_installment_amount <= 0 then
    raise exception 'edit_installment_schedule: installment amount must be positive';
  end if;
  if p_installment_amount = v_old_amount then
    raise exception 'edit_installment_schedule: new amount equals current amount; no change needed';
  end if;

  -- Check paid installments - they keep their original amount
  select count(*) into v_paid_count
    from public.installments
   where bmr_id = p_bmr_id and paid_amount > 0 and status <> 'CANCELLED';
  select count(*) into v_unpaid_count
    from public.installments
   where bmr_id = p_bmr_id and paid_amount = 0 and status <> 'CANCELLED';

  -- Cancel unpaid installments
  update public.installments
     set status = 'CANCELLED', updated_by = v_actor
   where bmr_id = p_bmr_id and paid_amount = 0 and status <> 'CANCELLED';

  -- Regenerate unpaid installments with new amount
  for i in 1..50 loop
    -- Only create if this installment_no doesn't already have a PAID one
    if not exists (
      select 1 from public.installments
       where bmr_id = p_bmr_id and installment_no = i and paid_amount > 0 and status <> 'CANCELLED'
    ) then
      insert into public.installments (bmr_id, installment_no, amount, status, paid_amount, created_by, updated_by)
      values (p_bmr_id, i, p_installment_amount, 'ACTIVE', 0, v_actor, v_actor);
    end if;
  end loop;

  -- Update BMR's installment_amount
  update public.bmr_accounts
     set installment_amount = p_installment_amount, updated_at = now()
   where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'installments', p_bmr_id,
    'installment schedule on BMR ' || v_number || ' regenerated from ৳' || v_old_amount || ' to ৳' || p_installment_amount
      || ' (' || v_paid_count || ' paid preserved, ' || v_unpaid_count || ' unpaid regenerated)'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    jsonb_build_object('old_installment_amount', v_old_amount, 'paid_preserved', v_paid_count, 'unpaid_regenerated', v_unpaid_count),
    jsonb_build_object('new_installment_amount', p_installment_amount)
  );
end $$;

-- ---------------------------------------------------------------------------
-- Execution permissions
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'edit_development_charge(uuid,text,numeric,text,uuid)',
    'edit_bmr_property_booking_money(uuid,numeric,text,uuid)',
    'edit_installment_schedule(uuid,numeric,text,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;