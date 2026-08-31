-- ---------------------------------------------------------------------------
-- 00039: full financial correction for the Edit Financials interface.
--
-- The client requires every ledger category (Booking Money, Installments,
-- Development Charges, Registration Charges, Total) to have BOTH its payable
-- and its paid amount administratively correctable — without touching the
-- transaction history (payments, payment_allocations, refunds, refund
-- allocations, receipts, dates, methods stay intact).
--
-- Architecture (smallest correct extension of the existing model):
--
--   * `financial_adjustments` — the explicit administrative-adjustment ledger.
--     One row per correction event carrying the SIGNED deltas per category.
--     It is part of the authoritative financial architecture: v_bmr_ledger is
--     rebased below to add these deltas to the term/allocation-derived figures,
--     so a correction persists, survives reload, shows in the BMR Financial
--     Breakdown and in the ledger, and is separately auditable from the
--     payment history.
--
--   * `correct_bmr_financials` — the single SECURITY DEFINER entry point the
--     Edit Financials modal calls. It validates the ten target figures
--     (non-negative, paid <= payable per category and for the total), syncs
--     the installment schedule to the corrected installment payable (cancel
--     unpaid rows, regenerate the unpaid slots so the schedule sums EXACTLY to
--     the new payable — paid rows keep their original amounts), stores the
--     residual deltas in financial_adjustments and writes the existing
--     audit_logs trail (old values, new values, actor, reason). No second
--     audit system.
--
--   * installment slot uniqueness becomes PARTIAL (status <> 'CANCELLED'),
--     mirroring `uq_active_bp_property` on bmr_properties: a cancelled
--     installment keeps its history but releases its (bmr_id, installment_no)
--     slot so the corrected schedule can be regenerated. The previous full
--     unique constraint made cancel-then-regenerate impossible (any re-insert
--     collided with the cancelled row occupying the slot).
--
-- Per-charge management (Add/Edit development charges, registration charges,
-- REG_CHARGE allocations, refunds, booking-money per-plot terms) is untouched.
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- Installment slot uniqueness: cancelled rows release their slot number.
-- ---------------------------------------------------------------------------
alter table public.installments
  drop constraint if exists installments_bmr_id_installment_no_key;

create unique index uq_installments_active_slot
  on public.installments (bmr_id, installment_no)
  where status <> 'CANCELLED';

-- ---------------------------------------------------------------------------
-- financial_adjustments — the administrative correction ledger.
-- ---------------------------------------------------------------------------
create table public.financial_adjustments (
  id uuid primary key default gen_random_uuid(),
  bmr_id uuid not null references public.bmr_accounts (id) on delete restrict,
  booking_money_payable_delta numeric(14, 2) not null default 0,
  booking_money_paid_delta numeric(14, 2) not null default 0,
  installments_payable_delta numeric(14, 2) not null default 0,
  installments_paid_delta numeric(14, 2) not null default 0,
  dev_charges_payable_delta numeric(14, 2) not null default 0,
  dev_charges_paid_delta numeric(14, 2) not null default 0,
  reg_charges_payable_delta numeric(14, 2) not null default 0,
  reg_charges_paid_delta numeric(14, 2) not null default 0,
  total_payable_delta numeric(14, 2) not null default 0,
  total_paid_delta numeric(14, 2) not null default 0,
  reason text not null check (length(trim(reason)) > 0),
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  -- A correction event must correct something.
  check (
       booking_money_payable_delta  <> 0 or booking_money_paid_delta  <> 0
    or installments_payable_delta  <> 0 or installments_paid_delta  <> 0
    or dev_charges_payable_delta   <> 0 or dev_charges_paid_delta   <> 0
    or reg_charges_payable_delta   <> 0 or reg_charges_paid_delta   <> 0
    or total_payable_delta         <> 0 or total_paid_delta         <> 0
  )
);

alter table public.financial_adjustments enable row level security;

create index idx_fa_bmr on public.financial_adjustments (bmr_id);

-- Read-only for the application: rows are written exclusively through the
-- correct_bmr_financials SECURITY DEFINER function below.
grant select on public.financial_adjustments to authenticated;

