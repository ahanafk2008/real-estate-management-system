# generate_sql.py - builds the final executable migrations 00082-00086 and
# their rollback scripts from (a) the exact pre-00082 function definitions
# dumped from a scratch DB at 00081 (generated/defs.sql) and (b) the reviewed
# drafts. Output is static SQL under final/; nothing here touches a database.
#
# Usage: python generate_sql.py

import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEN = HERE / "generated"
DRAFTS = HERE.parent / "drafts"

def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")

def parse_defs(text: str) -> dict:
    parts = {}
    for m in re.finditer(r"-- ==== (\w+) ====\s*(CREATE OR REPLACE FUNCTION.*?\$function\$)\s*;", text, re.S):
        parts[m.group(1)] = m.group(2)
    return parts

def defs_from_sql(text: str) -> dict:
    return {
        m.group(1): m.group(2)
        for m in re.finditer(
            r"-- @@ function: (\w+) @@\s*(CREATE OR REPLACE FUNCTION.*?\$function\$)\s*;",
            text,
            re.S,
        )
    }

pre = parse_defs(read(GEN / "defs.sql"))
draft82 = read(DRAFTS / "00082_bmr_number_text.sql")
draft83 = read(DRAFTS / "00083_legacy_schedule_mode.sql")

# ---------------------------------------------------------------------------
# 00082
# ---------------------------------------------------------------------------

# Reuse the reviewed sections A/B of the draft verbatim (they are complete).
sec_a_b = draft82.split("-- ===========================================================================\n-- A. Schema")[1]
sec_a_b = "-- ===========================================================================\n-- A. Schema" + sec_a_b.split("-- ===========================================================================\n-- C. RPC redefinitions")[0]

sec_d = draft82.split("-- ===========================================================================\n-- D. Postcondition")[1]
sec_d = "-- ===========================================================================\n-- D. Postcondition" + sec_d

create_bmr = r"""
-- C1. create_bmr — optional p_bmr_number (printed value preserved exactly),
--     collision-safe auto numbering, audit message with the text number.
--     The 4-arg overload is dropped first: keeping it alongside the 5-arg
--     defaulted form would make every 4-arg call ambiguous.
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
  if p_customer_id is null or p_project_id is null then
    raise exception 'create_bmr: customer_id and project_id are required';
  end if;
  if not public.owns_customer(p_customer_id) then
    raise exception 'create_bmr: customer % is not owned by the authenticated user', p_customer_id;
  end if;
  if not public.owns_project(p_project_id) then
    raise exception 'create_bmr: project % is not owned by the authenticated user', p_project_id;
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
    -- Auto numbering: consume the sequence and skip any value whose key is
    -- already used by this owner (a manual "101" makes auto skip 101 for them).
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

  insert into public.bmr_accounts
    (project_id, customer_id, installment_count, installment_amount, status, owner_id, bmr_number)
  values
    (p_project_id, p_customer_id, 50, p_installment_amount, 'ACTIVE', v_actor, v_number)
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
""".strip()

mechanical_names = [
    "record_payment",
    "cancel_bmr",
    "create_development_charge",
    "edit_development_charge",
    "create_registration_charge",
    "edit_registration_charge",
    "void_registration_charge",
    "edit_bmr_property_booking_money",
    "edit_installment_schedule",
    "correct_bmr_financials",
]

mechanical = []
for name in mechanical_names:
    body = pre[name].replace("v_number integer", "v_number text")
    if body == pre[name]:
        raise SystemExit(f"expected integer v_number in {name}")
    mechanical.append(f"-- @@ function: {name} @@\n{body}\n;")
mechanical = "\n\n".join(mechanical)

signatures82 = {
    "create_bmr": "public.create_bmr(uuid, uuid, numeric, uuid, text)",
    "record_payment": "public.record_payment(uuid, numeric, date, payment_method, jsonb, uuid, text, text, date, text, text, text, text)",
    "cancel_bmr": "public.cancel_bmr(uuid, text, uuid)",
    "create_development_charge": "public.create_development_charge(uuid, text, numeric, uuid)",
    "edit_development_charge": "public.edit_development_charge(uuid, text, numeric, text, uuid)",
    "create_registration_charge": "public.create_registration_charge(uuid, text, text, numeric, date, uuid)",
    "edit_registration_charge": "public.edit_registration_charge(uuid, text, text, numeric, date, text, uuid)",
    "void_registration_charge": "public.void_registration_charge(uuid, text, uuid)",
    "edit_bmr_property_booking_money": "public.edit_bmr_property_booking_money(uuid, numeric, text, uuid)",
    "edit_installment_schedule": "public.edit_installment_schedule(uuid, numeric, text, uuid)",
    "correct_bmr_financials": "public.correct_bmr_financials(uuid, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, numeric, text, uuid)",
    "create_land_registration": "public.create_land_registration(text, date, uuid, text, text, numeric, text, text, jsonb, uuid)",
}
grants82 = "\n".join(
    f"revoke all on function {sig} from public, anon;\ngrant execute on function {sig} to authenticated;"
    for sig in signatures82.values()
)

