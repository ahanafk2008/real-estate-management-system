#!/usr/bin/env python3
"""Disposable-database proof for migration 00087.

Database: g2_disposable_20261110 (a disposable copy; never the main DB).
Actor/company: the same ADMIN and workspace used by G2.

The suite proves:
  C1  create a customer in batch 1
  C2  same identity + same phone in batch 2 -> reuse C1's exact id
  C4  same name + different identity -> create a distinct customer
  C5  missing phone + same identity -> reuse C1's exact id
  C3  same phone + conflicting identity -> HOLD, DEFERRED, no arbitrary pick
  C6  two matching phone candidates -> HOLD, DEFERRED, no arbitrary pick
  C1R replay C1 -> 0 applied, no duplicate
  BMR BMR 115 -> one booking, two property links, 30,000 total, replay 0

Every SQL statement sent to the database is written to g2-apply-tests.sql.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

BASE = Path(__file__).resolve().parent
DB = "g2_disposable_20261110"
CONTAINER = "supabase_db_real-estate-management-system"
ACTOR = "9bcc66d6-997a-4672-8f7a-0d0f55630472"
COMPANY = "bbb0618c-60f7-4f16-8d1d-66c7b1e0008c"
TOKEN = "20261110C"

SQL_LOG: list[str] = []
RUN_LOG: list[str] = []


def psql(sql: str, label: str) -> tuple[str, str]:
    SQL_LOG.append(f"-- ===========================================================================\n-- {label}\n-- ===========================================================================\n{sql}\n")
    p = subprocess.run(
        [
            "docker",
            "exec",
            "-i",
            CONTAINER,
            "psql",
            "-U",
            "postgres",
            "-d",
            DB,
            "-Atq",
            "-P",
            "pager=off",
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=sql.encode("utf-8"),
        capture_output=True,
    )
    out = p.stdout.decode("utf-8", "replace")
    err = p.stderr.decode("utf-8", "replace")
    RUN_LOG.append(f"===== {label} =====\n{out}" + (f"\n[stderr]\n{err}" if err else "") + "\n")
    if p.returncode != 0:
        raise RuntimeError(f"{label} failed:\nOUT:\n{out[-4000:]}\nERR:\n{err[-4000:]}")
    return out, err


def run_json(sql: str, label: str):
    out, _ = psql(sql, label)
    text = out.strip()
    start = min([i for i in (text.find("{"), text.find("[")) if i >= 0], default=-1)
    if start < 0:
        raise ValueError(f"no JSON in {label}: {out[:500]!r}")
    obj, _ = json.JSONDecoder().raw_decode(text[start:])
    return obj


def session(body: str) -> str:
    return (
        "\\encoding UTF8\nbegin;\n"
        f"select set_config('request.jwt.claim.sub', '{ACTOR}', true) as jwt_sub \\gset\n"
        "set local role authenticated;\n" + body + "\ncommit;\n"
    )


def q(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def create_batch(batch_id: str, records: list[dict], label: str) -> str:
    payload = json.dumps(records, ensure_ascii=False, separators=(",", ":"))
    if "$g2$" in payload:
        raise RuntimeError("dollar collision")
    body = (
        "\\echo CREATE\n"
        f"select public.create_import_batch({q(batch_id)}, 'g2-test.pdf', 'test-sha', 1, '{{\"test\":true}}'::jsonb, null);\n"
        "\\echo STAGE\n"
        f"select public.stage_import_batch({q(batch_id)}, $g2${payload}$g2$, null);\n"
    )
    out, _ = psql(session(body), f"{label}: create+stage")
    create_part = out.split("CREATE", 1)[1].split("STAGE", 1)[0].strip()
    stage_part = out.split("STAGE", 1)[1].strip().splitlines()[0]
    if stage_part != str(len(records)):
        raise RuntimeError(f"{label}: staged {stage_part}, expected {len(records)}")
    return create_part


def preview(batch_id: str, label: str) -> dict:
    return run_json(
        session(f"select public.preview_import_batch({q(batch_id)}, null);"),
        f"{label}: preview",
    )


def approve(batch_id: str, payload_hash: str, label: str) -> None:
    psql(
        session(f"select public.approve_import_batch({q(batch_id)}, {q(payload_hash)}, null);"),
        f"{label}: approve",
    )


def run_scalar(sql: str, label: str) -> str:
    out, _ = psql(sql, label)
    lines = [line.strip() for line in out.splitlines() if line.strip()]
    if not lines:
        raise ValueError(f"no scalar in {label}: {out!r}")
    return lines[-1]


def apply_full(batch_id: str, label: str) -> str:
    return run_scalar(
        session(f"select public.apply_import_batch({q(batch_id)}, null);"),
        f"{label}: apply full",
    )


def apply_customers(batch_id: str, label: str) -> int:
    return int(
        run_scalar(
            session(f"select public.apply_import_batch_customers_only({q(batch_id)}, null);"),
            f"{label}: apply customers only",
        )
    )


def rollback(batch_id: str, label: str) -> None:
    psql(
        session(f"select public.rollback_import_batch({q(batch_id)}, null);"),
        f"{label}: rollback",
    )


def customer_record(ref: str, name: str, father: str, address: str, phone: str | None) -> dict:
    return {
        "import_ref": ref,
        "entity_type": "CUSTOMER",
        "parent_ref": None,
        "source_pages": [1],
        "source_row_ref": "test",
        "payload": {
            "full_name": name,
            "father_name": father,
            "address": address,
            "phone": phone,
            "alternate_phone": None,
        },
        "raw_payload": {"test": True},
        "flags": [],
        "uncertain": False,
    }


def state() -> dict:
    sql = f"""
