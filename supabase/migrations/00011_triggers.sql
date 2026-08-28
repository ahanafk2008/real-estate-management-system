-- 00011: triggers and guards that make the financial invariants hold even when
-- data is written directly (not only through the financial functions).
--
-- Guard philosophy:
--   * identity/term columns are immutable after creation;
--   * terminal states (CANCELLED/BOUNCED/REVERSED/SOLD) can never be revived;
--   * cached money columns are never hand-editable — a verification trigger
--     recomputes them from the authoritative allocation history and rejects
--     any UPDATE whose new value disagrees;
--   * financial history can never be physically deleted.

create or replace function public.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'profiles', 'customers', 'nominees', 'projects', 'properties',
    'bmr_accounts', 'bmr_properties', 'installments', 'development_charges',
    'payments', 'payment_allocations', 'refunds', 'refund_allocations',
    'ownership_history', 'customer_documents', 'bmr_documents', 'deleted_records'
  ]
  loop
    execute format(
      'create trigger trg_%s_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      t, t
    );
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- bmr_accounts: identity and terms immutable; cancelled BMRs can never be
-- reactivated (REQ 11).
-- ---------------------------------------------------------------------------
create or replace function public.bmr_accounts_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_number is distinct from old.bmr_number
     or new.generated_at is distinct from old.generated_at
     or new.installment_count is distinct from old.installment_count
     or new.installment_amount is distinct from old.installment_amount then
    raise exception 'bmr_accounts: business identity and installment terms are immutable after creation';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'bmr_accounts: a cancelled BMR cannot be reactivated';
  end if;
  if new.status = 'ACTIVE' and new.cancelled_at is not null then
    raise exception 'bmr_accounts: an ACTIVE BMR cannot carry a cancellation timestamp';
  end if;
  return new;
end $$;

create trigger trg_bmr_accounts_guard before update on public.bmr_accounts
for each row execute function public.bmr_accounts_guard();

-- ---------------------------------------------------------------------------
-- installments: schedule identity and amount immutable; no revival; a paid
-- installment can never be cancelled (cancellation only touches unpaid ones).
-- ---------------------------------------------------------------------------
create or replace function public.installments_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_id is distinct from old.bmr_id
     or new.installment_no is distinct from old.installment_no
     or new.amount is distinct from old.amount then
    raise exception 'installments: schedule identity and amount are immutable';
  end if;
  if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
    raise exception 'installments: a cancelled installment cannot be reactivated';
  end if;
  if new.status = 'CANCELLED' and new.paid_amount > 0 then
    raise exception 'installments: a paid installment cannot be cancelled; reverse its allocations first';
  end if;
  return new;
end $$;

create trigger trg_installments_guard before update on public.installments
for each row execute function public.installments_guard();

-- ---------------------------------------------------------------------------
-- development_charges: terms immutable; no revival; plot attribution must
-- belong to the same BMR.
-- ---------------------------------------------------------------------------
create or replace function public.development_charges_guard() returns trigger
language plpgsql as $$
declare p_bmr uuid;
begin
  if tg_op = 'UPDATE' then
    if new.bmr_id is distinct from old.bmr_id
       or new.amount_due is distinct from old.amount_due
       or new.bmr_property_id is distinct from old.bmr_property_id then
      raise exception 'development_charges: charge identity and terms are immutable';
    end if;
    if old.status = 'CANCELLED' and new.status is distinct from 'CANCELLED' then
      raise exception 'development_charges: a cancelled charge cannot be reactivated';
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

create trigger trg_dev_charges_guard before insert or update on public.development_charges
for each row execute function public.development_charges_guard();

-- ---------------------------------------------------------------------------
-- bmr_properties: link identity and booking-money term immutable; CANCELLED /
-- COMPLETED links can never be revived.
-- ---------------------------------------------------------------------------
create or replace function public.bmr_properties_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_id is distinct from old.bmr_id
     or new.property_id is distinct from old.property_id
     or new.booking_money_amount is distinct from old.booking_money_amount then
    raise exception 'bmr_properties: link identity and booking-money term are immutable';
  end if;
  if old.status in ('CANCELLED', 'COMPLETED') and new.status is distinct from old.status then
    raise exception 'bmr_properties: % is a final state and cannot be revived', old.status;
  end if;
  return new;
