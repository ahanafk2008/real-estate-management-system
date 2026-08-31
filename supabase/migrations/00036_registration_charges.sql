-- 00036: registration_charges — a first-class financial category.
--
-- A BMR can carry multiple registration-charge rows (Registration Fee, Stamp
-- Duty, Mutation/Namjari, VAT, ...). They follow the EXACT architecture of the
-- other financial categories:
--
--   * money is paid through the existing payments + payment_allocations ledger
--     via a new 'REG_CHARGE' allocation type (00035) — never a parallel system;
--   * paid_amount is a CACHE maintained exclusively by the allocation/refund
--     triggers (verify trigger rejects any hand edit);
--   * charge definitions (type/description/amount/due date) ARE editable —
--     unlike development charges — but a posted amount can never drop below
--     what the ledger has already paid (that requires a controlled
--     correction/refund through the existing financial rules);
--   * records are never physically deleted; an unpaid charge can be VOIDED
--     (status CANCELLED), a paid one never;
--   * every create/edit/void goes through a SECURITY DEFINER function that
--     writes an audit-log row (old values, new values, actor, reason).
--
-- Government fee rates are deliberately NOT encoded anywhere: the admin
-- enters the actual charge amount.

create table public.registration_charges (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  -- Text+CHECK follows the development_charges.status convention; the value
  -- set is the supported registration charge taxonomy (REQ: no hardcoded
  -- rates — charge_type only classifies, amount is admin-entered).
  charge_type text not null check (charge_type in (
    'REGISTRATION_FEE',
    'STAMP_DUTY',
    'LOCAL_GOVERNMENT_TAX',
    'VAT_TAX',
    'MUTATION_NAMJARI',
    'DOCUMENT_DEED',
    'ADJUSTMENT_DISCOUNT',
    'OTHER'
  )),
  description text,
  amount numeric(14, 2) not null check (amount > 0),
  -- Cache maintained exclusively by the allocation/refund transactions; the
  -- source of truth is payment_allocations (same rule as development_charges).
  paid_amount numeric(14, 2) not null default 0 check (paid_amount >= 0),
  due_date date,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'CANCELLED')),
  created_by uuid not null references public.profiles (id) on delete restrict,
  updated_by uuid references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (paid_amount <= amount)
);

alter table public.registration_charges enable row level security;

create index idx_rc_bmr on public.registration_charges (bmr_id);
create index idx_rc_status on public.registration_charges (status);
create index idx_rc_charge_type on public.registration_charges (charge_type);

grant select, insert, update, delete on public.registration_charges to authenticated;

-- ---------------------------------------------------------------------------
-- RLS: per-user, derived through the owning BMR (same pattern as
-- development_charges in 00022). No broad/public policies.
-- ---------------------------------------------------------------------------
create policy registration_charges_select_own on public.registration_charges
  for select using (exists (select 1 from public.bmr_accounts b where b.id = registration_charges.bmr_id and b.owner_id = auth.uid()));
create policy registration_charges_insert_own on public.registration_charges
  for insert with check (exists (select 1 from public.bmr_accounts b where b.id = registration_charges.bmr_id and b.owner_id = auth.uid()));
create policy registration_charges_update_own on public.registration_charges
  for update using (exists (select 1 from public.bmr_accounts b where b.id = registration_charges.bmr_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from public.bmr_accounts b where b.id = registration_charges.bmr_id and b.owner_id = auth.uid()));
create policy registration_charges_delete_own on public.registration_charges
  for delete using (exists (select 1 from public.bmr_accounts b where b.id = registration_charges.bmr_id and b.owner_id = auth.uid()));

-- ---------------------------------------------------------------------------
-- payment_allocations: new REG_CHARGE target column + target-shape checks.
-- ---------------------------------------------------------------------------
alter table public.payment_allocations add column if not exists registration_charge_id
  uuid references public.registration_charges (id) on delete restrict;

create index if not exists idx_alloc_regcharge on public.payment_allocations (registration_charge_id);

-- A REG_CHARGE allocation points at exactly one registration charge and
-- nothing else (mirrors the 00007 per-type checks).
alter table public.payment_allocations add constraint payment_allocations_reg_target
  check (
    allocation_type <> 'REG_CHARGE'
    or (registration_charge_id is not null
        and installment_id is null
        and development_charge_id is null
        and bmr_property_id is null)
  );