\\encoding UTF8
select jsonb_pretty(jsonb_build_object(
  'global', jsonb_build_object(
    'customers', (select count(*) from public.customers),
    'customer_phone_numbers', (select count(*) from public.customer_phone_numbers),
    'projects', (select count(*) from public.projects),
    'properties', (select count(*) from public.properties),
    'bmr_accounts', (select count(*) from public.bmr_accounts),
    'bmr_properties', (select count(*) from public.bmr_properties),
    'payments', (select count(*) from public.payments),
    'installments', (select count(*) from public.installments)
  ),
  'scoped', jsonb_build_object(
    'customers', (select count(*) from public.customers where owner_id='{ACTOR}' and company_id='{COMPANY}' and deleted_at is null),
    'phones', (select count(*) from public.customer_phone_numbers pn join public.customers c on c.id=pn.customer_id where c.owner_id='{ACTOR}' and c.company_id='{COMPANY}' and c.deleted_at is null)
  ),
  'test_customers', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone,'deleted_at',deleted_at) order by id)
    from public.customers where full_name like 'G2 TEST%'
  ), '[]'::jsonb),
  'test_bmrs', coalesce((
    select jsonb_agg(jsonb_build_object('id',id,'bmr_number',bmr_number,'status',status) order by bmr_number)
    from public.bmr_accounts where bmr_number like 'G2T-BMR115-%'
  ), '[]'::jsonb)
));
"""
    return run_json(sql, "state snapshot")


def record_row(batch_id: str) -> dict:
    return run_json(
        f"""
select jsonb_build_object(
  'status', status,
  'created_entity_id', created_entity_id,
  'entity_origin', entity_origin,
  'error', error,
  'updated_at', updated_at
) from public.import_records where batch_id={q(batch_id)};
""",
        f"record row {batch_id}",
    )


def main() -> None:
    db_check = run_scalar("select current_database();", "database guard")
    if db_check != DB:
        raise SystemExit(f"refusing to run on {db_check!r}; expected disposable DB {DB!r}")

    results: dict = {}
    checks: list[dict] = []

    def check(cid: str, name: str, expected, actual) -> None:
        checks.append(
            {
                "id": cid,
                "name": name,
                "expected": expected,
                "actual": actual,
                "status": "PASS" if expected == actual else "FAIL",
            }
        )

    cleanup = f"""