end $$;

create trigger trg_bmr_properties_guard before update on public.bmr_properties
for each row execute function public.bmr_properties_guard();

-- ---------------------------------------------------------------------------
-- properties: plot identity immutable; status lifecycle AVAILABLE -> BOOKED ->
-- SOLD only (REQ 11: a cancelled BMR does NOT automatically return plots to
-- AVAILABLE; properties.status is deliberately left untouched by cancel_bmr).
-- ---------------------------------------------------------------------------
create or replace function public.properties_guard() returns trigger
language plpgsql as $$
begin
  if new.project_id is distinct from old.project_id
     or new.plot_number is distinct from old.plot_number then
    raise exception 'properties: project and plot_number are immutable';
  end if;
  if (old.status = 'BOOKED' and new.status = 'AVAILABLE')
     or (old.status = 'SOLD' and new.status <> 'SOLD') then
    raise exception 'properties: illegal status transition % -> %', old.status, new.status;
  end if;
  return new;
end $$;

create trigger trg_properties_guard before update on public.properties
for each row execute function public.properties_guard();

-- ---------------------------------------------------------------------------
-- payments: CANCELLED/BOUNCED are final; no edits, no re-activation.
-- ---------------------------------------------------------------------------
create or replace function public.payments_guard() returns trigger
language plpgsql as $$
begin
  if old.status in ('CANCELLED', 'BOUNCED') then
    raise exception 'payments: a % payment is final and cannot be edited or re-activated', old.status;
  end if;
  return new;
end $$;

create trigger trg_payments_guard before update on public.payments
for each row execute function public.payments_guard();

-- ---------------------------------------------------------------------------
-- payment_allocations: identity/target/amount immutable (reversals instead of
-- edits); a REVERSED allocation can only be restored when the refund line that
-- reversed it is itself no longer ACTIVE (i.e. the refund was cancelled).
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

create trigger trg_payment_allocations_guard before update on public.payment_allocations
for each row execute function public.payment_allocations_guard();

-- ---------------------------------------------------------------------------
-- payment_allocations cross-BMR consistency: the allocation must belong to
-- the payment's OWN BMR, every target must belong to that BMR, and ACTIVE
-- allocations may only exist under ACTIVE payments.
-- ---------------------------------------------------------------------------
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

create trigger trg_payment_allocations_consistency before insert or update on public.payment_allocations
for each row execute function public.payment_allocations_consistency();

-- ---------------------------------------------------------------------------
-- payment_allocations total guard: the sum of a payment's ACTIVE allocations
-- can never exceed the payment's recorded amount. Reversals only reduce it, so
-- this protects against over-allocating a payment beyond its amount.
-- ---------------------------------------------------------------------------
create or replace function public.payment_allocations_total_guard() returns trigger
language plpgsql as $$
declare pay_amt numeric(14, 2);
        alloc_total numeric(14, 2);
begin
  select amount into pay_amt from public.payments where id = new.payment_id;
  select coalesce(sum(amount), 0) into alloc_total
    from public.payment_allocations
   where payment_id = new.payment_id and status = 'ACTIVE';
  if pay_amt is not null and alloc_total > pay_amt then
    raise exception 'payment %: sum of ACTIVE allocations (%) exceeds payment amount (%)', new.payment_id, alloc_total, pay_amt;
  end if;
  return null;
end $$;

create constraint trigger trg_payment_allocations_total
after insert or update of status, amount on public.payment_allocations
deferrable initially immediate
for each row execute function public.payment_allocations_total_guard();