-- ...and registration_charge_id is null on every non-REG_CHARGE allocation.
alter table public.payment_allocations add constraint payment_allocations_reg_only
  check (registration_charge_id is null or allocation_type = 'REG_CHARGE');

-- ---------------------------------------------------------------------------
-- Triggers for registration_charges: updated_at, guard, cache verification,
-- and the financial-history no-delete rule.
-- ---------------------------------------------------------------------------
create trigger trg_registration_charges_updated_at before update on public.registration_charges
for each row execute function public.set_updated_at();

-- Guard: identity immutable; definitions (type/description/amount/due date)
-- editable; amount can never drop below the ledger-paid amount; terminal
-- CANCELLED state cannot be revived; a paid charge can never be voided.
create or replace function public.registration_charges_guard() returns trigger
language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.bmr_id is distinct from old.bmr_id
       or new.created_by is distinct from old.created_by then
      raise exception 'registration_charges: charge identity is immutable';
    end if;
    if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
      raise exception 'registration_charges: a voided charge cannot be reactivated';
    end if;
    if old.status = 'CANCELLED' then
      raise exception 'registration_charges: a voided charge cannot be edited';
    end if;
    if new.status = 'CANCELLED' and old.paid_amount > 0 then
      raise exception 'registration_charges: a charge with recorded payments cannot be voided; reverse its allocations first';
    end if;
    if new.paid_amount < old.paid_amount then
      raise exception 'registration_charges: paid_amount can only be maintained by the allocation ledger';
    end if;
    if new.amount < new.paid_amount then
      raise exception 'registration_charges: amount (%) cannot go below the already-paid amount (%); use the controlled correction/refund workflow', new.amount, new.paid_amount;
    end if;
    -- Stamp the actor for direct writes; the edit function sets it explicitly.
    if new.updated_by is null then
      new.updated_by := auth.uid();
    end if;
  end if;
  return new;
end $$;

create trigger trg_registration_charges_guard before insert or update on public.registration_charges
for each row execute function public.registration_charges_guard();

-- Cache verification: paid_amount is never hand-editable — it must equal the
-- sum of ACTIVE REG_CHARGE allocations (same backstop as development_charges).
create or replace function public.verify_registration_charge_cache() returns trigger
language plpgsql as $$
declare expect numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into expect
    from public.payment_allocations
   where registration_charge_id = new.id and status = 'ACTIVE';
  if new.paid_amount is distinct from expect then
    raise exception 'registration_charges: cache paid_amount % inconsistent with active allocations (%)', new.paid_amount, expect;
  end if;
  return null;
end $$;

create trigger trg_verify_registration_charge_cache after insert or update of paid_amount on public.registration_charges
for each row execute function public.verify_registration_charge_cache();

create trigger trg_registration_charges_no_delete before delete on public.registration_charges
for each row execute function public.raise_delete_forbidden();

-- ---------------------------------------------------------------------------
-- payment_allocations triggers: extend the existing 00011 guards with the
-- REG_CHARGE target (create or replace keeps the same triggers).
-- ---------------------------------------------------------------------------
create or replace function public.payment_allocations_guard() returns trigger
language plpgsql as $$
begin
  if new.payment_id is distinct from old.payment_id
     or new.bmr_id is distinct from old.bmr_id
     or new.bmr_property_id is distinct from old.bmr_property_id
     or new.allocation_type is distinct from old.allocation_type
     or new.installment_id is distinct from old.installment_id
     or new.development_charge_id is distinct from old.development_charge_id
     or new.registration_charge_id is distinct from old.registration_charge_id
     or new.amount is distinct from old.amount
     or new.created_by is distinct from old.created_by then
    raise exception 'payment_allocations: allocation identity, target and amount are immutable; reverse instead of editing';
  end if;
  if old.status = 'REVERSED' and new.status = 'ACTIVE' then
    if old.reversed_by_allocation_id is not null then
      raise exception 'payment_allocations: an allocation reversed by cancel/bounce/edit cannot be revived';
    end if;
    if old.reversed_by_refund_allocation_id is not null
       and exists (
         select 1 from public.refund_allocations ra
          where ra.id = old.reversed_by_refund_allocation_id and ra.status = 'ACTIVE'
       ) then
      raise exception 'payment_allocations: allocation is reversed by an ACTIVE refund line; cancel the refund first';
    end if;
  end if;
  return new;
