# make_rollbacks.py — generates the executable rollback scripts 00082-00086
# from the exact pre-00082 definitions (generated/defs.sql) and the reviewed
# 00082 view bodies. Output: final/rollback/*.sql. Nothing here touches a DB.
#
# Usage: python make_rollbacks.py

import re
from pathlib import Path

HERE = Path(__file__).resolve().parent
GEN = HERE / "generated"
OUT = HERE / "rollback"
OUT.mkdir(exist_ok=True)

def read(p):
    return p.read_text(encoding="utf-8")

def parse_defs(text):
    return {
        m.group(1): m.group(2)
        for m in re.finditer(
            r"-- ==== (\w+) ====\s*(CREATE OR REPLACE FUNCTION.*?\$function\$)\s*;",
            text,
            re.S,
        )
    }

pre = parse_defs(read(GEN / "defs.sql"))
final82 = read(HERE / "00082_bmr_number_text.sql")

views = {}
for m in re.finditer(
    r"(create view public\.(v_\w+)\b.*?;)\n", final82, re.S
):
    views[m.group(2)] = m.group(1).rstrip()

missing = {"v_bmr_ledger", "v_installments_with_payment_state",
           "v_development_charges_with_payment_state"} - set(views)
if missing:
    raise SystemExit(f"missing views in 00082: {missing}")

# The 00082 bodies, with text locals for the 00083 rollback (00082 stays applied).
def text_version(name):
    body = pre[name]
    return body.replace("v_number integer", "v_number text")

def emit(path, parts):
    text = "\n\n".join(p.strip() for p in parts if p is not None) + "\n"
    (OUT / path).write_text(text, encoding="utf-8")
    print(f"wrote {path} ({len(text)} bytes)")

# ---------------------------------------------------------------------------
# 00086 rollback — drop the gate RPCs only. Gate columns stay (they belong to
# 00085; dropping them would silently mutate an applied 00085).
# ---------------------------------------------------------------------------
emit("00086_rollback.sql", [r"""
-- ============================================================================
-- 00086 rollback — drop the hash/approval/apply/rollback RPCs.
--
-- SAFE at any time structurally. DATA CAUTION: an IMPORTED batch is NOT rolled
-- back by this script; run rollback_import_batch first if that is the intent.
-- audit_logs rows (IMPORT_APPROVE / IMPORT_APPLY / IMPORT_ROLLBACK) are
-- immutable and intentionally remain.
-- ============================================================================

drop function if exists public.rollback_import_batch(text, uuid);
drop function if exists public.apply_import_batch(text, uuid);
drop function if exists public.approve_import_batch(text, text, uuid);
drop function if exists public.import_batch_payload_hash(text);
drop function if exists public.resolve_import_entity(text, text, text);

-- Gate columns (approved_by / approved_at / approved_payload_hash) stay: they
-- are part of 00085's table definitions and document batch history.
"""])

# ---------------------------------------------------------------------------
# 00085 rollback — drop the staging layer. Structurally additive, but DATA
# LOSS: export staged provenance first.
# ---------------------------------------------------------------------------
emit("00085_rollback.sql", [r"""
-- ============================================================================
-- 00085 rollback — drop the import staging layer.
--
-- Structurally safe at any time (purely additive). DATA: dropping the tables
-- destroys staged provenance (page refs, raw printed strings, flags, review
-- state). EXPORT/DUMP the staged rows first.
--
-- Run 00086's rollback first: preview_import_batch calls
-- import_batch_payload_hash(), which 00086 owns.
-- ============================================================================

do $$
begin
  if exists (select 1 from public.import_records) then
    raise notice '00085 rollback: staged rows exist — export provenance before dropping (or restore the backup)';
  end if;
end $$;

drop function if exists public.preview_import_batch(text, uuid);
drop function if exists public.stage_import_batch(text, jsonb, uuid);
drop function if exists public.stage_import_record(text, text, text, int[], jsonb, jsonb, text[], boolean, text, text, uuid);
drop function if exists public.create_import_batch(text, text, text, int, jsonb, uuid);

drop view if exists public.v_import_schedule_rows;

drop table if exists public.import_runs;
drop table if exists public.import_records;
drop table if exists public.import_batches;

-- No pre-existing object was modified by 00085; nothing else to restore.
"""])

