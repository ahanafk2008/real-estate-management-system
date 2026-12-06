# Area 4 — Import staging tables: idempotency, ADMIN-only enforcement, audit, transactions

Decision (i), APPROVED. Draft: `drafts/00085_import_staging.sql` (schema + staging/validate) and `drafts/00086_import_apply_gate.sql` (hash + approve/apply/rollback, detailed in area 5). Tests: `drafts/tests/00085_import_staging_test.sql`.

## 1. Current schema and behavior — (A) implemented evidence

| Fact | Reference |
|---|---|
| **No staging or import feature exists**: no `import_*` table, RPC, or view anywhere in `supabase/migrations/` | catalog search, 0 matches |
| Role architecture: `require_admin()` (actor always `auth.uid()`, caller-supplied id may only echo) | `supabase/migrations/00012_financial_functions.sql:29` |
| `require_company_member()` (company-scoped gate used by normal-operation RPCs) | `00070_company_staff_normal_operations.sql:108-136` |
| `current_company_id()` / `is_company_admin()` (session-claim based, security definer, revoked from public/anon) | `00066_company_organizations.sql:80-133` |
| Company attachment pattern: business tables carry `company_id` + `company_id_insert_guard()` trigger (fail-closed for company-less sessions) | `00067_business_table_company_id.sql:36-57`, `00070:165+` |
| Company read RLS pattern: `owner_id = auth.uid() or company_id = current_company_id()` | `00068_company_rls_read_foundation.sql` |
| Audit: client DML on `audit_logs` revoked; the only writer is `write_audit()`, which binds the actor to `auth.uid()` and stamps the active company; written inside the same transaction as the operation | `00071_activity_history.sql:108-125+`, `00010_audit_and_deleted_records.sql:1-22` |
| Existing import-blocking state: `properties.price not null default 0`, no header-without-schedule path, integer `bmr_number` — all resolved by areas 1–3 | areas 1–3 docs |

## 2. Proposed behavior

**Three tables (staging plan §3, verbatim design):**

- `import_batches` — one row per source batch (`batch_id 'import-batch-20261028'` unique), source filename/SHA-256/page count, state machine `DRAFT → DRY_RUN_OK → APPROVED → IMPORTING → IMPORTED` (+ `FAILED`, `ROLLED_BACK`), approver identity + timestamp, JSONB notes.
- `import_records` — one row per source record: stable `import_ref` (unique per batch — the idempotency anchor), `parent_ref`, `entity_type` ∈ (`CUSTOMER`,`PROJECT`,`PROPERTY`,`BMR_HEADER`,`BOOKING`,`SCHEDULE_ROW`), `source_pages int[]`, `source_row_ref`, `payload jsonb` (operational, Western digits), `raw_payload jsonb` (printed strings exactly — Bengali text, raw plot/booking strings), `flags text[]`, `uncertain bool`, review `status` (`STAGED → VALIDATED → APPROVED`; also `DEFERRED/SKIPPED/IMPORTED/ERROR/REJECTED`), `created_entity_id` (the official row created on apply), `error`.
- `import_runs` — one row per execution attempt: `mode` (`DRY_RUN`/`APPLY`/`ROLLBACK`), `status` (`RUNNING/PASSED/FAILED`), JSONB summary + errors, actor, started/finished.

All three carry `owner_id` + `company_id` (company attachment via the existing `company_id_insert_guard()` trigger, mirroring `00067` — no new scope is invented).

**Typed projection** `v_import_schedule_rows` (schedule plan §4): presents `SCHEDULE_ROW` payloads with typed `range_start`/`range_end` (fractional allowed), `amount`, raw method/reference/bank/date/IMR, page, flags — for review only. Staged rows are never `installments` and never payments; there is **no FK** between `installments` and staging, deliberately, so a staged amount can never be mistaken for an official obligation.

**Idempotency:** `unique (batch_id, import_ref)`; `stage_import_record` upserts a ref only while it is still `STAGED` (re-extraction updates payload/flags in place, never duplicates); apply skips any record whose `created_entity_id` is already set — re-running apply after a fixed failure is safe and idempotent.

**ADMIN-only enforcement, server-side:** all four operations (`stage`, `validate/dry-run`, `approve`, `apply`, `rollback`) are SECURITY DEFINER RPCs that begin with `require_admin()` — the same anti-spoofing contract as every destructive RPC (`auth.uid()` is the actor; a supplied `p_actor_id` may only echo it). Table RLS additionally: SELECT for the owning scope; INSERT/UPDATE/DELETE policies restricted to `is_company_admin()`; and — matching the direct-write-closure pattern of 00044/00046/00047 — `authenticated` loses direct DML on the staging tables entirely; everything goes through the RPCs. Staff denial therefore holds at three layers: RPC gate, RLS policy, revoked grants.

**Audit history:** every operation writes `write_audit()` rows (actor, action, entity, batch, per-record outcome in `new_values`) inside the same transaction — satisfying decision (i) "auditable history per operation". Audit remains immutable via the existing `write_audit` discipline (client DML on `audit_logs` stays revoked).

**Transaction boundaries:** `apply_import_batch` is a single SECURITY DEFINER RPC = one PostgreSQL transaction: verify APPROVED + ADMIN → `pg_advisory_xact_lock` on the batch → insert customers → insert/reuse project (name collision **stops the batch for review**, never silently reuses — decision a) → properties → `BMR_HEADER` via `create_legacy_bmr_header` (exact numbers, `LEGACY_PENDING`) → bookings via `link_plot_to_bmr` → `SCHEDULE_ROW` records are **never applied** → per-record `created_entity_id`/`status='IMPORTED'` + run summary. Any failure aborts the whole transaction; the failed run is recorded and the batch returns to `APPROVED` for retry.