end $$;

create or replace function public.payment_allocations_consistency() returns trigger
language plpgsql as $$
declare t_bmr uuid;
        p_bmr uuid;
begin
  -- the allocation's bmr must equal the payment's bmr
  select bmr_id into p_bmr from public.payments where id = new.payment_id;
  if p_bmr is null then
    raise exception 'payment_allocations: payment % does not exist', new.payment_id;
  end if;
  if new.bmr_id is distinct from p_bmr then
    raise exception 'payment_allocations: allocation BMR % does not match payment %''s BMR %', new.bmr_id, new.payment_id, p_bmr;
  end if;
  -- ACTIVE allocations may only sit under ACTIVE payments (covers direct
  -- writes, cancel_refund restore, etc.)
  if new.status = 'ACTIVE'
     and not exists (select 1 from public.payments where id = new.payment_id and status = 'ACTIVE') then
    raise exception 'payment_allocations: cannot hold an ACTIVE allocation under non-ACTIVE payment %', new.payment_id;
  end if;
  if new.allocation_type = 'INSTALLMENT' then
    select bmr_id into t_bmr from public.installments where id = new.installment_id;
    if t_bmr is null or t_bmr <> new.bmr_id then
      raise exception 'payment_allocations: installment does not belong to BMR %', new.bmr_id;
    end if;
  elsif new.allocation_type = 'DEV_CHARGE' then
    select bmr_id into t_bmr from public.development_charges where id = new.development_charge_id;
    if t_bmr is null or t_bmr <> new.bmr_id then
      raise exception 'payment_allocations: development charge does not belong to BMR %', new.bmr_id;
    end if;
  elsif new.allocation_type = 'REG_CHARGE' then
    select bmr_id into t_bmr from public.registration_charges where id = new.registration_charge_id;
    if t_bmr is null or t_bmr <> new.bmr_id then
      raise exception 'payment_allocations: registration charge does not belong to BMR %', new.bmr_id;
    end if;
  elsif new.allocation_type = 'BOOKING' then
    select bmr_id into t_bmr from public.bmr_properties where id = new.bmr_property_id;
    if t_bmr is null or t_bmr <> new.bmr_id then
      raise exception 'payment_allocations: bmr_property does not belong to BMR %', new.bmr_id;
    end if;
  end if;
  if new.bmr_property_id is not null and new.allocation_type <> 'BOOKING' then
    select bmr_id into t_bmr from public.bmr_properties where id = new.bmr_property_id;
    if t_bmr is null or t_bmr <> new.bmr_id then
      raise exception 'payment_allocations: bmr_property_id does not belong to BMR %', new.bmr_id;
    end if;
  end if;
  return new;
end $$;

-- Cache maintenance: recompute the affected paid_amount cache from the
-- authoritative ACTIVE allocation history on every insert/reversal/restore.
create or replace function public.sync_allocation_caches() returns trigger
language plpgsql as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    if new.allocation_type = 'INSTALLMENT' and new.installment_id is not null then
      update public.installments
         set paid_amount = coalesce((
           select sum(amount) from public.payment_allocations
            where installment_id = new.installment_id and status = 'ACTIVE'), 0)
       where id = new.installment_id;
    elsif new.allocation_type = 'DEV_CHARGE' and new.development_charge_id is not null then
      update public.development_charges
         set paid_amount = coalesce((
           select sum(amount) from public.payment_allocations
            where development_charge_id = new.development_charge_id and status = 'ACTIVE'), 0)
       where id = new.development_charge_id;
    elsif new.allocation_type = 'REG_CHARGE' and new.registration_charge_id is not null then
      update public.registration_charges
         set paid_amount = coalesce((
           select sum(amount) from public.payment_allocations
            where registration_charge_id = new.registration_charge_id and status = 'ACTIVE'), 0)
       where id = new.registration_charge_id;
    elsif new.allocation_type = 'BOOKING' and new.bmr_property_id is not null then
      update public.bmr_properties
         set booking_money_received = coalesce((
           select sum(amount) from public.payment_allocations
            where bmr_property_id = new.bmr_property_id and status = 'ACTIVE'
              and allocation_type = 'BOOKING'), 0)
       where id = new.bmr_property_id;
    end if;
  end if;
  return null;
