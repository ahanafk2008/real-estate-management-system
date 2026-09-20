-- =============================================================================
-- 00058: Phase 4 / F-B — close the COMPLETED-BMR financial freeze creation/void
--        gap.
--
-- The lifecycle audit found that the completed-BMR financial freeze (00042,
-- 00045) covered PAYMENT mutations and OBLIGATION EDITS, but three creation /
-- void pathways could still financially change a COMPLETED BMR:
--
--   1. create_registration_charge (00036)  — no BMR-status guard. A new charge
--      could be added to a COMPLETED (or CANCELLED) BMR, re-introducing a
--      payable and making the ledger non-zero again.
--   2. void_registration_charge (00036)    — no BMR-status guard. An unpaid
--      charge on a COMPLETED BMR could be voided, mutating its ledger payables.
--   3. development-charge creation         — the application path was a DIRECT
--      authenticated INSERT (lib/repositories/devCharge.repository.ts) with a
--      separate write_audit call: no status guard, and the financial row +
--      audit were NOT atomic.
--
-- F-B fix (this migration) — application-support-level freeze:
--
--   * create_registration_charge is REDEFINED (same signature / logic / audit)
--     with an ACTIVE-BMR guard placed after authorization + ownership + BMR
--     existence and before any mutation or audit write.
--   * void_registration_charge is REDEFINED (same signature / logic / audit)
--     with the same ACTIVE-BMR guard. Like edit_registration_charge (00045),
--     the established Phase-3 contract is "ACTIVE only": a CANCELLED BMR is
--     blocked by the same rule (its obligations are already cancelled and the
--     ledger is zero; the system never lets a non-ACTIVE BMR re-open financial
--     obligations).
--   * create_development_charge is a NEW SECURITY DEFINER function that makes
--     development-charge creation atomic:
--         require_admin -> owns_bmr -> BMR exists + ACTIVE -> amount check
--         -> INSERT development_charges -> write_audit
--     in ONE transaction. The actor is bound to auth.uid() via require_admin
--     and write_audit (anti-spoofing); a client-supplied actor id can never
--     impersonate another session.
--
-- F-C BOUNDARY (intentionally NOT closed here — next task):
--   The direct-table DML privileges remain untouched: authenticated still has
--   INSERT/UPDATE/DELETE through the RLS policies on development_charges
--   (00022) and registration_charges (00036), as do the per-table GRANTs. A
--   malicious authenticated user could still INSERT/UPDATE/DELETE those rows
--   directly and bypass these RPC guards. That is the F-C scope (close the
--   direct authenticated DML boundary). This migration only guarantees that
--   every APPLICATION write path for these obligations is frozen on COMPLETED
--   BMRs.
--
-- Nothing else changes: v_bmr_ledger formulas, allocation checks,
-- payment/refund guards, settlement lifecycle, cancellation logic and the
-- audit requirements are untouched.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. create_registration_charge — now requires an ACTIVE BMR.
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
  v_status public.bmr_status;
  v_charge_id uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'create_registration_charge: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = p_bmr_id;
  if v_number is null then
    raise exception 'create_registration_charge: BMR % does not exist', p_bmr_id;
  end if;
  -- F-B: no new financial obligation may be created once the BMR has
  -- left ACTIVE (COMPLETED freeze; CANCELLED also cannot re-open obligations).
  if v_status <> 'ACTIVE' then
    raise exception 'create_registration_charge: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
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
-- 2. void_registration_charge — now requires an ACTIVE BMR.  A VOID still
--    requires that no payment was ever allocated (mirrors the paid-installment
--    rule); the F-B guard additionally freezes both COMPLETED and CANCELLED
--    BMRs so their financial state can never be mutated post-completion.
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
  v_status public.bmr_status;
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
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = v_bmr_id;
  if v_status is null then
    raise exception 'void_registration_charge: BMR % does not exist', v_bmr_id;
  end if;
  -- F-B: a VOID changes the ledger payable, so it is frozen once the BMR has
  -- left ACTIVE (COMPLETED and CANCELLED).
  if v_status <> 'ACTIVE' then
    raise exception 'void_registration_charge: BMR % is not ACTIVE (%)', v_bmr_id, v_status;
  end if;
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
-- 3. create_development_charge — NEW sanctioned (and now the only app)
--    creation path for development charges. AUTHORIZATION + status validation
--    + INSERT + AUDIT all run inside ONE transactional SECURITY DEFINER call,
--    so a succeeded financial mutation can never be left without its audit
--    row. The actor must be the live authenticated ADMIN session (auth.uid()
--    authoritative); the charge rows carry no actor identity column, so the
--    audit row is the only creation provenance (same convention as the seed
--    direct-insert fixtures).
-- ---------------------------------------------------------------------------
create or replace function public.create_development_charge(
  p_bmr_id uuid,
  p_label text,
  p_amount_due numeric(14, 2),
  p_actor_id uuid default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_actor uuid;
  v_number integer;
  v_status public.bmr_status;
  v_charge_id uuid;
begin
  v_actor := public.require_admin(p_actor_id);
  if not public.owns_bmr(p_bmr_id) then
    raise exception 'create_development_charge: BMR % is not owned by the authenticated user', p_bmr_id;
  end if;
  select bmr_number, status into v_number, v_status from public.bmr_accounts where id = p_bmr_id;
  if v_number is null then
    raise exception 'create_development_charge: BMR % does not exist', p_bmr_id;
  end if;
  -- F-B: development-charge creation is allowed ONLY while the BMR is ACTIVE
  -- (COMPLETED and CANCELLED are both rejected).
  if v_status <> 'ACTIVE' then
    raise exception 'create_development_charge: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if p_amount_due is null or p_amount_due <= 0 then
    raise exception 'create_development_charge: amount must be positive';
  end if;

  insert into public.development_charges
    (bmr_id, bmr_property_id, label, amount_due, paid_amount, status)
  values
    (p_bmr_id, null, p_label, p_amount_due, 0, 'ACTIVE')
  returning id into v_charge_id;

  perform public.write_audit(
    v_actor, 'CREATE', 'development_charges', v_charge_id,
    'development charge of ' || p_amount_due || ' added to BMR ' || v_number,
    null,
    jsonb_build_object('bmr_id', p_bmr_id, 'label', p_label, 'amount_due', p_amount_due)
  );
  return v_charge_id;
end $$;

-- ---------------------------------------------------------------------------
-- Execution permissions: revoke from PUBLIC, grant to authenticated only
-- (identical ACL pattern to every other SECURITY DEFINER financial function).
-- No broad privileges, no unrelated grants.
-- ---------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array[
    'create_registration_charge(uuid,text,text,numeric,date,uuid)',
    'void_registration_charge(uuid,text,uuid)',
    'create_development_charge(uuid,text,numeric,uuid)'
  ]
  loop
    execute format('revoke all on function public.%s from public', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;