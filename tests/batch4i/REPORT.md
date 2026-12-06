# BATCH 4I — TEST/DEMO-DATA INFRASTRUCTURE AUDIT (READ-ONLY)

**Project:** `E:\real-estate-management-system`
**Mode:** AUDIT ONLY — zero database mutations, zero Git mutations, zero production-file modifications, no MFA/RLS/authorization changes.
**Date:** 2026-09-17
**All DB inspection:** read-only `SELECT`/catalog queries via `docker exec … psql` (RLS simulation wrapped in explicit `BEGIN … ROLLBACK`).
**Headline finding:** `NO EXISTING STAFF POPULATED-QA DATA PATH FOUND` → **Recommended next batch: PATH C**.

---

## 1. Executive Summary

- The project is a **personal-ERP, per-user-ownership system** (migrations 00020/00022/00023): every business row is owned by exactly one profile via `owner_id = auth.uid()`. There is **no organization/tenant layer** and **no role-based shared visibility** — ADMIN and STAFF both see only their own data; ADMIN-only gating is enforced at the application layer (`requireAdmin()`), not in RLS.
- **Substantial demo/business data exists** in the dev database, but **100% of it is owned by ADMIN profiles**: `admin@rems-dev.test` (dev-admin, 15 BMRs incl. the full DEMO universe) and `ahanaf376@gmail.com` (20 BMRs). The **STAFF account owns zero rows** — verified by exercising the **actual RLS engine** under the staff identity (0 rows in every business table).
- This is **expected, correct behavior**: all seed/fixture scripts bind `request.jwt.claim.sub` to the ADMIN uid; all business mutations are `requireAdmin()`; STAFF can therefore never legitimately acquire business data through any existing mechanism.
- **ADMIN browser QA is NOT VERIFIABLE this batch**: `admin@rems-dev.test` is MFA-enrolled (1 verified TOTP factor) and the TOTP secret is unavailable (`scripts/_mfa_secret.txt` → `Test-Path` = `False`, re-verified today). No bypass was performed, matching the independently recorded conditions of Batches 3D (`tests/batch3d/STOP-REPORT.md`) and 4C (`tests/batch4c/REPORT.md`).
- **STAFF browser QA is logistically possible** (staff login needs no MFA; prior batches 4F/4H and `scripts/e2e-mfa-auth-matrix.py` document successful staff dashboard sessions) but **populated** STAFF QA has no supported data path.
- **Recommendation: PATH C.** A dedicated development fixture/test-data mechanism should be **designed in the next batch** (not implemented in 4I). Concretely: a dev-only, `app.environment`-gated seed variant that binds `request.jwt.claim.sub` to a **dedicated STAFF-owned dev account's uid** and drives the canonical financial RPCs exactly as `demo_seed.sql` does — no RLS/authorization/schema change required. Design proposal only; explicitly **not implemented here**.

---

## 2. Repository Test Infrastructure

Inventory (searched, not assumed):

| Location | Contents | Purpose |
|---|---|---|
| `supabase/migrations/` | `00001_extensions.sql` → `00064_mfa_recovery_codes_hardening.sql` (64 files) | Schema, RLS, financial RPCs, guards, MFA |
| `supabase/seed/` | `seed.sql`, `demo_seed.sql` (51 KB), `demo_seed_expansion.sql` (52 KB), `demo_cleanup.sql`, `demo_verify.sql`, `demo_documents.ps1`, `demo_deeds/` (3 DEMO deed PDFs) | Development/demo datasets (see §3) |
| `supabase/tests/` | 35 SQL test files + `00_harness.sql` + `run_tests.ps1` | DB-level tests (transaction-rollback pattern): `bmr_test.sql`, `payment_test.sql`, `settlement_test.sql`, `refund_test.sql`, `security_rls_test.sql`, `personal_erp_isolation_test.sql`, `personal_erp_bmr_numbering_test.sql`, concurrency suites, direct-write-guard suites, `profiles_privacy_test.sql`, `mfa_enrolled_at_guard_test.sql`, etc. |
| `tests/` | ~40 Python CDP-Chromium browser verification scripts (e.g. `installments-verify.py`, `refund-settlement-verify.py`, `documents-reliability-verify.py`, `land-reg-detail-verify.py`); `tests/settlements-search.spec.ts` (Playwright spec); batch report dirs `batch2c…batch4h`; `fixtures_dump.py`; `browser-test.py` | Manual/E2E browser QA artifacts |
| `scripts/` | `e2e-auth-ux.py`, `e2e-mfa-auth-matrix.py`, `e2e-mfa-enrolled-at-guard.py`, `e2e-account-profile.py`, `e2e-privacy-security.py`, `e2e-password-change.py`, `e2e-signup-confirmation.py`, `e2e-settlements.py`, `e2e-settlement-create-verify.py`, `browser-test.py`, `cleanup-test-customers.mjs`, `verify-phone-table.mjs`, `diag-rls.py`, `generate_demo_deed_pdfs.js`, `verify_demo_deed_pdfs.js`, `supabase-dev.ps1` | E2E harnesses, utilities, dev-stack control |
| `tests/README.md` | States test runner "not installed yet"; `npm run lint` + `npx tsc --noEmit` are the quality gates | Foundation note |