create policy financial_adjustments_select_own on public.financial_adjustments
  for select using (
    exists (
      select 1 from public.bmr_accounts b
       where b.id = financial_adjustments.bmr_id
         and b.owner_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- correct_bmr_financials — full five-category financial correction.
--
-- Targets are ABSOLUTE figures (the corrected Payable / Paid per category),
-- not deltas. Total deltas absorb the residual between the entered total and
-- the sum of the four categories, so component totals and the total can never
-- silently disagree: any difference is an explicit, audited TOTAL adjustment.
-- ---------------------------------------------------------------------------
create or replace function public.correct_bmr_financials(
  p_bmr_id uuid,
  p_booking_money_payable numeric(14, 2),
  p_booking_money_paid numeric(14, 2),
  p_installments_payable numeric(14, 2),
  p_installments_paid numeric(14, 2),
  p_dev_charges_payable numeric(14, 2),
  p_dev_charges_paid numeric(14, 2),
  p_reg_charges_payable numeric(14, 2),
  p_reg_charges_paid numeric(14, 2),
  p_total_payable numeric(14, 2),
  p_total_paid numeric(14, 2),
  p_reason text,
  p_actor_id uuid default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_number integer;
  v_status public.bmr_status;
  v_count int;
  -- existing correction deltas (the new row adds on top of these)
  v_adj_booking_payable numeric(14, 2); v_adj_booking_paid numeric(14, 2);
  v_adj_inst_payable    numeric(14, 2); v_adj_inst_paid    numeric(14, 2);
  v_adj_dev_payable     numeric(14, 2); v_adj_dev_paid     numeric(14, 2);
  v_adj_reg_payable     numeric(14, 2); v_adj_reg_paid     numeric(14, 2);
  v_adj_total_payable   numeric(14, 2); v_adj_total_paid   numeric(14, 2);
  -- term / allocation figures
  v_terms_booking  numeric(14, 2); v_terms_dev numeric(14, 2);
  v_terms_reg      numeric(14, 2); v_terms_inst numeric(14, 2);
  v_alloc_booking  numeric(14, 2); v_alloc_dev numeric(14, 2);
  v_alloc_reg      numeric(14, 2); v_alloc_inst numeric(14, 2);
  -- effective current values (what the ledger reports today)
  v_cur_booking_payable numeric(14, 2); v_cur_booking_paid numeric(14, 2);
  v_cur_inst_payable    numeric(14, 2); v_cur_inst_paid    numeric(14, 2);
  v_cur_dev_payable     numeric(14, 2); v_cur_dev_paid     numeric(14, 2);
  v_cur_reg_payable     numeric(14, 2); v_cur_reg_paid     numeric(14, 2);
  v_cur_total_payable   numeric(14, 2); v_cur_total_paid   numeric(14, 2);
  -- installment schedule resync working values
  v_paid_rows_sum   numeric(14, 2);
  v_paid_rows_count int;
  v_unpaid_total    numeric(14, 2);
  v_slots           int;
  v_per_cents       bigint;
  v_cents           bigint;
  v_terms_inst_new  numeric(14, 2);
  v_no              record;
  v_i               int;
  -- final deltas written to financial_adjustments
  v_delta_booking_payable numeric(14, 2); v_delta_booking_paid numeric(14, 2);
  v_delta_inst_payable    numeric(14, 2); v_delta_inst_paid    numeric(14, 2);
  v_delta_dev_payable     numeric(14, 2); v_delta_dev_paid     numeric(14, 2);
  v_delta_reg_payable     numeric(14, 2); v_delta_reg_paid     numeric(14, 2);
  v_delta_total_payable   numeric(14, 2); v_delta_total_paid   numeric(14, 2);
  v_any_change            boolean := false;
  v_resynced             boolean := false;
  v_adjustment_id         uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'correct_bmr_financials: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'correct_bmr_financials: a correction reason is required';
  end if;

  select bmr_number, status, installment_count
    into v_number, v_status, v_count
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'correct_bmr_financials: BMR % is cancelled; its ledger reconstructs to zero and cannot be corrected', v_number;
  end if;

  -- ------------------------------------------------------------------ targets
  if p_booking_money_payable is null or p_booking_money_payable < 0
     or p_installments_payable is null or p_installments_payable < 0
     or p_dev_charges_payable is null or p_dev_charges_payable < 0
     or p_reg_charges_payable is null or p_reg_charges_payable < 0
     or p_total_payable is null or p_total_payable < 0 then
    raise exception 'correct_bmr_financials: payable amounts cannot be negative';
  end if;
  if p_booking_money_paid is null or p_booking_money_paid < 0
     or p_installments_paid is null or p_installments_paid < 0
     or p_dev_charges_paid is null or p_dev_charges_paid < 0
     or p_reg_charges_paid is null or p_reg_charges_paid < 0
     or p_total_paid is null or p_total_paid < 0 then
    raise exception 'correct_bmr_financials: paid amounts cannot be negative';
  end if;
  if p_booking_money_paid > p_booking_money_payable
     or p_installments_paid > p_installments_payable
     or p_dev_charges_paid > p_dev_charges_payable
     or p_reg_charges_paid > p_reg_charges_payable then
    raise exception 'correct_bmr_financials: a category paid amount cannot exceed its payable amount';
  end if;
  if p_total_paid > p_total_payable then
    raise exception 'correct_bmr_financials: total paid cannot exceed total payable';
  end if;

  -- ------------------------------------------- existing adjustments + figures
  select
    coalesce(sum(booking_money_payable_delta), 0), coalesce(sum(booking_money_paid_delta), 0),
    coalesce(sum(installments_payable_delta), 0),  coalesce(sum(installments_paid_delta), 0),
    coalesce(sum(dev_charges_payable_delta), 0),   coalesce(sum(dev_charges_paid_delta), 0),
    coalesce(sum(reg_charges_payable_delta), 0),   coalesce(sum(reg_charges_paid_delta), 0),
    coalesce(sum(total_payable_delta), 0),         coalesce(sum(total_paid_delta), 0)
    into
    v_adj_booking_payable, v_adj_booking_paid,
    v_adj_inst_payable,    v_adj_inst_paid,
    v_adj_dev_payable,     v_adj_dev_paid,
    v_adj_reg_payable,     v_adj_reg_paid,
    v_adj_total_payable,   v_adj_total_paid
    from public.financial_adjustments where bmr_id = p_bmr_id;

  select
    coalesce((select sum(bp.booking_money_amount) from public.bmr_properties bp
               where bp.bmr_id = p_bmr_id and bp.status <> 'CANCELLED'), 0),
    coalesce((select sum(dc.amount_due) from public.development_charges dc
               where dc.bmr_id = p_bmr_id and dc.status <> 'CANCELLED'), 0),
    coalesce((select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
                from public.registration_charges rc
               where rc.bmr_id = p_bmr_id and rc.status <> 'CANCELLED'), 0),
    coalesce((select sum(i.amount) from public.installments i
               where i.bmr_id = p_bmr_id and i.status <> 'CANCELLED'), 0)
    into v_terms_booking, v_terms_dev, v_terms_reg, v_terms_inst;

  select
    coalesce((select sum(pa.amount) from public.payment_allocations pa
               where pa.bmr_id = p_bmr_id and pa.status = 'ACTIVE' and pa.allocation_type = 'BOOKING'), 0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa
               where pa.bmr_id = p_bmr_id and pa.status = 'ACTIVE' and pa.allocation_type = 'DEV_CHARGE'), 0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa
               where pa.bmr_id = p_bmr_id and pa.status = 'ACTIVE' and pa.allocation_type = 'REG_CHARGE'), 0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa
               where pa.bmr_id = p_bmr_id and pa.status = 'ACTIVE' and pa.allocation_type = 'INSTALLMENT'), 0)
    into v_alloc_booking, v_alloc_dev, v_alloc_reg, v_alloc_inst;

  v_cur_booking_payable := v_terms_booking + v_adj_booking_payable;
  v_cur_booking_paid    := v_alloc_booking + v_adj_booking_paid;
  v_cur_inst_payable    := v_terms_inst + v_adj_inst_payable;
  v_cur_inst_paid       := v_alloc_inst + v_adj_inst_paid;
  v_cur_dev_payable     := v_terms_dev + v_adj_dev_payable;
  v_cur_dev_paid        := v_alloc_dev + v_adj_dev_paid;
  v_cur_reg_payable     := v_terms_reg + v_adj_reg_payable;
  v_cur_reg_paid        := v_alloc_reg + v_adj_reg_paid;
  v_cur_total_payable   := v_cur_booking_payable + v_cur_inst_payable + v_cur_dev_payable + v_cur_reg_payable + v_adj_total_payable;
  v_cur_total_paid      := v_cur_booking_paid + v_cur_inst_paid + v_cur_dev_paid + v_cur_reg_paid + v_adj_total_paid;

  -- ------------------------------------------- installment schedule resync
  -- The schedule rows are the ledger's installment payable source, so a
  -- payable correction must regenerate the UNPAID schedule so the rows sum
  -- EXACTLY to the target. Paid rows keep their original amounts and caches;
  -- allocations, payments and refunds are never touched.
  v_resynced := p_installments_payable <> v_terms_inst;
  if v_resynced then
    select coalesce(sum(i.amount), 0), count(*)
      into v_paid_rows_sum, v_paid_rows_count
      from public.installments i
     where i.bmr_id = p_bmr_id and i.status <> 'CANCELLED' and i.paid_amount > 0;

    if p_installments_payable < v_paid_rows_sum then
      raise exception 'correct_bmr_financials: new installments payable (%) is below the paid installment rows (%); paid installments cannot be reduced', p_installments_payable, v_paid_rows_sum;
    end if;

    -- Cancel every unpaid installment (the guard allows this; allocations of
    -- paid rows are preserved untouched).
    update public.installments
       set status = 'CANCELLED'
     where bmr_id = p_bmr_id and status <> 'CANCELLED' and paid_amount = 0;

    v_unpaid_total := p_installments_payable - v_paid_rows_sum;
    v_slots := v_count - v_paid_rows_count;

    if v_unpaid_total > 0 then
      if v_slots <= 0 then
        raise exception 'correct_bmr_financials: every installment slot is paid; cannot represent an installments payable of %', p_installments_payable;
      end if;
      v_cents := round(v_unpaid_total * 100)::bigint;
      if v_cents < v_slots then
        raise exception 'correct_bmr_financials: % cannot be distributed across % installments (each installment must be at least 0.01)', v_unpaid_total, v_slots;
      end if;
      v_per_cents := v_cents / v_slots;
      v_i := 0;
      for v_no in
        select gs.no
          from generate_series(1, 50) as gs(no)
         where not exists (
           select 1 from public.installments i
            where i.bmr_id = p_bmr_id and i.installment_no = gs.no and i.status <> 'CANCELLED'
         )
         order by gs.no
         limit v_slots
      loop
        v_i := v_i + 1;
        insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
        values (
          p_bmr_id,
          v_no.no,
          case when v_i = v_slots
               then (v_cents - v_per_cents * (v_slots - 1))::numeric(14, 2) / 100
               else v_per_cents::numeric(14, 2) / 100 end,
          'ACTIVE', 0
        );
      end loop;
    end if;
  end if;

  select coalesce(sum(i.amount), 0)
    into v_terms_inst_new
    from public.installments i
   where i.bmr_id = p_bmr_id and i.status <> 'CANCELLED';

  -- ------------------------------------------------------------------- deltas
  v_delta_booking_payable := p_booking_money_payable - v_cur_booking_payable;
  v_delta_booking_paid    := p_booking_money_paid    - v_cur_booking_paid;
  v_delta_inst_payable    := p_installments_payable  - (v_terms_inst_new + v_adj_inst_payable);
  v_delta_inst_paid       := p_installments_paid     - v_cur_inst_paid;
  v_delta_dev_payable     := p_dev_charges_payable   - v_cur_dev_payable;
  v_delta_dev_paid        := p_dev_charges_paid      - v_cur_dev_paid;
  v_delta_reg_payable     := p_reg_charges_payable   - v_cur_reg_payable;
  v_delta_reg_paid        := p_reg_charges_paid      - v_cur_reg_paid;
  v_delta_total_payable   := p_total_payable - (p_booking_money_payable + p_installments_payable + p_dev_charges_payable + p_reg_charges_payable);
  v_delta_total_paid      := p_total_paid    - (p_booking_money_paid    + p_installments_paid    + p_dev_charges_paid    + p_reg_charges_paid);

  if v_delta_booking_payable <> 0 or v_delta_booking_paid <> 0
     or v_delta_inst_payable <> 0 or v_delta_inst_paid <> 0
     or v_delta_dev_payable <> 0 or v_delta_dev_paid <> 0
     or v_delta_reg_payable <> 0 or v_delta_reg_paid <> 0
     or v_delta_total_payable <> 0 or v_delta_total_paid <> 0 then
    v_any_change := true;
  end if;

  -- A schedule resync (installments payable changed at term level) is a real
  -- correction even when the residual payable delta is zero.
  if v_resynced then
    v_any_change := true;
  end if;

  if not v_any_change then
    raise exception 'correct_bmr_financials: the submitted figures equal the current ledger; no correction needed';
  end if;

  -- An adjustment row is only needed when the ledger needs a residual delta;
  -- a pure schedule resync is fully represented by the regenerated rows.
  if v_any_change and (
       v_delta_booking_payable <> 0 or v_delta_booking_paid <> 0
       or v_delta_inst_payable <> 0 or v_delta_inst_paid <> 0
       or v_delta_dev_payable <> 0 or v_delta_dev_paid <> 0
       or v_delta_reg_payable <> 0 or v_delta_reg_paid <> 0
       or v_delta_total_payable <> 0 or v_delta_total_paid <> 0
     ) then
  insert into public.financial_adjustments (
    bmr_id,
    booking_money_payable_delta, booking_money_paid_delta,
    installments_payable_delta,  installments_paid_delta,
    dev_charges_payable_delta,   dev_charges_paid_delta,
    reg_charges_payable_delta,   reg_charges_paid_delta,
    total_payable_delta,         total_paid_delta,
    reason, created_by
  ) values (
    p_bmr_id,
    v_delta_booking_payable, v_delta_booking_paid,
    v_delta_inst_payable,    v_delta_inst_paid,
    v_delta_dev_payable,     v_delta_dev_paid,
    v_delta_reg_payable,     v_delta_reg_paid,
    v_delta_total_payable,   v_delta_total_paid,
    trim(p_reason), v_actor
  ) returning id into v_adjustment_id;
  end if;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_accounts', p_bmr_id,
    'financial correction applied to BMR ' || v_number
      || ' — payable: booking ' || v_cur_booking_payable || '->' || p_booking_money_payable
      || ', installments ' || v_cur_inst_payable || '->' || p_installments_payable
      || ', dev ' || v_cur_dev_payable || '->' || p_dev_charges_payable
      || ', registration ' || v_cur_reg_payable || '->' || p_reg_charges_payable
      || ', total ' || v_cur_total_payable || '->' || p_total_payable
      || ' — paid: booking ' || v_cur_booking_paid || '->' || p_booking_money_paid
      || ', installments ' || v_cur_inst_paid || '->' || p_installments_paid
      || ', dev ' || v_cur_dev_paid || '->' || p_dev_charges_paid
      || ', registration ' || v_cur_reg_paid || '->' || p_reg_charges_paid
      || ', total ' || v_cur_total_paid || '->' || p_total_paid
      || ' — ' || trim(p_reason),
    jsonb_build_object(
      'adjustment_id', v_adjustment_id,
      'booking_money_payable', v_cur_booking_payable,
      'booking_money_paid', v_cur_booking_paid,
      'installments_payable', v_cur_inst_payable,
      'installments_paid', v_cur_inst_paid,
      'dev_charges_payable', v_cur_dev_payable,
      'dev_charges_paid', v_cur_dev_paid,
      'reg_charges_payable', v_cur_reg_payable,
      'reg_charges_paid', v_cur_reg_paid,
      'total_payable', v_cur_total_payable,
      'total_paid', v_cur_total_paid
    ),
    jsonb_build_object(
      'adjustment_id', v_adjustment_id,
      'booking_money_payable', p_booking_money_payable,
      'booking_money_paid', p_booking_money_paid,
      'installments_payable', p_installments_payable,
      'installments_paid', p_installments_paid,
      'dev_charges_payable', p_dev_charges_payable,
      'dev_charges_paid', p_dev_charges_paid,
      'reg_charges_payable', p_reg_charges_payable,
      'reg_charges_paid', p_reg_charges_paid,
      'total_payable', p_total_payable,
      'total_paid', p_total_paid
    )
  );
