# Batch 4W Hotfix — `record_activity` RPC Signature Alignment — REPORT

Date: 2026-09-19 · Mode: read-only investigation + verification · **No application or
database code was changed** (the investigation proved no code change is required;
rationale below).

---

## 1. Reported runtime error

```
Could not find the function public.record_activity(p_entity_id, p_entity_type, p_limit, p_offset)
in the schema cache        (PostgREST PGRST202)
```

## 2. Root cause

**The application ↔ database contract is already aligned. The PGRST202 error was a
transient PostgREST schema-cache state, not a persistent signature mismatch.**

PostgREST resolves `POST /rest/v1/rpc/record_activity` against an in-memory schema
cache. That cache is rebuilt when DDL notifications arrive (e.g. when migration
`00071_activity_history.sql` — which `create or replace function public.record_activity`
— is applied/replayed while `next dev` is running, as `tests/batch4u/replay_migrations.ps1`
does). A request issued inside the rebuild window, or before `00071` had been applied
to the dev database, gets exactly the observed PGRST202 listing the request's parameter
names. Once the cache reloads, every call resolves correctly.

Evidence that this is transient and not a live mismatch:

1. **Live DB function (probed via `docker exec supabase_db_real-estate-management-system psql`):**
   - `pg_get_function_identity_arguments` →
     `p_entity_type text, p_entity_id uuid, p_limit integer, p_offset integer`
   - return type `audit_logs` (`SETOF audit_logs`), `SECURITY INVOKER` (`prosecdef = f`),
     `STABLE`; exactly **one** overload exists (`oid 205157`).
   - `supabase_migrations.schema_migrations` shows all **71** migrations applied,
     including `00071`.
2. **Live REST probe with the app's exact payload** (service role, same JSON key set the
   repository sends):
   ```
   POST {NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/record_activity
   {"p_entity_id":"...","p_entity_type":"customers","p_limit":3,"p_offset":0}  → HTTP 200, array body
   ```
3. **Negative probe** (proves the error message format): adding a bogus key yields
   PGRST202 listing `p_bogus, p_entity_id, p_entity_type, p_limit, p_offset` — i.e. the
   message lists the **request's** keys, sorted alphabetically. The reported error
   therefore came from a request whose keys already matched today's contract
   (`p_entity_id, p_entity_type, p_limit, p_offset`), fired while no matching function
   was in the cache.
4. **No `record_activity` failures remain** in the current PostgREST container logs.

### Contract comparison (DB vs application)

| | Live DB function (00071, verified live) | `lib/repositories/activity.repository.ts` `getRecordActivity()` | `lib/supabase/types.ts` generated `Functions.record_activity` |
|---|---|---|---|
| Name | `public.record_activity` | `supabase.rpc("record_activity", …)` | `record_activity` |
| Arg 1 | `p_entity_type text` | `p_entity_type: entityType` | `p_entity_type: string` |
| Arg 2 | `p_entity_id uuid` | `p_entity_id: entityId` | `p_entity_id: string` |
| Arg 3 | `p_limit integer` (default 50) | `p_limit: limit` | `p_limit?: number` |
| Arg 4 | `p_offset integer` (default 0) | `p_offset: 0` | `p_offset?: number` |
| Returns | `SETOF audit_logs` | `ActivityRow[]` (`AuditLogRow`) | row shape of `audit_logs` |

- **Names: identical. Order: irrelevant for named-argument JSON RPC. Defaults: both
  sides compatible (app always sends explicit values).**
- The named-parameter JSON body supabase-js emits is order-independent; PostgREST
  matches by name.
- `getRecordActivity` is the **single** call site; all five Batch 4W pages consume it via
  `loadRecordActivity` in `lib/activity-loader.ts` (`grep record_activity` finds no other
  application RPC usage).

### Why no fix was applied

- Preferred fix ("change the application RPC call to match the DB function") is a no-op —
  they already match.
- "Only create a migration if the existing database function contract is proven wrong" —
  the signature is proven **right** (live probes above). Creating a duplicate
  `record_activity` or a cosmetic migration would violate the do-not constraints and add
  risk.

Optional hardening (not applied, out of hotfix scope): retry-once-on-PGRST202 in
`getRecordActivity`, or ensure migration replay is not run while detail pages are being
exercised.

## 3. Files changed

| File | Change |
|---|---|
| `tests/batch4w-hotfix/REPORT.md` | **new** — this report |
| `tests/batch4w-hotfix/_live_record_activity.sql.txt` | **not committed** — evidence artifact retained locally only (left untracked): verbatim `prosrc` of the live `public.record_activity` (matches migration `00071` byte-for-byte). Deliberately **excluded from the committed Batch 4W artifact set** |
| Application code | **none** |
| Migrations | **none** |

