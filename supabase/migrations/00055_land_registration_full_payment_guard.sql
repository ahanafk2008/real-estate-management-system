-- 00055: land registration — full-payment guard + per-plot land identifiers.
--
-- GAP 1 — full payment before registration:
--   A land registration (deed) may only be created when the BMR's
--   authoritative ledger balance is fully settled. The authoritative financial
--   source is `v_bmr_ledger` (00015, rebased by 00036/00039): remaining =
--   total_payable − total_paid over booking money + development charges +
--   registration charges + installments, already net of refunds. No financial
--   math is re-implemented here — the view is read directly.
--
--   Eligibility (one authoritative function, enforced TWICE):
--     * a BEFORE INSERT trigger on land_registrations — the invariant cannot
--       be bypassed by any direct write, RLS role or RPC;
--     * the create_land_registration SECURITY DEFINER RPC used by the app,
--       which re-validates before writing.
--
--   Rules: BMR exists; BMR belongs to the authenticated owner (per-user model,
--   00020/00023); BMR status is ACTIVE or COMPLETED; v_bmr_ledger.remaining
--   is exactly 0. Registration charges ARE part of that balance — the ledger
--   includes registration-charge payable/paid amounts (00036/00039) — so an
--   outstanding registration charge keeps remaining above 0 and blocks
--   registration. Ownership transfer is OUT OF SCOPE and is deliberately NOT
--   consulted. Deed size stays independent of inventory property size (no
--   equality validation). BMR cancellation behaviour is unchanged (properties
--   keep their status).
--
-- GAP 2 — per-plot registration land identifiers:
--   One combined registration covers every plot of a BMR, but each plot may
--   have its own Mouza / Khatian / Dag. The child table
--   `land_registration_plots` stores those identifiers per plot. It references
--   `bmr_properties` (NOT properties, and no property_id on land_registrations
--   — the combined-registration model is unchanged), and its guard trigger
--   ensures every stored identifier belongs to the registration's own BMR, so
--   the recorded plot set always corresponds to the BMR's actual property set.
--   Identifier rows are legal facts: immutable after creation, never deleted.

-- ---------------------------------------------------------------------------
-- Gap 1: the authoritative eligibility check (SECURITY DEFINER).
--
-- Callable directly (used by the RPC and readable in tests) and by the INSERT
-- trigger. SECURITY DEFINER so the v_bmr_ledger read is authoritative even
-- when the caller's RLS would hide the BMR: the decision must not depend on
-- what the caller can see.
-- ---------------------------------------------------------------------------
create or replace function public.assert_land_registration_eligible(p_bmr_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
declare
  r public.bmr_accounts%rowtype;
  v_remaining numeric;
begin
  select * into r from public.bmr_accounts where id = p_bmr_id;
  if r.id is null then
    raise exception 'land_registrations: BMR % does not exist', p_bmr_id;
  end if;

  -- Ownership (00020/00023 model): the BMR must belong to the authenticated
  -- session. owns_bmr is the standard per-user ownership helper.
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'land_registrations: BMR % does not belong to the authenticated owner', p_bmr_id;
  end if;

  if r.status not in ('ACTIVE', 'COMPLETED') then
    raise exception 'land_registrations: BMR #% is %; only ACTIVE or COMPLETED BMRs can be registered',
      r.bmr_number, r.status;
  end if;

  -- Authoritative balance from the canonical ledger view (00015, rebased by
  -- 00036/00039). Registration charges ARE part of this balance: their
  -- payable/paid amounts flow into total_payable/total_paid, so an
  -- outstanding registration charge keeps remaining above 0.
  select remaining into v_remaining from public.v_bmr_ledger where bmr_id = p_bmr_id;
  if v_remaining is null then
    raise exception 'land_registrations: no ledger row for BMR %', p_bmr_id;
  end if;
  if v_remaining is distinct from 0 then
    raise exception 'land_registrations: BMR #% has an outstanding balance of %; the full price and all applicable company charges must be paid before registration',
      r.bmr_number, v_remaining;
  end if;
end $$;

revoke all on function public.assert_land_registration_eligible(uuid) from public;
-- ---------------------------------------------------------------------------
-- Gap 2: per-plot land identifiers for the combined registration.
-- ---------------------------------------------------------------------------
create table public.land_registration_plots (
  id uuid primary key default gen_random_uuid(),
  land_registration_id uuid not null references public.land_registrations (id) on delete restrict,
  bmr_property_id uuid not null references public.bmr_properties (id) on delete restrict,
  mouza text not null,
  khatian text not null,
  dag_number text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One identifier row per plot per registration (a BMR may legally hold more
  -- than one registration over time, so uniqueness is per registration).
  constraint land_registration_plots_unique unique (land_registration_id, bmr_property_id),
  constraint land_registration_plots_mouza_nonempty check (length(btrim(mouza)) between 1 and 150),
  constraint land_registration_plots_khatian_nonempty check (length(btrim(khatian)) between 1 and 150),
  constraint land_registration_plots_dag_nonempty check (length(btrim(dag_number)) between 1 and 150)
);

create index land_registration_plots_bmr_property_idx on public.land_registration_plots (bmr_property_id);

create trigger trg_land_registration_plots_updated_at before update on public.land_registration_plots
for each row execute function public.set_updated_at();

-- Guard: an identifier row may only reference a bmr_properties link that
-- belongs to the SAME BMR as the parent registration (and is not CANCELLED),
-- so the stored plot set always corresponds to the BMR's actual property set.
-- The identifiers are legal facts and are immutable after creation.
create or replace function public.land_registration_plots_guard() returns trigger
language plpgsql as $$
declare
  v_lr_bmr uuid;
  v_bp_bmr uuid;
  v_bp_status public.bmr_property_status;
begin
  if tg_op = 'UPDATE' then
    if new.land_registration_id is distinct from old.land_registration_id
       or new.bmr_property_id is distinct from old.bmr_property_id
       or new.mouza is distinct from old.mouza
       or new.khatian is distinct from old.khatian
       or new.dag_number is distinct from old.dag_number then
      raise exception 'land_registration_plots: land identifiers (plot, mouza, khatian, dag) are immutable after creation';
    end if;
  end if;

  select bmr_id into v_lr_bmr from public.land_registrations where id = new.land_registration_id;
  if v_lr_bmr is null then
    raise exception 'land_registration_plots: parent land registration % does not exist', new.land_registration_id;
  end if;

  select bmr_id, status into v_bp_bmr, v_bp_status from public.bmr_properties where id = new.bmr_property_id;
  if v_bp_bmr is null then
    raise exception 'land_registration_plots: plot link % does not exist', new.bmr_property_id;
  end if;
  if v_bp_bmr is distinct from v_lr_bmr then
    raise exception 'land_registration_plots: plot link % does not belong to the registration''s BMR', new.bmr_property_id;
  end if;
  if v_bp_status = 'CANCELLED' then
    raise exception 'land_registration_plots: plot link % is CANCELLED and cannot carry registration land identifiers', new.bmr_property_id;
  end if;

  return new;
end $$;

create trigger trg_land_registration_plots_guard
  before insert or update on public.land_registration_plots
  for each row execute function public.land_registration_plots_guard();

-- Identifier rows are part of the legal record: DELETE is forbidden.
create trigger trg_land_registration_plots_no_delete before delete on public.land_registration_plots
for each row execute function public.raise_delete_forbidden();

-- ---------------------------------------------------------------------------
-- RLS: staff read, ADMIN (per-user owner) write through the parent
-- registration's owner_id (matches the derived-table shape of 00022, e.g.
-- bmr_properties -> bmr_accounts).
-- ---------------------------------------------------------------------------
alter table public.land_registration_plots enable row level security;