Data-creating scripts that already exist (documented, **not executed in this batch**): `tests/refund-settlement-seed.py`, `tests/dev-charges-payment-seed.py`, `scripts/verify-phone-table.mjs` (service-role), `scripts/e2e-account-profile.py` / `e2e-mfa-enrolled-at-guard.py` (create throwaway auth accounts via service role). **None of them create STAFF-owned business data** (see §20).

E2E browser convention used by the repo: Python scripts drive a real Chromium via the DevTools Protocol (`--remote-debugging-port`), logging in through the app's own form with the repo-documented dev accounts (`supabase/seed/seed.sql:34/37`). `scripts/e2e-mfa-auth-matrix.py:363` documents "demo STAFF email login reaches dashboard (no MFA)" and `:371` documents ADMIN routing to `/auth/mfa-enroll`.

## 3. Seed Infrastructure

All seed scripts are development-only and gated identically (contract from migration `00027_seed_guard.sql`, enforced as a DO-block guard in each script):

```
if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
  raise exception 'seed blocked: …';
```

**`supabase/seed/seed.sql`** (base "Fake Alpha" dev seed)
- Inserts 2 fake `auth.users`: `admin@rems-dev.test` (uid `00000000-0000-0000-0000-000000000001`) and `staff@rems-dev.test` (uid `00000000-0000-0000-0000-000000000002`), then profiles (`ADMIN`/`STAFF`, `is_active = true`) with `ON CONFLICT DO UPDATE`.
- **Binds the session to the ADMIN uid** (`select set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true)`) so the financial RPCs' `auth.uid()` actor check passes.
- Creates 1 project ("Fake Alpha Residential"), 3 properties, 2 customers, 2 BMRs **through the canonical RPCs** (`create_bmr`, `link_plot_to_bmr`, `record_payment`), plus development charges. Idempotent: skips if `bmr_accounts` already populated.

**`supabase/seed/demo_seed.sql`** (DEMO universe tranche 1)
- Creates 5 DEMO projects (`DEMO Green Valley Phase 1/2`, `DEMO Riverside Extension`, `DEMO Lakeside Homes`, `DEMO Metro Heights`), 26 properties, 10 customers (`NID 'DEMO-…'`), 9 BMRs (A–I), dev/reg charges, payments, bounces, refunds, settlements, land registrations (`DEMO-DEED-2025-0001..0003`) — **everything through the canonical SECURITY DEFINER RPCs** (`create_bmr`, `link_plot_to_bmr`, `record_payment`, `bounce_cheque`, `cancel_payment`, `refund_payment`, `transfer_ownership`, `early_settlement`, `create_registration_charge`, `void_registration_charge`, `cancel_bmr`, `remove_*`). Caches (`paid_amount`, `booking_money_received`) are never hand-written.
- Declares `v_admin2 := '00000000-0000-0000-0000-000000000002'` — the staff uid — but the comment says "staff: approver-side references only". **The variable is declared and never used in any ownership position** (verified: only occurrence is the declaration at line 44). All data is owned by the ADMIN uid binding.
- Repeatable: skips if `projects.name like 'DEMO %'` exists.

**`supabase/seed/demo_seed_expansion.sql`** (tranche 2) — 21 more properties, 16 more DEMO customers, 15 more BMRs (J–X) incl. 5 completed/settled BMRs with land registrations, refund-then-cancel BMR; same RPC-only discipline; same ADMIN uid binding; guarded on marker property `DEMO-109`.