-- ---------------------------------------------------------------------------
-- bmr_properties project consistency: a plot may only be linked to a BMR of
-- the same project (REQ 7). Enforced for direct writes as well as
-- link_plot_to_bmr.
-- ---------------------------------------------------------------------------
create or replace function public.bmr_properties_project_consistency() returns trigger
language plpgsql as $$
declare b_p uuid;
        p_p uuid;
begin
  select project_id into b_p from public.bmr_accounts where id = new.bmr_id;
  select project_id into p_p from public.properties where id = new.property_id;
  if b_p is null or p_p is null then
    raise exception 'bmr_properties: BMR % or property % does not exist', new.bmr_id, new.property_id;
  end if;
  if b_p is distinct from p_p then
    raise exception 'bmr_properties: property % (project %) cannot be linked to BMR % (project %)', new.property_id, p_p, new.bmr_id, b_p;
  end if;
  return new;
end $$;

create trigger trg_bmr_properties_project before insert or update on public.bmr_properties
for each row execute function public.bmr_properties_project_consistency();

-- ---------------------------------------------------------------------------
-- refunds / refund_allocations BMR consistency: a refund must reference the
-- payment's own BMR, and every refund line must point at an allocation of that
-- same payment and BMR.
-- ---------------------------------------------------------------------------
create or replace function public.refunds_consistency() returns trigger
language plpgsql as $$
declare p_bmr uuid;
begin
  select bmr_id into p_bmr from public.payments where id = new.payment_id;
  if p_bmr is null then
    raise exception 'refunds: payment % does not exist', new.payment_id;
  end if;
  if new.bmr_id is distinct from p_bmr then
    raise exception 'refunds: bmr_id % does not match the payment''s BMR %', new.bmr_id, p_bmr;
  end if;
  return new;
end $$;

create trigger trg_refunds_consistency before insert or update on public.refunds
for each row execute function public.refunds_consistency();

create or replace function public.refund_allocations_consistency() returns trigger
language plpgsql as $$
declare r_pay uuid;
        r_bmr uuid;
        a_pay uuid;
        a_bmr uuid;
begin
  select payment_id, bmr_id into r_pay, r_bmr from public.refunds where id = new.refund_id;
  select payment_id, bmr_id into a_pay, a_bmr from public.payment_allocations where id = new.payment_allocation_id;
  if r_pay is null then
    raise exception 'refund_allocations: refund % does not exist', new.refund_id;
  end if;
  if a_pay is null then
    raise exception 'refund_allocations: allocation % does not exist', new.payment_allocation_id;
  end if;
  if a_pay is distinct from r_pay then
    raise exception 'refund_allocations: allocation % does not belong to the refund''s payment', new.payment_allocation_id;
  end if;
  if a_bmr is distinct from r_bmr then
    raise exception 'refund_allocations: allocation BMR % does not match refund BMR %', a_bmr, r_bmr;
  end if;
  return new;
end $$;

create trigger trg_refund_allocations_consistency before insert or update on public.refund_allocations
for each row execute function public.refund_allocations_consistency();

-- ---------------------------------------------------------------------------
-- Cache maintenance: whenever an allocation is inserted / reverted / restored,
-- recompute the affected cache column from the authoritative ACTIVE allocation
-- history. The CHECK constraints on the cached columns are then the final
-- backstop against over-allocation no matter how the row was written.
-- ---------------------------------------------------------------------------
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

create trigger trg_sync_allocation_caches
after insert or update of status, allocation_type, installment_id, development_charge_id, bmr_property_id, amount
on public.payment_allocations
for each row execute function public.sync_allocation_caches();

-- ---------------------------------------------------------------------------
-- Cache verification: caches are never hand-editable. After any change to a
-- cached column, recompute the authoritative value and reject mismatches.
-- ---------------------------------------------------------------------------
create or replace function public.verify_installment_cache() returns trigger
language plpgsql as $$
declare expect numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into expect
    from public.payment_allocations
   where installment_id = new.id and status = 'ACTIVE';
  if new.paid_amount is distinct from expect then
    raise exception 'installments: cache paid_amount % inconsistent with active allocations (%)', new.paid_amount, expect;
  end if;
  return null;