\\encoding UTF8
-- Disposable DB only: retire artifacts from earlier runs of this test suite.
-- Financial-history tables reject physical deletes, so old test customers are
-- soft-deleted. The identity classifier ignores soft-deleted customers. Each
-- run uses a fresh token so batch ids, names, plot numbers, and BMR numbers do
-- not collide with earlier runs.
update public.customers
   set deleted_at = now()
 where full_name like 'G2 TEST%'
   and deleted_at is null;
delete from public.import_batches where batch_id like 'g2test-{TOKEN}-%';
"""
    psql(cleanup, "cleanup earlier test artifacts")

    results["database"] = DB
    results["token"] = TOKEN
    results["state_before"] = state()

    phone_one = "01799000001"
    c1 = customer_record(f"T-{TOKEN}-C1", f"G2 TEST CUSTOMER ONE {TOKEN}", "G2 TEST FATHER ONE", "G2 TEST ADDRESS ONE", phone_one)
    c2 = customer_record(f"T-{TOKEN}-C2", f"G2 TEST CUSTOMER ONE {TOKEN}", "G2 TEST FATHER ONE", "G2 TEST ADDRESS ONE", phone_one)
    c4 = customer_record(f"T-{TOKEN}-C4", f"G2 TEST CUSTOMER ONE {TOKEN}", "G2 TEST FATHER FOUR", "G2 TEST ADDRESS FOUR", "01799000004")
    c5 = customer_record(f"T-{TOKEN}-C5", f"G2 TEST CUSTOMER ONE {TOKEN}", "G2 TEST FATHER ONE", "G2 TEST ADDRESS ONE", None)
    c3 = customer_record(f"T-{TOKEN}-C3", f"G2 TEST CUSTOMER THREE {TOKEN}", "G2 TEST FATHER THREE", "G2 TEST ADDRESS THREE", phone_one)
    c6 = customer_record(f"T-{TOKEN}-C6", f"G2 TEST CUSTOMER SIX {TOKEN}", "G2 TEST FATHER SIX", "G2 TEST ADDRESS SIX", "01799000006")

    # C3 is staged and previewed before C1 exists: it validates as CREATE.
    c3_batch = f"g2test-{TOKEN}-c3"
    create_batch(c3_batch, [c3], "C3 early")
    results["c3_preview_early"] = preview(c3_batch, "C3 early")
    results["c3_row_after_early_preview"] = record_row(c3_batch)

    # C1: create.
    c1_batch = f"g2test-{TOKEN}-c1"
    results["c1_state_before"] = state()
    create_batch(c1_batch, [c1], "C1")
    results["c1_preview"] = preview(c1_batch, "C1")
    results["c1_apply"] = apply_customers(c1_batch, "C1")
    results["c1_state_after"] = state()
    results["c1_row"] = record_row(c1_batch)
    c1_id = results["c1_row"]["created_entity_id"]
    results["c1_id"] = c1_id

    # C2: same identity and phone -> reuse C1.
    c2_batch = f"g2test-{TOKEN}-c2"
    results["c2_state_before"] = state()
    create_batch(c2_batch, [c2], "C2")
    results["c2_preview"] = preview(c2_batch, "C2")
    results["c2_apply"] = apply_customers(c2_batch, "C2")
    results["c2_state_after"] = state()
    results["c2_row"] = record_row(c2_batch)
    results["c2_id"] = results["c2_row"]["created_entity_id"]

    # C4: same name, different identity -> create a distinct customer.
    c4_batch = f"g2test-{TOKEN}-c4"
    results["c4_state_before"] = state()
    create_batch(c4_batch, [c4], "C4")
    results["c4_preview"] = preview(c4_batch, "C4")
    results["c4_apply"] = apply_customers(c4_batch, "C4")
    results["c4_state_after"] = state()
    results["c4_row"] = record_row(c4_batch)
    results["c4_id"] = results["c4_row"]["created_entity_id"]

    # C5: missing phone, same identity -> reuse C1.
    c5_batch = f"g2test-{TOKEN}-c5"
    results["c5_state_before"] = state()
    create_batch(c5_batch, [c5], "C5")
    results["c5_preview"] = preview(c5_batch, "C5")
    results["c5_apply"] = apply_customers(c5_batch, "C5")
    results["c5_state_after"] = state()
    results["c5_row"] = record_row(c5_batch)
    results["c5_id"] = results["c5_row"]["created_entity_id"]

    # C3: C1 now exists with the same phone but a different full name -> HOLD.
    results["c3_state_before_apply"] = state()
    results["c3_apply"] = apply_customers(c3_batch, "C3")
    results["c3_state_after_apply"] = state()
    results["c3_row"] = record_row(c3_batch)

    # A fresh C3 batch shows the preview blocks the HOLD.
    c3b_batch = f"g2test-{TOKEN}-c3-preview"
    create_batch(c3b_batch, [c3], "C3 preview after C1")
    results["c3_preview_after"] = preview(c3b_batch, "C3 preview after C1")

    # C6: preview while no phone candidate exists, then add two candidates -> HOLD.
    c6_batch = f"g2test-{TOKEN}-c6"
    create_batch(c6_batch, [c6], "C6")
    results["c6_preview_early"] = preview(c6_batch, "C6 early")
    psql(
        f"""