end $$;

-- Recreate the cache-sync trigger so the column watch-list includes the new
-- registration_charge_id target column.
drop trigger if exists trg_sync_allocation_caches on public.payment_allocations;
create trigger trg_sync_allocation_caches
after insert or update of status, allocation_type, installment_id, development_charge_id, registration_charge_id, bmr_property_id, amount
on public.payment_allocations
for each row execute function public.sync_allocation_caches();

-- ---------------------------------------------------------------------------
-- create_registration_charge — the ONLY sanctioned write path (audited).
-- Government fee rates are never hardcoded; the admin enters the actual amount.
-- ---------------------------------------------------------------------------
create or replace function public.create_registration_charge(
  p_bmr_id uuid,
  p_charge_type text,
  p_description text,
  p_amount numeric(14, 2),
  p_due_date date default null,
  p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_number integer;
  v_charge_id uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'create_registration_charge: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select bmr_number into v_number from public.bmr_accounts where id = p_bmr_id;
  if v_number is null then
    raise exception 'create_registration_charge: BMR % does not exist', p_bmr_id;
  end if;
  if p_charge_type not in ('REGISTRATION_FEE','STAMP_DUTY','LOCAL_GOVERNMENT_TAX','VAT_TAX','MUTATION_NAMJARI','DOCUMENT_DEED','ADJUSTMENT_DISCOUNT','OTHER') then
    raise exception 'create_registration_charge: unknown charge type %', p_charge_type;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'create_registration_charge: amount must be positive';
  end if;

  insert into public.registration_charges
    (bmr_id, charge_type, description, amount, due_date, status, created_by, updated_by)
  values
    (p_bmr_id, p_charge_type, p_description, p_amount, p_due_date, 'ACTIVE', v_actor, v_actor)
  returning id into v_charge_id;

  perform public.write_audit(
    v_actor, 'CREATE', 'registration_charges', v_charge_id,
    'registration charge of ' || p_amount || ' added to BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'charge_type', p_charge_type,
                       'description', p_description, 'amount', p_amount, 'due_date', p_due_date)
  );
  return v_charge_id;
end $$;

-- ---------------------------------------------------------------------------
-- edit_registration_charge — charge DEFINITIONS are re-editable (CRITICAL
-- FINANCIAL RULE): posted payments are never touched, existing allocations are
-- never rewritten; the paid_amount cache is preserved and the outstanding
-- balance is re-derived from the authoritative ledger. An amount below the
-- already-paid amount is rejected — lowering a payable after money arrived
-- requires the controlled correction/refund workflow (refund_payment etc.).
-- Every edit records previous value, new value, actor and reason in audit_logs.
-- ---------------------------------------------------------------------------
create or replace function public.edit_registration_charge(
  p_charge_id uuid,
  p_charge_type text,
  p_description text,
  p_amount numeric(14, 2),
  p_due_date date default null,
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
  select bmr_id, paid_amount, to_jsonb(rc) into v_bmr_id, v_paid, v_old
    from public.registration_charges rc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'edit_registration_charge: registration charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'edit_registration_charge: registration charge % is not owned by the authenticated user', p_charge_id;
  end if;
  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if p_charge_type not in ('REGISTRATION_FEE','STAMP_DUTY','LOCAL_GOVERNMENT_TAX','VAT_TAX','MUTATION_NAMJARI','DOCUMENT_DEED','ADJUSTMENT_DISCOUNT','OTHER') then
    raise exception 'edit_registration_charge: unknown charge type %', p_charge_type;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'edit_registration_charge: amount must be positive';
  end if;
  if p_amount < v_paid then
    raise exception 'edit_registration_charge: new amount (%) is below the already-paid amount (%); preserve the payment history and use the controlled correction/refund workflow', p_amount, v_paid;
  end if;

  update public.registration_charges
     set charge_type = p_charge_type,
         description = p_description,
         amount = p_amount,
         due_date = p_due_date,
         updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'registration_charges', p_charge_id,
    'registration charge on BMR ' || v_number || ' updated'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    v_old,
    jsonb_build_object('charge_type', p_charge_type, 'description', p_description,
                       'amount', p_amount, 'due_date', p_due_date)
  );