`git status` shows only pre-existing Batch 4U/4W working-tree changes; nothing was
staged, committed, pushed or reset during the hotfix run. (Final 4W artifact set: this `REPORT.md` is the only file committed from this directory — the `_live_record_activity.sql.txt` evidence dump was retained locally and is excluded from the committed 4W artifact set.)



## 4. Verification results

Environment: local Supabase stack (docker), `next dev` on `http://localhost:3000`,
STAFF session `staff@rems-dev.test` signed in via the real login page.

### 4.1 Browser smoke test — Activity section on all five Batch 4W pages

| Page | URL visited | Activity section | Notes |
|---|---|---|---|
| Customer detail | `/customers/7ab5c63e-9861-4a56-a1f2-79c146675b19` | ✅ loads, entries render (day-grouped timeline) | |
| BMR detail (Activity tab) | `/bmrs/32f39862-d2ac-4a9d-b4ae-759d0fd1616e?tab=audit` | ✅ loads, entries render | server-side `getRecordActivity("bmr_accounts", …)` runs on every load |
| Property (plot) detail | `/properties/6b62b7a1-9da5-41c5-b3ae-ca02d29ade57?tab=audit` | ✅ loads, entries render | |
| Payment detail | `/financial/payments/e0b02310-1ddb-494a-bafc-83fd0bf62f2e?tab=audit` | ✅ loads, entries render | |
| Land registration detail | `/land-registration/1310e150-a6df-4005-8e39-ac3f53ce767e?tab=audit` | ✅ loads, entries render | |

All five pages returned HTTP 200, rendered their Activity header
("Every recorded action on …") and timeline entries; no RPC error state was rendered
during the run.

### 4.2 RPC-level verification

- Direct REST `POST /rest/v1/rpc/record_activity` with the app's exact 4-key body → 200.
- `select * from public.record_activity('customers','<customer uuid>',5,0)` → 5 rows.
- Bogus entity id → 0 rows (fail-closed scope behaviour as documented in 00071).
- `anon` (unauthenticated) call → `42501 permission denied for function record_activity`
  — expected: `00071` grants `EXECUTE` to `authenticated` only and revokes from
  `public, anon`. The application only calls it with an authenticated session.

### 4.3 TypeScript check

`npx tsc --noEmit` (whole project, since no files were touched):

- **0 errors** in the activity path or the five Batch 4W pages
  (`lib/repositories/activity.repository.ts`, `lib/activity-loader.ts`,
  `components/activity/*`, `customers/[id]`, `bmrs/[id]`, `financial/payments/[id]`,
  `properties/[id]`, `land-registration/[id]`).
- 22 pre-existing errors elsewhere (stale generated types vs. newer DB objects in
  `devCharge`/`installment`/`notification` repositories, `components/bmr/tabs.tsx`) —
  pre-date this hotfix and are untouched by it.

## 5. Out-of-scope finding (documented only — NOT changed)

While verifying row shapes, a latent correctness quirk was discovered in the **body** of
`public.record_activity` (identical in migration `00071` and the live DB; it does **not**
affect the signature or the RPC resolution):

- The `scope` CTE's first branch is `select p_entity_id where case … end`, so the CTE's
  column is named `p_entity_id`.
- The final filter reads `where l.entity_id in (select entity_id from scope)`. Inside the
  subquery, unqualified `entity_id` does **not** match `scope`'s column; it resolves as a
  **correlated reference to the outer `l.entity_id`**. The predicate therefore degenerates
  to "scope is non-empty" — any *existing* record returns the most recent company-visible
  audit rows (e.g. `profiles` MFA entries appear on a customer timeline), while a
  non-existent id still returns 0 rows (bogus-id probe confirmed).
- Impact is within-company only (the `audit_logs_select_company` RLS policy still applies),
  consistent with the Batch 4V decision that STAFF may see company activity; but record
  timelines are not yet record-scoped.
- Suggested one-line repair for a future batch (deliberately **not** applied here, per the
  hotfix constraints): `select p_entity_id as entity_id where case … end` in the `scope`
  CTE (or reference `(select p_entity_id from scope)` in the final filter), re-verified
  against all five pages.

## 6. Constraint compliance

- No `git reset`, no `git add .`, no commit, no push ✅
- No duplicate `record_activity`, no activity-architecture/audit_logs/RLS/permission/
  ownership changes ✅
- No Batch 4X work started ✅