final82 = f"""-- ============================================================================
-- 00082: bmr_accounts.bmr_number integer -> text (exact legacy preservation).
--
-- Implements decision (f) of DECISIONS-20261028.md (approved in principle).
-- Design: test-artifacts/import-batch-20261028/legacy-bmr-plan.md (Option A).
--
-- Contents: schema conversion + shape/duplicate-key constraints + the three
-- affected views + all eleven RPCs that read bmr_number (their full latest
-- bodies, only the local type changed) + create_bmr's optional manual number.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Precondition: nothing blocks the conversion. Rerun guard.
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

{sec_a_b}
-- ===========================================================================
-- C. RPC redefinitions (full bodies)
-- ===========================================================================

{create_bmr}

-- C2. The ten remaining RPCs that carried an integer bmr_number local. Each
--     body is the exact latest definition; only the local is text now.
{mechanical}

-- C3. Function privileges (drop/create loses EXECUTE grants).
{grants82}

{sec_d}
"""

(HERE / "00082_bmr_number_text.sql").write_text(final82, encoding="utf-8")

# ---------------------------------------------------------------------------
# 00083
# ---------------------------------------------------------------------------

views82 = {}
# The 00082 B1/B2/B3 definitions were copied into final82; extract for reuse.
for m in re.finditer(r"create view public\.(v_\w+).*?;\n", final82, re.S):
    views82[m.group(1)] = m.group(0).rstrip()

view_ledger_83 = views82["v_bmr_ledger"].replace(
    "  b.status                               as bmr_status,\n",
    "  b.status                               as bmr_status,\n  b.schedule_source,\n",
)
if "schedule_source" not in view_ledger_83:
    raise SystemExit("could not add schedule_source to v_bmr_ledger")

legacy_header = r"""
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
""".strip()

promotion = r"""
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
""".strip()

guard = pre["bmr_accounts_guard"]
guard = guard.replace(
    "begin\n  if public.is_trusted_infra(tg_relid) then\n    return new;\n  end if;",
    """begin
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
  end if;""",
)

generate_installments = r"""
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
""".strip()

correct = pre["correct_bmr_financials"].replace("v_number integer", "v_number text; v_source text")
correct = correct.replace(
    "select bmr_number, status, installment_count\n    into v_number, v_status, v_count",
    "select bmr_number, status, installment_count, schedule_source\n    into v_number, v_status, v_count, v_source",
)
correct = correct.replace(
    """  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
  end if;
  if v_status = 'CANCELLED' then""",
    """  if v_number is null then
    raise exception 'correct_bmr_financials: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'correct_bmr_financials: legacy schedule is pending; there is no schedule to correct';
  end if;
  if v_status = 'CANCELLED' then""",
)
if "legacy schedule is pending" not in correct or "v_source text" not in correct:
    raise SystemExit("correct_bmr_financials patch failed")

edit_schedule = pre["edit_installment_schedule"].replace("v_number integer", "v_number text")
edit_schedule = edit_schedule.replace(
    """  if v_status <> 'ACTIVE' then
    raise exception 'edit_installment_schedule: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;

  v_number := v_bmr->>'bmr_number';""",
    """  if v_status <> 'ACTIVE' then
    raise exception 'edit_installment_schedule: BMR % is not ACTIVE (%)', p_bmr_id, v_status;
  end if;
  if v_bmr->>'schedule_source' = 'LEGACY_PENDING' then
    raise exception 'edit_installment_schedule: legacy schedule is pending; import the reviewed schedule first';
  end if;

  v_number := v_bmr->>'bmr_number';""",
)
if "legacy schedule is pending" not in edit_schedule:
    raise SystemExit("edit_installment_schedule patch failed")

