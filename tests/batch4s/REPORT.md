# Batch 4S — Shared Company Foundation (REPORT)

**Scope delivered:** a real company/organization boundary (`organizations` +
`profiles.company_id`), backfill of all existing business data to the company,
company-scoped RLS read foundation, membership/`company_id` write guards, and a
dedicated 59-assertion isolation regression suite. **No STAFF permission change,
no Activity system, no ownership transfer** (still retired).

---

## 1. Files changed

**New (Batch 4S):**

| File | Purpose |
|---|---|
| `supabase/migrations/00066_company_organizations.sql` | `organizations` table + `profiles.company_id` + membership bootstrap + definer helpers |
| `supabase/migrations/00067_business_table_company_id.sql` | `company_id` on the 5 root business tables + backfill + assertions + company-immutability guard |
| `supabase/migrations/00068_company_rls_read_foundation.sql` | Company-scoped SELECT/ownership predicates + forged-write WITH CHECK walls |
| `supabase/migrations/00069_profiles_company_guard.sql` | `profiles.company_id` joins the ADMIN-gated protected columns (closes the PostgREST membership self-assign bypass) |
| `supabase/tests/company_isolation_test.sql` | Batch 4S regression suite (59 assertions, scenarios A–H) |
| `tests/batch4s/run_focused.ps1` | Fast focused-suite runner (throwaway container) |
| `tests/batch4s/verify_postgrest.ps1` | Live PostgREST security verification script |
| `tests/batch4s/check_parens.js` | SQL dollar-quote lexer used while editing the suite |

**Modified (Batch 4S):**

| File | Change |
|---|---|
| `supabase/tests/run_tests.ps1` | Runs the company-isolation suite in the gate run |
| `supabase/tests/security_rls_test.sql` | Re-specified per Batch 4R §A: shared-company semantics for the seeded dev identities |
| `supabase/seed/seed.sql` | Company bootstrap block (mirrors 00066) so fresh DBs get the same membership |

*Pre-existing modified files from earlier batches (test suites, app code,
untracked migrations 00049–00058/00065) were left untouched.*

## 2. Migrations

| # | Name | Content |
|---|---|---|
| 00066 | `company_organizations` | `public.organizations(id uuid pk, name, created_at)`, RLS (auth reads own company only, **no DML for authenticated**), `profiles.company_id uuid → organizations(id) on delete restrict` + index, helpers `current_company_id()` / `is_company_member(uuid)` / `is_company_admin()` (SECURITY DEFINER, revoked from PUBLIC/anon, granted to authenticated), bootstrap assigns every existing profile to one company |
| 00067 | `business_table_company_id` | `company_id uuid FK` on `projects, properties, customers, bmr_accounts, land_registrations` + per-table company index; transactional backfill row→owner→profile→company with hard assertions (`company`/`unowned`/`drift` completeness checks, abort on any NULL); `trg_<table>_company_immutable` guard (company→different-company and company→NULL refused; trusted infrastructure and NULL→company adoption allowed) |
| 00068 | `company_rls_read_foundation` | Root tables: SELECT = `owner_id = auth.uid() OR company_id = current_company_id()`; INSERT/UPDATE gain `WITH CHECK` (own-row + company-confinement walls); derived tables (nominees, bmr_properties, installments, development_charges, payments, payment_allocations, refunds, refund_allocations, ownership_history) scoped through the parent's company; `owns_*()` helpers widened to owner-or-company |
| 00069 | `profiles_company_guard` | `profiles.company_id` added to the `profiles_role_is_active_guard` protected-column set (00043/00063 logic preserved verbatim, message unchanged); only an active ADMIN (or trusted infrastructure) can change membership |

All migrations were applied to the **live dev database** (previously at 00065)
via psql inside transactions, and **recorded in
`supabase_migrations.schema_migrations`** (versions 00066–00069) so the CLI
ledger matches reality.

## 3. Company model

```
auth.users
   │ (00026 trigger)
profiles ──company_id──▶ organizations
   │ role (ADMIN/STAFF unchanged)
   └─ owns / is a member of ──▶ shared business data (per company)
```

