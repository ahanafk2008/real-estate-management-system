-- ============================================================================
-- 00082 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):
-- bmr_accounts.bmr_number integer -> text, exact legacy-number preservation.
--
-- Implements decision (f) of DECISIONS-20261028.md (approved in principle).
-- Design: test-artifacts/import-batch-20261028/legacy-bmr-plan.md (Option A).
--
-- REVIEW SCOPE of this draft:
--   * Sections A (schema) and B (views) are COMPLETE and verbatim-executable.
--   * Section C contains the full create_bmr redefinition; the other nine
--     RPC rewrites are mechanical (integer bmr_number locals -> text) and are
--     GENERATED IN FULL from the latest definitions at apply time, verified by
--     the catalog assertion in section D. They are listed in
--     area-1-bmr-number-text.md section 3.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Precondition: nothing blocks the conversion. Aborts loudly rather than
-- guessing. (integer -> text is lossless; the NULL check is a rerun guard.)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from public.bmr_accounts where bmr_number is null) then
    raise exception '00082: bmr_accounts.bmr_number contains NULL; cannot convert';
  end if;
  if not exists (
    select 1 from pg_catalog.pg_attribute a
    join pg_catalog.pg_class c on c.oid = a.attrelid
    where c.relname = 'bmr_accounts' and a.attname = 'bmr_number'
      and format_type(a.atttypid, a.atttypmod) = 'integer'
  ) then
    raise exception '00082: bmr_accounts.bmr_number is not integer (already migrated?)';
  end if;
end $$;

-- ===========================================================================
-- A. Schema
-- ===========================================================================

-- A1. The three views pin the column type; they must go first. No CASCADE:
--     dependents are listed explicitly and must all exist.
drop view if exists public.v_bmr_ledger;
drop view if exists public.v_installments_with_payment_state;
drop view if exists public.v_development_charges_with_payment_state;

-- A2. Type change. Drop the integer-producing default first (nextval() returns
--     bigint and cannot serve a text column), convert in place (lossless,
--     no row rewrite of other columns), then set the text default.
alter table public.bmr_accounts
  alter column bmr_number drop default;
alter table public.bmr_accounts
  alter column bmr_number type text using bmr_number::text;
alter table public.bmr_accounts
  alter column bmr_number set default (nextval('public.bmr_number_seq')::text);

-- A3. Shape: preserved exactly, outer-trimmed, 1-40 chars, no control chars.
--     Bengali digits, slashes, internal spaces, leading zeros all allowed and
--     never rewritten.
alter table public.bmr_accounts
  add constraint bmr_number_shape check (
    bmr_number = btrim(bmr_number)
    and char_length(bmr_number) between 1 and 40
    and bmr_number !~ '[[:cntrl:]]'
  );

-- A4. Duplicate key: whitespace-insensitive, case-insensitive; the STORED
--     value stays exactly as entered. Bengali and Western digit forms remain
--     distinct keys by design (no silent script mapping; decision e).
alter table public.bmr_accounts
  add column bmr_number_key text
  generated always as (
    upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))
  ) stored;

-- A5. Replace the per-owner unique index. Same scope (owner; bmr_accounts has
--     no soft-delete column) as uq_bmr_number_per_user (00029); the key index
--     subsumes the exact-value index because key = upper(bmr_number) on
--     already-normalized values.
drop index if exists public.uq_bmr_number_per_user;
create unique index uq_bmr_number_key_per_user
  on public.bmr_accounts (owner_id, bmr_number_key);

-- ===========================================================================
-- B. Views — recreated from their latest definitions (00039/00050/00051),
--    unchanged except that bmr_number now arrives as text.
-- ===========================================================================

-- B1. v_bmr_ledger (00039:434-562, verbatim calculations).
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