end $$;

-- ---------------------------------------------------------------------------
-- v_bmr_ledger — rebased on the 00036 canonical definition. Every payable /
-- paid column now adds the signed financial_adjustments deltas for its
-- category, so an administrative correction IS part of the authoritative
-- ledger: it persists, survives reload, drives the BMR Financial Breakdown and
-- the outstanding balance. Component totals and the total can only differ by
-- an explicit audited TOTAL adjustment (total_*_delta).
--
-- DROP + CREATE (not CREATE OR REPLACE) for reviewability; the 00036/00016
-- grant is re-issued below the new definition. Column set and order are
-- unchanged from 00036.
-- ---------------------------------------------------------------------------
drop view if exists public.v_bmr_ledger;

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
  ), 0) + adj.booking_payable            as booking_money_payable,
  coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0) + adj.dev_payable                as dev_charges_payable,
  coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0) + adj.reg_payable                as reg_charges_payable,
  coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0) + adj.installments_payable       as installments_payable,
  coalesce((
    select sum(bp.booking_money_amount)
      from public.bmr_properties bp
     where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
  ), 0) + adj.booking_payable
  + coalesce((
    select sum(dc.amount_due)
      from public.development_charges dc
     where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
  ), 0) + adj.dev_payable
  + coalesce((
    select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
      from public.registration_charges rc
     where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
  ), 0) + adj.reg_payable
  + coalesce((
    select sum(i.amount)
      from public.installments i
     where i.bmr_id = b.id and i.status <> 'CANCELLED'
  ), 0) + adj.installments_payable
  + adj.total_payable                    as total_payable,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE'
  ), 0)
  + adj.booking_paid + adj.installments_paid
  + adj.dev_paid + adj.reg_paid + adj.total_paid
                                         as total_paid,
  (
      coalesce((
        select sum(bp.booking_money_amount)
          from public.bmr_properties bp
         where bp.bmr_id = b.id and bp.status <> 'CANCELLED'
      ), 0) + adj.booking_payable
    + coalesce((
        select sum(dc.amount_due)
          from public.development_charges dc
         where dc.bmr_id = b.id and dc.status <> 'CANCELLED'
      ), 0) + adj.dev_payable
    + coalesce((
        select sum(case when rc.charge_type = 'ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end)
          from public.registration_charges rc
         where rc.bmr_id = b.id and rc.status <> 'CANCELLED'
      ), 0) + adj.reg_payable
    + coalesce((
        select sum(i.amount)
          from public.installments i
         where i.bmr_id = b.id and i.status <> 'CANCELLED'
      ), 0) + adj.installments_payable
    + adj.total_payable
    )
  - (
      coalesce((
        select sum(pa.amount)
          from public.payment_allocations pa
         where pa.bmr_id = b.id and pa.status = 'ACTIVE'
      ), 0)
      + adj.booking_paid + adj.installments_paid
      + adj.dev_paid + adj.reg_paid + adj.total_paid
    )                                    as remaining,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
      join public.installments ii on ii.id = pa.installment_id
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'INSTALLMENT'
  ), 0) + adj.installments_paid          as installments_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'DEV_CHARGE'
  ), 0) + adj.dev_paid                   as dev_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'REG_CHARGE'
  ), 0) + adj.reg_paid                   as reg_charges_paid,
  coalesce((
    select sum(pa.amount)
      from public.payment_allocations pa
     where pa.bmr_id = b.id and pa.status = 'ACTIVE' and pa.allocation_type = 'BOOKING'
  ), 0) + adj.booking_paid               as booking_money_paid