# ---------------------------------------------------------------------------
# 00084 rollback — price NOT NULL again. Refused while NULL prices exist.
# ---------------------------------------------------------------------------
emit("00084_rollback.sql", [r"""
-- ============================================================================
-- 00084 rollback — properties.price NOT NULL DEFAULT 0 again.
--
-- SAFE only while no NULL price exists. A NULL means "not stated"; restoring
-- NOT NULL would have to invent a value. After NULL prices exist, set them
-- explicitly or restore the pre-migration backup.
-- ============================================================================

do $$
begin
  if exists (select 1 from public.properties where price is null) then
    raise exception '00084 rollback: NULL prices exist; set them explicitly or restore the pre-migration backup (SET NOT NULL would invent values)';
  end if;
end $$;

alter table public.properties alter column price set default 0;
alter table public.properties alter column price set not null;

-- The price >= 0 CHECK is unchanged by 00084 and stays.
"""])

# ---------------------------------------------------------------------------
# 00083 rollback — restore the 00082 world. Refused once any legacy header or
# imported schedule exists.
# ---------------------------------------------------------------------------
ledger82 = views["v_bmr_ledger"]
funcs83 = [
    "bmr_accounts_guard", "generate_installments", "correct_bmr_financials",
    "edit_installment_schedule", "record_payment", "early_settlement",
    "create_land_registration",
]
func_blocks = []
for name in funcs83:
    body = text_version(name) if name != "bmr_accounts_guard" else pre[name]
    func_blocks.append(f"-- @@ restore pre-00083: {name} @@\n{body}\n;")

emit("00083_rollback.sql", [r"""
-- ============================================================================
-- 00083 rollback — remove schedule_source / LEGACY_* mode and restore the
-- six RPCs to their 00082 bodies (text bmr_number retained).
--
-- SAFE only while every header is GENERATED and no legacy schedule exists.
-- Once a LEGACY_* header exists, restoring NOT NULL on the term columns is
-- impossible without inventing terms: restore the pre-migration backup or
-- keep the schema.
-- ============================================================================

do $$
begin
  if exists (
    select 1 from public.bmr_accounts
     where schedule_source <> 'GENERATED'
  ) then
    raise exception '00083 rollback: LEGACY_* headers exist; restore the pre-migration backup or keep the schema (terms cannot be invented)';
  end if;
  if exists (
    select 1 from public.bmr_accounts
     where installment_count is null or installment_amount is null
  ) then
    raise exception '00083 rollback: a GENERATED header has NULL terms; repair it before rollback';
  end if;
end $$;

drop trigger if exists trg_payment_allocations_legacy_guard on public.payment_allocations;
drop function if exists public.payment_allocations_legacy_guard();
drop function if exists public.promote_legacy_bmr_schedule(uuid, uuid);
drop function if exists public.create_legacy_bmr_header(uuid, uuid, text, date, uuid);

drop view if exists public.v_bmr_ledger;
""", ledger82, *func_blocks, r"""
alter table public.bmr_accounts drop constraint if exists bmr_schedule_terms;
alter table public.bmr_accounts drop column if exists schedule_source;

alter table public.bmr_accounts
  alter column installment_count set not null,
  alter column installment_amount set not null;

-- 00082's other two views never referenced schedule_source and stay as-is.
"""])

# ---------------------------------------------------------------------------
# 00082 rollback — text back to integer. Refused once any non-numeric value
# exists. Restores the exact pre-00082 RPC bodies and the old index.
# ---------------------------------------------------------------------------
mechanical = [
    "record_payment", "cancel_bmr", "create_development_charge",
    "edit_development_charge", "create_registration_charge",
    "edit_registration_charge", "void_registration_charge",
    "edit_bmr_property_booking_money", "edit_installment_schedule",
    "correct_bmr_financials", "create_land_registration",
]
func_blocks82 = []
for name in mechanical:
    func_blocks82.append(f"-- @@ restore pre-00082: {name} @@\n{pre[name]}\n;")