**`supabase/seed/demo_cleanup.sql`** — removes **only** DEMO data (cascade from the `DEMO %` project / `DEMO-%` NID markers), trigger bypass via `session_replication_role = replica`, never touches "Fake Alpha".

**`supabase/seed/demo_verify.sql`** — **read-only** financial-consistency audit (cache vs. ACTIVE-allocation ledger, payment/allocation balance, refund invariants, ledger sanity, installment rules). Expected output: 0 violation rows.

**`supabase/seed/demo_documents.ps1`** — uploads synthetic files to the local Supabase storage buckets (`customer-documents`, `bmr-documents`, `land-registration-documents`) matching the DEMO metadata rows; keys read live from the DB; uses the git-ignored `.env.local` service key (never printed).

**`supabase/seed/demo_deeds/`** — `DEMO-DEED-2025-0001..0003.pdf`, generated by `scripts/generate_demo_deed_pdfs.js` (verified by `scripts/verify_demo_deed_pdfs.js`).

**Critical structural fact:** every seed script binds `request.jwt.claim.sub` to the **ADMIN** uid. There is **no seed/fixture variant bound to the STAFF uid** anywhere in the repository.

## 4. Test Accounts

Evidence: `supabase/seed/seed.sql:34-56` + live DB (`public.profiles` ⋈ `auth.users`, `auth.mfa_factors` — read-only queries).

| Account | Profile id (public, non-secret) | Role | is_active | MFA factors | Notes |
|---|---|---|---|---|---|
| `admin@rems-dev.test` | `00000000-0000-0000-0000-000000000001` | ADMIN | true | 1 verified TOTP; `mfa_enrolled_at = 2026-09-11 16:28:40Z` | Dev-admin; owner of the base seed + full DEMO universe; TOTP secret unavailable |
| `staff@rems-dev.test` | `00000000-0000-0000-0000-000000000002` | STAFF | true | 0 (`mfa_enrolled_at` NULL) | Dev-staff; owns **no** business data |
| `ahanaf376@gmail.com` | `8bca58dc-0b65-43f8-bde8-b6583678d3db` | ADMIN | true | enrolled | Real/used account; owns 20 BMRs etc.; password not documented → not usable for QA |
| `mfa-matrix-admin-1789059311@rems.test` | `ab3c71e0-…` | ADMIN | true | enrolled | Throwaway account from `scripts/e2e-mfa-auth-matrix.py` |
| `mfa-matrix-admin-1788991506@rems.test` | `ccde9f00-…` | ADMIN | true | enrolled | Throwaway account from `scripts/e2e-mfa-auth-matrix.py` |

- **Ownership model:** data ownership is strictly per-profile (`owner_id`). STAFF visibility does **not** depend on any staff↔admin relationship, workspace, or tenant — none exist. A STAFF session sees only rows whose owner chain resolves to `auth.uid()`.
- **Can ADMIN legitimately see the existing demo data?** Yes — ADMIN's *own* data, via RLS (`owner_id = auth.uid()`), exactly like any other user. It sees its own 15 BMRs (incl. all 10 DEMO BMRs) but **not** the 20 BMRs owned by `ahanaf376@gmail.com`.
- **Does STAFF have a legitimate supported mechanism to own/read test data?** No. Ownership is assigned by the creator's uid inside the SECURITY DEFINER RPCs/insert policies (`owner_id = auth.uid()`), every business mutation is `requireAdmin()`-gated, and no seed binds the staff uid. See §20.
- Passwords/TOTP secrets: not printed, not recovered, not changed. The dev credentials are repo-documented (`supabase/seed/seed.sql`) — referenced here only as the project's existing convention; no credential was invented.

## 5. Actual Data Model

Traced from `lib/repositories/*.ts`, `lib/services/*.ts`, migrations, and confirmed against the live DB catalog (29 public tables, 6 views, 80 public functions).