**Safe retries:** the batch advisory lock prevents concurrent applies; per-record skips make the retry after a partial-then-rolled-back state a no-op for already-created rows; rollback (`rollback_import_batch`) deletes created rows in reverse dependency order via `created_entity_id`, and **refuses** once any created row has downstream activity (payments, refunds, allocations, documents, registrations) — then the batch stays `IMPORTED` and corrections go through normal audited workflows.

## 3. Exact affected objects

- **New tables:** `import_batches`, `import_records`, `import_runs` (draft 00085, full DDL per staging plan §3 + `company_id` + triggers + updated_at trigger pattern).
- **New view:** `v_import_schedule_rows` (`security_invoker = true`).
- **New RPCs:** `stage_import_record`, `stage_import_batch` (bulk manifest staging), `preview_import_batch` (dry-run; also returns the payload hash — area 5) in 00085; `approve_import_batch`, `apply_import_batch`, `rollback_import_batch` in 00086. All with `revoke … from public, anon; grant execute … to authenticated;`.
- **Constraints:** the uniqueness/checks listed in §2; FKs `import_records.batch_id → import_batches.batch_id ON DELETE CASCADE`, `created_by/approved_by/actor_id → profiles`.
- **RLS:** enable on all three tables; SELECT policy `owner_id = auth.uid() or company_id = current_company_id()` (00068 pattern); write policies `is_company_admin()`; direct DML revoked from `authenticated` (00047 pattern).
- **No changes** to any existing table, view, RPC, or policy. The only existing objects referenced are `write_audit`, `require_admin`, `current_company_id`, `is_company_admin`, `create_legacy_bmr_header`, `link_plot_to_bmr`.
- **Application/UI (later):** an ADMIN-only review/approve screen is specified in the staging plan §6/§8; the import driver may also be operated via reviewed SQL by ADMIN. Nothing blocks on it for the migration itself.

## 4. Dependency and existing-data analysis

- Entirely additive: zero rows in existing tables are read or modified by the staging schema. Your workspace is empty; the Docker harness creates the tables cleanly in the same run.
- Dry-run blocking rule 7 (staging plan §7) asserts the area-1/2/3 prerequisites at runtime (`bmr_number` is text, `schedule_source` exists, `price` nullable) — the batches cannot be applied against a database missing the earlier migrations.
- Held decisions are structural, not just payload-level: the project `PROJECT` record cannot pass dry-run without an approved name (rule 1), and BMR 101/111 records fail rules 2/4 if staged inconsistent — the gate enforces the decision record mechanically.
- Import refs (`PDF-P{n}-…`) are stable and never renumbered; re-extraction of the same source PDF (same SHA-256) re-stages the same refs idempotently; a changed source file is a new batch (source hash recorded per batch).

## 5. Ordering and rollback

Position: fourth; requires 00082+00083+00084 at dry-run time (enforced). Full script: `drafts/rollback/00085_rollback.sql`.

- **Rollback is always structurally safe** (`drop view / drop function / drop table` in dependency order) — the staging layer references existing tables only via RPCs it owns.
- **The caution is data, not schema:** dropping the tables destroys staged provenance (page refs, raw strings, flags, review decisions). The rollback script therefore refuses to run while any record is staged unless `--force-export-first` acknowledgment is recorded — the staged set is dumped to a reviewed artifact first. This is provenance preservation, not a schema constraint.
- Apply-time rollback of *imported business rows* is `rollback_import_batch` (§2), which is refusal-safe (never touches a row with downstream activity).

## 6. Regression tests

Draft suite `drafts/tests/00085_import_staging_test.sql` (18 assertions):
- **Idempotency:** same `import_ref` staged twice → one row, payload updated in place while STAGED; after VALIDATED/APPROVED, re-staging is refused.
- **State machine:** validate on DRAFT → `DRY_RUN_OK` only with zero blocking errors; rule violations (missing project name, duplicate BMR key, duplicate plot, unparseable booking date, amount ≤ 0, missing prerequisites) block with per-record errors and no business writes.
- **Authorization:** STAFF cannot stage/validate (RPC `require_admin` exception + revoked DML + RLS write denial — all three asserted); cross-owner SELECT denied; `anon` denied.
- **Audit:** each stage/validate writes an audit row bound to the actor; direct `audit_logs` INSERT still denied.
- **Purity:** no `customers/projects/properties/bmr_accounts/bmr_properties/installments/payments` row count changes during stage + dry-run (scheduled ≠ received; nothing applied).
Existing suites unchanged (`company_isolation_test.sql`, `personal_erp_isolation_test.sql`, `security_rls_test.sql` run as-is).

## 7. Evidence classification

- **(A) Verified:** absence of any existing import feature; the role/RLS/audit architecture (00012:29, 00066:80-133, 00067 trigger, 00068 policies, 00071:108-125, 00010) read in full; the staging-plan schema and state machine cross-checked against the extraction manifest structure.
- **(B) Automated results:** none yet — draft suite never executed; existing suite not re-run this session.
- **(C) Untested assumptions:** (1) `pg_advisory_xact_lock` + single-RPC transaction semantics behave as described under concurrency — covered by a planned two-session test in the Docker run, not yet executed; (2) RLS on JSONB-heavy staging tables performs acceptably (trivial volumes: ≤ 200 rows); (3) `company_id_insert_guard` composes correctly with the new tables' triggers until the Docker run proves it; (4) the exact UI review screen is unbuilt — the plan's §6/§8 behavior is specified but no component exists yet (explicitly out of G1's DB scope).
