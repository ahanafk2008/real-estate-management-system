-- ============================================================================
-- 00083: schedule_source + LEGACY_PENDING header mode.
--
-- Implements decisions (g), R1, R2, R3 and R4 of DECISIONS-20261028.md:
--   * LEGACY_* headers must carry NULL installment terms (DB constraint);
--   * all payment allocations are blocked on LEGACY_PENDING (trigger + RPC);
--   * create_legacy_bmr_header is ADMIN-only (require_admin);
--   * correct_bmr_number is NOT part of this phase (BMR identifier immutable).
--
-- Depends on 00082 (text bmr_number).
-- ============================================================================

-- ===========================================================================
-- A. bmr_accounts: schedule_source + nullable terms
-- ===========================================================================

alter table public.bmr_accounts
  add column schedule_source text not null default 'GENERATED'
  check (schedule_source in ('GENERATED', 'LEGACY_PENDING', 'LEGACY_IMPORTED'));

-- Nullable terms: existing rows keep their values (all GENERATED).
alter table public.bmr_accounts
  alter column installment_count drop not null,
  alter column installment_amount drop not null;

-- R1 (database-enforced): GENERATED requires both terms; LEGACY_* requires
-- both NULL. A legacy header can never masquerade as a generated schedule.
alter table public.bmr_accounts
  add constraint bmr_schedule_terms
  check (
    (schedule_source = 'GENERATED'
      and installment_count is not null
      and installment_amount is not null
      and installment_amount > 0)
    or (schedule_source in ('LEGACY_PENDING', 'LEGACY_IMPORTED')
      and installment_count is null
      and installment_amount is null)
  );

-- ===========================================================================
-- B. v_bmr_ledger — recreated with the schedule_source marker; every
--    calculation is unchanged from 00039/00082.
-- ===========================================================================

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
  b.schedule_source,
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

-- ===========================================================================
-- C-E. Legacy header + validated promotion RPCs
-- ===========================================================================

-- ===========================================================================
-- C. create_legacy_bmr_header — header-only creation for a printed legacy BMR.
--    R3: ADMIN-only (require_admin), matching the approved import policy.
--    The BATCH-apply pathway is separately ADMIN-gated in 00085/00086.
-- ===========================================================================

create or replace function public.create_legacy_bmr_header(
  p_customer_id uuid,
  p_project_id uuid,
  p_bmr_number text,
  p_bmr_date date default null,
  p_actor_id uuid default null
)
 returns uuid
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_bmr_id uuid;
  v_number text;
  v_key text;
  v_project_active boolean;
  v_generated_at timestamptz;
begin
  v_actor := public.require_admin(p_actor_id);
  if p_bmr_number is null then
    raise exception 'create_legacy_bmr_header: a printed BMR number is required';
  end if;
  if not public.owns_customer(p_customer_id) then
    raise exception 'create_legacy_bmr_header: customer % is not owned by the authenticated user', p_customer_id;
  end if;
  if not public.owns_project(p_project_id) then
    raise exception 'create_legacy_bmr_header: project % is not owned by the authenticated user', p_project_id;
  end if;
  select exists (
    select 1 from public.projects
     where id = p_project_id and status = 'ACTIVE' and deleted_at is null
  ) into v_project_active;
  if not v_project_active then
    raise exception 'create_legacy_bmr_header: project % does not exist or is not active', p_project_id;
  end if;
  if not exists (select 1 from public.customers where id = p_customer_id and deleted_at is null) then
    raise exception 'create_legacy_bmr_header: customer % does not exist', p_customer_id;
  end if;

  -- Same validation as create_bmr: preserve exactly, outer trim only.
  v_number := btrim(p_bmr_number);
  if char_length(v_number) not between 1 and 40 then
    raise exception 'create_legacy_bmr_header: BMR number must be 1-40 characters';
  end if;
  if v_number ~ '[[:cntrl:]]' then
    raise exception 'create_legacy_bmr_header: BMR number contains control characters';
  end if;
  v_key := upper(regexp_replace(v_number, '\s+', '', 'g'));
  if exists (
    select 1 from public.bmr_accounts
     where owner_id = v_actor and bmr_number_key = v_key
  ) then
    raise exception 'create_legacy_bmr_header: BMR number % already exists', v_number
      using errcode = '23505';
  end if;

  -- Faithful "Opened" date from the source (date-only -> UTC midnight).
  v_generated_at := coalesce(
    (p_bmr_date::timestamp at time zone 'UTC'),
    now()
  );

  insert into public.bmr_accounts
    (project_id, customer_id, bmr_number, status, owner_id,
     schedule_source, installment_count, installment_amount, generated_at)
  values
    (p_project_id, p_customer_id, v_number, 'ACTIVE', v_actor,
     'LEGACY_PENDING', null, null,
     v_generated_at)
  returning id into v_bmr_id;

  insert into public.ownership_history
    (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by)
  values (v_bmr_id, p_customer_id, now(), null, 'initial', v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'bmr_accounts', v_bmr_id,
    'Legacy BMR ' || v_number || ' created with schedule pending',
    null,
    jsonb_build_object(
      'bmr_number', v_number,
      'schedule_source', 'LEGACY_PENDING',
      'project_id', p_project_id,
      'customer_id', p_customer_id,
      'status', 'ACTIVE',
      'generated_at', v_generated_at
    )
  );
  return v_bmr_id;