end $$;

-- ---------------------------------------------------------------------------
-- void_registration_charge — a VOID is only allowed while no payment has ever
-- been allocated (mirrors the "paid installment cannot be cancelled" rule).
-- Paid charges keep their payment history and can only be corrected through
-- the refund workflow.
-- ---------------------------------------------------------------------------
create or replace function public.void_registration_charge(
  p_charge_id uuid,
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
  select bmr_id, paid_amount, to_jsonb(rc) into v_bmr_id, v_paid, v_old
    from public.registration_charges rc where id = p_charge_id for update;
  if v_bmr_id is null then
    raise exception 'void_registration_charge: registration charge % does not exist', p_charge_id;
  end if;
  if not public.owns_bmr(v_bmr_id) then
    raise exception 'void_registration_charge: registration charge % is not owned by the authenticated user', p_charge_id;
  end if;
  select bmr_number into v_number from public.bmr_accounts where id = v_bmr_id;
  if v_paid > 0 then
    raise exception 'void_registration_charge: registration charge % has recorded payments (%); it cannot be voided', p_charge_id, v_paid;
  end if;

  update public.registration_charges
     set status = 'CANCELLED', updated_by = v_actor
   where id = p_charge_id;

  perform public.write_audit(
    v_actor, 'CANCEL', 'registration_charges', p_charge_id,
    'registration charge on BMR ' || v_number || ' voided'
      || case when p_reason is null or p_reason = '' then '' else ' — ' || p_reason end,
    v_old,
    jsonb_build_object('status', 'CANCELLED')
  );
end $$;

-- ---------------------------------------------------------------------------
-- apply_allocation_plan — rebased on the 00034 (partial installments) version
-- with a new REG_CHARGE branch. REG_CHARGE allocations are capped at the
-- charge's remaining balance (amount - paid_amount), the row is locked, and
-- ADJUSTMENT_DISCOUNT rows (payable-reducing) can never receive money.
-- ---------------------------------------------------------------------------
create or replace function public.apply_allocation_plan(
  p_bmr_id uuid,
  p_payment_id uuid,
  p_plan jsonb,
  p_expected_total numeric(14, 2),
  p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  e record;
  v_plan_total numeric(14, 2);
  v_inst_bmr uuid; v_inst_amt numeric(14, 2); v_inst_status public.installment_status; v_inst_paid numeric(14, 2);
  v_dc_bmr uuid; v_dc_due numeric(14, 2); v_dc_paid numeric(14, 2); v_dc_status text;
  v_rc_bmr uuid; v_rc_amt numeric(14, 2); v_rc_paid numeric(14, 2); v_rc_status text; v_rc_type text;
  v_bp_bmr uuid; v_bp_amt numeric(14, 2); v_bp_received numeric(14, 2); v_bp_status public.bmr_property_status;
  v_pay_bmr uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'apply_allocation_plan: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'apply_allocation_plan: a non-empty allocation plan is required';
  end if;

  select bmr_id into v_pay_bmr from public.payments where id = p_payment_id;
  if v_pay_bmr is distinct from p_bmr_id then
    raise exception 'apply_allocation_plan: payment % does not belong to BMR %', p_payment_id, p_bmr_id;
  end if;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_expected_total then
    raise exception 'apply_allocation_plan: plan total (%) must equal the payment amount (%)', v_plan_total, p_expected_total;
  end if;

  for e in
    select * from jsonb_to_recordset(p_plan)
      as x(type text, target_id uuid, amount numeric(14, 2), bmr_property_id uuid)
  loop
    if e.amount is null or e.amount <= 0 then
      raise exception 'apply_allocation_plan: every allocation amount must be positive';
    end if;
    if e.type = 'INSTALLMENT' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: INSTALLMENT requires target_id';
      end if;
      select bmr_id, amount, status, paid_amount
        into v_inst_bmr, v_inst_amt, v_inst_status, v_inst_paid
        from public.installments where id = e.target_id for update;
      if v_inst_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: installment % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_inst_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: installment % is not active', e.target_id;
      end if;
      -- Partial allocations are allowed (00034): cap at the remaining
      -- balance. paid_amount already includes every ACTIVE allocation for
      -- this installment, so this check also blocks double-funding.
      if v_inst_paid >= v_inst_amt then
        raise exception 'apply_allocation_plan: installment % is already fully paid (%)', e.target_id, v_inst_amt;
      end if;
      if e.amount > v_inst_amt - v_inst_paid then
        raise exception 'apply_allocation_plan: installment % over-allocated (paid % of %)', e.target_id, v_inst_paid, v_inst_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'INSTALLMENT', e.target_id, null, null, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'DEV_CHARGE' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: DEV_CHARGE requires target_id';
      end if;
      select bmr_id, amount_due, paid_amount, status
        into v_dc_bmr, v_dc_due, v_dc_paid, v_dc_status
        from public.development_charges where id = e.target_id for update;
      if v_dc_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: development charge % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_dc_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: development charge % is not active', e.target_id;
      end if;
      if e.amount > v_dc_due - v_dc_paid then
        raise exception 'apply_allocation_plan: development charge % over-allocated (paid % of due %)', e.target_id, v_dc_paid, v_dc_due;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.bmr_property_id, 'DEV_CHARGE', null, e.target_id, null, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'REG_CHARGE' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: REG_CHARGE requires target_id';
      end if;
      select bmr_id, amount, paid_amount, status, charge_type
        into v_rc_bmr, v_rc_amt, v_rc_paid, v_rc_status, v_rc_type
        from public.registration_charges where id = e.target_id for update;
      if v_rc_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: registration charge % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_rc_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: registration charge % is not active', e.target_id;
      end if;
      if v_rc_type = 'ADJUSTMENT_DISCOUNT' then
        raise exception 'apply_allocation_plan: registration charge % is an adjustment/discount line; it cannot receive payments', e.target_id;
      end if;
      if e.amount > v_rc_amt - v_rc_paid then
        raise exception 'apply_allocation_plan: registration charge % over-allocated (paid % of %)', e.target_id, v_rc_paid, v_rc_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, null, 'REG_CHARGE', null, null, e.target_id, e.amount, 'ACTIVE', v_actor);
    elsif e.type = 'BOOKING' then
      if e.target_id is null then
        raise exception 'apply_allocation_plan: BOOKING requires target_id (the bmr_properties row)';
      end if;
      select bmr_id, booking_money_amount, booking_money_received, status
        into v_bp_bmr, v_bp_amt, v_bp_received, v_bp_status
        from public.bmr_properties where id = e.target_id for update;
      if v_bp_bmr is distinct from p_bmr_id then
        raise exception 'apply_allocation_plan: bmr_property % does not belong to BMR %', e.target_id, p_bmr_id;
      end if;
      if v_bp_status <> 'ACTIVE' then
        raise exception 'apply_allocation_plan: bmr_property % is not active', e.target_id;
      end if;
      if e.amount > v_bp_amt - v_bp_received then
        raise exception 'apply_allocation_plan: booking money over-allocated for plot link % (received % of %)', e.target_id, v_bp_received, v_bp_amt;
      end if;
      insert into public.payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type, installment_id, development_charge_id, registration_charge_id, amount, status, created_by)
      values (p_payment_id, p_bmr_id, e.target_id, 'BOOKING', null, null, null, e.amount, 'ACTIVE', v_actor);
    else
      raise exception 'apply_allocation_plan: unknown allocation type %', e.type;
    end if;


  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- early_settlement — rebased on the 00034 version (remaining balances) and
