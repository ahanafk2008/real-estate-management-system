# Batch 4W Activity Scope Fix — `record_activity()` Record Isolation Repair — REPORT

Date: 2026-09-19 · Scope: **one migration only** (`supabase/migrations/00072_fix_record_activity_scope.sql`)
plus regression tooling under `tests/batch4w-activity-fix/` and `supabase/tests/`.

---

## 1. Original bug

The Batch 4U hotfix (`tests/batch4w-hotfix/REPORT.md` §5) documented a latent correctness bug in
the **body** of `public.record_activity()` (migration `00071`, lines 424–508):

* The `scope` CTE's first branch is `select p_entity_id where case … end`, so — across the
  `union` — the CTE's column is named **`p_entity_id`** (other branches produce `id`,
  `bmr_id`, `customer_id`).
* The final filter then reads:

  ```sql
  where l.entity_id in (select entity_id from scope)
  ```

  Inside that subquery, unqualified `entity_id` matches **no** scope column, so PostgreSQL
  resolves it as a **correlated reference to the outer `l.entity_id`** (the only other
  `entity_id` in scope is `audit_logs.entity_id`). The predicate degenerates into a tautology,
  `l.entity_id IN (l.entity_id)`, which is true for every non-NULL `entity_id`.

**Effect:** every audit row that passes the company `SELECT` policy leaks into **every** record
timeline. The hotfix proved this live: a customer detail page rendered ~20 unrelated rows
(other customers, other BMRs, payments, plots, the unrelated `projects` row) and profile/MFA
`entity_type='profiles'` entries appeared on record timelines. Company isolation (RLS) and audit
integrity were never affected — the leak is **within-company** only — but the product requirement
"each detail page shows only the work performed on that record" was violated.

Reproduction of the leak (buggy `00071` body, replayed fixtures, see
`tests/batch4w-activity-fix/_before_leak_demo.out.txt`):

