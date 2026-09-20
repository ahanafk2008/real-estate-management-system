
-- ---------------------------------------------------------------------------
-- 2. Company attachment on INSERT (fail-closed for company-less sessions).
-- ---------------------------------------------------------------------------
create or replace function public.company_id_insert_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if new.company_id is not null then
    return new;
  end if;
  new.company_id := public.current_company_id();
  if new.company_id is not null then
    return new;
  end if;
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  raise exception '%: a session without company membership cannot create business records', tg_table_name;
end $$;

-- ---------------------------------------------------------------------------
-- 3. owner_id is immutable on every root table (required by the relaxed
--    company-scoped UPDATE policies below; mirrors 00021's bmr_accounts rule).
-- ---------------------------------------------------------------------------
create or replace function public.owner_id_immutable_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if new.owner_id is not distinct from old.owner_id then
    return new;
  end if;
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  raise exception '%: owner_id is immutable; a record cannot be transferred between users', tg_table_name;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Soft delete / restore is a destructive state change: ADMIN only on the
--    direct path (the definer removal RPCs and trash tooling run as the
--    trusted owner and are unaffected; an ADMIN's own session passes
--    is_company_admin()).
-- ---------------------------------------------------------------------------
create or replace function public.deleted_at_state_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if new.deleted_at is not distinct from old.deleted_at then
    return new;
  end if;
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  if public.is_company_admin() then
    return new;
  end if;
  raise exception '%: soft delete/restore is a destructive operation reserved for ADMIN', tg_table_name;
end $$;

-- ---------------------------------------------------------------------------
-- 5. Lifecycle/financial columns are ADMIN-only on the DIRECT write path
--    (bmr_accounts status + cancellation, property status, plot-link status
--    and booking money). Normal STAFF work flows through the definer RPCs,
--    which run as the trusted owner and bypass these guards.
-- ---------------------------------------------------------------------------
create or replace function public.lifecycle_state_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'bmr_accounts' then
    if new.status is not distinct from old.status
       and new.cancelled_at is not distinct from old.cancelled_at then
      return new;
    end if;
  elsif tg_table_name = 'properties' then
    if new.status is not distinct from old.status
       and new.deleted_at is not distinct from old.deleted_at then
      return new;
    end if;
  else -- bmr_properties
    if new.status is not distinct from old.status
       and new.booking_money_amount is not distinct from old.booking_money_amount
       and new.booking_money_received is not distinct from old.booking_money_received then
      return new;
    end if;
  end if;
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  if public.is_company_admin() then
    return new;
  end if;
  raise exception '%: lifecycle/financial state changes are destructive operations reserved for ADMIN', tg_table_name;
end $$;

-- ---------------------------------------------------------------------------
-- 5b. development_charges definitions are re-editable per the 00037 contract
--     (mirrors 00036's registration_charges_guard): charge identity (bmr_id,
--     bmr_property_id) stays immutable, the no-revival rule stays, and
--     amount_due can never drop below the ledger-paid amount. 00011's blanket
--     amount_due freeze predated 00037 and contradicted both its documented
--     contract ("definitions editable, paid_amount preserved") and 00036's
--     precedent, which made edit_development_charge abort for every caller.
-- ---------------------------------------------------------------------------
create or replace function public.development_charges_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
declare p_bmr uuid;
begin
  if tg_op = 'UPDATE' then
    if new.bmr_id is distinct from old.bmr_id
       or new.bmr_property_id is distinct from old.bmr_property_id then
      raise exception 'development_charges: charge identity is immutable';
    end if;
    if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
      raise exception 'development_charges: a cancelled charge cannot be reactivated';
    end if;
    if new.amount_due < new.paid_amount then
      raise exception 'development_charges: amount_due (%) cannot go below the already-paid amount (%); use the controlled correction/refund workflow', new.amount_due, new.paid_amount;
    end if;
  end if;
  if new.bmr_property_id is not null then
    select bmr_id into p_bmr from public.bmr_properties where id = new.bmr_property_id;
    if p_bmr is null or p_bmr <> new.bmr_id then
      raise exception 'development_charges: bmr_property_id must belong to the same BMR';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_dev_charges_guard on public.development_charges;
create trigger trg_dev_charges_guard before insert or update on public.development_charges
for each row execute function public.development_charges_guard();

-- ---------------------------------------------------------------------------
-- 5b. 00047 guard redefinitions with the same trusted-infra escape. 00047 froze
--     bmr_accounts.installment_amount and bmr_properties.booking_money_amount
--     with no definer escape, which made the (already transformed) definer RPCs
--     edit_installment_schedule and edit_bmr_property_booking_money abort for
--     EVERY caller — the same broken-since-birth class as the 00011
--     development-charge freeze above. The invariants below are 00047's,
--     preserved verbatim; the only addition is the trusted-infra escape, so
--     direct non-trusted writes keep every 00047 rule exactly as before.
-- ---------------------------------------------------------------------------
create or replace function public.bmr_accounts_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  if new.bmr_number is distinct from old.bmr_number
     or new.generated_at is distinct from old.generated_at
     or new.installment_count is distinct from old.installment_count
     or new.installment_amount is distinct from old.installment_amount then
    raise exception 'bmr_accounts: business identity and installment terms are immutable after creation';
  end if;
  if new.owner_id is distinct from old.owner_id then
    raise exception 'bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'bmr_accounts: a cancelled BMR cannot be reactivated';
  end if;
  -- 00047: a COMPLETED BMR may only reopen to ACTIVE through the authorised
  -- cancel_settlement workflow (marker present). Without the marker the
  -- transition is rejected - closing the previously-open direct-write revival.
  if old.status = 'COMPLETED' and new.status = 'ACTIVE'
     and not exists (
       select 1 from public.settlement_cancellation_marker m where m.bmr_id = old.id) then
    raise exception 'bmr_accounts: a completed BMR can only be reopened by the authorised settlement cancellation';
  end if;
  if new.status = 'ACTIVE' and new.cancelled_at is not null then
    raise exception 'bmr_accounts: an ACTIVE BMR cannot carry a cancellation timestamp';
  end if;
  return new;
end $$;

create or replace function public.bmr_properties_guard() returns trigger
language plpgsql
set search_path = pg_catalog, public as $$
begin
  if public.is_trusted_infra(tg_relid) then
    return new;
  end if;
  if new.bmr_id is distinct from old.bmr_id
     or new.property_id is distinct from old.property_id
     or new.booking_money_amount is distinct from old.booking_money_amount then
    raise exception 'bmr_properties: link identity and booking-money term are immutable';
  end if;
  if old.status in ('CANCELLED', 'COMPLETED') and new.status is distinct from old.status then
    -- 00047: the ONLY revival allowed anywhere is COMPLETED -> ACTIVE while
    -- the settlement-cancellation marker names the link's BMR. CANCELLED
    -- links stay permanently final; COMPLETED links stay final otherwise.
    if not (old.status = 'COMPLETED' and new.status = 'ACTIVE'
            and exists (
              select 1 from public.settlement_cancellation_marker m
               where m.bmr_id = new.bmr_id)) then
      raise exception 'bmr_properties: % is a final state and cannot be revived', old.status;
    end if;
  end if;
  return new;
end $$;



do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'properties', 'customers', 'bmr_accounts', 'land_registrations'
  ]
  loop
    execute format('drop trigger if exists trg_%s_company_default on public.%I', t, t);
    execute format(
      'create trigger trg_%s_company_default before insert on public.%I for each row execute function public.company_id_insert_guard()',
      t, t
    );
    execute format('drop trigger if exists trg_%s_owner_immutable on public.%I', t, t);
    execute format(
      'create trigger trg_%s_owner_immutable before update on public.%I for each row execute function public.owner_id_immutable_guard()',
      t, t
    );
  end loop;

  foreach t in array array[
    'customers', 'properties', 'projects', 'nominees', 'customer_documents', 'bmr_documents'
  ]
  loop
    execute format('drop trigger if exists trg_%s_deleted_at_state on public.%I', t, t);
    execute format(
      'create trigger trg_%s_deleted_at_state before update on public.%I for each row execute function public.deleted_at_state_guard()',
      t, t
    );
  end loop;

  execute 'drop trigger if exists trg_bmr_accounts_lifecycle on public.bmr_accounts';
  execute 'create trigger trg_bmr_accounts_lifecycle before update on public.bmr_accounts for each row execute function public.lifecycle_state_guard()';
  execute 'drop trigger if exists trg_properties_lifecycle on public.properties';
  execute 'create trigger trg_properties_lifecycle before update on public.properties for each row execute function public.lifecycle_state_guard()';
  execute 'drop trigger if exists trg_bmr_properties_lifecycle on public.bmr_properties';
  execute 'create trigger trg_bmr_properties_lifecycle before update on public.bmr_properties for each row execute function public.lifecycle_state_guard()';
end $$;