* One membership per profile (`profiles.company_id`), matching the existing
  single-role `profiles.role` model. No multi-role/enterprise abstraction.
* `organizations` is a registry only: authenticated users can SELECT their own
  company row; **all DML is revoked** from authenticated/anon — provisioning is
  a privileged operator/service-role step (same trust level as the 4P/4Q ADMIN
  bootstrap).
* Verified live state: **1 organization** (`Main Company`,
  `78554339-0871-4bfc-8dc5-e93f74713d0f`), **9/9 profiles are members, 0
  company-less**.

## 4. Backfill (STEP 4)

`existing row → owner_id → owner's profile → profile.company_id`, evaluated per
row inside 00067, with three hard assertions before commit:

* every business row has a non-NULL company;
* every company reference resolves to a real `organizations` row (FK + assert);
* no row's company differs from its owner's profile company.

**Live dev data after migration (no records lost, zero drift):**

| Table | Rows | With company | Owner→company mismatches |
|---|---|---|---|
| projects | 11 | 11 | 0 |
| properties | 70 | 70 | 0 |
| customers | 42 | 42 | 0 |
| bmr_accounts | 35 | 35 | 0 |
| land_registrations | 3 | 3 | 0 |

No hard-coded company UUID, no role-derived assignment, no fake STAFF
ownership. Batch 4R's documented pre-state (data owned by the existing ADMINs;
STAFF owned no business rows) matched the database exactly.

## 5. RLS (company isolation model)

* **Root tables (SELECT):** `owner_id = auth.uid() OR company_id = current_company_id()`
  — same-company members share visibility; the owner fallback preserves
  personal rows for company-less actors (transitional state, see below).
* **Derived tables (SELECT):** scoped through the parent's company via the
  existing parent-join shape — no redundant `company_id` columns on children
  (no drift-prone state).
* **INSERT/UPDATE walls:** `WITH CHECK (owner_id = auth.uid() AND (company_id IS
  NULL OR company_id = current_company_id()))` — forged `company_id` and forged
  `owner_id` are rejected by the database, not the UI.
* **Company immutability:** a business record cannot be re-pointed at another
  company by any authenticated actor (trigger guard, 00067) and a profile
  cannot be moved to another company (00069).
* **Fail-closed:** `current_company_id()` returns NULL without an active
  profile/company; `company_id = NULL` matches nothing. A fresh signup (no
  company) sees **zero** business rows — no auto-invented membership (STEP 5).
* `audit_logs`/`deleted_records` remain owner-scoped (Activity batch later);
  `owns_deleted_record` untouched; trash-restore resolves through the source
  row's company.

## 6. owner_id (STEP 9)

**Kept everywhere.** It remains on all root tables as the historical record and
as the transitional personal-scope fallback for company-less actors. No FK,
query, report, RPC, service or repository consumed it in a way that broke. The
future plan (documented, not executed): after Batch 4T wires company
membership at signup and the STAFF permission gates are company-based,
`owner_id` can be demoted to an audit/attribution column and eventually
dropped in a dedicated audit — **not** in this batch.

## 7. RPC compatibility (STEP 8 — intentionally NOT changed)

* **No `require_admin()` call was converted.** All financial/lifecycle RPCs
  (`record_payment`, `early_settlement`, `refund_payment`, settlement
  functions, promotion, etc.) keep the exact ADMIN wall; verified by tests 8

## 8. Tests

**Focused Batch 4S suite** (`supabase/tests/company_isolation_test.sql`,
throwaway postgres:15 container, migrations + seed + suite):

> `ALL 59 COMPANY ISOLATION TESTS PASSED` — **59/59** (scenarios A–H:
> helpers, shared visibility, cross-company denial, forged identity, RPC
> boundary, land-registration boundary, company immutability, STAFF walls,
> escalation attempts, company-less fail-closed, registry DML denial, and
> superuser backfill/integrity assertions).

**Full gate suite** (`supabase/tests/run_tests.ps1`, fresh container, all
migrations + seed + every existing suite + the new one):