-- extended to settle ACTIVE registration charges. ADJUSTMENT_DISCOUNT rows
-- reduce the settlement amount (they cannot receive money), so the discount
-- total is subtracted from the registration-charge remainders, keeping the
-- plan total equal to the authoritative ledger remaining balance.
-- ---------------------------------------------------------------------------
create or replace function public.early_settlement(
  p_bmr_id uuid,
  p_amount numeric(14, 2),
  p_payment_date date,
  p_method public.payment_method,
  p_actor_id uuid,
  p_notes text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_discount numeric(14, 2);
  v_status public.bmr_status;
  v_payment_id uuid;
  r record;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'early_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select status into v_status from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'early_settlement: BMR % is not active', p_bmr_id;
  end if;

  select coalesce(sum(rc.amount), 0) into v_discount
    from public.registration_charges rc
   where rc.bmr_id = p_bmr_id and rc.status = 'ACTIVE' and rc.charge_type = 'ADJUSTMENT_DISCOUNT';

  for r in
    select id, booking_money_amount - booking_money_received as rem
      from public.bmr_properties
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and booking_money_received < booking_money_amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'BOOKING', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', r.id);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Remaining balances (00034): an installment may be partially paid, so fund
  -- whatever is left of it instead of assuming wholly-unpaid installments.
  for r in
    select id, amount - paid_amount as rem from public.installments
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount
  loop
    v_plan := v_plan || jsonb_build_object('type', 'INSTALLMENT', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  for r in
    select id, amount_due - paid_amount as rem from public.development_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE' and paid_amount < amount_due
  loop
    v_plan := v_plan || jsonb_build_object('type', 'DEV_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Registration charges (this migration): settle whatever remains on each
  -- ACTIVE, payable row; ADJUSTMENT_DISCOUNT rows are never funded.
  for r in
    select id, amount - paid_amount as rem, charge_type from public.registration_charges
     where bmr_id = p_bmr_id and status = 'ACTIVE'
       and charge_type <> 'ADJUSTMENT_DISCOUNT'
       and paid_amount < amount
   order by created_at
  loop
    v_plan := v_plan || jsonb_build_object('type', 'REG_CHARGE', 'target_id', r.id, 'amount', r.rem, 'bmr_property_id', null);
    v_remaining := v_remaining + r.rem;
  end loop;
  -- Discounts reduce the final settlement amount.
  v_remaining := v_remaining - v_discount;

  if p_amount is null or p_amount <> v_remaining then
    raise exception 'early_settlement: amount (%) must exactly equal the remaining balance (%)', p_amount, v_remaining;
  end if;

  v_payment_id := public.record_payment(p_bmr_id, p_amount, p_payment_date, p_method, v_plan, v_actor, p_notes => p_notes);

  update public.bmr_properties set status = 'COMPLETED' where bmr_id = p_bmr_id and status = 'ACTIVE';
  update public.properties set status = 'SOLD'
   where id in (select property_id from public.bmr_properties where bmr_id = p_bmr_id);
  update public.bmr_accounts set status = 'COMPLETED' where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'early settlement completed',
    null,
    jsonb_build_object('status', 'COMPLETED')
  );
  return v_payment_id;
end $$;

-- ---------------------------------------------------------------------------
-- cancel_bmr — unchanged 00024 behaviour + unpaid registration charges are
-- voided alongside the other unpaid obligations (paid ones keep their history).
-- ---------------------------------------------------------------------------
create or replace function public.cancel_bmr(p_bmr_id uuid, p_reason text, p_actor_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_bmr jsonb;
  v_status public.bmr_status;
  v_number integer;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'cancel_bmr: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select to_jsonb(b) into v_bmr from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'cancel_bmr: BMR % does not exist', p_bmr_id;
  end if;
  v_status := v_bmr->>'status';
  v_number := v_bmr->>'bmr_number';
  if v_status <> 'ACTIVE' then
    raise exception 'cancel_bmr: BMR % is not active', p_bmr_id;
  end if;

  update public.bmr_accounts set status = 'CANCELLED', cancelled_at = now(), cancelled_by = v_actor where id = p_bmr_id;
  update public.installments set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.development_charges set status = 'CANCELLED' where bmr_id = p_bmr_id and paid_amount = 0;
  update public.registration_charges set status = 'CANCELLED', updated_by = v_actor where bmr_id = p_bmr_id and paid_amount = 0;
  update public.bmr_properties set status = 'CANCELLED' where bmr_id = p_bmr_id and status = 'ACTIVE';

  perform public.write_audit(
    v_actor, 'CANCEL', 'bmr_accounts', p_bmr_id,
    'BMR ' || v_number || ' cancelled' || case when p_reason is null then '' else ' (' || p_reason || ')' end,
    v_bmr,
    jsonb_build_object('status', 'CANCELLED')
  );
end $$;

-- ---------------------------------------------------------------------------
-- rebuild_bmr_caches — unchanged 00024 behaviour + registration charges.
-- ---------------------------------------------------------------------------
create or replace function public.rebuild_bmr_caches(p_bmr_id uuid, p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare v_actor uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'rebuild_bmr_caches: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  update public.installments i
     set paid_amount = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.installment_id = i.id and a.status = 'ACTIVE'), 0)
   where i.bmr_id = p_bmr_id;
  update public.development_charges d
     set paid_amount = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.development_charge_id = d.id and a.status = 'ACTIVE'), 0)
   where d.bmr_id = p_bmr_id;
  update public.registration_charges rc
     set paid_amount = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.registration_charge_id = rc.id and a.status = 'ACTIVE'), 0)
   where rc.bmr_id = p_bmr_id;
  update public.bmr_properties b
     set booking_money_received = coalesce((
       select sum(a.amount) from public.payment_allocations a
        where a.bmr_property_id = b.id and a.status = 'ACTIVE' and a.allocation_type = 'BOOKING'), 0)
   where b.bmr_id = p_bmr_id;