| Domain | Table(s)/View(s) | Repository | Service | RPC(s) | Ownership / RLS | Readable by |
|---|---|---|---|---|---|---|
| Customers | `customers`, `customer_phone_numbers`, `nominees` | `customer.repository.ts` | `customer.service.ts` | (direct inserts via RLS; removal via `remove_customer`) | root: `owner_id = auth.uid()` (00020/00022); children via parent subquery | owner only (ADMIN or STAFF alike) |
| Projects/Properties | `projects`, `properties` | `project.repository.ts`, `property.repository.ts` | `project.service.ts`, `property.service.ts` | `remove_project`, `remove_property` | root | owner only |
| BMRs | `bmr_accounts` (+ `v_bmr_ledger`) | `bmr.repository.ts`, `ledger.repository.ts` | `bmr.service.ts` | `create_bmr`, `cancel_bmr`, `edit_installment_schedule`, `correct_bmr_financials`, `transfer_ownership` | root; per-user BMR numbering (00029) | owner only |
| BMR properties/plots | `bmr_properties` | `bmr.repository.ts` | `bmr.service.ts` | `link_plot_to_bmr`, `edit_bmr_property_booking_money` | derived: parent `bmr_accounts.owner_id` (00022) | owner only |
| Installments | `installments`, `v_installments_with_payment_state` (00049/00050) | `installment.repository.ts` | `installment.service.ts` | `generate_installments` (inside `create_bmr`), `edit_installment_schedule` | derived | owner only |
| Payments | `payments`, `payment_allocations` | `payment.repository.ts` | `payment.service.ts` | `record_payment`, `edit_payment`, `cancel_payment`, `bounce_cheque`, `apply_allocation_plan` | derived | owner only |
| Development charges | `development_charges`, `v_development_charges_with_payment_state` (00051) | `devCharge.repository.ts` | `devCharge.service.ts` | `create_development_charge`, `edit_development_charge` | derived | owner only |
| Registration charges | `registration_charges` | `registrationCharge.repository.ts` | `registrationCharge.service.ts` | `create_registration_charge`, `edit_registration_charge`, `void_registration_charge` | derived | owner only |
| Refunds | `refunds`, `refund_allocations`, `v_payment_refunds`, `v_bmr_refunds` | `refund.repository.ts` | `refund.service.ts` | `refund_payment`, `cancel_refund` | derived | owner only |
| Settlements | **No settlement table.** Derived: `bmr_accounts.status='COMPLETED'` + the settlement payment uniquely matched to its audit row; `settlement_cancellation_marker` (00054) | `settlement.repository.ts` (documents the derivation at lines 29–47) | `settlement.service.ts` | `early_settlement`, `cancel_settlement` | derived | owner only |
| Land registration | `land_registrations`, `land_registration_plots` | `landRegistration.repository.ts` | `landRegistration.service.ts` | `create_land_registration` (+ `assert_land_registration_eligible`) | root `land_registrations`; plots via parent | owner only |
| Documents | `customer_documents`, `bmr_documents` + storage buckets `customer-documents`, `bmr-documents`, `land-registration-documents` (00014/00025) | `document.repository.ts` | `document.service.ts` | `remove_customer_document`, `remove_bmr_document`, `set_document_version` | owner-scoped keys (`{owner}/…`) + owner-scoped storage policies | owner only |
| Ledger | `v_bmr_ledger` (00015) | `ledger.repository.ts` | — | — | view over owned BMRs | owner only |
| Audit/trash | `audit_logs`, `deleted_records` | `audit.repository.ts`, `trash.repository.ts` | `trash.service.ts`, `removal.service.ts` | `owns_deleted_record`, `owns_source_row` | `owner_id` scoped, append-only | owner only |
| Notifications | `notifications`, `notification_preferences` | `notification.repository.ts` | `notification.service.ts` | — | per-user (00018/00030/00060) | owner only |

Key architectural enforcement points:
- `lib/server/auth.ts`: `requireStaff()` (session + active + MFA satisfied) gates every page read; `requireAdmin()` additionally requires `role === 'ADMIN'` **and** `mfa_enrolled_at` (MFA mandatory for ADMIN).
- RLS (`00022`, superseding `00013`): every business-table policy is `owner_id = auth.uid()` (root) or an `exists (… owner_id = auth.uid())` subquery (derived). Role checks were deliberately **removed** from RLS — "every user is the admin of their own ERP."
- Financial RPCs re-verify ownership via `owns_bmr/owns_customer/owns_project/owns_property/owns_land_registration` helpers (00023); direct-write guards (00044/00046/00048/00059) block `authenticated` from INSERT/UPDATE/DELETE on financial children — writes must go through the RPCs.
- `owner_id` is immutable (00021); unique constraints are per-owner (00028).

## 6. Customer Data

Live DB (read-only counts; **not** used as proof of STAFF access):

| Owner | Count |
|---|---|
| dev-admin `000…0001` | **12** |
| `ahanaf376@gmail.com` | **30** |
| STAFF `000…0002` | **0** |