> **23 PASS / 3 FAIL** — the 3 failures (`profile_self_escalation`,
> `personal_erp_bmr_numbering`, `personal_erp_isolation`) are **byte-identical
> to the pre-change baseline** (`tests/batch4s-baseline-suite.log`, captured
> before any Batch 4S migration existed — that baseline contains no
> `organizations`/bootstrap notices). They are the legacy per-user suites that
> Batch 4R classified for replacement by the company suites; no regression was
> introduced.

**Live PostgREST verification** (`tests/batch4s/verify_postgrest.ps1` against
the running dev stack): all checks below returned the expected result.

## 9. Security verification (live)

| Check | Expected | Result |
|---|---|---|
| ADMIN SELECT counts (customers/projects/bmrs/orgs/deeds) | 42 / 11 / 35 / 1 / 3 | ✅ `0-41/42`, `0-10/11`, `0-34/35`, `0-0/1`, `0-2/3` |
| STAFF SELECT counts (same company) | identical to ADMIN | ✅ 42 / 35 / 1 |
| STAFF audit_logs | 0 (owner-scoped) | ✅ `*/0` |
| ADMIN forged `company_id` INSERT | 403 RLS violation | ✅ `42501 new row violates row-level security policy` |
| ADMIN forged `owner_id` INSERT | 403 RLS violation | ✅ `42501` |
| ADMIN `organizations` INSERT | permission denied | ✅ `42501 permission denied for table organizations` |
| STAFF create own-company customer | 201 allowed (scope unchanged) | ✅ HTTP 201 (row cleaned up after) |
| STAFF PATCH own `profiles.company_id` | rejected (00069) | ✅ `profiles: only an active ADMIN may change role or is_active` |
| STAFF PATCH own `profiles.role` | rejected | ✅ same guard message |

SQL-suite equivalents additionally cover: Company B STAFF sees **zero** rows of
every Company A table; cross-company UPDATE = 0 rows; cross-company land
registration refused; RPC refuses a foreign company's BMR but works on
own-company data; company-less user sees nothing and cannot self-join.

## 10. Browser verification (live dev app, `localhost:3000`)

**As STAFF (Dev Staff):** dashboard, `/customers` (Asif Rahman + all company
customers), `/bmrs`, BMR 245 detail (financial/installments/payments tabs,
50-installment schedule), `/financial/payments` (67 payments) — all render
**with the shared company data**, which pre-4S STAFF could not see at all.

**As ADMIN (admin@rems-dev.test, MFA challenge passed):** dashboard,
`/land-registration` (all 3 existing DEMO deeds + "New Registration"),
`/audit-logs` (997 rows, owner-scoped), `/properties` (all plots) — all render
with 0 page errors (only pre-existing Next.js HMR websocket noise in console).
`/land-registration` still correctly redirects STAFF to the dashboard
(pre-existing `requireAdmin()` gate — unchanged until 4T).

## 11. Known follow-up (Batch 4T)

1. **STAFF permission change** — company-wide mutation/normal-operations gates;
   convert `require_admin()` walls where appropriate; ADMIN-only destructive
   operations (delete/cancel/refund/reverse/void) enforced via
   `is_company_admin()`.
2. **Signup company attachment** — the signup lifecycle still cannot decide a
   user's company (00026/00062 auto-create a company-less STAFF profile,
   fail-closed today); wire invite/link-based company join.
3. **`company_id NOT NULL` on business tables** once company-less actors no
   longer exist (00067 documents why it is nullable in 4S).
4. **owner_id retirement plan** (attribution → drop) after 4T.
5. Activity/company audit-feed batch (untouched here, as instructed).
6. Company provisioning for new deployments remains a privileged SQL step
   (documented in 00066).

  and 25 (STAFF still refused with `does not have ADMIN role`).
* `create_bmr` keeps its ownership predicates; the `owns_*()` helpers now
  accept owner-or-company, so an ADMIN can manage a STAFF-created company BMR
  through RPCs **today** without weakening anything destructive (the destructive
  wall — no delete/cancel/refund for STAFF — is 4T's scope).
* `transfer_ownership` was not restored anywhere; `ownership_history` only
  gained a company-scoped SELECT predicate (Land Registration is the approved
  workflow and remains `requireAdmin()`-gated as before).

