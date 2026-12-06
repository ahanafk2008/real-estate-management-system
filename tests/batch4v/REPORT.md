# Batch 4V — Production Readiness & Permission Boundary Audit (REPORT)

**Mode:** strict read-only audit. No code changes, no migrations, no database writes, no seed changes,
no git mutations, no Batch 4W work started. The only artifact produced is this report.

**Classification: C — Architecture issue remains** (see §25). The *database* permission model matches the
client contract; the *product* layer (services → Server Actions → UI) was never converted, so a STAFF user
still cannot perform any normal business operation through the application.

Legend: **FACT** = read directly from a cited file/line; **INFERENCE** = conclusion derived from FACTs plus
the Batch 4T/4U suite logs; **UNKNOWN** = not verifiable in this read-only pass.

---

## 1. Objective and Method

Audit the final STAFF/ADMIN permission model of the shared-company architecture (migrations 00066–00071)
against the client contract:

> STAFF can do normal business work like ADMIN (add customers, create BMRs, add properties, record payments,
> edit operational data, allowed financial operations). STAFF cannot delete, cancel, refund, reverse, void,
> permanently remove, restore/purge trash, or perform destructive actions. ADMIN controls destructive actions
> and sees all company activity.

Method (FACT): enumerate every route, Server Action, service method, repository mutation and Postgres RPC;
classify each A (STAFF+ADMIN), B (ADMIN only) or C (unclear/inconsistent); then verify the database layer
(SECURITY DEFINER functions, RLS, trigger guards), the UI, the activity/audit trail, documentation, and the
security threat vectors named in the brief. No SQL was executed; database classification is read from
migration source and from the Batch 4T/4U suite logs listed in §24.

## 2. Evidence Sources (paths)

| Evidence | Path |
|---|---|
| Normal-operation gate + 15 RPC conversions | `supabase/migrations/00070_company_staff_normal_operations.sql` |
| Company model / membership helpers | `supabase/migrations/00066_company_organizations.sql` |
| `company_id` backfill + immutability | `supabase/migrations/00067_business_table_company_id.sql` |
| Company-scoped read foundation / `owns_*()` widening | `supabase/migrations/00068_company_rls_read_foundation.sql` |
| `profiles.company_id` protected column | `supabase/migrations/00069_profiles_company_guard.sql` |
| Activity history (audit scope, `record_activity`) | `supabase/migrations/00071_activity_history.sql` |
| Original ADMIN walls / financial RPCs | `00012`, `00019`, `00024`, `00036`, `00047`, `00055`, `00058`, `00065` |
| App session gates | `lib/server/auth.ts` (`requireStaff`, `requireAdmin`) |
| Server Actions | `app/actions/*.ts` (22 files, `"use server"`) |
| Services | `lib/services/*.ts` |
| Repositories | `lib/repositories/*.ts` |
| UI pages/components | `app/(app)/**`, `components/**`, `components/layout/nav.ts`, `proxy.ts` |
| Prior verification logs | `tests/batch4t/REPORT.md`, `tests/batch4t/replay-final-verified.log`, `tests/batch4u/REPORT.md`, `tests/batch4u/run-suite.log` |
| DB suites | `supabase/tests/company_staff_normal_operations_test.sql`, `company_isolation_test.sql`, `security_rls_test.sql` |
| Docs | `docs/*.md` |

## 3. Current Architecture Snapshot (FACT)

- `organizations` + `profiles.company_id`, one membership per profile, single role per profile
  (`00066`; `profiles_role_is_active_guard` extended in `00069`).
- Five root business tables (`projects`, `properties`, `customers`, `bmr_accounts`, `land_registrations`)
  carry `company_id`, backfilled and immovable by `company_id_immutable_guard` (`00067`).

---

## 4. Permission Matrix — Postgres RPCs, Normal Operations (class A: STAFF + ADMIN)

All 15 were re-defined in `00070` with `v_actor := public.require_company_member(p_actor_id)`; the header
states the bodies are otherwise byte-identical to the live definitions, and the 4T suite (`00070` §6, 86
assertions) verifies them.

| # | RPC | Gate line (`00070`) | Class | Client-contract operation |
|---|---|---|---|---|
| 1 | `create_bmr` | 666 | A | create BMR |
| 2 | `generate_installments` | 736 | A | BMR schedule creation |
| 3 | `link_plot_to_bmr` | 777 | A | add plot to BMR |
| 4 | `record_payment` | 844 | A | record payments |
| 5 | `apply_allocation_plan` | 924 | A | payment allocation (called by record/edit payment) |
| 6 | `edit_payment` | 1059 | A | edit operational financial data |
| 7 | `early_settlement` | 1155 | A | allowed financial operation (approver check company-scoped) |
| 8 | `create_development_charge` | 1284 | A | add charge |
| 9 | `edit_development_charge` | 1328 | A | edit operational data |
| 10 | `create_registration_charge` | 1381 | A | add charge |
| 11 | `edit_registration_charge` | 1429 | A | edit operational data |
| 12 | `edit_bmr_property_booking_money` | 1485 | A | edit operational data (booking money) |
| 13 | `edit_installment_schedule` | 1564 | A | edit operational data |
| 14 | `correct_bmr_financials` | 1657 | A | allowed financial correction |
| 15 | `create_land_registration` | 1861 | A | create land registration |

FACT: none of these 15 checks a role; `require_company_member()` checks only `auth.uid()`, active profile and
non-NULL `company_id` (`00070:118–133`). INFERENCE: a STAFF company member can execute all 15 successfully
through a direct RPC call — exactly the contract — but not through the product (§20).

## 5. Permission Matrix — Postgres RPCs, Destructive (class B: ADMIN only)

