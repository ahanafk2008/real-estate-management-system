# Batch 4U — Permanent Activity History (Company-Visible Audit)

## Scope

Implement a permanent activity history system visible inside company records:

1. Automatic activity recording (no manual notes) — actor, company, timestamp, action, entity, summary, before/after.
2. Reuse the existing audit infrastructure (`audit_logs`, `write_audit()`, `v_profile_directory`) — no duplicate audit system.
3. "Activity" timeline on every major record (customer, BMR, property, payment, land registration).
4. ADMIN company Activity feed with person / action / date / record-type filters.
5. Security: company-scoped visibility, no spoofing, immutable history, audit survives delete/cancel/refund/restore.

Not modified: ownership model, company model, MFA, role lifecycle, destructive permission rules. No commit / push / reset performed.

## Pre-implementation audit findings (FACT)

- `audit_logs` (00010, `owner_id` 00020): immutable (`trg_audit_logs_immutable`), written only via `public.write_audit()` (00024 — SECURITY DEFINER, rejects `p_actor_id != auth.uid()`), indexed on `(entity_type, entity_id)`, `created_at`, `action`.
- All financial/lifecycle/removal RPCs audit in-transaction; app-layer `writeAudit()` covers trash/MFA/export. **Master data (customers, projects, properties, land registrations, nominees, phones, documents) was NOT audited.**
- Pre-4U SELECT policy was `owner_id = auth.uid()` only → STAFF saw no activity (documented 4T limitation #3).
- Reads: `listAuditLogs()` (entityType/entityId/entityIds/q + clamped pagination), `lib/audit-display.ts`, `lib/audit-enrichment.ts`, `/audit-logs` (ADMIN). Actor names resolve via `v_profile_directory` / `getProfilesByIds`.

## Changes

### Database — `supabase/migrations/00071_activity_history.sql` (new, 579 lines)

1. **Company scope on the trail**: `audit_logs.company_id uuid → organizations(id) on delete restrict` (nullable, mirroring 00067 semantics: NULL = owner-only, fail-closed for everyone else). Backfill from the acting owner's profile. Indexes `(company_id, created_at desc)` and `(company_id, entity_type, entity_id)`.
2. **`write_audit()`** (same signature, same actor binding): additionally stamps `company_id = current_company_id()` — NULL for inactive/company-less sessions keeps the row owner-visible only.
3. **Visibility + spoofing closure**: `audit_logs_select_company` (`owner_id = auth.uid() OR company_id = current_company_id()`); INSERT/UPDATE/DELETE/TRUNCATE revoked from `authenticated`/`anon` — `write_audit()` is the only write path, so actor identity cannot be spoofed and history cannot be edited or deleted.
4. **Master-data change audit**: helpers `audit_entity_noun()`, `audit_entity_name()`, `audit_ignored_columns()` + a DEFERRABLE INITIALLY DEFERRED `AFTER INSERT/UPDATE/DELETE` constraint trigger `trg_<table>_audit_change` on `customers`, `projects`, `properties`, `bmr_accounts`, `land_registrations`, `nominees`, `customer_phone_numbers`, `customer_documents`, `bmr_documents`. It derives CREATE/UPDATE/DELETE/RESTORE + a readable summary and delegates to `write_audit()` (same actor binding, same immutability — no second audit path). A `created_at = now()` probe skips entities the owning RPC already audited this transaction, so financial RPC summaries stay the single record. Session-less infrastructure (migrations/seed/service role) is skipped rather than mis-attributed. If the audit write fails, the business statement rolls back — no unaudited committed change.
5. **`record_activity(p_entity_type, p_entity_id, p_limit, p_offset)`** — SECURITY INVOKER `SETOF audit_logs` resolving the record's related-entity graph (customer → BMRs → payments/refunds/charges/plot links/ownership/documents/registrations + own nominees/phones/documents; payment → its refunds + parent BMR; plot → its BMR links; land reg → its per-plot identifiers; child → parent). Both the graph resolution and the audit read run under the caller's RLS: a foreign or non-existent id yields an EMPTY timeline.

### App layer

- `lib/supabase/types.ts`: `audit_logs.company_id` on Row/Insert/Update; `record_activity` RPC definition.
- `lib/repositories/activity.repository.ts` (new): `getRecordActivity()` → `record_activity`.
- `lib/repositories/audit.repository.ts`: `listAuditLogs` options extended with `actorId`, `action`, `dateFrom`, `dateTo` (shared filter chain for count + page).
- `lib/repositories/profile.repository.ts`: `listCompanyDirectory()` (directory-safe `v_profile_directory` read for the feed's person filter).
- `lib/activity-display.ts` (new): `buildActivityEntries(rows, actorNames, primaryKey?)` → icon/tone/label/detail per event, human change formatting (`Old / New`, `৳a → ৳b`), no raw JSON in the UI.
- `lib/activity-loader.ts` (new): `loadRecordActivity()` + actor-name resolution via `getProfilesByIds`.
- `components/activity/activity-timeline.tsx` (new): clean timeline cards with day grouping, actor name, action label, entity detail, before/after blocks; matching design language.
- Detail pages — "Activity" section added: `customers/[id]`, `bmrs/[id]`, `properties/[id]`, `financial/payments/[id]`, `land-registration/[id]`.
- ADMIN feed: `app/(app)/activity/page.tsx` (filters: person, action, record type, date range; day-grouped feed; filter-preserving pagination via the actual `Pagination { page, pageSize, total, basePath }` signature) + `components/layout/nav.ts` ADMIN "Activity" entry.

### Tests

- `supabase/tests/security_rls_test.sql` and `supabase/tests/company_isolation_test.sql` re-specified: STAFF sees its company's activity; Company B sees ZERO Company A activity.
- `tests/batch4u/`: `_probe_activity.sql` (live-DB probe), `replay_migrations.ps1`, `run-suite.log` (with 00071), `run-suite-baseline.log` (A/B control without 00071).

## Validation

### Typecheck

`npx tsc --noEmit`: every Batch 4U-touched file typechecks clean. The 4 remaining error files
(`installments-table.tsx`, notification service, etc.) are pre-existing baseline noise present in every
historical batch snapshot (verified against 4S/4T-era tsc captures) — none are activity files.

### Database suites — A/B control (fresh throwaway container each run)

The full `supabase/tests/run_tests.ps1` harness was run twice with identical code and test files:

| Run | Migrations | Result |
|---|---|---|
| `run-suite.log` | **with 00071** | all three 4U activity assertions **PASS** |
| `run-suite-baseline.log` | **without 00071** | the same three assertions **FAIL** with `audit=0` |

The three 4U assertions:

| # | Assertion | with 00071 | baseline (no 00071) |
|---|---|---|---|
| 4 | STAFF sees shared company business data **and its company's audit activity** | PASS — `audit=16` | FAIL — `audit=0` |
| 6 | STAFF sees its company ACTIVITY (company scope) and is not company ADMIN | PASS — `audit=16` | FAIL — `audit=0` |
| 26 | Company B STAFF sees its company activity but **ZERO Company A activity** | PASS — `audit=1 companyA_audit=0 bmr100_events=0` | FAIL — `audit=0 companyA_audit=-1` |

### Regression analysis of the A/B diff

FAIL rows: 23 (baseline) → 20 (with 00071). Row-by-row `Compare-Object` of the FAIL/PASS detail lines:

- The only rows removed by 00071 are the three 4U assertion FAILs above.
- **Every other FAIL row is identical between the two runs** — all pre-existing (the pre-company-model
  `personal_erp_isolation_test` premise, the documented `updated_by` gaps, the ONBOARDING-era assert that
  already failed in the Batch 4S baseline). "DATABASE TESTS FAILED" is driven by those same pre-existing rows.
- The only detail-text delta inside a pre-existing row: `personal_erp_isolation_test` "B sees 0 rows of A's
  data" changed `audit=0 → audit=18`. That test dates from the per-user ERP era and assumes User B is an
  ADMIN of their **own** ERP; under the 4T company model the 00026 onboarding trigger auto-provisions new
  users into the same company, so A and B are **co-members** — B seeing the shared company's audit rows is
  the designed behavior (the same row's `projects=2` business-data visibility existed identically in the
  baseline). True cross-company isolation is separately and positively proven by 4U assertion 26
  (`companyA_audit=0`), which passes.
- The deferred change-trigger perturbed no financial invariant: all concurrency suites (payment edit
  rollback, allocation, refund, BMR link/cancel, settlement, promotion) PASS in both runs. The edit-rollback
  assertion shows `audits 32→32` (baseline) vs `audits 40→40` (with 00071) — more history recorded on the
  happy path, identical atomicity on the failure path.

### Security properties verified

- **Company isolation**: Company B STAFF resolves 0 Company A audit rows (`companyA_audit=0`, `bmr100_events=0`) under the new policy.
- **No spoofing**: `write_audit()` still binds `p_actor_id = auth.uid()`; direct table INSERT/UPDATE/DELETE/TRUNCATE revoked from `authenticated`/`anon`.
- **Immutability**: `trg_audit_logs_immutable` untouched; no UPDATE/DELETE policy exists.
- **Survives delete/cancel/refund/restore**: audit rows are never soft-deleted and the record-activity RPC reads by entity graph, so history remains readable after destructive actions (which continue to audit in-transaction via their RPCs).

## Outcome

Batch 4U complete. Activity history is recorded automatically for every master-data and financial write,
scoped to the company, immutable, and surfaced as readable timelines on the five major record types plus an
ADMIN company Activity feed. No forbidden operation (reset/commit/push/`git add .`/Batch 4V) was performed;
the ownership model, company model, MFA, role lifecycle, and destructive permission rules are untouched.