end $$;

-- ---------------------------------------------------------------------------
-- Execution permissions: revoke from PUBLIC, grant to authenticated
-- (same rule as every other SECURITY DEFINER financial function).
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'create_registration_charge(uuid,text,text,numeric,date,uuid)',
    'edit_registration_charge(uuid,text,text,numeric,date,text,uuid)',
    'void_registration_charge(uuid,text,uuid)',
    -- defensively re-grant the recreated 00012/00024/00034 functions
    'apply_allocation_plan(uuid,uuid,jsonb,numeric,uuid)',
    'early_settlement(uuid,numeric,date,public.payment_method,uuid,text)',
    'cancel_bmr(uuid,text,uuid)',
    'rebuild_bmr_caches(uuid,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- v_bmr_ledger — rebased on the 00015 canonical definition. Registration
-- charges become part of the authoritative payable/paid/remaining totals;
-- ADJUSTMENT_DISCOUNT rows REDUCE the payable (negative contribution), so a
-- discount lowers the contract value exactly once, at the ledger level.
--
-- DROP + CREATE (not CREATE OR REPLACE): the new column set inserts
-- reg_charges_payable BEFORE the existing installments_payable column, and
-- PostgreSQL cannot rename/insert columns in CREATE OR REPLACE VIEW (42P16) —
-- it only appends. The view has no dependent objects; 00016's
-- `grant select ... to authenticated` is re-issued below the new definition.
-- ---------------------------------------------------------------------------
drop view public.v_bmr_ledger;