| RPC | Evidence | Class / semantics |
|---|---|---|
| `cancel_bmr` | `00070` header §2; `00057_cancel_bmr_refund_guard.sql` | B — cancel |
| `cancel_payment` | `00012`/`00024`, `00042`; header §2 | B — reverse |
| `bounce_cheque` | `00012`/`00024`, `00042`; header §2 | B — reverse a receipt |
| `refund_payment` | `00012`/`00024`; header §2 | B — refund |
| `cancel_refund` | `00012`/`00024`; header §2 | B — reverse/void |
| `cancel_settlement` | `00047_settlement_cancellation.sql` | B — reverse settlement |
| `void_registration_charge` | `00036`, `00058`; header §2 | B — void |
| `remove_customer` | `00019`, `00024`, `00040` | B — delete |
| `remove_project` | `00019`, `00024` | B — delete |
| `remove_property` | `00019`, `00024` | B — delete |
| `remove_customer_document` | `00019`, `00024` | B — delete |
| `remove_bmr_document` | `00019`, `00024` | B — delete |
| `rebuild_bmr_caches` | `00012`/`00024`; header §2 | B — destructive maintenance |
| `promote_staff_to_admin` | `00065:61` | B — privilege-escalation surface |
| `transfer_ownership` | `00070:588–589` (EXECUTE revoked) | B / unreachable (retired) |

FACT: `00070` §2 states the destructive set keeps `require_admin()` "EXACTLY as-is". The `require_admin(`
call-site grep (§24) confirms no destructive body was rewritten in `00070`. **No destructive RPC became STAFF
accessible.**

## 6. Permission Matrix — Helpers and Non-Business Functions