Total customers = 42. DEMO customers (NID `DEMO-%`) = 10, all owned by dev-admin. Verified STAFF RLS visibility: **0**.

## 7. BMR Data

| Owner | Count | of which COMPLETED |
|---|---|---|
| dev-admin `000…0001` | **15** | 4 |
| `ahanaf376@gmail.com` | **20** | 7 |
| STAFF `000…0002` | **0** | 0 |

Total 35 BMRs: 20 ACTIVE / 11 COMPLETED / 4 CANCELLED. DEMO BMRs (projects `DEMO %`) = 10; base "Fake Alpha"+QA BMRs = 25. Verified STAFF RLS visibility: **0**.

## 8. BMR Property Data

Properties by owner: 30 dev-admin, 40 `ahanaf376@gmail.com` (70 total). `bmr_properties` plot links exist only under owned BMRs (all links derive from the owning BMR; no separate per-owner split is materialized). Verified STAFF RLS visibility: **0**.

## 9. Installment Data

Total installments = **1750**: 750 under dev-admin's BMRs, 1000 under `ahanaf376@gmail.com`'s. (Standard 50-installment schedule per BMR: 15×50 + 20×50 = 1750 — internally consistent.) Verified STAFF RLS visibility: **0**.

## 10. Payment Data

Total payments = **67** (686 payment allocations): 44 under dev-admin's BMRs, 23 under `ahanaf376@gmail.com`'s. Verified STAFF RLS visibility: **0**.

## 11. Development Charge Data

Total `development_charges` = **20**: 10 under dev-admin's BMRs, 10 under `ahanaf376@gmail.com`'s. Verified STAFF RLS visibility: **0**.

## 12. Registration Charge Data

Total `registration_charges` = **17**: 12 dev-admin, 5 `ahanaf376@gmail.com`. Verified STAFF RLS visibility: **0**.

## 13. Refund Data

Total `refunds` = **16** (18 refund allocations): 11 dev-admin, 5 `ahanaf376@gmail.com`. Verified STAFF RLS visibility: **0**.

## 14. Settlement Data

No settlement table exists (§5). Settlement-bearing BMRs (`status='COMPLETED'`): **11** total — 4 dev-admin, 7 `ahanaf376@gmail.com`. Verified STAFF RLS visibility of completed BMRs: **0**.

## 15. Land Registration Data

Total `land_registrations` = **3**, all owned by dev-admin (`owner_id` is a root-table column; no land-registration rows exist under `ahanaf376@gmail.com`). Verified STAFF RLS visibility: **0**.

## 16. Document Data

Metadata: `customer_documents` = 2 (both dev-admin-owned), `bmr_documents` = 2 (both dev-admin-owned). Storage: the 3 DEMO deed PDFs exist in `supabase/seed/demo_deeds/`; live storage objects were not enumerated (not required for the visibility question). Verified STAFF RLS visibility: **0**.

Supporting counts: `ownership_history` = 36, `deleted_records` (trash) = 2, `audit_logs` = 1091.

## 17. ADMIN Visibility