| Probe (as the record's company member) | Rows returned | Should be |
|---|---|---|
| `record_activity('customers', CompA customer)` | **20** (all seeded Company-A audit rows incl. unrelated `projects`/`payments`/`properties`/other customers) | 3 |
| `record_activity('customers', CompB customer)` | **4** (incl. the `profiles` MFA-style noise row and the unrelated `projects` row) | 2 |
| `record_activity('customers', foreign-company id)` | 0 (RLS was never the problem) | 0 |

## 2. Exact SQL fix

`supabase/migrations/00072_fix_record_activity_scope.sql` re-issues
`create or replace function public.record_activity(...)` with a **two-token** change to the body
(everything else — signature, `language sql`, `STABLE`, `SECURITY INVOKER`,
`set search_path = public`, the related-entity graph, and the revoke/grant pair — is verbatim
from `00071`):

```sql
  -- 00072 FIX: the CTE column is declared EXPLICITLY as entity_id (in 00071 it
  -- silently inherited the name p_entity_id from the first branch, and the
  -- unqualified final filter below degenerated into a correlated tautology).
  scope(entity_id) as (
    ...unchanged graph branches...
  )
  -- 00072 FIX: qualified reference to the CTE column.
  select l.*
    from public.audit_logs l
   where l.entity_id in (select s.entity_id from scope s)   -- was: (select entity_id from scope)
   order by l.created_at desc, l.id desc
   limit least(greatest(coalesce(p_limit, 50), 1), 200)
  offset greatest(coalesce(p_offset, 0), 0)
```

The migration also re-asserts the untouched boundaries (`revoke all … from public, anon;`
`grant execute … to authenticated;`) and ends with **post-conditions** that abort the migration
unless: exactly one overload exists; it is `STABLE` + `SECURITY INVOKER` + `setof audit_logs`;
the qualified reference is present and the buggy pattern is absent; EXECUTE is
authenticated-only; the single `audit_logs` SELECT policy and write-privilege revocations are
intact; and a bogus uuid yields an empty timeline.

**Not changed** (verified by the post-conditions and the regression suites): `audit_logs`
structure, company model, RLS, permissions, activity UI, ownership, financial logic. No other
function, table, policy or trigger was touched.

## 3. Before / after behaviour

| Call (record exists, caller in the record's company) | Before (00071, buggy) | After (00072, fixed) |
|---|---|---|
| `record_activity('customers', CUST_A)` | Every company-visible audit row with non-NULL `entity_id` (customer A's own + **all unrelated rows**: other customers, BMRs, payments, plots, project, profile/MFA rows) | Customer A's own rows + its BMRs' rows + those BMRs' children rows (payments, refunds, charges, plot links, ownership, documents, land registrations, nominees, phones, documents) — nothing else |
| `record_activity('bmr_accounts', BMR_ID)` | Same leak | Only the BMR's own + its child entities' rows |
| `record_activity('payments', PAY_ID)` | Same leak | The payment's rows + its refunds + its BMR's rows |
| `record_activity('properties', PLOT_ID)` / `('land_registrations', LR_ID)` | Same leak | The plot's rows (+ its BMR links) / the LR's rows (+ its per-plot identifiers + its BMR) |
| `record_activity(any, nonexistent uuid)` | 0 rows (correct by accident) | 0 rows (guaranteed by post-condition) |
| `record_activity(any, cross-company uuid)` | 0 rows (RLS) | 0 rows (RLS + scope both fail-closed) |
| Caller without a session / other company | filtered by RLS | unchanged |

## 4. Tests

New files:

* `supabase/tests/acts_fixtures.sql` — shared two-company fixtures (Company A = seeded
  `Main Company` + STAFF member; Company B = `Scope Company B` + ADMIN member), one
  customer + project + BMR (`create_bmr` RPC) per company, one payment on Company A's BMR
  (`record_payment` RPC), and explicit audit rows through the production `write_audit()`
  (the deferred master-data triggers never fire in a rolled-back harness transaction).
  Includes a deliberately **company-visible `profiles` MFA-style noise row** and an
  **unrelated `projects` audit row** — the exact leak classes.
* `supabase/tests/record_activity_scope_test.sql` — 23-check regression suite executed under
  `set role authenticated` + the `auth.uid()` GUC shim (RLS applies to every probe). Marker:
  `RECORD ACTIVITY SCOPE TESTS PASSED`.
* `tests/batch4w-activity-fix/_before_leak_demo.sql` (+ captured output
  `_before_leak_demo.out.txt`) — same fixtures against the buggy `00071` body, printing the leak.
* `tests/batch4w-activity-fix/run-verify.ps1` — replay 00001→00071 + seed → run the before-demo
  → apply `00072` → run the new suite → run `company_isolation_test.sql` and
  `security_rls_test.sql` as regression.

`record_activity_scope_test.sql` covers the required scenarios:

1. **Customer A vs Customer B isolation** — activity created on both; Customer A's timeline
   contains only `{custA, bmrA, payA}` rows (3) and Customer B's only `{custB, bmrB}` (2);
   neither contains the other.
2. **No unrelated profile/MFA/system events** — the company-visible `profiles` noise row is
   absent from every timeline, proven *not* to be an RLS artifact by a direct-read visibility
   control (the Company B member does see all 4 of its company's audit rows directly).
3. **Leak classes excluded** — the unrelated `projects` audit row appears on no timeline.
4. **Existing BMR timeline still loads** — BMR A timeline = `{bmrA, payA}`; payment timeline =
   `{payA, bmrA}`; project timeline = `{projA}` (positive controls).
5. **Nonexistent uuid → empty**; **cross-company uuid → empty** (both directions, all types);
   unknown entity type → empty; pagination (`limit`/`offset`) intact.
6. **Contract preserved** — single overload, `STABLE`, `SECURITY INVOKER`, `setof audit_logs`,
   EXECUTE for `authenticated` only (not `anon`); `audit_logs` still has exactly one SELECT
   policy and no direct-write privilege for `authenticated`.

### Results (`tests/batch4w-activity-fix/verify.log`)

| Stage | Result |
|---|---|
| Replay harness + migrations 00001→00071 + seed | applied cleanly |
| Before-leak demo (buggy `00071` body) | leak captured: CompA customer timeline **20** rows (all Company-A audit rows), CompB **4** rows incl. the MFA noise row; cross-company 0 |
| Apply `00072_fix_record_activity_scope.sql` | `CREATE FUNCTION / REVOKE / GRANT / DO` + notice `activity-scope: record_activity timelines are strictly record-scoped (Batch 4W fix)` |
| `record_activity_scope_test.sql` | **RECORD ACTIVITY SCOPE TESTS PASSED (23/23 checks)** |
| `company_isolation_test.sql` (regression) | **ALL 60 COMPANY ISOLATION TESTS PASSED** |
| `security_rls_test.sql` (regression) | **ALL 19 SECURITY RLS TESTS PASSED** |

Final line: `BATCH 4W ACTIVITY-SCOPE FIX VERIFICATION: PASS`.

## 5. Browser verification

Environment: local Supabase stack (docker), `next dev` on `http://localhost:3000`, real STAFF
session (`staff@rems-dev.test`) signed in via the app. PostgREST picked up the replaced
function (schema cache rebuilt on the DDL); every page below returned HTTP 200 and rendered its
Activity section. Each timeline was cross-checked against the SQL `record_activity` result for
the same record (STAFF session emulated in psql).

| Page | URL | Rendered Activity entries | Only relevant actions? |
|---|---|---|---|
| Customer detail | `/customers/00000000-0000-4000-8000-de0000000210` | 8 entries — all "Customer" entity rows for **Rohima Khatun** (removed / restored / updated). No MFA/profile rows, no other customers, no unrelated entities. | ✅ |
| BMR detail (Activity tab) | `/bmrs/0940c525-96fd-4ce6-ace4-68a6aa2116db?tab=audit` | 3 entries — "BMR 214 created with 50 installments", "plot linked to BMR", "BMR 214 cancelled (DEMO…)" | ✅ |
| Property (plot) detail | `/properties/00000000-0000-4000-8000-de0000000503?tab=audit` | 7 entries — all rows of plot **DEMO-503** itself (status/updates) | ✅ |
| Payment detail | `/financial/payments/013707c0-6f48-40e7-8549-c70ed3e642d4?tab=audit` | 2 entries — "payment of 164000 received for BMR 231" (this payment) + its BMR's "BMR 231 created with 50 installments" | ✅ |
| Land registration detail | `/land-registration/1310e150-a6df-4005-8e39-ac3f53ce767e?tab=audit` | 2 entries — its BMR 217's "BMR 217 created with 50 installments" + "early settlement completed" (the LR itself has no own audit rows yet — correct graph behaviour, not a leak) | ✅ |

Negative control in the browser: `/customers/7ab5c63e-9861-4a56-a1f2-79c146675b19` (a customer
created **before** 00071, i.e. with no audit rows) previously rendered ~20 leaked company rows
via the buggy function; after the fix it renders **"Nothing recorded yet."** — the timeline is
strictly record-scoped and fails closed to empty.

## 6. Live dev database

* `00072` applied to the live local Supabase DB (`docker exec supabase_db_real-estate-management-system psql -f`)
  and registered in `supabase_migrations.schema_migrations` (version `00072`, name
  `fix_record_activity_scope`), matching how `00071` was registered there.
* Live function contract after the fix: identity args
  `p_entity_type text, p_entity_id uuid, p_limit integer, p_offset integer`, `provolatile = s`,
  `prosecdef = f` — unchanged.
* Live STAFF-session probes: customer timeline = its 8 own rows; plot timeline = its 7 own rows;
  payment timeline = payment + its BMR; LR timeline = its BMR's 2 rows; a pre-00071 customer
  timeline = 0; bogus uuid = 0; **zero** `profiles` rows leak into any timeline
  (1108 company-visible audit rows exist in total — all unrelated rows excluded).

## 7. Constraint compliance

* Only `public.record_activity()` was modified (migration `00072`); no `audit_logs` structure,
  company model, RLS, permissions, activity UI, ownership or financial logic changes ✅
* Function contract preserved: `returns setof public.audit_logs`, same signature, `STABLE`,
  `SECURITY INVOKER`, `set search_path = public`, authenticated-only EXECUTE ✅
* No `git reset`, no `git add .`, no commit, no push ✅
* No Batch 4X work started; no previous-batch files modified ✅

## 8. Files touched

| File | Change |
|---|---|
| `supabase/migrations/00072_fix_record_activity_scope.sql` | **new** — the fix + post-conditions |
| `supabase/tests/acts_fixtures.sql` | **new** — shared regression fixtures |
| `supabase/tests/record_activity_scope_test.sql` | **new** — 23-check regression suite |
| `tests/batch4w-activity-fix/run-verify.ps1` | **new** — replay/verify runner |
| `tests/batch4w-activity-fix/_before_leak_demo.sql` | **new** — before-fix evidence script |
| `tests/batch4w-activity-fix/_before_leak_demo.out.txt` | **new** — captured before-fix leak output |
| `tests/batch4w-activity-fix/verify.log`, `verify.err.log` | **new** — full verification run logs |
| `tests/batch4w-activity-fix/REPORT.md` | **new** — this report |
| Application code / previous batches | **none** |