| Function | File | Grant | Class |
|---|---|---|---|
| `require_admin` | `00012:29` | authenticated | internal gate (B semantics) |
| `require_company_member` | `00070:108` | `revoke public, anon`; `grant authenticated` (`00070:136–137`) | internal gate (A semantics) |
| `assert_active_admin` | `00012` | authenticated | internal gate |
| `is_admin` / `is_staff` | `00013` | authenticated | helper (read RLS predicates) |
| `current_company_id` / `is_company_member` / `is_company_admin` | `00066` | authenticated (revoked PUBLIC/anon) | helper |
| `is_trusted_infra(oid)` | `00070:147` | authenticated (`00070:158–159`) | helper — deliberately SECURITY INVOKER (comment at `00070:139–146` records the replay defect where a definer version disabled the guards) |
| `owns_bmr/customer/project/property/land_registration/source_row` | `00068` (widened) | authenticated | helper — "same company or own row? " |
| `write_audit` | `00024`, re-created `00071` | authenticated, actor bound to `auth.uid()` | audit writer (not a business op) |
| `record_activity` | `00071:514–515` | `revoke public, anon`; `grant authenticated` | SECURITY INVOKER read RPC for record timelines |
| `audit_entity_noun` / `audit_entity_name` / `audit_ignored_columns` / `audit_row_change` | `00071:218–220`, `337` | revoked from `public`, `anon`, **and `authenticated`** | trigger-internal only |
| `mfa_regenerate_recovery_codes` | `00064` | authenticated | A — self-service |
| `handle_new_user` | `00026`, re-created `00070` | trigger | infra — attaches new STAFF profile to the sole active organization (§5 of `00070`) |
- Read scope: `owner_id = auth.uid() OR company_id = current_company_id()` (`00068:150` root SELECT;
  derived tables scoped through the parent's company, `00068:170–287`).
- Write scope after 4T: root UPDATE company-scoped (`00070:421`); root DELETE
  `is_company_admin() AND (owner-or-company)` (`00070:433`); derived DELETE policies all
  `is_company_admin()` (`00070:477–555`); `payment_allocations` / `refund_allocations` lose direct
  authenticated DML (`00070:569–570`).
- Gates: `require_admin()` (ADMIN role + enrolled MFA, `lib/server/auth.ts:73–79`) and the new
  `require_company_member()` (active profile + company membership, no role check, `00070:108–134`).
- 15 RPCs on the company-member path; every destructive RPC keeps `require_admin()` (`00070` header §2).
- Activity: `audit_logs.company_id` + `audit_logs_select_company`, company stamping in `write_audit()`,
  direct DML revoked on `audit_logs`, deferred change-trigger capture on 9 master tables,
  `record_activity()` for record timelines (`00071`).
- **Product layer (FACT): `lib/services/*` still call `requireAdmin()` for every normal operation, and the
  UI still hides every create/edit control from STAFF** — §7–§10, §20. This is the core finding.

---

## 7. Permission Matrix — Server Actions (product entry points)

22 Server Action files exist; 21 are under `app/actions/`. Every mutation action delegates to a service, so
the product class is determined by the service gate (§8). Evidence column = gate actually present.

| File | Action(s) | Gate found | Product class | Contract target |
|---|---|---|---|---|
| `app/actions/customer.ts` | create / update / remove | via `customer.service` | **C (mismatch)** | create+edit = A |
| `app/actions/bmr.ts` | create / link plot / cancel | via `bmr.service` | **C (mismatch)** | create+link = A; cancel = B |
| `app/actions/property.ts` | create / update / remove | via `property.service` | **C (mismatch)** | create+edit = A |
| `app/actions/project.ts` | create / update / remove | via `project.service` | **C (mismatch)** | create+edit = A |
| `app/actions/payment.ts` | record / edit / cancel / bounce | via `payment.service` | **C (mismatch)** | record+edit = A |
| `app/actions/refund.ts` | create / cancel (`requireAdmin`), list (`requireStaff`) | `requireAdmin` (`refund.ts:24,41`) | B (correct) | refund = B |
| `app/actions/settlement.ts` | early settlement | via `settlement.service` | **C (mismatch)** | A |
| `app/actions/installment.ts` | edit schedule | `requireStaff` (`:24`) + service `requireAdmin` | **C (mismatch)** | A |
| `app/actions/dev-charge.ts` | create dev charge | `requireStaff` (`:26`) + service `requireAdmin` | **C (mismatch)** | A |
| `app/actions/registration-charge.ts` | create / edit (`requireStaff`), void (service `requireAdmin`) | `:32`, `:44` + service | **C (mismatch)** | create/edit = A; void = B |
| `app/actions/financial-edit.ts` | edit dev charge, correct BMR financials, edit booking money, edit installment schedule | `requireAdmin` (`:26,57,87,134`) | **C (mismatch)** | all four = A |
| `app/actions/landRegistration.ts` | create land registration | `requireAdmin` (`:40`) | **C (mismatch)** | A |
| `app/actions/removal.ts` | remove entity | via `removal.service` | B (correct) | delete = B |
| `app/actions/trash.ts` | restore / purge | via `trash.service` | B (correct) | restore/purge = B |
| `app/actions/promotion.ts` | promote staff | service `requireAdmin` (`promotion.ts:13`) | B (correct) | B |
| `app/actions/document.ts` | *(deleted in the working tree)* | — | n/a | delete = B |
| `app/actions/pdf.ts`, `search.ts`, `notification.ts`, `account.ts`, `mfa.ts`, `auth.ts` | reads / self-service | `requireStaff` | A/B as designed | n/a |

FACT: the working tree shows `D app/actions/document.ts` (`git status`); document upload/download are now
handled by `app/api/documents/upload|download/route.ts` (`requireAdmin` / `requireStaff`).
INFERENCE: for the contract-bearing *write* flows the product gate is stricter than the database gate — the
database says class A, the product says class B.

## 8. Permission Matrix — Service Methods

`grep 'requireAdmin\(|requireStaff\(' lib/services/*.ts` (FACT):

| Service | Method (line) | Gate | Expected | Delta |
|---|---|---|---|---|
| `customer.service.ts` | `create` (42), `update` (72) | `requireAdmin` | A | **too strict** |
| `customer.service.ts` | `getCustomerDependencies` (96), `remove` (101) | `requireAdmin` | B | ok |
| `bmr.service.ts` | `create` (27), `linkPlot` (49) | `requireAdmin` | A | **too strict** |
| `bmr.service.ts` | `cancel` (71) | `requireAdmin` | B | ok |
| `bmr.service.ts` | `correctBmrFinancials` (145), `editBmrPropertyBookingMoney` (183) | `requireAdmin` | A | **too strict** |
| `bmr.service.ts` | `searchLinkable` (114) | `requireStaff` | A(read) | ok |
| `project.service.ts` | `create` (22), `update` (38) | `requireAdmin` | A | **too strict** |
| `project.service.ts` | `getProjectDependencies` (50), `remove` (55) | `requireAdmin` | B | ok |
| `property.service.ts` | `create` (29), `update` (80) | `requireAdmin` | A | **too strict** |
| `property.service.ts` | `remove` (104) | `requireAdmin` | B | ok |
| `payment.service.ts` | `record` (50), `edit` (114) | `requireAdmin` | A | **too strict** |
| `payment.service.ts` | `cancel` (156), `bounce` (170) | `requireAdmin` | B | ok |
| `refund.service.ts` | `create` (40), `cancel` (93) | `requireAdmin` | B | ok |
| `settlement.service.ts` | `earlySettle` (26) | `requireAdmin` | A | **too strict** |
| `devCharge.service.ts` | create (14), edit (41) | `requireAdmin` | A | **too strict** |
| `registrationCharge.service.ts` | `create` (19), `update` (46) | `requireAdmin` | A | **too strict** |
| `registrationCharge.service.ts` | `voidCharge` (71) | `requireAdmin` | B | ok |
| `installment.service.ts` | `editSchedule` (12) | `requireAdmin` | A | **too strict** |
| `landRegistration.service.ts` | `create` (40), later edits (118) | `requireAdmin` | A | **too strict** |
| `removal.service.ts` | `getRemovalDependencies` (17), `removeEntity` (22) | `requireAdmin` | B | ok |
| `trash.service.ts` | `restore` (18), `purge` (44) | `requireAdmin` | B | ok |
| `profile.service.ts` | `promote` (37) | `requireAdmin` | B | ok |
| `export.service.ts` | `exportBusinessData` (51) | `requireAdmin` | B (admin export) | ok |
| `document.service.ts` | `upload` (25), `replace` (41) | `requireAdmin` | B | ok (documents stay ADMIN-only) |
| `notification.service.ts` | all (78–176) | `requireStaff` | self-service | ok |
| `pdf.service.ts` | all (38–687) | `requireStaff` | read/print | ok |
| `search.service.ts` | via actions | `requireStaff` | read | ok |

FACT: **18 normal-operation service methods across 9 services still carry the ADMIN wall.** INFERENCE: this
is the single largest STAFF-permission gap; the database underneath them is already class A.

---

## 9. Permission Matrix — Repository Mutations and RPC Wrappers

`grep '\.(insert|update|delete|upsert)\(|\.rpc\(' lib/repositories/*.ts` (FACT). Repositories hold no gate of
their own by design (the gate is service + RLS); the class below is the *effective database-side* class.

| Repository call (line) | DB class | Note |
|---|---|---|
| `activity.repository.ts` → `rpc("record_activity")` (26) | A (read) | SECURITY INVOKER, company-scoped by RLS |
| `audit.repository.ts` → `rpc("write_audit")` (17) | internal | actor bound to `auth.uid()` |
| `bmr.repository.ts` → `create_bmr` (99), `link_plot_to_bmr` (119) | A | RPC allows STAFF |
| `bmr.repository.ts` → `cancel_bmr` (138) | B | RPC rejects STAFF |
| `customer.repository.ts` → top-level `insert/update` (96/144/177), phone `insert/delete` (120/168/185) | A (company UPDATE policy `00070:421`) | relies on the relaxed company UPDATE policy |
| `devCharge.repository.ts` → `create_development_charge` (130) | A | |
| `document.repository.ts` → `insert` (21/45) | B | ADMIN-only document INSERT policies; matches ADMIN-only upload route |
| `installment.repository.ts` → `edit_installment_schedule` (18) | A | |
| `landRegistration.repository.ts` → `create_land_registration` (220), direct `update` (253) | A | direct update rides the company UPDATE policy |
| `notification.repository.ts` → `insert/update/upsert` (22/67/81/125) | A (self-service) | |
| `payment.repository.ts` → `record_payment` (38), `edit_payment` (76) | A | |
| `payment.repository.ts` → `bounce_cheque` (102), `cancel_payment` (118) | B | |
| `profile.repository.ts` → `promote_staff_to_admin` (89), self `update` (111) | B / A(self) | `profiles_role_is_active_guard` |
| `project.repository.ts` → `insert` (42), `update` (59) | A | |
| `property.repository.ts` → `insert` (73), `update` (92) | A | lifecycle columns guarded by `lifecycle_state_guard` (`00070:227`) |
| `refund.repository.ts` → `refund_payment` (135), `cancel_refund` (163) | B | |
| `registrationCharge.repository.ts` → `create_registration_charge` (110), `edit_registration_charge` (134) | A | |
| `registrationCharge.repository.ts` → `void_registration_charge` (154) | B | |
| `settlement.repository.ts` → `early_settlement` (17) | A | |
| `trash.repository.ts` → `deleted_records` `insert` (53), `update` (146), `delete` (154/168/172) | B | `deleted_records_delete_admin` (`00070:555`) |

FACT: no repository mutation is *more* permissive than its DB class. Every mismatch runs the safe direction
(product stricter than DB).

---

## 10. Permission Matrix — Routes (pages + handlers)

| Route | Page gate | Extra gate | Effective class | Contract |
|---|---|---|---|---|
| `/dashboard` | `requireStaff` | `isAdmin` audit widget | A + ADMIN extras | ok |
| `/customers`, `/customers/[id]` | `requireStaff` | create/edit/remove buttons `isAdmin` | **C** | list/detail = A; new/edit = A |
| `/customers/new` | `requireAdmin` (`page.tsx:7`) | proxy `ADMIN_ONLY_PATHS` | **C** | add customers = A |
| `/bmrs`, `/bmrs/[id]` | `requireStaff` | actions `isAdmin` | **C** | create/edit = A |
| `/bmrs/new` | `requireAdmin` (`:14`) | proxy | **C** | create BMR = A |
| `/bmrs/[id]/link-plot` | `requireStaff` page + proxy `ADMIN_ONLY_DYNAMIC_PATHS` | | **C** | link plot = A |
| `/bmrs/[id]/cancel` | `requireStaff` page + proxy | service ADMIN | B | cancel = B |
| `/properties`, `/properties/[id]` | `requireStaff` | edit `isAdmin` | **C** | add/edit property = A |
| `/properties/new` | `requireAdmin` (`:9`) | proxy | **C** | add property = A |
| `/projects`, `/projects/[id]` | `requireStaff` | create/edit/remove `isAdmin` | **C** | create/edit project = A |
| `/financial/payments`, `/[id]` | `requireStaff` | "Staff: read-only" banner (`components/payment/actions.tsx:42`) | **C** | record/edit payments = A |
| `/financial/payments/new` | `requireAdmin` (`:23`) | proxy | **C** | record payments = A |
| `/financial/payments/[id]/edit` | proxy ADMIN-only | service ADMIN | **C** | edit = A |
| `/financial/installments` | `requireStaff` | service ADMIN for edit | **C** | edit = A |
| `/financial/dev-charges` | `requireStaff` | service ADMIN for create/edit | **C** | add/edit charge = A |
| `/financial/registration-charges` | `requireStaff` | table `isAdmin` Edit/Void | **C** | create/edit = A; void = B |
| `/financial/refunds`, `/new`, `/[id]` | `requireStaff` / new `requireAdmin` (`:23`) | refund actions `isAdmin` | B | refund/cancel = B |
| `/financial/settlements`, `/new`, `/[id]` | `requireStaff` / new `requireAdmin` (`:17`) | audit panel `isAdmin` | **C** (create), B (cancel) | settlement = A |
| `/land-registration`, `/new`, `/[id]` | `requireAdmin` (`page.tsx:25`, `new:8`) | proxy + nav `adminOnly` | **C** | create land registration = A |
| `/trash` | `requireAdmin` (`:51`) | proxy + nav `adminOnly` | B | restore/purge = B |
| `/audit-logs` | `requireAdmin` (`:19`) | nav `adminOnly` | B | ADMIN control surface |
| `/activity` | `requireAdmin` (`:27`) | nav `adminOnly` | B | ADMIN company feed |
| `/settings`, `/settings/notifications` | `requireStaff` | promotion/export `isAdmin` | A + ADMIN extras | ok |
| `/documents`, `/search`, `/ownership`, `/account` | `requireStaff` | — | A | ok |
| `/api/documents/upload`, `/api/land-registrations/documents/upload` | `requireAdmin` (`:16`, `:15`) | RLS ADMIN | B | document write = B |
| `/api/documents/download`, `/api/land-registrations/documents/download` | `requireStaff` (`:19`, `:15`) | signed URL after authorisation | A | read |
| `/api/export` | service `requireAdmin` (`export/route.ts:15`) | | B | admin export |
| all other `/api/*` | session / `requireStaff` | | A | — |

FACT: `proxy.ts:11–27` defines `ADMIN_ONLY_PATHS` (`/land-registration`, `/audit-logs`, `/trash`,
`/customers/new`, `/bmrs/new`, `/properties/new`, `/financial/payments/new`, `/financial/refunds/new`,
`/financial/settlements/new`) and `ADMIN_ONLY_DYNAMIC_PATHS` (`payments/[id]/edit`, `bmrs/[id]/cancel`,
`bmrs/[id]/link-plot`); `proxy.ts:252` redirects non-ADMIN users away from those. The file header comment
states the proxy "never makes money or authorization decisions" — server-side `requireAdmin()`/RLS remain the
enforcement layer. FACT: `isAdminWithoutEnrollment` (`proxy.ts:217`) forces ADMIN MFA enrolment before
business access.

---

## 11. Database Enforcement — `require_company_member()` semantics (FACT)

`00070:108–134`:

- `SECURITY DEFINER`, `set search_path = public`, `stable`.
- Takes `p_actor_id` (NOT NULL) and rejects it when it differs from `auth.uid()` — the caller cannot act as
  another user.
- Requires a `profiles` row with `is_active = true`.
- Requires `profiles.company_id IS NOT NULL`.
- Raises `42501` otherwise ("not a member of any company").
- Returns the actor uuid for downstream use.
- Grants: `revoke execute from public, anon; grant execute to authenticated` (`00070:136–137`).

FACT: the function performs **no role check** — precisely "STAFF is allowed normal operations".
INFERENCE: any authenticated, active, company-attached STAFF profile satisfies it.

## 12. Database Enforcement — ADMIN walls on destructive paths (FACT)

Verified in `00070` that the destructive surface was *not* relaxed:

1. Header §2 enumerates the destructive set kept on `require_admin()` (§5 table).
2. `deleted_at_state_guard` (`00070:220–280`) rejects any UPDATE touching
   `deleted_at / deleted_by / deletion_reason / restored_at / restored_by` unless `is_company_admin()`;
   re-verified for `customers`, `bmr_accounts`, `properties`, `projects`, `land_registrations`.
3. Derived-table `*_delete_admin` policies use `is_company_admin()` (`00070:477–555`).
4. `deleted_records` INSERT/UPDATE/DELETE are admin-gated; the admin DELETE policy is the only delete path.
5. Root DELETE requires `is_company_admin()` **and** owner-or-company (`00070:433`).
6. `transfer_ownership` EXECUTE revoked (`00070:588–589`).
7. `lifecycle_state_guard` (`00070:227`) keeps lifecycle transitions (cancel/bounce) ADMIN-only despite the
   company UPDATE grant.

INFERENCE: a STAFF member invoking a destructive RPC directly over PostgREST receives `42501`.

## 13. Database Enforcement — Direct-write path (RLS + triggers)

FACT: with the company UPDATE policy (`00070:421`) a STAFF member *can* `update` a same-company root row
directly over PostgREST for ordinary columns. This is intentional (it is the same grant the normal-operation
contract needs for edit flows) and is fenced by:

- `company_id_immutable_guard` (`00067`) — cannot move a row to another company.
- `deleted_at_state_guard` (`00070`) — cannot soft-delete/restore.
- `lifecycle_state_guard` (`00070`) — cannot cancel/reverse via a column write.
- `owner_id` / audit-column triggers — cannot forge authorship.
- `payment_allocations` / `refund_allocations` authenticated DML revoked (`00070:569–570`) — money movements
  must pass the SECURITY DEFINER RPCs, preserving allocation invariants (`BUSINESS_RULES.md:115`).
- `audit_logs` INSERT/UPDATE/DELETE revoked (`00071:153–154`) — no forged audit rows.

UNKNOWN: a column-by-column policy/GRANT diff of the derived-table UPDATE policies (e.g. the exact column set
on `customer_phone_numbers_*` and document metadata) was not completed here; the 4T security suite covers the
destructive columns but not every benign column.

---

## 14. RLS Audit — Company Isolation (FACT)

- Root SELECT: `owner_id = auth.uid() OR company_id = current_company_id()` (`00068:150`).
- Derived SELECT policies join to the parent root row and repeat the predicate (`00068:170–287`) for
  installments, payments, allocations, charges, refunds, documents, notifications and activity tables.
- `owns_*()` helpers widened in `00068` so an ADMIN of the same company can act on rows they do not own.
- `current_company_id()` (`00066`) is the single source of truth for "my company".
- Cross-company attempts are covered by `company_isolation_test.sql` (60 assertions per the 4T/4U logs) and by
  4U assertion 26 (`companyA_audit = 0` for a company-B reader).

INFERENCE: company isolation lives in the database, not in queries, so it survives a forged `company_id` in a
request body (§16).

## 15. RLS Audit — `owner_id` Leftovers

FACT: `owner_id` remains on root tables and is still written on insert, but it is no longer an authorization
boundary on its own — predicates are `owner OR same company`, and destructive predicates add
`is_company_admin()`. The coexistence of `owner_id` with the company gates is documented in the `00068` header.

UNKNOWN: whether any legacy policy still tests `owner_id = auth.uid()` alone without the company arm; a full
policy census across every migration was not performed here. The Batch 4U report records the same caveat — no
bypass evidence was found, only that the census is incomplete.

## 16. PostgREST / API-Surface Bypass Review

| Vector | Result | Evidence |
|---|---|---|
| STAFF calls a destructive RPC directly (`/rest/v1/rpc/cancel_payment`) | **Blocked** | `require_admin()` inside the function; RLS on `payment_allocations`; 4T/4U suites |
| STAFF calls a normal RPC directly (`/rest/v1/rpc/record_payment`) | **Allowed by design** | §4 — the contract, and the only working STAFF path today |
| STAFF forges `company_id` in a POST/PATCH body | **Blocked / fail-closed** | `company_id_insert_guard` + default-to-`current_company_id()` (`00067`); `company_id_immutable_guard` on update |
| STAFF forges `p_actor_id` / `owner_id` | **Blocked** | `require_*` reject `p_actor_id <> auth.uid()`; `write_audit` binds the actor |
| STAFF writes `audit_logs` directly | **Blocked** | `revoke` (`00071:153–154`) + immutability trigger |
| STAFF reads another company's rows | **Blocked** | company-scoped SELECT policies (§14) |
| STAFF escalates to ADMIN (`profiles.role`) | **Blocked** | `promote_staff_to_admin` requires ADMIN; `profiles_role_is_active_guard` (`00069`); `profile_self_escalation_test.sql` |
| STAFF bypasses UI-only gates (buttons, `proxy.ts`) | **Harmless** | `proxy.ts` is UX only; the DB refuses the same attempts |
| STAFF reaches a normal operation through the product | **Not possible** | product layer is still ADMIN-only (§7–§10, §20) — a *product* blocker, not a security hole |

INFERENCE: relaxing the app layer to STAFF (the future Batch 4W scope) cannot open a destructive path, because
the destructive surface has no product-layer entry point at all — it is guarded by SECURITY DEFINER functions.

---

## 17. UI Audit — Normal-Operation Surfaces (create / edit)

FACT: every normal-operation control is `isAdmin`-gated in the UI; STAFF sees read-only lists and details.

| Surface | Evidence | STAFF view |
|---|---|---|
| Customers list — New / Edit / Remove | `app/(app)/customers/page.tsx:47,99,150` | hidden |
| Customer detail — Edit, document remove | `app/(app)/customers/[id]/page.tsx:78,195` | hidden |
| Customer tabs (phone/notes/documents) | `components/customer/*` `isAdmin` props | read-only |
| BMR list — New BMR | `app/(app)/bmrs/page.tsx:55` | hidden |
| BMR detail actions bar | `components/bmr/actions.tsx:32` (`canAct = isAdmin`) | hidden |
| BMR tabs — link plot (243), edit financials (130,380), add dev charge (400,710), add registration charge (774), record payment (460,622), refund (805), document upload (917) | `components/bmr/tabs.tsx` | hidden |
| Payments list — New Payment | `app/(app)/financial/payments/page.tsx:53` | hidden |
| Payment detail — Mutate actions + banner | `components/payment/actions.tsx:37` (`canMutate = isAdmin`), `:42` literal `"Staff: read-only"` | banner only |
| Installments table — edit schedule | `app/(app)/financial/installments/page.tsx` passes `isAdmin` | hidden |
| Dev charges — create/edit | `app/(app)/financial/dev-charges/page.tsx` `isAdmin` prop | hidden |
| Registration charges — Edit / Void | `components/registration-charge/registration-charges-table.tsx:224,322` | Edit hidden, Void hidden |
| Properties — add/edit | `app/(app)/properties/page.tsx`, `properties/[id]/page.tsx` `isAdmin` | hidden |
| Projects — create/edit/remove | `app/(app)/projects/page.tsx:38,79,80` | hidden |
| AppShell global quick-create (`ContextAction`) | `components/layout/app-shell.tsx:248–249` | not rendered for STAFF |
| Settlements — New Settlement | `app/(app)/financial/settlements/page.tsx:120` | hidden |

## 18. UI Audit — Destructive Surfaces (must stay ADMIN)

FACT: all destructive UI is ADMIN-only — this half matches the contract exactly.

- Payment detail: Cancel Payment, Bounce Cheque, Refund (`components/payment/actions.tsx` `canMutate`);
  refund create/cancel `components/refund/refund-actions.tsx:30`; list "New Refund"
  `app/(app)/financial/refunds/page.tsx:85`.
- Settlement cancel — `components/settlement/*` `isAdmin`.
- Registration-charge Void — `registration-charges-table.tsx:322`.
- Land registration — the whole module is ADMIN: nav `adminOnly`, `proxy.ts` path, page `requireAdmin`
  (`app/(app)/land-registration/page.tsx:25`), detail/new likewise.
- Trash — Restore and Purge buttons, page `requireAdmin` (`app/(app)/trash/page.tsx:51`).
- Audit Logs — `app/(app)/audit-logs/page.tsx:19` + nav `adminOnly`.
- Activity — `app/(app)/activity/page.tsx:27` + nav `adminOnly`.
- Promote STAFF → ADMIN — `app/(app)/settings/page.tsx:263,334` `isAdmin`, service `requireAdmin`.
- Ownership transfer — dedicated `/ownership` page is `requireStaff` (read) while the write RPC
  `transfer_ownership` is revoked from `authenticated` (§12).

INFERENCE: the destructive half of the permission model is complete at all three layers (UI, app, DB).

## 19. UI Audit — Land Registration, Trash, Activity, Audit Logs, Nav

- `components/layout/nav.ts` marks `Land Registration`, `Activity`, `Audit Logs`, `Trash` with
  `adminOnly: true`; nothing in the nav mixes a destructive item into the STAFF menu.
- STAFF therefore has no route to land-registration creation, so the class-A RPC `create_land_registration`
  is likewise unreachable from the product (part of §20 mismatch #1).
- Activity feed: `app/(app)/activity/page.tsx` renders the ADMIN company feed; record-level timelines
  (`components/activity/activity-timeline.tsx` via `lib/activity-loader.ts`) are visible on customer, BMR,
  payment, property and land-registration detail pages, i.e. STAFF do see activity for records they open, but
  only through the record page, not the company feed.
- Ownership page `/ownership` is STAFF-readable (`requireStaff`) and lists company ownership data — read only.

---

## 20. UI ↔ DB / Service ↔ DB Mismatch Register

The central finding: **the database grants STAFF the 15 normal operations, the product denies all of them.**

| # | Operation (contract = class A) | DB gate (allows STAFF) | Product gate (denies STAFF) | Direction | Severity |
|---|---|---|---|---|---|
| M1 | Add customer | RLS company INSERT (`00070:409`) | `customer.service.create` `requireAdmin:42`; `/customers/new` `requireAdmin`; proxy path | fail-closed | **High (product)** |
| M2 | Edit customer | RLS company UPDATE (`00070:421`) | `customer.service.update` `requireAdmin:72`; UI Edit hidden | fail-closed | **High (product)** |
| M3 | Create BMR | `create_bmr` → `require_company_member` (`00070:666`) | `bmr.service.create` `requireAdmin:27`; `/bmrs/new` + proxy | fail-closed | **High (product)** |
| M4 | Link plot to BMR | `link_plot_to_bmr` (`00070:777`) | `bmr.service.linkPlot` `requireAdmin:49`; `/bmrs/[id]/link-plot` proxy ADMIN | fail-closed | **High (product)** |
| M5 | Add property | RLS company INSERT | `property.service.create` `requireAdmin:29`; `/properties/new` + proxy | fail-closed | **High (product)** |
| M6 | Edit property | RLS company UPDATE | `property.service.update` `requireAdmin:80`; UI Edit hidden | fail-closed | Medium (product) |
| M7 | Create/edit project | RLS company INSERT/UPDATE | `project.service.create:22` / `update:38`; UI buttons hidden | fail-closed | Medium (product) |
| M8 | Record payment | `record_payment` (`00070:844`) | `payment.service.record` `requireAdmin:50`; `/financial/payments/new` + proxy | fail-closed | **High (product)** |
| M9 | Edit payment | `edit_payment` (`00070:1059`) | `payment.service.edit` `requireAdmin:114`; `[id]/edit` proxy ADMIN; "Staff: read-only" banner | fail-closed | **High (product)** |
| M10 | Add/edit development charge | `create_development_charge` (`1284`), `edit_development_charge` (`1328`) | `devCharge.service.create:14` / `edit:41`; UI hidden | fail-closed | Medium (product) |
| M11 | Add/edit registration charge | `create_registration_charge` (`1381`), `edit_registration_charge` (`1429`) | `registrationCharge.service.create:19` / `update:46`; UI Edit hidden | fail-closed | Medium (product) |
| M12 | Edit installment schedule | `edit_installment_schedule` (`1564`) | `installment.service.editSchedule:12`; `financial-edit.ts:87` | fail-closed | Medium (product) |
| M13 | Correct BMR financials | `correct_bmr_financials` (`1657`) | `bmr.service.correctBmrFinancials:145`; `financial-edit.ts:26` | fail-closed | Medium (product) |
| M14 | Edit booking money | `edit_bmr_property_booking_money` (`1485`) | `bmr.service.editBmrPropertyBookingMoney:183`; `financial-edit.ts:57` | fail-closed | Medium (product) |
| M15 | Early settlement | `early_settlement` (`1155`) | `settlement.service.earlySettle:26`; `/financial/settlements/new` + proxy | fail-closed | Medium (product) |
| M16 | Create land registration | `create_land_registration` (`1861`) | `landRegistration.service.create:40`; module `requireAdmin` + nav `adminOnly` | fail-closed | Medium (product) |
| M17 | Generate installments (sub-call of BMR create) | `generate_installments` (`736`) | only reachable via ADMIN-gated `bmr.service.create` | fail-closed | Implied by M3 |
| M18 | Apply allocation plan (sub-call) | `apply_allocation_plan` (`924`) | only reachable via ADMIN-gated record/edit payment | fail-closed | Implied by M8/M9 |
| M19 | STAFF document upload | DB policies allow same-company document rows | `document.service.upload` `requireAdmin:25`; upload routes `requireAdmin` | fail-closed | Low (documents stay ADMIN) |
| M20 | STAFF sees all company activity | `audit_logs_select_company` (`00071:143`), company-scoped `record_activity` | `/activity` `requireAdmin` + nav `adminOnly` | **intentional** | none |

No mismatch runs in the permissive direction: **there is no case where the product allows STAFF something the
database forbids, and no case where a destructive capability leaks to STAFF.** FACT: M1–M19 are all
`requireAdmin` / `isAdmin` / proxy / DB-stricter; M20 matches the contract by design.
INFERENCE: the STAFF-permission requirement is satisfied *in the database* and *not yet* in the product.

---

## 21. Activity / Audit Audit — Content and Integrity (FACT)

- `audit_logs` gained `company_id` in `00071` with a backfill from the owning root row, plus
  `audit_logs_select_company` so any member of the company can read the company's history (`00071:143`).
- `write_audit()` re-created in `00071` to stamp `company_id`; it binds `actor_id` to `auth.uid()` and rejects
  a caller-supplied actor that differs (the `00024` hardening is retained).
- Deferred constraint triggers (`audit_row_change` + per-table triggers) capture before/after rows for 9 master
  tables: customers, projects, properties, bmr_accounts, installments, payments, refunds, development_charges,
  registration_charges; `audit_ignored_columns()` filters bookkeeping columns (`00071:218–220`).
- Action-specific RPCs write explicit old→new snapshots (record_payment / edit_payment / charge edits —
  `00012`, `00037`, `00039`), so the financial diff is stated, not inferred from column triggers.
- `record_activity()` (`00071:514`) is `SECURITY INVOKER`, company-scoped by RLS, and powers record timelines
  through `lib/activity-loader.ts` + `components/activity/activity-timeline.tsx`, rendered on
  `customers/[id]`, `bmrs/[id]`, `financial/payments/[id]`, `properties/[id]` and `land-registration/[id]`.
- 4U verified that STAFF-class actions appear in the ADMIN company feed and that a company-B reader sees none of
  company A's rows (`companyA_audit = 0`).

INFERENCE: activity history is complete enough for "ADMIN sees all company activity" — every normal-operation
RPC and every direct column write lands in `audit_logs` with an actor, a company and a before/after payload.

## 22. Activity / Audit Audit — Visibility, Survival, Spoofing

| Aspect | Verdict | Evidence |
|---|---|---|
| ADMIN sees all company activity | **FACT — yes** | `audit_logs_select_company` + `/activity` ADMIN-only + 4U assertions |
| STAFF record-level visibility | **FACT — yes** | company-scoped `record_activity` + timelines on 5 record pages |
| Audit survives delete / cancel / refund | **FACT — yes** | `audit_logs` has no delete path; DML revoked (`00071:153–154`); immutability trigger (`00011`) |
| Editing a record preserves history | **FACT — yes** | deferred `audit_row_change` before/after; old→new snapshots in the financial RPCs |
| STAFF forges the audit actor | **Blocked** | actor bound to `auth.uid()` in `write_audit`; direct audit DML revoked |
| STAFF forges `audit_logs.company_id` | **Blocked** | column written only by the definer function; INSERT privilege revoked |
| Timelines leak another company's activity | **Blocked** | company-scoped SELECT policies (`00068`) + the 4U cross-company assertion |

UNKNOWN: whether an ADMIN-initiated destructive action can remove an audit row through any indirect path. No
such path exists in the migration source, but a live-DB `pg_policies`/trigger check was outside this read-only
pass.

---

## 23. Naming / Terminology Accuracy

| Term | Where | Verdict |
|---|---|---|
| "Staff: read-only" | `components/payment/actions.tsx:42` | **Stale vs the new contract** — STAFF should be able to record/edit payments (M8/M9) |
| `requireAdmin` on normal operations | 9 services, 6 pages, 2 action files | **Stale** — should be the company-member gate for the 15 class-A operations |
| `isAdmin` on create/edit controls | 15+ UI surfaces (§17) | **Stale** — should reflect "STAFF may do normal work" |
| `adminOnly` nav entry for Land Registration | `components/layout/nav.ts` | **Stale** — land-registration *creation* is class A |
| `ADMIN_ONLY_PATHS` incl. `/customers/new`, `/bmrs/new`, `/properties/new`, `/financial/payments/new`, `/financial/settlements/new` | `proxy.ts:11–27` | **Stale** — those are normal operations |
| `ADMIN_ONLY_DYNAMIC_PATHS` incl. `payments/[id]/edit`, `bmrs/[id]/link-plot` | `proxy.ts:21–25` | **Stale** for those two; `bmrs/[id]/cancel` is correct |
| Company vocabulary (`company_id`, `current_company_id`, `is_company_admin`, `require_company_member`) | `00066`–`00071` | **Accurate and consistent** |
| "ADMIN controls the system" | `BUSINESS_RULES.md:182` | **Ambiguous** — defensible as "controls destructive actions", misleading as "only ADMIN may transact" |
| "staff read operational data; admin write" | `docs/BACKEND_ARCHITECTURE.md:391` | **Stale** — the DB now allows company-scoped writes for STAFF on normal operations |
| "customerService.create/update — admin RLS insert/update" | `docs/BACKEND_ARCHITECTURE.md:145,259` | **Stale** in the same way (service still admin, RLS no longer admin-only) |
| "14 financial functions … require an active ADMIN" | `docs/DATABASE_IMPLEMENTATION_REPORT.md:56` | **Stale** — 15 functions moved to the company-member path in `00070` |

INFERENCE: docs and UI labels describe the *pre-4T* model. This is naming/documentation debt that resolves when
the product layer is converted, not a database defect.

## 24. Verification Evidence Inventory (logs and suites)

| Artifact | Scope | Recorded result |
|---|---|---|
| `tests/batch4t/REPORT.md` + `replay-final-verified.log` | 00068–00070: RLS read foundation, company write, 15 RPC conversions, 86 classic assertions | PASS |
| `tests/batch4u/REPORT.md` + `run-suite.log` | 00071 activity history: company-scoped audit, timelines, spoofing attempts, 26 assertions | PASS |
| `supabase/tests/company_staff_normal_operations_test.sql` | RPC-level STAFF-vs-ADMIN behaviour | source reviewed; executed in 4T |
| `supabase/tests/company_isolation_test.sql` | 60 cross-company assertions | source reviewed; executed in 4T/4U |
| `supabase/tests/security_rls_test.sql` | destructive-column / RLS denials | source reviewed |
| `supabase/tests/profile_self_escalation_test.sql` | role-escalation denial | source reviewed; executed in 4T |
| `tsc-*.txt` (repo root, untracked) | TypeScript probes from earlier batches | not part of this audit |
| `require_admin(` / `require_company_member(` greps | every RPC body across all migrations | reconciled in §4/§5 |
| `requireAdmin` / `requireStaff` greps over `app/actions` + `lib/services` | product gates | reconciled in §7/§8 |
| `isAdmin` / `adminOnly` / `role ===` greps over `app` + `components` | UI gates | reconciled in §17/§18 |
| `.insert/.update/.delete/.rpc` greps over `lib/repositories` | mutation census | reconciled in §9 |
| `proxy.ts` path lists | routing-level ADMIN redirects | reconciled in §10 |

FACT: this batch executed **no** test, no migration and no database command — every statement above is a static
code reading plus the cited 4T/4U logs. `git status` was inspected only to confirm this audit introduced no
mutation.

---

## 25. Final Classification, Blockers and Recommended Next Batch

**Verdict per requirement (FACT-based):**

| Client requirement | Database layer | Product layer | Overall |
|---|---|---|---|
| STAFF can do normal business operations (add customers, create BMRs, add properties, record payments, edit operational data, allowed financial ops) | **PASS** (15 RPCs on `require_company_member`; company RLS INSERT/UPDATE) | **FAIL** (18 `requireAdmin` service methods, 6 ADMIN pages, 15+ `isAdmin` UI controls, proxy redirects) | **C — architecture issue remains** |
| STAFF cannot delete / cancel / refund / reverse / void / permanently remove / restore / purge / destructive | **PASS** (all destructive RPCs keep `require_admin`; delete policies `is_company_admin`; state guards) | **PASS** (all destructive UI is ADMIN-only; proxy paths) | **PASS** |
| ADMIN controls destructive actions | **PASS** | **PASS** | **PASS** |
| ADMIN sees all company activity | **PASS** (`audit_logs_select_company`, company-stamped audit, immutability) | **PASS** (`/activity` + `/audit-logs` ADMIN-only; timeline panels) | **PASS** |
| No privilege escalation / forged actor / forged company / cross-company read | **PASS** | **PASS** (fail-closed) | **PASS** |

**Classification: C — Architecture issue remains.** Not D (no security regression: every mismatch is
fail-closed, and no destructive capability is reachable by STAFF). Not B (the gap is not cosmetic — all 15
class-A operations, 18 service methods, 6 routes and the land-registration module are unreachable for STAFF, so
the core client requirement "STAFF can do normal work like ADMIN" is not met in the shipped product).

**Blockers (product-acceptance, not security):**

1. **B-1** — 18 normal-operation service methods are ADMIN-gated (§8), so STAFF cannot perform any contract
   operation through the app even though the DB permits it.
2. **B-2** — 6 normal-operation routes are `requireAdmin` and/or listed in `ADMIN_ONLY_PATHS` /
   `ADMIN_ONLY_DYNAMIC_PATHS` (§10, §23): `/customers/new`, `/bmrs/new`, `/properties/new`,
   `/financial/payments/new`, `/financial/settlements/new`, `/financial/payments/[id]/edit`,
   `/bmrs/[id]/link-plot`.
3. **B-3** — 15+ create/edit UI controls and the 4 `financial-edit.ts` actions are `isAdmin`-gated; the banner
   literally tells STAFF the product is read-only (§17, §23).
4. **B-4** — the land-registration module is uniformly ADMIN (nav + proxy + pages + service) while
   `create_land_registration` is class A at the database (§10, §20 M16).
5. **B-5** — documentation and UI copy still describe the pre-4T "staff read-only" model
   (`BACKEND_ARCHITECTURE.md:145,259,391`; `DATABASE_IMPLEMENTATION_REPORT.md:56`;
   `components/payment/actions.tsx:42`).

**Non-blockers / accepted:** documents and export remain ADMIN-only; `bmrs/[id]/cancel` correctly ADMIN;
`transfer_ownership` retired; ADMIN MFA enrolment enforced (`proxy.ts:217`, `lib/server/auth.ts:73`).

**Recommended next batch (NOT started now): Batch 4W — "App-layer conversion for STAFF normal operations".**
Suggested scope, in order:

1. Replace `requireAdmin()` with the company-member/`requireStaff` gate in exactly the 18 normal-operation
   service methods identified in §8, leaving the destructive methods (`cancel`, `bounce`, `refund`,
   `cancelRefund`, `cancelSettlement`, `voidCharge`, `remove*`, `restore`, `purge`, `promote`, `export`,
   document upload) untouched.
2. Switch the four `financial-edit.ts` actions and `landRegistration.service.create`/edits to the staff gate.
3. Un-gate the class-A create/edit controls in the UI (`isAdmin` → role-aware capability that still hides
   destructive controls), and remove `/customers/new`, `/bmrs/new`, `/properties/new`,
   `/financial/payments/new`, `/financial/settlements/new`, `/financial/payments/[id]/edit`,
   `/bmrs/[id]/link-plot`, `/land-registration` from the proxy ADMIN lists and the nav `adminOnly` set.
4. Update `components/payment/actions.tsx` copy and the stale doc lines in §23.
5. Re-run `company_staff_normal_operations_test.sql`, `company_isolation_test.sql`, `security_rls_test.sql`,
   `profile_self_escalation_test.sql`, plus a browser smoke test of a STAFF session performing M1–M16 and a
   STAFF session being refused for every §5 destructive action.

**Constraint honoured:** this batch performed no edits outside `tests/batch4v/REPORT.md`, no migration, no
database command, no seed change and no git mutation, and did not start Batch 4W.

---