create_bmr_pre = pre["create_bmr"]
if "v_number integer" not in create_bmr_pre:
    raise SystemExit("pre-00082 create_bmr does not carry an integer local")

emit("00082_rollback.sql", [r"""
-- ============================================================================
-- 00082 rollback — bmr_accounts.bmr_number text -> integer.
--
-- SAFE only while every stored value is numeric. After any non-numeric value
-- exists ('315/1908'), a text->integer rollback is LOSSY: restore the
-- pre-migration backup instead.
--
-- Restores: the old per-owner unique index, the original RPC bodies (including
-- the 4-argument create_bmr), and the three views with an integer column.
-- ============================================================================

do $$
begin
  if exists (
    select 1 from public.bmr_accounts
     where bmr_number is null or bmr_number !~ '^[0-9]+$'
  ) then
    raise exception '00082 rollback: a non-numeric bmr_number exists; restore the pre-migration backup instead (type rollback would be lossy)';
  end if;
end $$;

drop view if exists public.v_bmr_ledger;
drop view if exists public.v_installments_with_payment_state;
drop view if exists public.v_development_charges_with_payment_state;

drop index if exists public.uq_bmr_number_key_per_user;
alter table public.bmr_accounts drop column if exists bmr_number_key;
alter table public.bmr_accounts drop constraint if exists bmr_number_shape;

alter table public.bmr_accounts alter column bmr_number drop default;
alter table public.bmr_accounts
  alter column bmr_number type integer using bmr_number::integer;
alter table public.bmr_accounts
  alter column bmr_number set default nextval('public.bmr_number_seq');

create unique index uq_bmr_number_per_user
  on public.bmr_accounts (owner_id, bmr_number);

drop function if exists public.create_bmr(uuid, uuid, numeric, uuid, text);
""", create_bmr_pre + "\n;", *func_blocks82, r"""
revoke all on function public.create_bmr(uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.create_bmr(uuid, uuid, numeric, uuid) to authenticated;
""", views["v_bmr_ledger"], views["v_installments_with_payment_state"],
   views["v_development_charges_with_payment_state"], r"""
grant select on public.v_bmr_ledger to authenticated;
grant select on public.v_installments_with_payment_state to authenticated;
grant select on public.v_development_charges_with_payment_state to authenticated;

-- NOTE: 00083 must already be rolled back (it recreated v_bmr_ledger and
-- changed six RPCs). 00084 is independent of the column type but should be
-- rolled back first if the goal is the exact pre-00082 schema.
"""])

# ---------------------------------------------------------------------------
# Combined order note
# ---------------------------------------------------------------------------
(OUT / "README.md").write_text(
    """# Executable rollbacks 00082-00086

Apply in reverse order:

1. `00086_rollback.sql` — drop the gate RPCs. An IMPORTED batch is not undone;
   call `rollback_import_batch` first if that is the intent.
2. `00085_rollback.sql` — drops staging tables. **Data loss**: export staged
   provenance first.
3. `00084_rollback.sql` — price NOT NULL again. Refused while NULL prices exist.
4. `00083_rollback.sql` — removes `schedule_source` and the legacy RPCs.
   Refused once any LEGACY_* header exists (terms cannot be invented).
5. `00082_rollback.sql` — text back to integer. Refused once any non-numeric
   BMR number exists; at that point only a pre-migration backup is lossless.

Irreversible / lossy points:

- Any non-numeric BMR number (`315/1908`) makes 00082's type rollback lossy.
- Any LEGACY_* header makes 00083's NOT NULL restoration impossible.
- A NULL price cannot become NOT NULL without inventing a value (00084).
- Dropping staging tables destroys provenance (00085).
- Applied import business rows are soft-cancelled/deleted by
  `rollback_import_batch`; after that the batch is ROLLED_BACK and cannot be
  re-applied (the gate refuses), and the soft-deleted rows are not purged.
- audit_logs entries are immutable by design and are never removed.
""",
    encoding="utf-8",
)
print("wrote README.md")