end $$;

create trigger trg_verify_installment_cache after insert or update of paid_amount on public.installments
for each row execute function public.verify_installment_cache();

create or replace function public.verify_dev_charge_cache() returns trigger
language plpgsql as $$
declare expect numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into expect
    from public.payment_allocations
   where development_charge_id = new.id and status = 'ACTIVE';
  if new.paid_amount is distinct from expect then
    raise exception 'development_charges: cache paid_amount % inconsistent with active allocations (%)', new.paid_amount, expect;
  end if;
  return null;
end $$;

create trigger trg_verify_dev_charge_cache after insert or update of paid_amount on public.development_charges
for each row execute function public.verify_dev_charge_cache();

create or replace function public.verify_booking_cache() returns trigger
language plpgsql as $$
declare expect numeric(14, 2);
begin
  select coalesce(sum(amount), 0) into expect
    from public.payment_allocations
   where bmr_property_id = new.id and status = 'ACTIVE' and allocation_type = 'BOOKING';
  if new.booking_money_received is distinct from expect then
    raise exception 'bmr_properties: cache booking_money_received % inconsistent with active BOOKING allocations (%)', new.booking_money_received, expect;
  end if;
  return null;
end $$;

create trigger trg_verify_booking_cache after insert or update of booking_money_received on public.bmr_properties
for each row execute function public.verify_booking_cache();

-- ---------------------------------------------------------------------------
-- ownership_history: overlap guard + current-owner cache maintenance.
-- ---------------------------------------------------------------------------
create or replace function public.ownership_history_check() returns trigger
language plpgsql as $$
begin
  if new.valid_to is null then
    if exists (
      select 1 from public.ownership_history
       where bmr_id = new.bmr_id and valid_to is null and id <> new.id
    ) then
      raise exception 'ownership_history: BMR % already has a current owner', new.bmr_id;
    end if;
  elsif exists (
    select 1 from public.ownership_history h
     where h.bmr_id = new.bmr_id and h.id <> new.id
       and (new.valid_from < h.valid_to or h.valid_to is null)
       and (h.valid_from < new.valid_to)
  ) then
    raise exception 'ownership_history: overlapping ownership periods are not allowed for BMR %', new.bmr_id;
  end if;
  return new;
end $$;

create trigger trg_ownership_history_check before insert or update on public.ownership_history
for each row execute function public.ownership_history_check();

create or replace function public.ownership_history_guard() returns trigger
language plpgsql as $$
begin
  if new.bmr_id is distinct from old.bmr_id
     or new.owner_customer_id is distinct from old.owner_customer_id
     or new.valid_from is distinct from old.valid_from then
    raise exception 'ownership_history: bmr, owner and valid_from are immutable; close a period by setting valid_to';
  end if;
  return new;
end $$;

create trigger trg_ownership_history_guard before update on public.ownership_history
for each row execute function public.ownership_history_guard();

-- bmr_accounts.customer_id is a cache of the current owner; keep it honest.
-- During a transfer the old period is closed BEFORE the new one opens, so there
-- is a transient with no current owner — in that window the cache is left
-- untouched (it can never be NULL: the column is NOT NULL) and the insert of
-- the new period immediately corrects it.
create or replace function public.sync_bmr_current_owner() returns trigger
language plpgsql as $$
declare v_owner_id uuid; v_bmr uuid;
begin
  v_bmr := coalesce(new.bmr_id, old.bmr_id);
  select owner_customer_id into v_owner_id
    from public.ownership_history
   where bmr_id = v_bmr and valid_to is null
   order by valid_from desc
   limit 1;
  if v_owner_id is not null then
    update public.bmr_accounts set customer_id = v_owner_id where id = v_bmr;
  end if;
  return null;
end $$;

create trigger trg_sync_bmr_current_owner after insert or update or delete on public.ownership_history
for each row execute function public.sync_bmr_current_owner();