- **Service-role / postgres view** (used only as an inventory tool in this audit): sees all 42 customers / 35 BMRs / etc. — **this proves nothing about app sessions**.
- **dev-admin (`admin@rems-dev.test`) app-session visibility** (derived from RLS + ownership): sees exactly its own 6 projects, 30 properties, 12 customers, 15 BMRs (4 completed), 3 land registrations, 44 payments, 750 installments, 10 dev charges, 12 reg charges, 11 refunds, 4 documents. Rich enough for **populated** admin QA of every list/detail/financial surface — *if* the browser session could be established.
- **Browser session establishment:** **NOT VERIFIABLE.** Password sign-in succeeds and the app correctly routes to `/auth/mfa-challenge` (verified through the app's own form by Batch 4C). Completing the challenge requires the TOTP secret, which is unavailable (`scripts/_mfa_secret.txt` absent — re-verified this batch) and no recovery code was consumed (that would mutate auth state). MFA was not bypassed, disabled, re-enrolled, or changed in any way.

## 18. STAFF Visibility

1. **What STAFF can currently see:** nothing. Exercising the real RLS engine as the staff identity (role `authenticated`, `request.jwt.claim.sub` = staff uid, then `ROLLBACK`) returns **0 rows** in `customers`, `projects`, `bmr_accounts`, `land_registrations`, `installments`, `payments`, `refunds`.
2. **Why:** every row's `owner_id` (or parent-BMR `owner_id`) belongs to an ADMIN uid; the per-user RLS model (00022) gives STAFF no cross-owner read path by design.
3. **Is this expected?** Yes — this is the documented intent of `00022` ("every user is the admin of their own ERP") and is independently confirmed by `supabase/tests/personal_erp_isolation_test.sql`, `supabase/tests/security_rls_test.sql`, and `tests/batch4h/bmr-detail-404-staff-rls.png` (staff gets 404 on another owner's BMR detail).
4. **Existing legitimate mechanism to create STAFF-visible records:** none found (§20).
5. **Could such a mechanism be used without changing production authorization rules?** Yes in principle — the same `set_config('request.jwt.claim.sub', …)` binding used by all existing seeds, pointed at a staff-owned dev profile, would create staff-owned rows through the canonical RPCs with **no** RLS/authorization/schema change. No such script exists today; designing one is the §24 recommendation.

## 19. RLS/Ownership Findings

- Root tables with `owner_id` (`00020`): `projects`, `properties`, `customers`, `bmr_accounts`, `land_registrations`, `audit_logs`, `deleted_records`. Backfill defaulted pre-existing rows to the dev-admin uid.
- Derived tables (00022): `nominees`, `bmr_properties`, `installments`, `development_charges`, `payments`, `payment_allocations`, `refunds`, `refund_allocations`, `ownership_history`, `customer_documents`, `bmr_documents` — all scoped by parent-BMR/customer `owner_id` subqueries.
- Storage policies are owner-scoped per user (00025); document storage keys embed the owner uid.
- Role-based read sharing **does not exist in RLS**; `is_admin()` survives only for service-layer logging. ADMIN's extra powers are purely app-layer (`requireAdmin()` mutation gates + `proxy.ts` route redirects, which the repo explicitly documents as UX-only, with `lib/server/auth.ts` + RLS as the enforcement layer).
- Direct-write guards (00044/00046/00048/00059) mean even an ADMIN app session cannot INSERT/UPDATE/DELETE financial children directly — all financial writes flow through the SECURITY DEFINER RPCs, which re-check ownership via `owns_*` (00023).
- Per-user BMR numbering (00029) and per-owner unique constraints (00028) reinforce that each dataset is self-consistently scoped to one owner.

## 20. Existing STAFF Test-Data Path

**`NO EXISTING STAFF POPULATED-QA DATA PATH FOUND`.**

Evidence:
- `supabase/seed/seed.sql:24`, `demo_seed.sql:38`, `demo_seed_expansion.sql:50` all bind `request.jwt.claim.sub` to `000…0001` (ADMIN). No seed binds `000…0002`.
- `demo_seed.sql:44` declares the staff uid but only as "approver-side references" — the variable is **never used**; no row is attributed to it.
- `tests/refund-settlement-seed.py` and `tests/dev-charges-payment-seed.py` create data via the ADMIN dev account path; `scripts/verify-phone-table.mjs` inserts with `owner_id` attributed to an existing owner found via service role — none target STAFF ownership, and all are service-role or admin-credential scripts, which cannot serve as proof of STAFF access under this batch's rules.
- `scripts/e2e-mfa-enrolled-at-guard.py` creates a throwaway STAFF auth account (00062 default) but creates **no business data** for it.
- Application flows cannot close the gap: every business mutation is `requireAdmin()`-gated (`customer.service.ts:31`, `bmr.service.ts:19/41/63`, `devCharge.service.ts:14`, `document.service.ts:28/44`, plus the payment/refund/settlement/registration-charge services; only reads use `requireStaff()`, e.g. `bmr.service.ts:114` `searchLinkableProperties`).

## 21. Existing ADMIN Test-Data Path

**Exists and is mature** — for *data*, though not for *browser access*:
- `supabase/seed/seed.sql` (base) + `demo_seed.sql` + `demo_seed_expansion.sql` produce a full-fidelity DEMO universe owned by dev-admin: payments, bounces, refunds, settlements, land registrations, transfers, cancellations — all through the canonical RPCs, with a dedicated cleanup (`demo_cleanup.sql`), a read-only consistency verifier (`demo_verify.sql`), and a documents uploader (`demo_documents.ps1`).
- The live DB already contains this dataset (counts in §6–§16).
- The only missing piece for ADMIN populated QA is the browser second factor (§17).

## 22. Security Constraints

Honored throughout this batch:
- No MFA bypass/disable/re-enrollment; no recovery-code consumption; no auth-state change. `scripts/_mfa_secret.txt` absence re-verified (`Test-Path` → `False`).
- No RLS bypass: the only cross-visibility check ran **as the** `authenticated` **role** with the staff JWT claim, inside a transaction that was rolled back.
- Service-role/superuser queries used **only** for read-only inventory/counts; never used as evidence of STAFF capability.
- No service-role browser testing, no authorization weakening, no fake frontend data, no hardcoded credentials, no secret printing/logging.
- No schema/migration/RPC/RLS/financial-rule/repository/service/production-UI changes.
- No test data inserted anywhere.

## 23. Browser-QA Limitations

| Area | Status | Reason |
|---|---|---|
| ADMIN login → dashboard/any populated route | **NOT VERIFIABLE** | TOTP secret unavailable; MFA mandatory for ADMIN (`lib/server/auth.ts:73-83`); bypass/re-enroll/recovery all forbidden |
| ADMIN populated UI flows | **NOT VERIFIABLE** | Same MFA gate (data exists — §17 — so this is purely an authentication blocker) |
| STAFF login → dashboard | Verified **indirectly** (not re-run live this batch): documented working in `scripts/e2e-mfa-auth-matrix.py:363` and prior live batches `tests/batch4f/REPORT.md`, `tests/batch4g/REPORT.md` | staff has 0 MFA factors, `is_active = true` → `requireStaff()` passes |
| STAFF **populated** flows | **NOT VERIFIABLE (data-impossible)** | STAFF owns 0 rows and has no supported mechanism to acquire any (§20) |
| ADMIN *data* sufficiency | Sufficient (if authentication were possible) | §17 |

No browser automation was launched in this batch; nothing was reported "tested" that was not actually tested.

## 24. Recommended Next Batch

**PATH C** — Neither ADMIN nor STAFF has a *reliable* populated-QA browser path today:
- ADMIN has abundant owned data but is blocked by MFA (TOTP secret unavailable — an environment limitation that has now stopped three consecutive batches: 3D, 4C, 4I).
- STAFF can authenticate freely but has neither data nor any supported data-creation path.

**Recommended design (for the next batch to implement, not this one):** a dedicated development fixture mechanism that mirrors the existing, proven seed contract:
1. A `supabase/seed/demo_seed_staff.sql` (plus `demo_cleanup_staff.sql`; `demo_verify.sql` reusable as-is) gated by the same `app.environment = 'development'` guard (00027 contract).
2. Binds `request.jwt.claim.sub` to the **STAFF dev profile uid** (`000…0002`) instead of the ADMIN uid — exactly the mechanism all three existing seeds already use — so all RPC-created rows become staff-owned and visible to `staff@rems-dev.test` under **unchanged** RLS.
3. Drives only the canonical financial RPCs (same discipline as `demo_seed.sql`), with DEMO-style markers (e.g. project names `DEMO-STAFF %`, NIDs `DEMO-S-%`) to keep the two universes disjoint and independently cleanable.
4. Optionally, a documented dev TOTP enrollment step **performed by the user** (secret printed to the user only) to unlock ADMIN browser QA — since MFA itself must not be altered by the agent.

No RLS/policy/RPC/schema change, no role promotion, and no auth-state mutation is required by this design.

## 25. Final Verification

- **Git state:** `git status --short` before and after this batch = identical 183 pre-existing entries (uncommitted work from earlier batches, including untracked `tests/batch*` dirs). No commit/reset/stash/checkout/switch performed; this batch added only the untracked `tests/batch4i/REPORT.md`.
- **Batch artifacts intact (read-only listings):** `tests/batch4b`, `tests/batch4d`, `tests/batch4e`, `tests/batch4f`, `tests/batch4g`, `tests/batch4h` all present with their REPORT.md files and screenshots unchanged. No artifact modified.
- **Production files:** none modified.
- **DB:** all inspection queries were read-only (`SELECT` / `SET LOCAL` / `ROLLBACK`); zero INSERT/UPDATE/DELETE/DDL executed; zero rows changed.
- **Quality gates:** `npx tsc --noEmit` / lint not required — no TypeScript or source files were touched.
- **Honesty statement:** every "NOT VERIFIABLE" in this report was genuinely not verifiable and is labeled as such; all counts come from read-only queries against the live dev database; no fabrication.