end $function$;

revoke all on function public.create_legacy_bmr_header(uuid, uuid, text, date, uuid) from public, anon;
grant execute on function public.create_legacy_bmr_header(uuid, uuid, text, date, uuid) to authenticated;

-- ===========================================================================
-- D. promote_legacy_bmr_schedule — the ONLY authenticated transition out of
--    LEGACY_PENDING. R1: it validates that the header is ACTIVE and that a
--    real official schedule exists (>= 1 non-cancelled installment row) before
--    allowing LEGACY_PENDING -> LEGACY_IMPORTED. It never invents terms: a
--    legacy schedule stays summarized by its rows, so installment_count and
--    installment_amount remain NULL (enforced by bmr_schedule_terms).
-- ===========================================================================

create or replace function public.promote_legacy_bmr_schedule(
  p_bmr_id uuid,
  p_actor_id uuid default null
)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_source text;
  v_status public.bmr_status;
  v_rows int;
  v_owners int;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'promote_legacy_bmr_schedule: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;

  select schedule_source, status into v_source, v_status
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_source is null then
    raise exception 'promote_legacy_bmr_schedule: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'promote_legacy_bmr_schedule: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if v_source <> 'LEGACY_PENDING' then
    raise exception 'promote_legacy_bmr_schedule: BMR % is % (only LEGACY_PENDING can be promoted)', p_bmr_id, v_source;
  end if;

  select count(*) into v_rows
    from public.installments
   where bmr_id = p_bmr_id and status <> 'CANCELLED';
  if v_rows = 0 then
    raise exception 'promote_legacy_bmr_schedule: BMR % has no imported schedule rows; import the reviewed schedule first', p_bmr_id;
  end if;

  update public.bmr_accounts
     set schedule_source = 'LEGACY_IMPORTED', updated_at = now()
   where id = p_bmr_id;

  perform public.write_audit(
    v_actor, 'STATUS_CHANGE', 'bmr_accounts', p_bmr_id,
    'legacy schedule imported for BMR ' || p_bmr_id || ' (' || v_rows || ' rows)',
    jsonb_build_object('schedule_source', 'LEGACY_PENDING'),
    jsonb_build_object('schedule_source', 'LEGACY_IMPORTED', 'schedule_rows', v_rows)
  );
end $function$;

revoke all on function public.promote_legacy_bmr_schedule(uuid, uuid) from public, anon;
grant execute on function public.promote_legacy_bmr_schedule(uuid, uuid) to authenticated;

-- ===========================================================================
-- E. bmr_accounts_guard — schedule_source is immutable except the one
--    validated PENDING -> IMPORTED transition through trusted infra.
-- ===========================================================================

-- @@ function: bmr_accounts_guard @@
CREATE OR REPLACE FUNCTION public.bmr_accounts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  -- 00083: schedule_source is part of the immutable identity. The only
  -- transition allowed anywhere is LEGACY_PENDING -> LEGACY_IMPORTED, and only
  -- through trusted infrastructure (the reviewed promotion RPC runs as the
  -- table owner; direct authenticated writes never reach the allow branch).
  if new.schedule_source is distinct from old.schedule_source then
    if not (old.schedule_source = 'LEGACY_PENDING'
            and new.schedule_source = 'LEGACY_IMPORTED'
            and public.is_trusted_infra(tg_relid)) then
      raise exception 'bmr_accounts: schedule_source is immutable; LEGACY_PENDING may only advance to LEGACY_IMPORTED through the authorised workflow';
    end if;
  end if;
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
end $function$
;

-- ===========================================================================
-- F-K. RPCs that must not operate on a pending legacy schedule
-- ===========================================================================

-- @@ function: generate_installments @@
-- ===========================================================================
-- F. generate_installments — refuses LEGACY_PENDING (R1: the schedule must be
--    imported, never generated, for a legacy header).
-- ===========================================================================

