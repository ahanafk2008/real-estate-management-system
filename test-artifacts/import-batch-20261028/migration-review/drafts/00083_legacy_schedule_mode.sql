-- ============================================================================
-- 00083 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):
-- schedule_source + LEGACY_PENDING header mode.
--
-- Implements decision (g) of DECISIONS-20261028.md (approved).
-- Design: test-artifacts/import-batch-20261028/legacy-schedule-plan.md.
-- Depends on 00082 (text bmr_number) — the legacy header RPC inserts text.
--
-- TWO REVIEW POINTS flagged against the plan sketch:
--   * R1: bmr_schedule_terms enforces NULL terms for LEGACY_* (the plan only
--     stated the intent; this tightens it — see area-2 section 2).
--   * R2: record_payment is BLOCKED for LEGACY_PENDING headers (plan open
--     question §9.4, safest default). Remove that block if booking-only
--     allocations are preferred.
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

-- R1 (tightened): GENERATED requires both terms; LEGACY_* requires both NULL.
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
-- B. v_bmr_ledger — recreated (third recreation in the series) with the
--    schedule_source marker exposed; every calculation is 00039's, unchanged.
--    (Drop first; full body; grant re-issued.)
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
-- C. create_legacy_bmr_header — the header-only RPC (plan section 3.2).
--    Authorization: require_company_member (same wall as create_bmr);
--    the BATCH-apply pathway is separately ADMIN-gated in 00085/00086.
--    Review question: raise this direct RPC to require_admin as well.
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
  v_actor := public.require_company_member(p_actor_id);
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

  -- Faithful "Opened" date from the source when available.
  v_generated_at := coalesce(p_bmr_date::timestamptz, now());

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
-- D. Guards and dependent RPCs (regenerated in full from latest definitions at
--    apply time; the deltas are shown here as the review contract).
-- ===========================================================================

-- D1. bmr_accounts_guard: schedule_source joins the protected set. The ONLY
--     transition allowed anywhere is LEGACY_PENDING -> LEGACY_IMPORTED and
--     only through trusted infra (a future dedicated reviewed RPC); no such
--     RPC exists in this migration.
--
--     after the existing immutable-term checks (00070:313-321), add:
--       if new.schedule_source is distinct from old.schedule_source then
--         if not (old.schedule_source = 'LEGACY_PENDING'
--                 and new.schedule_source = 'LEGACY_IMPORTED'
--                 and public.is_trusted_infra(tg_relid)) then
--           raise exception 'bmr_accounts: schedule_source is immutable; LEGACY_PENDING may only advance to LEGACY_IMPORTED through the authorised workflow';
--         end if;
--       end if;

-- D2. generate_installments (00070:723): after the existing guards, add:
--       if v_source <> 'GENERATED' then  -- select schedule_source into v_source
--         raise exception 'generate_installments: legacy schedule is pending; import the reviewed schedule first';
--       end if;

-- D3. correct_bmr_financials (00070): reject pending headers before any
--     computation:
--       if exists (select 1 from public.bmr_accounts
--                   where id = p_bmr_id and schedule_source = 'LEGACY_PENDING') then
--         raise exception 'correct_bmr_financials: legacy schedule is pending; there is no schedule to correct';
--       end if;

-- D4. edit_installment_schedule (00070) and the early-settlement RPCs: reject
--     LEGACY_PENDING with the same one-line precheck as D3.

-- D5. record_payment (00070) — R2, BLOCK pending headers entirely:
--       if exists (select 1 from public.bmr_accounts
--                   where id = p_bmr_id and schedule_source = 'LEGACY_PENDING') then
--         raise exception 'record_payment: the historical schedule of this legacy BMR is pending; nothing can be recorded as received yet';
--       end if;

-- D6. create_land_registration (00070): reject LEGACY_PENDING (a full-payment
--     concept cannot exist while the schedule is unimported) — same precheck.

-- D7. cancel_bmr (00076) and link_plot_to_bmr (00070): NO change — verified
--     compatible (zero installments void cleanly; booking terms are
--     independent of the schedule).

-- ===========================================================================
-- E. Postcondition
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
end $$;

-- ---------------------------------------------------------------------------
-- ROLLBACK: drafts/rollback/00083_rollback.sql
--   * safe only while no LEGACY_PENDING header exists;
--   * afterwards, restoring NOT NULL on the term columns is impossible
--     without inventing terms — restore the backup or keep the schema
--     (README section 4).
-- ---------------------------------------------------------------------------