from public.bmr_accounts b
left join lateral (
  select
    coalesce(sum(fa.booking_money_payable_delta), 0) as booking_payable,
    coalesce(sum(fa.booking_money_paid_delta), 0)    as booking_paid,
    coalesce(sum(fa.installments_payable_delta), 0)  as installments_payable,
    coalesce(sum(fa.installments_paid_delta), 0)     as installments_paid,
    coalesce(sum(fa.dev_charges_payable_delta), 0)   as dev_payable,
    coalesce(sum(fa.dev_charges_paid_delta), 0)      as dev_paid,
    coalesce(sum(fa.reg_charges_payable_delta), 0)   as reg_payable,
    coalesce(sum(fa.reg_charges_paid_delta), 0)      as reg_paid,
    coalesce(sum(fa.total_payable_delta), 0)         as total_payable,
    coalesce(sum(fa.total_paid_delta), 0)            as total_paid
  from public.financial_adjustments fa
  where fa.bmr_id = b.id
) adj on true;

grant select on public.v_bmr_ledger to authenticated;

-- ---------------------------------------------------------------------------
-- Execution permissions
-- ---------------------------------------------------------------------------
revoke all on function public.correct_bmr_financials(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, uuid) from public;
grant execute on function public.correct_bmr_financials(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, uuid) to authenticated;