-- B2. v_installments_with_payment_state (00050, verbatim).
create view public.v_installments_with_payment_state
with (security_invoker = true)
as
select
  i.id,
  i.bmr_id,
  i.installment_no,
  i.amount,
  i.paid_amount,
  i.amount - i.paid_amount as outstanding,
  i.status,
  i.created_at,
  i.updated_at,
  case
    when i.status = 'CANCELLED' then 'CANCELLED'
    when i.paid_amount >= i.amount then 'PAID'
    else 'UNPAID'
  end as payment_state,
  case
    when i.status = 'CANCELLED' then 2
    when i.paid_amount >= i.amount then 1
    else 0
  end as payment_priority,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.installments i
join public.bmr_accounts b on b.id = i.bmr_id
join public.customers c on c.id = b.customer_id;

-- B3. v_development_charges_with_payment_state (00051, verbatim).
create view public.v_development_charges_with_payment_state
with (security_invoker = true)
as
select
  dc.id,
  dc.bmr_id,
  dc.bmr_property_id,
  dc.label,
  dc.amount_due,
  dc.paid_amount,
  dc.amount_due - dc.paid_amount as outstanding,
  dc.status,
  dc.created_at,
  dc.updated_at,
  case
    when dc.status = 'CANCELLED' then 'CANCELLED'
    when dc.paid_amount >= dc.amount_due then 'PAID'
    when dc.paid_amount > 0 then 'PARTIALLY_PAID'
    else 'UNPAID'
  end as payment_state,
  b.bmr_number,
  b.customer_id,
  c.full_name as customer_name
from public.development_charges dc
join public.bmr_accounts b on b.id = dc.bmr_id
join public.customers c on c.id = b.customer_id;

-- B4. Grants (drop of a view loses them).
grant select on public.v_bmr_ledger to authenticated;
grant select on public.v_installments_with_payment_state to authenticated;
grant select on public.v_development_charges_with_payment_state to authenticated;

-- ===========================================================================
-- C. RPC redefinitions
-- ===========================================================================

-- C1. create_bmr — full body: optional p_bmr_number, collision-safe auto
--     numbering, audit message with the text number. Dropping the 4-arg
--     function removes overload ambiguity; 4-arg callers keep working through
--     the default.
drop function if exists public.create_bmr(uuid, uuid, numeric, uuid);