create or replace function public.verify_bmr_customer_cache() returns trigger
language plpgsql as $$
declare expect uuid;
begin
  select owner_customer_id into expect
    from public.ownership_history
   where bmr_id = new.id and valid_to is null
   limit 1;
  if new.customer_id is distinct from expect then
    raise exception 'bmr_accounts: customer_id cache % inconsistent with current owner (%)', new.customer_id, expect;
  end if;
  return null;
end $$;

create trigger trg_verify_bmr_customer_cache after update of customer_id on public.bmr_accounts
for each row execute function public.verify_bmr_customer_cache();

-- ---------------------------------------------------------------------------
-- refund_allocations: amount cannot exceed the allocation it reverses; an
-- ACTIVE refund line immediately reverses its payment_allocation (the original
-- allocation is kept, just marked REVERSED with the refund pointer).
-- ---------------------------------------------------------------------------
create or replace function public.refund_allocation_amount_check() returns trigger
language plpgsql as $$
declare orig numeric(14, 2);
begin
  select amount into orig from public.payment_allocations where id = new.payment_allocation_id;
  if orig is null or new.amount > orig then
    raise exception 'refund_allocations: refund amount % exceeds original allocation %', new.amount, orig;
  end if;
  return new;
end $$;

create trigger trg_refund_allocation_amount before insert or update on public.refund_allocations
for each row execute function public.refund_allocation_amount_check();

create or replace function public.refund_reverses_payment_allocation() returns trigger
language plpgsql as $$
begin
  if new.status = 'ACTIVE' then
    update public.payment_allocations
       set status = 'REVERSED',
           reversed_at = now(),
           reversed_by_refund_allocation_id = new.id
     where id = new.payment_allocation_id
       and status = 'ACTIVE';
  end if;
  return null;
end $$;

create trigger trg_refund_reverses_alloc after insert on public.refund_allocations
for each row execute function public.refund_reverses_payment_allocation();

create or replace function public.refund_allocations_guard() returns trigger
language plpgsql as $$
begin
  if new.refund_id is distinct from old.refund_id
     or new.payment_allocation_id is distinct from old.payment_allocation_id
     or new.amount is distinct from old.amount then
    raise exception 'refund_allocations: refund, allocation and amount are immutable';
  end if;
  if old.status = 'REVERSED' and new.status = 'ACTIVE' then
    raise exception 'refund_allocations: a reversed refund line cannot be revived';
  end if;
  return new;
end $$;

create trigger trg_refund_allocations_guard before update on public.refund_allocations
for each row execute function public.refund_allocations_guard();

-- Invariant: sum of a refund's lines must equal the refund amount. Enforced as
-- a DEFERRED constraint trigger so multi-line refunds built over several
-- statements only need to match at commit time.
create or replace function public.check_refund_allocations_sum() returns trigger
language plpgsql as $$
declare rid uuid; total numeric(14, 2); r_amt numeric(14, 2);
begin
  rid := coalesce(new.refund_id, old.refund_id);
  select coalesce(sum(amount), 0) into total from public.refund_allocations where refund_id = rid;
  select amount into r_amt from public.refunds where id = rid;
  if total is distinct from r_amt then
    raise exception 'refund %: sum of refund_allocations (%) must equal refund amount (%)', rid, total, r_amt;
  end if;
  return null;
end $$;

create constraint trigger trg_refund_alloc_sum
after insert or update or delete on public.refund_allocations
deferrable initially deferred
for each row execute function public.check_refund_allocations_sum();

-- ---------------------------------------------------------------------------
-- refunds: amount / bmr / payment immutable; a cancelled refund is final.
-- ---------------------------------------------------------------------------
create or replace function public.refunds_guard() returns trigger
language plpgsql as $$
begin
  if old.status = 'CANCELLED' then
    raise exception 'refunds: a cancelled refund is final';
  end if;
  if new.bmr_id is distinct from old.bmr_id
     or new.payment_id is distinct from old.payment_id
     or new.amount is distinct from old.amount then
    raise exception 'refunds: bmr, payment and amount are immutable';
  end if;
  return new;