create or replace function public.generate_installments(p_bmr_id uuid, p_actor_id uuid)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare
  v_actor uuid;
  v_amt numeric(14, 2);
  v_count int;
  v_status public.bmr_status;
  v_source text;
  i int;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'generate_installments: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select installment_amount, installment_count, status, schedule_source
    into v_amt, v_count, v_status, v_source
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'generate_installments: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'generate_installments: legacy schedule is pending; import the reviewed schedule first';
  end if;
  if v_status <> 'ACTIVE' then
    raise exception 'generate_installments: BMR % is not active', p_bmr_id;
  end if;
  if exists (select 1 from public.installments where bmr_id = p_bmr_id) then
    raise exception 'generate_installments: schedule already exists for BMR %', p_bmr_id;
  end if;
  for i in 1..v_count loop
    insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
    values (p_bmr_id, i, v_amt, 'ACTIVE', 0);
  end loop;
  perform public.write_audit(
    v_actor, 'CREATE', 'installments', p_bmr_id,
    'generated ' || v_count || ' installments',
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'count', v_count, 'installment_amount', v_amt)
  );
end $function$
;

-- @@ function: correct_bmr_financials @@
CREATE OR REPLACE FUNCTION public.correct_bmr_financials(p_bmr_id uuid, p_booking_money_payable numeric, p_booking_money_paid numeric, p_installments_payable numeric, p_installments_paid numeric, p_dev_charges_payable numeric, p_dev_charges_paid numeric, p_reg_charges_payable numeric, p_reg_charges_paid numeric, p_total_payable numeric, p_total_paid numeric, p_reason text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_number text; v_source text; v_status public.bmr_status; v_count int;
  v_adj_booking_payable numeric(14,2); v_adj_booking_paid numeric(14,2);
  v_adj_inst_payable numeric(14,2); v_adj_inst_paid numeric(14,2);
  v_adj_dev_payable numeric(14,2); v_adj_dev_paid numeric(14,2);
  v_adj_reg_payable numeric(14,2); v_adj_reg_paid numeric(14,2);
  v_adj_total_payable numeric(14,2); v_adj_total_paid numeric(14,2);
  v_terms_booking numeric(14,2); v_terms_dev numeric(14,2);
  v_terms_reg numeric(14,2); v_terms_inst numeric(14,2);
  v_alloc_booking numeric(14,2); v_alloc_dev numeric(14,2);
  v_alloc_reg numeric(14,2); v_alloc_inst numeric(14,2);
  v_cur_booking_payable numeric(14,2); v_cur_booking_paid numeric(14,2);
  v_cur_inst_payable numeric(14,2); v_cur_inst_paid numeric(14,2);
  v_cur_dev_payable numeric(14,2); v_cur_dev_paid numeric(14,2);
  v_cur_reg_payable numeric(14,2); v_cur_reg_paid numeric(14,2);
  v_cur_total_payable numeric(14,2); v_cur_total_paid numeric(14,2);
  v_paid_rows_sum numeric(14,2); v_paid_rows_count int;
  v_unpaid_total numeric(14,2); v_slots int;
  v_cents bigint; v_per_cents bigint; v_i int; v_terms_inst_new numeric(14,2); v_no record;
  v_delta_booking_payable numeric(14,2); v_delta_booking_paid numeric(14,2);
  v_delta_inst_payable numeric(14,2); v_delta_inst_paid numeric(14,2);
  v_delta_dev_payable numeric(14,2); v_delta_dev_paid numeric(14,2);
  v_delta_reg_payable numeric(14,2); v_delta_reg_paid numeric(14,2);
  v_delta_total_payable numeric(14,2); v_delta_total_paid numeric(14,2);
  v_any_change boolean := false; v_resynced boolean := false;
  v_adjustment_id uuid;
begin  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'correct_bmr_financials: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  if p_reason is null or length(trim(p_reason)) = 0 then
    raise exception 'correct_bmr_financials: a correction reason is required';
  end if;

  select bmr_number, status, installment_count, schedule_source
    into v_number, v_status, v_count, v_source
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'correct_bmr_financials: legacy schedule is pending; there is no schedule to correct';
  end if;
  if v_status = 'CANCELLED' then
    raise exception 'correct_bmr_financials: BMR % is cancelled; its ledger reconstructs to zero and cannot be corrected', v_number;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any mutation.
  if v_status <> 'ACTIVE' then
    raise exception 'correct_bmr_financials: BMR % is not ACTIVE (%)', v_number, v_status;
  end if;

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

  select
    coalesce(sum(booking_money_payable_delta),0), coalesce(sum(booking_money_paid_delta),0),
    coalesce(sum(installments_payable_delta),0),  coalesce(sum(installments_paid_delta),0),
    coalesce(sum(dev_charges_payable_delta),0),   coalesce(sum(dev_charges_paid_delta),0),
    coalesce(sum(reg_charges_payable_delta),0),   coalesce(sum(reg_charges_paid_delta),0),
    coalesce(sum(total_payable_delta),0),         coalesce(sum(total_paid_delta),0)
    into
    v_adj_booking_payable, v_adj_booking_paid,
    v_adj_inst_payable, v_adj_inst_paid,
    v_adj_dev_payable, v_adj_dev_paid,
    v_adj_reg_payable, v_adj_reg_paid,
    v_adj_total_payable, v_adj_total_paid
    from public.financial_adjustments where bmr_id = p_bmr_id;

  select
    coalesce((select sum(bp.booking_money_amount) from public.bmr_properties bp where bp.bmr_id=p_bmr_id and bp.status<>'CANCELLED'),0),
    coalesce((select sum(dc.amount_due) from public.development_charges dc where dc.bmr_id=p_bmr_id and dc.status<>'CANCELLED'),0),
    coalesce((select sum(case when rc.charge_type='ADJUSTMENT_DISCOUNT' then -rc.amount else rc.amount end) from public.registration_charges rc where rc.bmr_id=p_bmr_id and rc.status<>'CANCELLED'),0),
    coalesce((select sum(i.amount) from public.installments i where i.bmr_id=p_bmr_id and i.status<>'CANCELLED'),0)
    into v_terms_booking, v_terms_dev, v_terms_reg, v_terms_inst;

  select
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='BOOKING'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='DEV_CHARGE'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='REG_CHARGE'),0),
    coalesce((select sum(pa.amount) from public.payment_allocations pa where pa.bmr_id=p_bmr_id and pa.status='ACTIVE' and pa.allocation_type='INSTALLMENT'),0)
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
  v_resynced := p_installments_payable <> v_terms_inst;
  if v_resynced then
    select coalesce(sum(i.amount),0), count(*)
      into v_paid_rows_sum, v_paid_rows_count
      from public.installments i
     where i.bmr_id=p_bmr_id and i.status<>'CANCELLED' and i.paid_amount>0;
    if p_installments_payable < v_paid_rows_sum then
      raise exception 'correct_bmr_financials: new installments payable (%) is below the paid installment rows (%)', p_installments_payable, v_paid_rows_sum;
    end if;
    update public.installments set status='CANCELLED' where bmr_id=p_bmr_id and status<>'CANCELLED' and paid_amount=0;
    v_unpaid_total := p_installments_payable - v_paid_rows_sum;
    v_slots := v_count - v_paid_rows_count;
    if v_unpaid_total > 0 then
      if v_slots <= 0 then
        raise exception 'correct_bmr_financials: every installment slot is paid; cannot represent an installments payable of %', p_installments_payable;
      end if;
      v_cents := round(v_unpaid_total * 100)::bigint;
      if v_cents < v_slots then
        raise exception 'correct_bmr_financials: % cannot be distributed across % installments (each must be at least 0.01)', v_unpaid_total, v_slots;
      end if;
      v_per_cents := v_cents / v_slots;
      v_i := 0;
      for v_no in
        select gs.no from generate_series(1,50) as gs(no)
         where not exists (select 1 from public.installments i where i.bmr_id=p_bmr_id and i.installment_no=gs.no and i.status<>'CANCELLED')
         order by gs.no limit v_slots
      loop
        v_i := v_i + 1;
        insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
        values (p_bmr_id, v_no.no,
          case when v_i=v_slots then (v_cents - v_per_cents*(v_slots-1))::numeric(14,2)/100
               else v_per_cents::numeric(14,2)/100 end,
          'ACTIVE', 0);
      end loop;
    end if;
  end if;

  select coalesce(sum(i.amount),0) into v_terms_inst_new
    from public.installments i where i.bmr_id=p_bmr_id and i.status<>'CANCELLED';
  v_delta_booking_payable := p_booking_money_payable - v_cur_booking_payable;
  v_delta_booking_paid    := p_booking_money_paid - v_cur_booking_paid;
  v_delta_inst_payable    := p_installments_payable - (v_terms_inst_new + v_adj_inst_payable);
  v_delta_inst_paid       := p_installments_paid - v_cur_inst_paid;
  v_delta_dev_payable     := p_dev_charges_payable - v_cur_dev_payable;
  v_delta_dev_paid        := p_dev_charges_paid - v_cur_dev_paid;
  v_delta_reg_payable     := p_reg_charges_payable - v_cur_reg_payable;
  v_delta_reg_paid        := p_reg_charges_paid - v_cur_reg_paid;
  v_delta_total_payable   := p_total_payable - (p_booking_money_payable + p_installments_payable + p_dev_charges_payable + p_reg_charges_payable);
  v_delta_total_paid      := p_total_paid - (p_booking_money_paid + p_installments_paid + p_dev_charges_paid + p_reg_charges_paid);

  if v_delta_booking_payable<>0 or v_delta_booking_paid<>0 or v_delta_inst_payable<>0 or v_delta_inst_paid<>0
     or v_delta_dev_payable<>0 or v_delta_dev_paid<>0 or v_delta_reg_payable<>0 or v_delta_reg_paid<>0
     or v_delta_total_payable<>0 or v_delta_total_paid<>0 then
    v_any_change := true;
  end if;
  if v_resynced then v_any_change := true; end if;
  if not v_any_change then
    raise exception 'correct_bmr_financials: the submitted figures equal the current ledger; no correction needed';
  end if;

  if v_any_change and (
       v_delta_booking_payable<>0 or v_delta_booking_paid<>0 or v_delta_inst_payable<>0 or v_delta_inst_paid<>0
       or v_delta_dev_payable<>0 or v_delta_dev_paid<>0 or v_delta_reg_payable<>0 or v_delta_reg_paid<>0
       or v_delta_total_payable<>0 or v_delta_total_paid<>0) then
    insert into public.financial_adjustments (
      bmr_id, booking_money_payable_delta, booking_money_paid_delta,
      installments_payable_delta, installments_paid_delta,
      dev_charges_payable_delta, dev_charges_paid_delta,
      reg_charges_payable_delta, reg_charges_paid_delta,
      total_payable_delta, total_paid_delta, reason, created_by
    ) values (
      p_bmr_id, v_delta_booking_payable, v_delta_booking_paid,
      v_delta_inst_payable, v_delta_inst_paid,
      v_delta_dev_payable, v_delta_dev_paid,
      v_delta_reg_payable, v_delta_reg_paid,
      v_delta_total_payable, v_delta_total_paid,
      trim(p_reason), v_actor
    ) returning id into v_adjustment_id;
  end if;

  perform public.write_audit(
    v_actor, 'UPDATE', 'bmr_accounts', p_bmr_id,
    'financial correction applied to BMR ' || v_number || ' - ' || trim(p_reason),
    jsonb_build_object(
      'adjustment_id', v_adjustment_id,
      'booking_money_payable', v_cur_booking_payable, 'booking_money_paid', v_cur_booking_paid,
      'installments_payable', v_cur_inst_payable, 'installments_paid', v_cur_inst_paid,
      'dev_charges_payable', v_cur_dev_payable, 'dev_charges_paid', v_cur_dev_paid,
      'reg_charges_payable', v_cur_reg_payable, 'reg_charges_paid', v_cur_reg_paid,
      'total_payable', v_cur_total_payable, 'total_paid', v_cur_total_paid,
      'booking_money_payable_target', p_booking_money_payable, 'booking_money_paid_target', p_booking_money_paid,
      'installments_payable_target', p_installments_payable, 'installments_paid_target', p_installments_paid,
      'dev_charges_payable_target', p_dev_charges_payable, 'dev_charges_paid_target', p_dev_charges_paid,
      'reg_charges_payable_target', p_reg_charges_payable, 'reg_charges_paid_target', p_reg_charges_paid,
      'total_payable_target', p_total_payable, 'total_paid_target', p_total_paid),
    null);