insert into public.customers (full_name, father_name, address, phone, owner_id, company_id) values
  ('G2 TEST CANDIDATE SIX A {TOKEN}', 'FATHER A', 'ADDRESS A', '01799000006', '{ACTOR}', '{COMPANY}'),
  ('G2 TEST CANDIDATE SIX B {TOKEN}', 'FATHER B', 'ADDRESS B', '01799000006', '{ACTOR}', '{COMPANY}');
""",
        "C6 insert two matching candidates",
    )
    results["c6_state_before_apply"] = state()
    results["c6_apply"] = apply_customers(c6_batch, "C6")
    results["c6_state_after_apply"] = state()
    results["c6_row"] = record_row(c6_batch)
    results["c6_candidates"] = run_json(
        f"""
select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',full_name,'phone',phone) order by id), '[]'::jsonb)
from public.customers where full_name like 'G2 TEST CANDIDATE SIX%{TOKEN}';
""",
        "C6 candidate ids",
    )
    c6b_batch = f"g2test-{TOKEN}-c6-preview"
    create_batch(c6b_batch, [c6], "C6 preview after candidates")
    results["c6_preview_after"] = preview(c6b_batch, "C6 preview after candidates")

    # C1 replay -> zero, no duplicate.
    results["c1_replay_state_before"] = state()
    results["c1_replay"] = apply_customers(c1_batch, "C1 replay")
    results["c1_replay_state_after"] = state()
    results["c1_replay_row"] = record_row(c1_batch)

    # BMR 115: one booking, two plots, 30,000 total, replay idempotent.
    bmr_batch = f"g2test-{TOKEN}-bmr115"
    project_name = f"G2 TEST PROJECT BMR115 {TOKEN}"
    bmr_number = f"G2T-BMR115-{TOKEN}"
    bmr_records = [
        {
            "import_ref": f"T-{TOKEN}-P",
            "entity_type": "PROJECT",
            "parent_ref": None,
            "source_pages": [1],
            "source_row_ref": "test",
            "payload": {"name": project_name, "location": "G2 TEST LOCATION"},
            "raw_payload": {"test": True},
            "flags": [],
            "uncertain": False,
        },
        dict(c1, import_ref=f"T-{TOKEN}-BCUST"),
        {
            "import_ref": f"T-{TOKEN}-PLOT1",
            "entity_type": "PROPERTY",
            "parent_ref": None,
            "source_pages": [1],
            "source_row_ref": "test",
            "payload": {
                "project_ref": f"T-{TOKEN}-P",
                "plot_number": f"G2T-115-A-{TOKEN}",
                "size": None,
                "size_unit": "কাঠা",
                "price": None,
                "notes": None,
            },
            "raw_payload": {"test": True},
            "flags": [],
            "uncertain": False,
        },
        {
            "import_ref": f"T-{TOKEN}-PLOT2",
            "entity_type": "PROPERTY",
            "parent_ref": None,
            "source_pages": [1],
            "source_row_ref": "test",
            "payload": {
                "project_ref": f"T-{TOKEN}-P",
                "plot_number": f"G2T-115-B-{TOKEN}",
                "size": None,
                "size_unit": "কাঠা",
                "price": None,
                "notes": None,
            },
            "raw_payload": {"test": True},
            "flags": [],
            "uncertain": False,
        },
        {
            "import_ref": f"T-{TOKEN}-BMR",
            "entity_type": "BMR_HEADER",
            "parent_ref": None,
            "source_pages": [1],
            "source_row_ref": "test",
            "payload": {
                "bmr_number": bmr_number,
                "customer_ref": f"T-{TOKEN}-BCUST",
                "project_ref": f"T-{TOKEN}-P",
                "bmr_date_iso": "2004-12-14",
                "booking_date_iso": "2004-12-14",
                "schedule_source": "LEGACY_PENDING",
                "legacy_tmr_number": None,
            },
            "raw_payload": {"test": True},
            "flags": [],
            "uncertain": False,
        },
        {
            "import_ref": f"T-{TOKEN}-BOOK",
            "entity_type": "BOOKING",
            "parent_ref": None,
            "source_pages": [1],
            "source_row_ref": "test",
            "payload": {
                "bmr_ref": f"T-{TOKEN}-BMR",
                "property_ref": f"T-{TOKEN}-PLOT1",
                "property_refs": [f"T-{TOKEN}-PLOT1", f"T-{TOKEN}-PLOT2"],
                "booking_date_iso": "2004-12-14",
                "booking_amount": "30000",
                "booking_money_received": "0",
            },
            "raw_payload": {"test": True},
            "flags": [],
            "uncertain": False,
        },
    ]
    results["bmr_state_before"] = state()
    create_batch(bmr_batch, bmr_records, "BMR115")
    results["bmr_preview"] = preview(bmr_batch, "BMR115")
    approve(bmr_batch, results["bmr_preview"]["hash"], "BMR115")
    results["bmr_apply"] = apply_full(bmr_batch, "BMR115")
    results["bmr_after_apply"] = run_json(
        f"""