create view public.v_bmr_ledger
with (security_invoker = true)
as
select
  b.id                                   as bmr_id,
  b.bmr_number,
  b.project_id,
  b.customer_id,
  b.status                               as bmr_status,
  b.installment_count,
  b.installment_amount,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0)                                  as booking_money_payable,
  coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0)                                  as dev_charges_payable,
  coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0)                                  as reg_charges_payable,
  coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0)                                  as installments_payable,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0)
  + coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0)
  + coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0)
  + coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0)                                  as total_payable,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)                                  as total_paid,
  (
      coalesce((
        select sum(bp.booking_money_amount)
          from public.bmr_properties bp
         where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
      ), 0)
      + coalesce((
        select sum(dc.amount_due)
          from public.development_charges dc
         where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
      ), 0)
      + coalesce((
        select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
          from public.registration_charges rc
         where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
      ), 0)
      + coalesce((
        select sum(i.amount)
          from public.installments i
         where i.bmr_id = b.id and i.status <> 'CANCELLED'
      ), 0)
    )
  - coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)                                  as remaining,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
      join public.installments ii on ii.id = pa.installment_id
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'INSTALLMENT'
  ), 0)                                  as installments_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'DEV_CHARGE'
  ), 0)                                  as dev_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'REG_CHARGE'
  ), 0)                                  as reg_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'BOOKING'
  ), 0)                                  as booking_money_paid
from public.bmr_accounts b;

grant select on public.v_bmr_ledger to authenticated;