create policy land_registration_plots_select_own on public.land_registration_plots
  for select using (
    exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and lr.owner_id = auth.uid()
    )
  );
create policy land_registration_plots_insert_own on public.land_registration_plots
  for insert with check (
    exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and lr.owner_id = auth.uid()
    )
  );
create policy land_registration_plots_update_own on public.land_registration_plots
  for update using (
    exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and lr.owner_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and lr.owner_id = auth.uid()
    )
  );
create policy land_registration_plots_delete_own on public.land_registration_plots
  for delete using (
    exists (
      select 1 from public.land_registrations lr
       where lr.id = land_registration_plots.land_registration_id
         and lr.owner_id = auth.uid()
    )
  );

grant select, insert, update, delete on public.land_registration_plots to authenticated;

-- ---------------------------------------------------------------------------
-- Gap 1 + 2: atomic creation RPC used by the application.
--
-- One transaction: eligibility re-check, registration row, per-plot identifier
-- rows, audit entry. The payment guard trigger still fires on the insert, so
-- the invariant holds even if a future code path skips the explicit check.
-- ---------------------------------------------------------------------------
create or replace function public.create_land_registration(
  p_deed_number text,
  p_registration_date date,
  p_bmr_id uuid,
  p_purchaser_name text,
  p_seller_name text,
  p_plot_size numeric(14, 2),
  p_plot_size_unit text,
  p_notes text,
  p_plots jsonb,
  p_actor_id uuid default null
)
returns uuid
language plpgsql security definer set search_path = public as $$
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
  v_actor := public.require_admin(p_actor_id);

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
  perform public.assert_land_registration_eligible(p_bmr_id);
  select * into v_bmr from public.bmr_accounts where id = p_bmr_id;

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
end $$;

revoke all on function public.create_land_registration(text,date,uuid,text,text,numeric,text,text,jsonb,uuid) from public;
grant execute on function public.create_land_registration(text,date,uuid,text,text,numeric,text,text,jsonb,uuid) to authenticated;

grant execute on function public.assert_land_registration_eligible(uuid) to authenticated;

-- DB-side protection: every INSERT path (direct SQL, PostgREST, RPC) passes
-- through this trigger. Runs as a SECURITY DEFINER function so the check uses
-- the authoritative ledger regardless of the caller's visibility.
create or replace function public.land_registrations_payment_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_land_registration_eligible(new.bmr_id);
  return new;
end $$;

create trigger trg_land_registrations_payment_guard
  before insert on public.land_registrations
  for each row execute function public.land_registrations_payment_guard();