select jsonb_pretty(jsonb_build_object(
  'bmr', (select jsonb_build_object('id',id,'status',status,'customer_id',customer_id) from public.bmr_accounts where bmr_number={q(bmr_number)}),
  'links', (select jsonb_agg(jsonb_build_object('id',id,'property_id',property_id,'status',status,'amount',booking_money_amount) order by booking_money_amount desc, id) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'link_count', (select count(*) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'amount_sum', (select sum(booking_money_amount) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'booking_records', (select count(*) from public.import_records where batch_id={q(bmr_batch)} and entity_type='BOOKING'),
  'customer', (select jsonb_build_object('id',id,'deleted_at',deleted_at) from public.customers where id={q(c1_id)}),
  'records', (select jsonb_agg(jsonb_build_object('type',entity_type,'status',status,'origin',entity_origin,'created',created_entity_id) order by entity_type) from public.import_records where batch_id={q(bmr_batch)})
));
""",
        "BMR115 after apply",
    )
    results["bmr_state_after_apply"] = state()
    results["bmr_replay"] = apply_full(bmr_batch, "BMR115 replay")
    results["bmr_after_replay"] = run_json(
        f"""
select jsonb_build_object(
  'link_count', (select count(*) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'amount_sum', (select sum(booking_money_amount) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'booking_records', (select count(*) from public.import_records where batch_id={q(bmr_batch)} and entity_type='BOOKING'),
  'runs', (select jsonb_agg(jsonb_build_object('mode',mode,'status',status,'applied',summary->>'applied_this_run') order by started_at) from public.import_runs where batch_id={q(bmr_batch)})
);
""",
        "BMR115 after replay",
    )
    rollback(bmr_batch, "BMR115")
    results["bmr_after_rollback"] = run_json(
        f"""
select jsonb_pretty(jsonb_build_object(
  'batch_status', (select status from public.import_batches where batch_id={q(bmr_batch)}),
  'bmr_status', (select status from public.bmr_accounts where bmr_number={q(bmr_number)}),
  'links', (select jsonb_agg(jsonb_build_object('id',id,'status',status,'amount',booking_money_amount) order by id) from public.bmr_properties where bmr_id=(select id from public.bmr_accounts where bmr_number={q(bmr_number)})),
  'customer_deleted_at', (select deleted_at from public.customers where id={q(c1_id)}),
  'customer_phone_rows', (select count(*) from public.customer_phone_numbers where customer_id={q(c1_id)})
));
""",
        "BMR115 after rollback",
    )
    results["state_after"] = state()

    # ------------------------------------------------------------------
    # Assertions and exact row-count deltas.
    # ------------------------------------------------------------------
    def count(snapshot: dict, table: str) -> int:
        return snapshot["global"][table]

    c1_before = results["c1_state_before"]
    c1_after = results["c1_state_after"]
    check("A01", "C1 created one customer", 1, results["c1_apply"])
    check("A02", "C1 customer id is not null", True, bool(c1_id))
    check("A03", "C1 customer count increased by one", count(c1_before, "customers") + 1, count(c1_after, "customers"))
    check("A04", "C1 phone count increased by one", count(c1_before, "customer_phone_numbers") + 1, count(c1_after, "customer_phone_numbers"))
    check("A05", "C1 origin is CREATED", "CREATED", results["c1_row"]["entity_origin"])

    c2_before = results["c2_state_before"]
    c2_after = results["c2_state_after"]
    check("A06", "C2 reuses one customer", 1, results["c2_apply"])
    check("A07", "C2 reuses C1's exact id", c1_id, results["c2_id"])
    check("A08", "C2 customer count unchanged", count(c2_before, "customers"), count(c2_after, "customers"))
    check("A09", "C2 phone count unchanged", count(c2_before, "customer_phone_numbers"), count(c2_after, "customer_phone_numbers"))
    check("A10", "C2 origin is REUSED", "REUSED", results["c2_row"]["entity_origin"])

    c4_before = results["c4_state_before"]
    c4_after = results["c4_state_after"]
    check("A11", "C4 creates a distinct customer", 1, results["c4_apply"])
    check("A12", "C4 id differs from C1", True, results["c4_id"] != c1_id)
    check("A13", "C4 customer count increased by one", count(c4_before, "customers") + 1, count(c4_after, "customers"))
    check("A14", "C4 origin is CREATED", "CREATED", results["c4_row"]["entity_origin"])

    c5_before = results["c5_state_before"]
    c5_after = results["c5_state_after"]
    check("A15", "C5 reuses one customer when phone is missing", 1, results["c5_apply"])
    check("A16", "C5 reuses C1's exact id", c1_id, results["c5_id"])
    check("A17", "C5 customer count unchanged", count(c5_before, "customers"), count(c5_after, "customers"))
    check("A18", "C5 origin is REUSED", "REUSED", results["c5_row"]["entity_origin"])

    c3_before = results["c3_state_before_apply"]
    c3_after = results["c3_state_after_apply"]
    check("A19", "C3 applies zero customers", 0, results["c3_apply"])
    check("A20", "C3 record is DEFERRED", "DEFERRED", results["c3_row"]["status"])
    check("A21", "C3 has no created_entity_id", None, results["c3_row"]["created_entity_id"])
    check("A22", "C3 error explains the phone/name conflict", "HOLD|phone number matches but full_name conflicts; manual review required", results["c3_row"]["error"])
    check("A23", "C3 customer count unchanged", count(c3_before, "customers"), count(c3_after, "customers"))
    check("A24", "C3 preview blocks the conflicting identity", 1, len(results["c3_preview_after"]["blocking_errors"]))
    check("A25", "C3 preview error mentions HOLD", True, any("HOLD|" in e for e in results["c3_preview_after"]["blocking_errors"].values()))

    c6_before = results["c6_state_before_apply"]
    c6_after = results["c6_state_after_apply"]
    check("A26", "C6 applies zero customers", 0, results["c6_apply"])
    check("A27", "C6 record is DEFERRED", "DEFERRED", results["c6_row"]["status"])
    check("A28", "C6 has no created_entity_id", None, results["c6_row"]["created_entity_id"])
    check("A29", "C6 error reports both candidates", "HOLD|multiple matching customers (2); manual review required", results["c6_row"]["error"])
    check("A30", "C6 customer count unchanged", count(c6_before, "customers"), count(c6_after, "customers"))
    check("A31", "C6 preview blocks multiple candidates", 1, len(results["c6_preview_after"]["blocking_errors"]))
    check("A32", "C6 preview error mentions multiple matches", True, any("multiple matching customers (2)" in e for e in results["c6_preview_after"]["blocking_errors"].values()))
    check("A33", "C6 has exactly two candidate rows", 2, len(results["c6_candidates"]))

    replay_before = results["c1_replay_state_before"]
    replay_after = results["c1_replay_state_after"]
    check("A34", "C1 replay applies zero", 0, results["c1_replay"])
    check("A35", "C1 replay customer count unchanged", count(replay_before, "customers"), count(replay_after, "customers"))
    check("A36", "C1 replay keeps the same id", c1_id, results["c1_replay_row"]["created_entity_id"])

    bmr = results["bmr_after_apply"]
    check("A37", "BMR 115 created one BMR account", True, bmr["bmr"] is not None)
    check("A38", "BMR 115 has exactly two property links", 2, bmr["link_count"])
    check("A39", "BMR 115 link amounts split 15,000 + 15,000", [15000, 15000], [link["amount"] for link in bmr["links"]])
    check("A40", "BMR 115 total amount is 30,000", 30000, bmr["amount_sum"])
    check("A41", "BMR 115 has exactly one BOOKING record", 1, bmr["booking_records"])
    check("A42", "BMR 115 reuses C1", c1_id, bmr["bmr"]["customer_id"])
    check("A43", "BMR 115 customer origin is REUSED", "REUSED", next(r["origin"] for r in bmr["records"] if r["type"] == "CUSTOMER"))
    check("A44", "BMR 115 replay keeps two links", 2, results["bmr_after_replay"]["link_count"])
    check("A45", "BMR 115 replay keeps 30,000 total", 30000, results["bmr_after_replay"]["amount_sum"])
    check("A46", "BMR 115 replay keeps one BOOKING record", 1, results["bmr_after_replay"]["booking_records"])
    check("A47", "BMR 115 replay applies zero", "0", results["bmr_after_replay"]["runs"][-1]["applied"])
    check("A48", "BMR 115 rollback cancels both links", ["CANCELLED", "CANCELLED"], [link["status"] for link in results["bmr_after_rollback"]["links"]])
    check("A49", "BMR 115 rollback cancels the BMR", "CANCELLED", results["bmr_after_rollback"]["bmr_status"])
    check("A50", "BMR 115 rollback keeps the reused customer live", None, results["bmr_after_rollback"]["customer_deleted_at"])

    results["checks"] = checks
    results["summary"] = {
        "total": len(checks),
        "passed": sum(1 for c in checks if c["status"] == "PASS"),
        "failed": sum(1 for c in checks if c["status"] == "FAIL"),
    }

    (BASE / "g2-apply-tests.sql").write_text("\n".join(SQL_LOG), encoding="utf-8")
    (BASE / "g2-apply-tests-run.log").write_text("\n".join(RUN_LOG), encoding="utf-8")
    (BASE / "g2-apply-tests-output.json").write_text(
        json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    print("database:", DB)
    print("checks:", results["summary"])
    print("C1:", c1_id)
    print("C4:", results["c4_id"])
    print("C3:", results["c3_row"]["status"], results["c3_row"]["error"])
    print("C6:", results["c6_row"]["status"], results["c6_row"]["error"])
    print("BMR:", results["bmr_after_apply"]["bmr"]["id"], results["bmr_after_apply"]["link_count"], results["bmr_after_apply"]["amount_sum"])
    if results["summary"]["failed"]:
        failed = [c for c in checks if c["status"] == "FAIL"]
        raise SystemExit(
            "apply-test checks failed:\n"
            + "\n".join(f"- {c['id']} {c['name']}: expected {c['expected']!r}, actual {c['actual']!r}" for c in failed)
        )


if __name__ == "__main__":
    main()