end $function$
;

-- @@ function: edit_installment_schedule @@
CREATE OR REPLACE FUNCTION public.edit_installment_schedule(p_bmr_id uuid, p_installment_amount numeric, p_reason text DEFAULT NULL::text, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid; v_bmr jsonb; v_number text; v_old_amount numeric(14, 2);
  v_count int; v_paid_count int; v_unpaid_count int; i int; v_status public.bmr_status;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'edit_installment_schedule: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select to_jsonb(b), installment_amount, status into v_bmr, v_old_amount, v_status
    from public.bmr_accounts b where id = p_bmr_id for update;
  if v_bmr is null then
    raise exception 'edit_installment_schedule: BMR % does not exist', p_bmr_id;
  end if;
  -- Phase 3 guard: freeze COMPLETED before any installment cancellation,
  -- regeneration, bmr_accounts update or audit.
  if v_status <> 'ACTIVE' then
    raise exception 'edit_installment_schedule: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if v_bmr->>'schedule_source' = 'LEGACY_PENDING' then
    raise exception 'edit_installment_schedule: legacy schedule is pending; import the reviewed schedule first';
  end if;

  v_number := v_bmr->>'bmr_number';
  -- NOTE (4T fix): 00037 hardcoded the regeneration loop at 1..50 while the
  -- schema caps installment_no at 50 AND bmr_accounts.installment_count is the
  -- authoritative schedule length — a 24-installment BMR ballooned to 50
  -- ACTIVE installments for every caller. Bind the loop to installment_count.
  v_count := (v_bmr->>'installment_count')::int;
  if v_count is null or v_count <= 0 then
    raise exception 'edit_installment_schedule: BMR % has an invalid installment count (%)', p_bmr_id, v_count;
  end if;
  if p_installment_amount is null or p_installment_amount <= 0 then
    raise exception 'edit_installment_schedule: installment amount must be positive';
  end if;
  if p_installment_amount = v_old_amount then
    raise exception 'edit_installment_schedule: new amount equals current amount; no change needed';
  end if;

  select count(*) into v_paid_count from public.installments
   where bmr_id=p_bmr_id and paid_amount>0 and status<>'CANCELLED';
  select count(*) into v_unpaid_count from public.installments
   where bmr_id=p_bmr_id and paid_amount=0 and status<>'CANCELLED';

  update public.installments set status='CANCELLED'
   where bmr_id=p_bmr_id and paid_amount=0 and status<>'CANCELLED';

  for i in 1..v_count loop
    if not exists (select 1 from public.installments
       where bmr_id=p_bmr_id and installment_no=i and paid_amount>0 and status<>'CANCELLED') then
      insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
      values (p_bmr_id, i, p_installment_amount, 'ACTIVE', 0);
    end if;
  end loop;

  update public.bmr_accounts set installment_amount=p_installment_amount, updated_at=now()
   where id=p_bmr_id;

  perform public.write_audit(
    v_actor, 'UPDATE', 'installments', p_bmr_id,
    'installment schedule on BMR ' || v_number || ' regenerated from ' || v_old_amount || ' to ' || p_installment_amount
      || ' (' || v_paid_count || ' paid preserved, ' || v_unpaid_count || ' unpaid regenerated)'
      || case when p_reason is null or p_reason = '' then '' else ' - ' || p_reason end,
    jsonb_build_object('old_installment_amount', v_old_amount, 'paid_preserved', v_paid_count, 'unpaid_regenerated', v_unpaid_count),
    jsonb_build_object('new_installment_amount', p_installment_amount));
end $function$
;

-- @@ function: record_payment @@
CREATE OR REPLACE FUNCTION public.record_payment(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_plan jsonb, p_actor_id uuid, p_receipt_number text DEFAULT NULL::text, p_cheque_number text DEFAULT NULL::text, p_cheque_date date DEFAULT NULL::date, p_bank_name text DEFAULT NULL::text, p_mobile_banking_provider text DEFAULT NULL::text, p_transaction_reference text DEFAULT NULL::text, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_payment_id uuid;
  v_bmr_status public.bmr_status;
  v_number text;
  v_source text;
  v_plan_total numeric(14, 2);
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'record_payment: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;

  select status, bmr_number, schedule_source into v_bmr_status, v_number, v_source
    from public.bmr_accounts where id = p_bmr_id for update;
  if v_bmr_status is null then
    raise exception 'record_payment: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'record_payment: the historical schedule of this legacy BMR is pending; nothing can be recorded as received yet';
  end if;
  if v_bmr_status <> 'ACTIVE' then
    raise exception 'record_payment: BMR % is not active', p_bmr_id;
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'record_payment: amount must be positive';
  end if;
  if p_payment_date is null or p_method is null then
    raise exception 'record_payment: payment_date and method are required';
  end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'record_payment: a non-empty allocation plan is required';
  end if;

  select coalesce(sum(x.amount), 0) into v_plan_total
    from jsonb_to_recordset(p_plan) as x(amount numeric(14, 2));
  if v_plan_total is distinct from p_amount then
    raise exception 'record_payment: plan total (%) must equal the payment amount (%)', v_plan_total, p_amount;
  end if;

  insert into public.payments
    (bmr_id, receipt_number, amount, payment_date, method,
     cheque_number, cheque_date, bank_name, mobile_banking_provider, transaction_reference,
     notes, status, recorded_by)
  values
    (p_bmr_id, p_receipt_number, p_amount, p_payment_date, p_method,
     p_cheque_number, p_cheque_date, p_bank_name, p_mobile_banking_provider, p_transaction_reference,
     p_notes, 'ACTIVE', v_actor)
  returning id into v_payment_id;

  perform public.apply_allocation_plan(p_bmr_id, v_payment_id, p_plan, p_amount, v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'payments', v_payment_id,
    'payment of ' || p_amount || ' received for BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'amount', p_amount, 'payment_date', p_payment_date,
                       'method', p_method, 'plan', p_plan)
  );
  return v_payment_id;
end $function$
;

-- @@ function: early_settlement @@
CREATE OR REPLACE FUNCTION public.early_settlement(p_bmr_id uuid, p_amount numeric, p_payment_date date, p_method payment_method, p_actor_id uuid, p_notes text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_plan jsonb := '[]'::jsonb;
  v_funded_plan jsonb := '[]'::jsonb;
  v_remaining numeric(14, 2) := 0;
  v_discount numeric(14, 2);
  v_disc_left numeric(14, 2);
  v_rem numeric(14, 2);
  v_status public.bmr_status;
  v_source text;
  v_payment_id uuid;
  r record;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'early_settlement: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select status, schedule_source into v_status, v_source from public.bmr_accounts where id = p_bmr_id for update;
  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'early_settlement: legacy schedule is pending; the remaining balance cannot be computed yet';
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
  -- Registration charges (00036): settle whatever remains on each ACTIVE,
  -- payable row; ADJUSTMENT_DISCOUNT rows are never funded.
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

  -- -------------------------------------------------------------------------
  -- 00056: consume the discount inside the plan. The plan above holds the
  -- GROSS remainders; discount rows can never receive money, so the discount
  -- is consumed by under-allocating the payable entries — walked BACKWARDS so
  -- the registration charges (the plan's tail, the documented absorber) are
  -- reduced first, then dev charges and booking money. INSTALLMENT entries are
  -- never reduced: that is the 00056 business rule (a settlement discount is
  -- absorbed by registration charges / development charges / booking money),
  -- NOT a schema restriction — installments may be partially funded by a
  -- payment since 00034/00077, but a discount is never applied to them.
  -- Zeroed entries are dropped; untouched entries are prepended verbatim so
  -- the final plan keeps its original order. After this pass the plan total
  -- equals v_remaining exactly (gross remainders minus the discount), the
  -- authoritative ledger remaining balance.
  -- -------------------------------------------------------------------------
  v_disc_left := v_discount;
  -- jsonb arrays are 0-based: walk n-1 .. 0 (backwards), never n..1.
  for i in reverse jsonb_array_length(v_plan) - 1..0 loop
    if v_disc_left <= 0 or v_plan -> i ->> 'type' = 'INSTALLMENT' then
      v_funded_plan := (v_plan -> i) || v_funded_plan;
    else
      v_rem := (v_plan -> i ->> 'amount')::numeric(14, 2)
               - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      v_disc_left := v_disc_left - least(v_disc_left, (v_plan -> i ->> 'amount')::numeric(14, 2));
      if v_rem > 0 then
        v_funded_plan := jsonb_build_object('type', v_plan -> i ->> 'type',
                                            'target_id', (v_plan -> i ->> 'target_id')::uuid,
                                            'amount', v_rem,
                                            'bmr_property_id', (v_plan -> i ->> 'bmr_property_id')::uuid)
                         || v_funded_plan;
      end if;
    end if;
  end loop;
  if v_disc_left > 0 then
    raise exception 'early_settlement: the active ADJUSTMENT_DISCOUNT (%) exceeds the remaining registration charges, development charges and booking money; the plan cannot be balanced because a settlement discount is never applied to installments (they are funded at their full remaining balance)', v_discount;
  end if;
  v_plan := v_funded_plan;

  -- Discounts reduce the final settlement amount; the plan above now funds
  -- exactly this balance.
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
end $function$
;

-- @@ function: create_land_registration @@
CREATE OR REPLACE FUNCTION public.create_land_registration(p_deed_number text, p_registration_date date, p_bmr_id uuid, p_purchaser_name text, p_seller_name text, p_plot_size numeric, p_plot_size_unit text, p_notes text, p_plots jsonb, p_actor_id uuid DEFAULT NULL::uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_actor uuid;
  v_bmr public.bmr_accounts%rowtype;
  v_id uuid;
  v_entry jsonb;
  v_bp_id uuid;
  v_bp_bmr uuid;
  v_bp_status public.bmr_property_status;
  v_mouza text;
  v_khatian text;
  v_dag text;
  v_seen uuid[] := '{}'::uuid[];
  v_count int := 0;
begin
  v_actor := public.require_company_member(p_actor_id);

  if p_plots is null or jsonb_typeof(p_plots) is distinct from 'array' or jsonb_array_length(p_plots) = 0 then
    raise exception 'create_land_registration: p_plots must be a non-empty JSON array of {bmr_property_id, mouza, khatian, dag_number} objects';
  end if;

  if btrim(coalesce(p_deed_number, '')) = '' then
    raise exception 'create_land_registration: deed number is required';
  end if;
  if btrim(coalesce(p_purchaser_name, '')) = '' or btrim(coalesce(p_seller_name, '')) = '' then
    raise exception 'create_land_registration: purchaser and seller names are required';
  end if;

  -- Authoritative eligibility: existence, ownership, status, ledger balance.
  select * into v_bmr from public.bmr_accounts where id = p_bmr_id;
  if v_bmr.schedule_source = 'LEGACY_PENDING' then
    raise exception 'create_land_registration: legacy schedule is pending; a full-payment registration cannot exist yet';
  end if;
  perform public.assert_land_registration_eligible(p_bmr_id);

  -- Pass 1: validate every plot entry before writing anything.
  for v_entry in select * from jsonb_array_elements(p_plots) loop
    v_bp_id := nullif(btrim(coalesce(v_entry->>'bmr_property_id', '')), '');
    if v_bp_id is null then
      raise exception 'create_land_registration: every plot entry needs a bmr_property_id';
    end if;
    v_mouza := btrim(coalesce(v_entry->>'mouza', ''));
    v_khatian := btrim(coalesce(v_entry->>'khatian', ''));
    v_dag := btrim(coalesce(v_entry->>'dag_number', ''));
    if v_mouza = '' or v_khatian = '' or v_dag = '' then
      raise exception 'create_land_registration: every plot entry needs non-empty mouza, khatian and dag_number';
    end if;
    if length(v_mouza) > 150 or length(v_khatian) > 150 or length(v_dag) > 150 then
      raise exception 'create_land_registration: mouza, khatian and dag_number must be at most 150 characters';
    end if;

    select bmr_id, status into v_bp_bmr, v_bp_status
      from public.bmr_properties where id = v_bp_id::uuid;
    if v_bp_bmr is null or v_bp_bmr is distinct from p_bmr_id then
      raise exception 'create_land_registration: plot link % does not belong to BMR %', v_bp_id, p_bmr_id;
    end if;
    if v_bp_status = 'CANCELLED' then
      raise exception 'create_land_registration: plot link % is CANCELLED and cannot be registered', v_bp_id;
    end if;
    if v_bp_id::uuid = any (v_seen) then
      raise exception 'create_land_registration: plot link % appears more than once', v_bp_id;
    end if;
    v_seen := v_seen || v_bp_id::uuid;
  end loop;

  -- Pass 2: write the registration and its identifier rows atomically. The
  -- trg_land_registrations_payment_guard trigger re-validates eligibility on
  -- this insert; the plots guard re-validates BMR membership on each row.
  insert into public.land_registrations
    (deed_number, registration_date, bmr_id, purchaser_name, seller_name,
     plot_size, plot_size_unit, notes, registered_by, owner_id)
  values
    (btrim(p_deed_number), p_registration_date, p_bmr_id,
     btrim(p_purchaser_name), btrim(p_seller_name),
     p_plot_size, btrim(p_plot_size_unit), p_notes, v_actor, v_bmr.owner_id)
  returning id into v_id;

  for v_entry in select * from jsonb_array_elements(p_plots) loop
    insert into public.land_registration_plots
      (land_registration_id, bmr_property_id, mouza, khatian, dag_number)
    values
      (v_id, (v_entry->>'bmr_property_id')::uuid,
       btrim(v_entry->>'mouza'), btrim(v_entry->>'khatian'), btrim(v_entry->>'dag_number'));
    v_count := v_count + 1;
  end loop;

  perform public.write_audit(
    v_actor, 'CREATE', 'land_registrations', v_id,
    'Land registration ' || btrim(p_deed_number) || ' recorded for BMR #' || v_bmr.bmr_number
      || ' covering ' || v_count || ' plot(s)',
    null,
    jsonb_build_object(
      'deed_number', btrim(p_deed_number),
      'bmr_id', p_bmr_id,
      'plot_count', v_count
    )
  );

  return v_id;
end $function$
;

-- ===========================================================================
-- L. R2: no payment allocation of any type may reference a LEGACY_PENDING
--    header. This is a database-level backstop: it also catches direct DML and
--    any future allocation path that bypasses record_payment. Historical
--    payment rows are preserved in staging, never written as allocations.
-- ===========================================================================

create or replace function public.payment_allocations_legacy_guard()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $function$
declare
  v_source text;
begin
  select schedule_source into v_source
    from public.bmr_accounts where id = new.bmr_id;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'payment_allocations: BMR % has a pending legacy schedule; no payment can be allocated', new.bmr_id;
  end if;
  return new;
end $function$;

drop trigger if exists trg_payment_allocations_legacy_guard on public.payment_allocations;
create trigger trg_payment_allocations_legacy_guard
  before insert or update on public.payment_allocations
  for each row execute function public.payment_allocations_legacy_guard();

-- ===========================================================================
-- N. Postcondition
-- ===========================================================================
do $$
begin
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    where c.relname = 'bmr_accounts' and a.attname = 'schedule_source' and a.attisdropped = false
  ) then
    raise exception '00083: schedule_source missing after migration';
  end if;
  if exists (
    select 1 from public.bmr_accounts
     where (schedule_source = 'GENERATED' and (installment_count is null or installment_amount is null))
        or (schedule_source <> 'GENERATED' and (installment_count is not null or installment_amount is not null))
  ) then
    raise exception '00083: bmr_schedule_terms violated after migration';
  end if;
  if not exists (select 1 from public.v_bmr_ledger limit 0) then
    -- view exists (LIMIT 0 still resolves the relation)
    null;
  end if;
end $$;