end $$;

create trigger trg_refunds_guard before update on public.refunds
for each row execute function public.refunds_guard();

-- ---------------------------------------------------------------------------
-- audit_logs: immutable through normal paths. A dedicated purge job may pass
-- the app.bypass_audit_guard GUC to prune non-financial rows after retention.
-- ---------------------------------------------------------------------------
create or replace function public.audit_logs_immutable() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('app.bypass_audit_guard', true), 'off') <> 'on' then
    raise exception 'audit_logs are immutable; UPDATE/DELETE is not allowed through normal paths';
  end if;
  return new;
end $$;

create trigger trg_audit_logs_immutable before update or delete on public.audit_logs
for each row execute function public.audit_logs_immutable();

-- ---------------------------------------------------------------------------
-- documents: versioning + metadata immutability.
-- ---------------------------------------------------------------------------
create or replace function public.set_document_version() returns trigger
language plpgsql as $$
declare prev int;
begin
  if tg_table_name = 'customer_documents' then
    select version into prev from public.customer_documents
     where customer_id = new.customer_id and document_type = new.document_type
     order by version desc limit 1;
    new.version := coalesce(prev, 0) + 1;
    if new.version > 1 then
      update public.customer_documents set is_current = false
       where customer_id = new.customer_id and document_type = new.document_type;
    end if;
  else
    select version into prev from public.bmr_documents
     where bmr_id = new.bmr_id and document_type = new.document_type
     order by version desc limit 1;
    new.version := coalesce(prev, 0) + 1;
    if new.version > 1 then
      update public.bmr_documents set is_current = false
       where bmr_id = new.bmr_id and document_type = new.document_type;
    end if;
  end if;
  return new;
end $$;

create trigger trg_customer_docs_version before insert on public.customer_documents
for each row execute function public.set_document_version();

create trigger trg_bmr_docs_version before insert on public.bmr_documents
for each row execute function public.set_document_version();

create or replace function public.documents_guard() returns trigger
language plpgsql as $$
begin
  if tg_table_name = 'customer_documents' then
    if new.customer_id is distinct from old.customer_id
       or new.document_type is distinct from old.document_type
       or new.storage_key is distinct from old.storage_key
       or new.mime_type is distinct from old.mime_type
       or new.file_size_bytes is distinct from old.file_size_bytes then
      raise exception 'customer_documents: version metadata is immutable; upload a new version instead';
    end if;
  else
    if new.bmr_id is distinct from old.bmr_id
       or new.document_type is distinct from old.document_type
       or new.storage_key is distinct from old.storage_key
       or new.mime_type is distinct from old.mime_type
       or new.file_size_bytes is distinct from old.file_size_bytes then
      raise exception 'bmr_documents: version metadata is immutable; upload a new version instead';
    end if;
  end if;
  return new;
end $$;

create trigger trg_customer_docs_guard before update on public.customer_documents
for each row execute function public.documents_guard();

create trigger trg_bmr_docs_guard before update on public.bmr_documents
for each row execute function public.documents_guard();

-- ---------------------------------------------------------------------------
-- Financial history can never be physically deleted.
-- ---------------------------------------------------------------------------
create or replace function public.raise_delete_forbidden() returns trigger
language plpgsql as $$
begin
  raise exception 'DELETE is not allowed on %. Financial history must never be physically deleted', tg_table_name;
end $$;

do $$
declare t text;
begin
  foreach t in array array[
    'bmr_accounts', 'bmr_properties', 'installments', 'development_charges',
    'payments', 'payment_allocations', 'refunds', 'refund_allocations',
    'ownership_history'
  ]
  loop
    execute format('create trigger trg_%s_no_delete before delete on public.%I for each row execute function public.raise_delete_forbidden()', t, t);
  end loop;
end $$;