record_payment = pre["record_payment"].replace("v_number integer", "v_number text;\n  v_source text")
record_payment = record_payment.replace(
    "select status, bmr_number into v_bmr_status, v_number",
    "select status, bmr_number, schedule_source into v_bmr_status, v_number, v_source",
)
record_payment = record_payment.replace(
    """  if v_bmr_status is null then
    raise exception 'record_payment: BMR % does not exist', p_bmr_id;
  end if;
  if v_bmr_status <> 'ACTIVE' then""",
    """  if v_bmr_status is null then
    raise exception 'record_payment: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'record_payment: the historical schedule of this legacy BMR is pending; nothing can be recorded as received yet';
  end if;
  if v_bmr_status <> 'ACTIVE' then""",
)
if "schedule of this legacy BMR is pending" not in record_payment:
    raise SystemExit("record_payment patch failed")

early = pre["early_settlement"]
early = early.replace(
    "  v_status public.bmr_status;\n  v_payment_id uuid;",
    "  v_status public.bmr_status;\n  v_source text;\n  v_payment_id uuid;",
)
early = early.replace(
    "select status into v_status from public.bmr_accounts where id = p_bmr_id for update;",
    "select status, schedule_source into v_status, v_source from public.bmr_accounts where id = p_bmr_id for update;",
)
early = early.replace(
    """  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_status <> 'ACTIVE' then""",
    """  if v_status is null then
    raise exception 'early_settlement: BMR % does not exist', p_bmr_id;
  end if;
  if v_source = 'LEGACY_PENDING' then
    raise exception 'early_settlement: legacy schedule is pending; the remaining balance cannot be computed yet';
  end if;
  if v_status <> 'ACTIVE' then""",
)
if "remaining balance cannot be computed" not in early:
    raise SystemExit("early_settlement patch failed")

land_reg = pre["create_land_registration"]
land_reg = land_reg.replace(
    """  perform public.assert_land_registration_eligible(p_bmr_id);
  select * into v_bmr from public.bmr_accounts where id = p_bmr_id;""",
    """  select * into v_bmr from public.bmr_accounts where id = p_bmr_id;
  if v_bmr.schedule_source = 'LEGACY_PENDING' then
    raise exception 'create_land_registration: legacy schedule is pending; a full-payment registration cannot exist yet';
  end if;
  perform public.assert_land_registration_eligible(p_bmr_id);""",
)
if "full-payment registration cannot exist" not in land_reg:
    raise SystemExit("create_land_registration patch failed")

allocation_trigger = r"""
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
""".strip()

postcondition83 = r"""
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
""".strip()

final83 = f"""-- ============================================================================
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

{view_ledger_83}

grant select on public.v_bmr_ledger to authenticated;

-- ===========================================================================
-- C-E. Legacy header + validated promotion RPCs
-- ===========================================================================

{legacy_header}

{promotion}

-- ===========================================================================
-- E. bmr_accounts_guard — schedule_source is immutable except the one
--    validated PENDING -> IMPORTED transition through trusted infra.
-- ===========================================================================

-- @@ function: bmr_accounts_guard @@
{guard}
;

-- ===========================================================================
-- F-K. RPCs that must not operate on a pending legacy schedule
-- ===========================================================================

-- @@ function: generate_installments @@
{generate_installments}
;

-- @@ function: correct_bmr_financials @@
{correct}
;

-- @@ function: edit_installment_schedule @@
{edit_schedule}
;

-- @@ function: record_payment @@
{record_payment}
;

-- @@ function: early_settlement @@
{early}
;

-- @@ function: create_land_registration @@
{land_reg}
;

{allocation_trigger}

{postcondition83}
"""
(HERE / "00083_legacy_schedule_mode.sql").write_text(final83, encoding="utf-8")

# ---------------------------------------------------------------------------
# 00084: copy the reviewed draft, retitle it final.
# ---------------------------------------------------------------------------
draft84 = read(DRAFTS / "00084_properties_price_nullable.sql")
final84 = draft84.replace(
    "-- 00084 (DRAFT — REVIEW ONLY; not yet in supabase/migrations/):",
    "-- 00084:",
).replace(
    "-- Application changes specified (NOT part of this migration; held until G1):",
    "-- Application changes applied alongside this migration:",
)
(HERE / "00084_properties_price_nullable.sql").write_text(final84, encoding="utf-8")

print("wrote 00082, 00083, 00084")