create or replace function public.create_bmr(
  p_customer_id uuid,
  p_project_id uuid,
  p_installment_amount numeric,
  p_actor_id uuid,
  p_bmr_number text default null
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
  v_count int;
  i int;
begin
  v_actor := public.require_company_member(p_actor_id);
  if not public.owns_customer(p_customer_id) then
    raise exception 'create_bmr: customer % is not owned by the authenticated user', p_customer_id;
  end if;
  if not public.owns_project(p_project_id) then
    raise exception 'create_bmr: project % is not owned by the authenticated user', p_project_id;
  end if;
  if p_customer_id is null or p_project_id is null then
    raise exception 'create_bmr: customer_id and project_id are required';
  end if;
  if p_installment_amount is null or p_installment_amount <= 0 then
    raise exception 'create_bmr: installment_amount must be positive';
  end if;
  select exists (
    select 1 from public.projects
     where id = p_project_id and status = 'ACTIVE' and deleted_at is null
  ) into v_project_active;
  if not v_project_active then
    raise exception 'create_bmr: project % does not exist or is not active', p_project_id;
  end if;
  if not exists (select 1 from public.customers where id = p_customer_id and deleted_at is null) then
    raise exception 'create_bmr: customer % does not exist', p_customer_id;
  end if;

  if p_bmr_number is null then
    -- Auto numbering: consume the sequence, skip any value whose key already
    -- exists for this owner (a manual "101" makes auto skip 101 for them).
    loop
      v_number := nextval('public.bmr_number_seq')::text;
      v_key := upper(regexp_replace(v_number, '\s+', '', 'g'));
      exit when not exists (
        select 1 from public.bmr_accounts
         where owner_id = v_actor and bmr_number_key = v_key
      );
    end loop;
  else
    -- Manual: preserve the printed value exactly (outer trim only).
    v_number := btrim(p_bmr_number);
    if char_length(v_number) not between 1 and 40 then
      raise exception 'create_bmr: BMR number must be 1-40 characters';
    end if;
    if v_number ~ '[[:cntrl:]]' then
      raise exception 'create_bmr: BMR number contains control characters';
    end if;
    v_key := upper(regexp_replace(v_number, '\s+', '', 'g'));
    if exists (
      select 1 from public.bmr_accounts
       where owner_id = v_actor and bmr_number_key = v_key
    ) then
      raise exception 'create_bmr: BMR number % already exists', v_number
        using errcode = '23505';
    end if;
  end if;

  insert into public.bmr_accounts (project_id, customer_id, installment_count, installment_amount, status, owner_id, bmr_number)
  values (p_project_id, p_customer_id, 50, p_installment_amount, 'ACTIVE', v_actor, v_number)
  returning id into v_bmr_id;

  v_count := 50;
  for i in 1..v_count loop
    insert into public.installments (bmr_id, installment_no, amount, status, paid_amount)
    values (v_bmr_id, i, p_installment_amount, 'ACTIVE', 0);
  end loop;

  insert into public.ownership_history (bmr_id, owner_customer_id, valid_from, valid_to, reason, performed_by)
  values (v_bmr_id, p_customer_id, now(), null, 'initial', v_actor);

  perform public.write_audit(
    v_actor, 'CREATE', 'bmr_accounts', v_bmr_id,
    'BMR ' || v_number || ' created with ' || v_count || ' installments',
    null,
    jsonb_build_object(
      'bmr_number', v_number,
      'project_id', p_project_id,
      'customer_id', p_customer_id,
      'installment_count', 50,
      'installment_amount', p_installment_amount,
      'status', 'ACTIVE'
    )
  );
  return v_bmr_id;
end $function$;

-- C2. Mechanical rewrites (GENERATED IN FULL AT APPLY TIME from the latest
--     definitions; each only changes integer bmr_number locals/comparisons to
--     text — no logic edits). Verified by D below and by the full suite.
--
--     record_payment               (00070)   cancel_bmr                    (00076)
--     create_development_charge    (00070)   edit_development_charge       (00070)
--     create_registration_charge   (00070)   edit_registration_charge      (00070)
--     void_registration_charge     (00058)   edit_bmr_property_booking_money (00070)
--     edit_installment_schedule    (00070)   correct_bmr_financials        (00070)
--     create_land_registration     (00070)
--
--     generate_installments (00070:723) has no bmr_number local — re-granted
--     only if its definition were touched (it is not).

-- C3. Function privileges (a drop loses EXECUTE grants; restore the existing
--     convention for every redefined function):
-- revoke all on function public.create_bmr(uuid, uuid, numeric, uuid, text) from public, anon;
-- grant execute on function public.create_bmr(uuid, uuid, numeric, uuid, text) to authenticated;
-- (…identical revoke/grant lines for each C2 function, generated at apply time.)

-- ===========================================================================
-- D. Postcondition assertions (run inside the migration; abort on violation)
-- ===========================================================================
do $$
begin
  -- The column is text now.
  if (select format_type(a.atttypid, a.atttypmod)
        from pg_catalog.pg_attribute a
        join pg_catalog.pg_class c on c.oid = a.attrelid
       where c.relname = 'bmr_accounts' and a.attname = 'bmr_number'
         and a.attisdropped = false) <> 'text' then
    raise exception '00082: bmr_number is not text after conversion';
  end if;
  -- No remaining integer-typed bmr_number local in any public function body
  -- that also mentions bmr_accounts (catches a missed C2 rewrite).
  if exists (
    select 1 from pg_catalog.pg_proc p
     join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosrc ~ 'bmr_number'
      and p.prosrc ~ 'bmr_accounts'
      and p.prosrc ~ 'v_number[[:space:]]*integer|integer[[:space:]]*;?[^,)]*[[:space:]]*:=.*bmr_number'
  ) then
    raise exception '00082: a function still declares an integer bmr_number local (see C2 list)';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- ROLLBACK: drafts/rollback/00082_rollback.sql
--   * safe only while every stored bmr_number is numeric;
--   * after a non-numeric legacy value exists the type rollback is LOSSY —
--     restore the pre-migration backup instead (README section 4).
-- ---------------------------------------------------------------------------
