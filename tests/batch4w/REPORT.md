# Batch 4W — STAFF Normal Operations: Application-Layer Enablement

**Scope:** make the product/application layer match the approved client contract that
Batch 4T implemented in the database (migration `00070_company_staff_normal_operations`).

- **STAFF + ADMIN (class A — normal operations):** create/edit customers, create BMRs,
  edit operational BMR data, link plots, add/edit properties and projects, record/edit
  payments, manage installments, manage development + registration charges, early
  settlement, financial corrections, create land registrations, shared company CRM/data.
- **ADMIN only (class B — destructive/administrative):** delete, remove, cancel, refund,
  reverse, void, bounce, purge/restore trash, document writes, activity/audit surfaces,
  data export, role/company administration.

**Not changed (hard constraints honoured):** database permission model, `require_admin()`
destructive gates, RLS, MFA, ownership/company architecture. See §10.

Architecture preserved: `Browser UI → Server Action → Service → Repository → RPC/Postgres`.

---

## 1. Files changed

### 1.1 New files

| File | Purpose |
| --- | --- |
| `lib/permissions.ts` | Single source of truth for the class A/B/administration capability matrix (`capabilitiesFor`, `canPerformNormalOperations`, `canPerformDestructiveOperations`, `canAccessAdministration`). Pure module (no `server-only`) so client components share it. |
| `tests/batch4w/permission_matrix_audit.py` | Static permission-matrix audit (95 assertions, incl. a closed-world Class B allow-list check). |
| `tests/batch4w/staff_browser_verify.py` | STAFF browser verification (headless Chrome/CDP, 35 assertions). |
| `tests/batch4w/admin_browser_verify.py` | ADMIN browser verification incl. MFA login (18 assertions). |
| `tests/batch4w/REPORT.md` | This report. |

### 1.2 Server / service layer

| File | Change |
| --- | --- |
| `lib/server/auth.ts` | Added `requireCompanyMember()` (STAFF or ADMIN, company-scoped). It runs `requireStaff()` first, so MFA obligations and session hardening are untouched. Destructive operations keep `requireAdmin()`. |
| `lib/server/errors.ts` | Error mapping for the company-member gate (authorization failures map to the same user-facing shape as before). |
| `lib/supabase/types.ts` | Typed the company-scoped RPC surface used by the converted services. |
| `lib/services/customer.service.ts` | `create`, `update` → `requireCompanyMember()`; `remove` keeps `requireAdmin()`. |
| `lib/services/bmr.service.ts` | `create`, `linkPlot`, `correctBmrFinancials`, `editBmrPropertyBookingMoney` → company member; `cancel` keeps `requireAdmin()`. |
| `lib/services/project.service.ts` | `create`, `update` → company member; `remove` keeps admin (lifecycle). |
### 1.3 Server actions

| File | Change |
| --- | --- |
| `app/actions/financial-edit.ts` | `devChargeEditAction`, `bmrPropertyBookingMoneyEditAction`, `installmentScheduleEditAction`, `bmrFinancialCorrectionAction` → `requireCompanyMember()`. Validation, reason capture, logging and audit behaviour unchanged. |
| `app/actions/landRegistration.ts` | Creation path → `requireCompanyMember()`; read-only detail payload keeps `requireStaff()`; document attach stays admin-gated. |
| `app/actions/customer.ts`, `bmr.ts`, `payment.ts`, `refund.ts`, `dev-charge.ts`, `installment.ts` | Destructive actions (`remove/restore/purge`, `cancel`, `bounce`, refund cancel) still resolve to `requireAdmin()`; class-A actions delegate to the converted services and no longer block STAFF. |

### 1.4 UI

| File | Change |
| --- | --- |
| `components/layout/nav.ts` | Removed `adminOnly` from Land Registration; Activity/Audit Logs/Trash/Settings remain `adminOnly: true`. |
| `components/layout/AppShell.tsx` | Context quick-actions (New BMR / New Property / Record Payment / New Customer) are class A and now render for STAFF; the `isAdmin` short-circuit was removed. |
| `components/payment/actions.tsx` | Split into `canEdit = isActive` (class A → STAFF + ADMIN) and `canDestructive = isAdmin && isActive` (Bounce / Refund / Cancel payment → ADMIN only). Removed the stale `"Staff: read-only"` copy. |
| `components/refund/actions.tsx` | Kept ADMIN-only cancellation; stale `"Staff: read-only"` replaced with accurate copy. |
| `components/installment/installment-details-dialog.tsx` | `canRecordPayment` no longer requires admin (record payment = class A). |
| `components/installment/installments-table.tsx` | Dropped the `isAdmin` prop chain into the details dialog. |
| `components/registration/registration-charges-table.tsx` | `Edit` → `canEdit` (class A), `Void` → `isAdmin` (class B), in both the desktop table and the mobile card list. |
| `app/(app)/customers/page.tsx`, `customers/[id]/page.tsx` | Create/Edit = `caps.normalOperations`; Remove/Restore/Purge = `caps.destructiveOperations`; documents = `caps.administration`. |
| `app/(app)/properties/page.tsx`, `properties/[id]/page.tsx` | Create/Edit = class A; Remove = class B. |
| `app/(app)/projects/page.tsx`, `projects/[id]/page.tsx` | Create/Edit = class A; Remove = class B (converted from a raw `role === "ADMIN"` comparison to the shared capability module). |
| `app/(app)/bmrs/page.tsx`, `bmrs/[id]/page.tsx` | Create BMR + operational controls = class A; cancel/refund/void/delete = class B. |
| `app/(app)/financial/payments/page.tsx` | "Record Payment" available to STAFF (was admin-only). |
| `app/(app)/financial/settlements/page.tsx` | "New Settlement" now on `caps.normalOperations` (early settlement is `require_company_member` in the DB). |
| `app/(app)/financial/registration-charges/page.tsx` | `canEdit = caps.normalOperations`, `isAdmin = caps.destructiveOperations`. |
| `app/(app)/financial/installments/page.tsx` | Dropped the `isAdmin` gate plumbing (dialog is class A). |
| `app/(app)/ownership/page.tsx` | Land-registration card visible to STAFF; removed the "managed by administrators only" read-only panel. |

### 1.5 Route guards

| File | Change |
| --- | --- |
| `proxy.ts` | ADMIN-only middleware list reduced to the administrative surfaces: `/activity`, `/audit-logs`, `/trash`, `/settings`, and the destructive refund-creation page. Normal-operation pages (`/customers`, `/bmrs`, `/properties`, `/financial/*`, `/land-registration`, `/ownership`, `/projects`) are no longer ADMIN-gated; STAFF is redirected to `/dashboard` only for the admin surfaces above. |
| `lib/services/property.service.ts` | `create`, `update` → company member; `remove` keeps admin (lifecycle). |
| `lib/services/payment.service.ts` | `record`, `edit` → company member; `cancel`, `bounce` keep `requireAdmin()`. |
| `lib/services/settlement.service.ts` | `earlySettle` → company member. |
| `lib/services/devCharge.service.ts` | `create`, `editDevCharge` → company member. |
| `lib/services/registrationCharge.service.ts` | `create`, `update` → company member; `voidCharge` keeps `requireAdmin()`. |
| `lib/services/installment.service.ts` | `editInstallmentSchedule` → company member. |
| `lib/services/landRegistration.service.ts` | `create` → company member; `attachDocument` (document write) keeps `requireAdmin()`. |
| `lib/services/trash.service.ts` | Unchanged — purge/restore remain `requireAdmin()`. |
---

## 2. Permission matrix

### 2.1 Service layer — before (HEAD) vs after (4W)

Generated from `git show HEAD:<file>` vs the working tree (method → gate actually invoked).

| Method | Before | After | Class |
| --- | --- | --- | --- |
| `customer.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `customer.service.ts:update` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `customer.service.ts:remove` | `requireAdmin` | `requireAdmin` | B — destructive |
| `bmr.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `bmr.service.ts:linkPlot` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `bmr.service.ts:correctBmrFinancials` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `bmr.service.ts:editBmrPropertyBookingMoney` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `bmr.service.ts:cancel` | `requireAdmin` | `requireAdmin` | B — destructive |
| `project.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `project.service.ts:update` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `property.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `property.service.ts:update` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `payment.service.ts:record` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `payment.service.ts:edit` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `payment.service.ts:cancel` | `requireAdmin` | `requireAdmin` | B — destructive |
| `payment.service.ts:bounce` | `requireAdmin` | `requireAdmin` | B — destructive |
| `settlement.service.ts:earlySettle` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `devCharge.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `devCharge.service.ts:editDevCharge` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `registrationCharge.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `registrationCharge.service.ts:update` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `registrationCharge.service.ts:voidCharge` | `requireAdmin` | `requireAdmin` | B — destructive |
| `installment.service.ts:editInstallmentSchedule` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `landRegistration.service.ts:create` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `landRegistration.service.ts:attachDocument` | `requireAdmin` | `requireAdmin` | B — destructive (document write) |
| `financial-edit.ts:devChargeEditAction` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `financial-edit.ts:bmrPropertyBookingMoneyEditAction` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `financial-edit.ts:installmentScheduleEditAction` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `financial-edit.ts:bmrFinancialCorrectionAction` | `requireAdmin` | `requireCompanyMember` | A — normal |
| `trash.service.ts` (purge + restore) | `requireAdmin` | `requireAdmin` | B — destructive |
| lifecycle `remove` (customer/project/property) | `requireAdmin` | `requireAdmin` | B — destructive |

**28 methods converted to the company-member gate; every destructive method retains
`requireAdmin()`.**

### 2.2 Product surface

| Capability | STAFF before | STAFF after | ADMIN before | ADMIN after |
| --- | --- | --- | --- | --- |
| Create/edit customer | hidden | allowed | allowed | allowed |
| Create BMR / link plot | hidden | allowed | allowed | allowed |
| Edit operational BMR data | hidden | allowed | allowed | allowed |
| Add/edit property & project | hidden | allowed | allowed | allowed |
| Record/edit payment | hidden | allowed | allowed | allowed |
| Installments (view + record payment from dialog) | gated | allowed | allowed | allowed |
| Edit development / registration charge | hidden | allowed | allowed | allowed |
| Early settlement | hidden | allowed | allowed | allowed |
| Create land registration | hidden | allowed | allowed | allowed |
| Customers/BMRs/Properties/Payments pages | allowed (view) | allowed | allowed | allowed |
| Delete/remove customer, property, project | blocked | blocked | allowed | allowed |
| Cancel BMR / payment | blocked | blocked | allowed | allowed |
| Refund (create + cancel) | blocked | blocked | allowed | allowed |
| Void registration charge | blocked | blocked | allowed | allowed |
| Bounce cheque | blocked | blocked | allowed | allowed |
| Trash purge/restore | blocked | blocked | allowed | allowed |
| Activity feed / audit log / settings / role admin | blocked | blocked | allowed | allowed |
| Document attach/remove | blocked | blocked | allowed | allowed |
---

## 3. Service changes

Classification method used for every function (not a blind find/replace):

1. **Class A (normal operation)** — the RPC behind it runs under
   `require_company_member()` (Batch 4T/00070) and the change only creates or edits
   non-destructive operational data ⇒ gate becomes `requireCompanyMember()`.
2. **Class B (destructive/administrative)** — the RPC still calls `require_admin()`,
   or the operation deletes/voids/reverses money or writes documents ⇒ gate stays
   `requireAdmin()`.
3. **Read-only** — `requireStaff()` (any company member) unchanged.

`requireCompanyMember()` is implemented as `requireStaff()` + company-membership
assertion, so it can only ever be *less* restrictive than `requireAdmin()`; it never
bypasses MFA, session or company scoping. No service calls a repository/RPC directly
without a gate.

Key structural changes:

- `customer.service.ts` — `create`/`update` converted; `remove` untouched (lifecycle,
  trash-eligible = destructive).
- `bmr.service.ts` — `create`, `linkPlot`, `correctBmrFinancials`,
  `editBmrPropertyBookingMoney` converted; `cancel` untouched. Operational BMR editing
  therefore works for STAFF while cancellation stays ADMIN.
- `payment.service.ts` — `record`/`edit` converted; `cancel`/`bounce` untouched, so the
  STAFF UI cannot reach a money-reversing path (the RPC would reject it regardless).
- `registrationCharge.service.ts` — `create`/`update` converted; `voidCharge` untouched.
- `landRegistration.service.ts` — creation converted; `attachDocument` (document write)
  untouched (ADMIN), matching the DB's document policies.
- `settlement.service.ts` — `earlySettle` converted (money *collection*, not reversal).

## 4. Server actions

- Every class-A action now calls `requireCompanyMember()` (or delegates to a
  company-member-gated service), so STAFF reaches the service layer.
- Destructive actions still call `requireAdmin()` (or delegate to an admin-gated
  service/RPC) — STAFF gets a mapped `AuthorizationError`, not a silent success.
- Validation, `reason` capture, request logging (`createLogger`/`newRequestId`),
  `mapError`, and audit behaviour are unchanged; no action bypasses the service layer.
- Read-only detail actions (`installment`, `dev-charge`, `refund`,
  `registration-charge`, land-registration form helper) keep `requireStaff()`: every
  company member may read shared company data, and RLS still scopes the rows.

## 5. UI changes

- **Stale "Staff read-only" wording removed** from `components/payment/actions.tsx`
  and `components/refund/actions.tsx`; the audit asserts no such wording remains
  anywhere under `app/` or `components/`.
- **PaymentActions split** — the previous single `canMutate = isAdmin && …` gate hid
  the class-A *Edit* control from STAFF. Now `Edit` renders for any company member on an
  ACTIVE payment of an ACTIVE BMR, while `Bounce cheque`, `Refund` and
  `Cancel payment` render only for ADMIN. Locked payments (ACTIVE payment on a
  COMPLETED/CANCELLED BMR) still show the "Finalized" pill and no controls for anyone.
- **Registration charges table** — `Edit` on `canEdit` (class A, both roles), `Void`
  on `isAdmin` (class B), in the desktop table *and* the mobile card list.
- **Installment details dialog** — "Record payment" no longer requires admin.
- **Installment schedule edit** — the edit action is reachable for both roles; the
  dialog/sheet validates and the service re-checks.
- **Context quick-actions** in `AppShell` (New BMR / New Property / Record Payment /
  New Customer) render for STAFF.
- **Capability wiring** is centralised on `lib/permissions.ts`
  (`capabilitiesFor(role)`), so pages can no longer drift from the backend
  classification. Two pages that still used a raw `role === "ADMIN"` comparison
  (`projects/page.tsx`, `projects/[id]/page.tsx`) were migrated to the shared module.

## 6. Route changes

- `proxy.ts`: the ADMIN-only allow-list now contains only administrative/destructive
  surfaces (activity, audit logs, trash, settings, refund creation). Normal-operation
  routes are open to any authenticated company member (`requireStaff` lifecycle
  unchanged, MFA/`aal` handling unchanged).
- `components/layout/nav.ts`: Land Registration no longer `adminOnly`; Activity /
  Audit Logs / Trash / Settings stay `adminOnly: true`.
- Page guards: normal-operation pages (`customers*`, `bmrs*`, `properties*`, `projects*`,
  `financial/*`, `land-registration*`, `ownership`) use `requireStaff()` /
  `capabilitiesFor(...)`. Administrative pages keep their ADMIN guard.
- Activity management, trash and role management intentionally remain ADMIN-only, per
  the approved contract.
---

## 7. Tests

All commands run from `e:\real-estate-management-system`.

| Suite | Command | Result |
| --- | --- | --- |
| Static permission-matrix audit | `python tests\batch4w\permission_matrix_audit.py` | **95 passed / 0 failed** |
| STAFF browser verification | `python tests\batch4w\staff_browser_verify.py` | **35 passed / 0 failed** |
| ADMIN browser verification | `python tests\batch4w\admin_browser_verify.py` | **18 passed / 0 failed** |
| DB replay + focused suites | `pwsh -File tests\batch4u\replay_migrations.ps1` | **PASS** (see below) |

### 7.1 Static audit (`permission_matrix_audit.py`) — 95 assertions

- **Service layer** — every class-A method asserts its gate is
  `requireCompanyMember`/`requireStaff`; every class-B method asserts `requireAdmin`
  (or an admin-gated RPC behind it); every audited service still declares a gate.
- **Closed-world check** — every `export async function` in `lib/services/*.service.ts`
  that still calls `requireAdmin()` must appear in the explicit Class B allow-list
  (20 entries: cancel/void/refund/bounce, lifecycle removal + removal-dependency
  previews, trash purge/restore, document writes, admin export, role promotion). Any new
  admin-gated service export fails the audit, so a future batch cannot silently
  re-restrict a normal operation.
- **Server actions** — class-A actions are not admin-gated; destructive actions are
  admin-gated (or delegate to an admin-gated service).
- **Route guards** — `proxy.ts` contains no normal-operation path in its ADMIN-only
  list while all administrative paths remain; nav labels are role-correct;
  12 normal-operation pages contain no `requireAdmin`; class-A list pages use
  `capabilitiesFor(...)`; destructive detail-page controls use `destructiveOperations`.
- **UI** — no stale `Staff: read-only` wording anywhere; `PaymentActions` edit is
  independent of `isAdmin`; destructive clusters still role-gated.
- **Activity** — writes go through the `write_audit` RPC, reads through
  `record_activity`; no page or component inserts into `audit_logs`.

### 7.2 Test coverage of the required STAFF/ADMIN matrix

| Requirement | Evidence |
| --- | --- |
| STAFF: create customer | static `customer.service.ts:create` = company member; browser `customers/new` reachable + "New Customer" visible |
| STAFF: edit customer | static `update` = company member; `customers/[id]` Edit on `caps.normalOperations` |
| STAFF: create BMR | static `bmr.service.ts:create`; browser `/bmrs/new` reachable + "New BMR" |
| STAFF: edit BMR allowed fields | static `correctBmrFinancials` / `editBmrPropertyBookingMoney` / `installmentScheduleEditAction` |
| STAFF: record payment | static `payment.service.ts:record`; browser "Record Payment" + payment detail "Edit" visible |
| STAFF: edit installment schedule | static `installment.service.ts:editInstallmentSchedule` = company member; dialog reachable without admin gate |
| STAFF: create property | static `property.service.ts:create`; browser `/properties/new` + "New Property" |
| STAFF: create land registration | static `landRegistration.service.ts:create`; browser `/land-registration` reachable |
| STAFF: early settlement | browser "New Settlement" visible for STAFF; `earlySettle` = company member |
| STAFF FAIL: delete / cancel / refund / reverse / void / bounce / purge | static class-B gates retain `requireAdmin`; browser proves no Refund / Cancel payment / Bounce cheque / Void control, `/financial/refunds/new` redirects STAFF to `/dashboard`, `/trash` redirects to `/dashboard` |
| ADMIN: destructive workflows | browser `admin_browser_verify.py` (MFA login) sees Edit + Refund + Cancel payment + Bounce cheque on an ACTIVE-BMR payment, reaches `/trash`, `/activity`, `/audit-logs` and `/financial/refunds/new` |
| Isolation: Company A cannot access Company B | `company_isolation_test.sql` — **ALL 60 COMPANY ISOLATION TESTS PASSED** (includes "Company B STAFF sees its company activity but ZERO Company A activity") |

### 7.3 Database regression (nothing in the DB model was changed)

`tests/batch4u/replay_migrations.ps1` replays the harness plus every migration
`00001 → 00071` into a throwaway `postgres:15` container, seeds it and runs the focused
suites:

- `company_isolation_test.sql` → **ALL 60 COMPANY ISOLATION TESTS PASSED**
- `security_rls_test.sql` → **ALL 19 SECURITY RLS TESTS PASSED**
- `company_staff_normal_operations_test.sql` → **ALL 86 COMPANY STAFF NORMAL OPERATION TESTS PASSED**
  (includes "STAFF can run a BMR financial correction")
- `company_activity_test.sql` → file not present in this repo (`SKIP`); the activity
  assertions are covered inside the isolation and normal-operations suites
  ("STAFF sees its company ACTIVITY and is not company ADMIN", "audit is company-scoped",
  "staff sees shared company business data and its company's audit activity")
- Final line: **`BATCH 4U REPLAY + FOCUSED SUITES: PASS`**

### 7.4 Type check

`node node_modules/typescript/bin/tsc --noEmit` reports **no errors in any 4W-touched
file** (`lib/permissions.ts`, `lib/server/auth.ts`, `lib/services/*`, the converted
pages/components). The remaining errors are pre-existing in generated-type consumers
(`lib/repositories/notification.repository.ts`, `devCharge.repository.ts`,
`installment.repository.ts` — stale view/table typings) plus one pre-existing
---

## 8. Browser verification

Headless Chrome via CDP against the running dev server (`http://localhost:3000`),
mirroring the existing `tests/settlement-runtime-verify.py` harness.

### 8.1 STAFF (`staff@rems-dev.test`) — 35/35 PASS

**Reachability (no proxy redirect):** `/customers`, `/customers/new`, `/bmrs`,
`/bmrs/new`, `/properties`, `/properties/new`, `/financial/payments`,
`/financial/payments/new`, `/financial/installments`, `/financial/dev-charges`,
`/financial/registration-charges`, `/financial/settlements`, `/land-registration`,
`/projects`, `/ownership`.

**Class-A controls visible:**
- `customers`: "New Customer" button
- `bmrs`: "New BMR" quick action
- `properties`: "New Property"
- `payments`: "Record Payment"
- `installments`: table rendered, details dialog reachable (no admin gate)
- `settlements`: "New Settlement"
- `registration charges`: "Edit" present (32 rows)

**Class-B controls hidden / blocked:**
- payment detail (first ACTIVE payment whose BMR is still ACTIVE): "Edit" visible,
  but **no** `Refund`, **no** `Cancel payment`, **no** `Bounce cheque`
- `/financial/refunds/new` → redirected to `/dashboard`
- registration charges: **no** "Void" control (0 buttons)
- `/trash`, `/activity`, `/audit-logs` → redirected to `/dashboard`

**Console health:** no fatal console errors during the STAFF session.

> Note: ACTIVE payments on COMPLETED BMRs are valid-but-locked; the suite skips them
> (that is correct behaviour, verified by the "Finalized" pill).

### 8.2 ADMIN (`admin@rems-dev.test`, TOTP MFA solved) — 18/18 PASS

**Normal operations still available:** `/customers`, `/customers/new`, `/bmrs`,
`/properties`, `/financial/payments`, `/financial/installments`,
`/financial/registration-charges`.

**Destructive controls available:** on an ACTIVE payment of an ACTIVE BMR the detail
page shows `Edit`, `Refund`, `Cancel payment`, `Bounce cheque`; `/financial/refunds/new`
is reachable (not redirected).

**Administrative surfaces available:** `/trash`, `/activity`, `/audit-logs` all load.

**Console health:** no fatal console errors during the ADMIN session.

### 8.3 Verification notes

- Control detection uses exact control text (`Edit`, `Refund`, `Cancel payment`,
  `Bounce cheque`, `Void`) so status words such as "Refunded" or the "Voided" filter
  chip cannot produce false positives.
- Page content is read only after a page-specific marker appears
## 9. Activity verification

- No UI code inserts audit rows: the static audit asserts zero
  `.from('audit_logs').insert(...)` usage under `app/` and `components/`.
- All writes flow through the `write_audit` RPC and the database triggers installed by
  migration `00071_activity_history`, so the new STAFF-triggered changes are recorded
  without any application change (the triggers fire on the tables regardless of which
  company member wrote).
- The company Activity feed and the per-record timeline read through
  `record_activity(...)` / the company activity RPCs; RLS scopes rows to the caller's
  company.
- DB-level proof (replay): "STAFF sees its company ACTIVITY (Batch 4U company scope,
  00071) and is not company ADMIN", "audit is company-scoped: Company B STAFF sees its
  company activity but ZERO Company A activity", "staff sees shared company business
  data and its company's audit activity (4U)".
- Because STAFF now reaches the services, their approved actions appear in the record
  timeline and the company feed with the correct actor automatically — there is no
  manual activity insertion anywhere in the UI (and the static audit enforces that).

## 10. Security verification

**Unchanged by design (verified):**

| Control | Status |
| --- | --- |
| Database permission model (`require_company_member` / `require_admin`, 00070) | Unchanged — no migration edited |
| Destructive RPC gates (`cancel_bmr`, `cancel_payment`, `bounce_cheque`, `refund_payment`, `cancel_refund`, `void_registration_charge`, lifecycle/purge, document writes) | Unchanged — services still call `requireAdmin()`, and the RPCs still call `require_admin()` |
| RLS policies | Unchanged — `security_rls_test.sql` (19/19) and `company_isolation_test.sql` (60/60) pass |
| MFA | Unchanged — `requireCompanyMember()` calls `requireStaff()` first, so `aal`/MFA enforcement is untouched; the ADMIN browser run still exercises the MFA challenge |
| Ownership / company architecture | Unchanged — no repository or migration that sets `company_id`/`owner_id` was modified |
| Trash purge/restore | Unchanged — `trash.service.ts` still `requireAdmin()` |

**Residual `requireAdmin()` inventory (all verified as class B / administrative):**

| Layer | Location | Operation | Justification |
| --- | --- | --- | --- |
| service | `bmr.service.ts:cancel` | cancel BMR | destructive |
| service | `customer.service.ts:remove` | delete customer | destructive |
| service | `customer.service.ts:getCustomerDependencies` | dependency preview feeding the delete dialog | destructive flow |
| service | `payment.service.ts:cancel` / `bounce` | cancel / bounce payment | destructive |
| service | `refund.service.ts:create` / `cancel` | refund money / cancel refund | destructive |
| service | `registrationCharge.service.ts:voidCharge` | void charge | destructive |
| service | `project.service.ts:remove` / `getProjectDependencies` | delete project + preview | destructive |
| service | `property.service.ts:remove` | delete property | destructive |
| service | `removal.service.ts:getRemovalDependencies` / `removeEntity` | delete/purge entity | destructive |
| service | `trash.service.ts:restoreDeleted` / `purgeDeleted` | trash restore / purge | destructive |
| service | `document.service.ts:attachCustomerDocument` / `attachBmrDocument` | document writes | administrative |
| service | `landRegistration.service.ts:attachDocument` | deed document write | administrative |
| service | `export.service.ts:createAdminDataExport` | data export | administrative |
| service | `profile.service.ts:promoteStaffToAdmin` | role administration | administrative |
| action | `app/actions/refund.ts` (create + cancel) | refund money / cancel refund | destructive |
| route | `app/(app)/activity/page.tsx` | company activity feed | administrative |
| route | `app/(app)/audit-logs/page.tsx` | audit log | administrative |
| route | `app/(app)/trash/page.tsx` | trash management | administrative |
| route | `app/(app)/bmrs/[id]/cancel/page.tsx` | cancel BMR | destructive |
| route | `app/(app)/financial/refunds/new/page.tsx` | create refund | destructive |
| api | `app/api/documents/upload/route.ts` | document write | administrative |
| api | `app/api/land-registrations/documents/upload/route.ts` | deed document write | administrative |

Nothing in this inventory is a STAFF normal operation; the audit's closed-world check
fails the build if that ever changes. Every converted operation is still
authorised at the service layer *and* at the RPC/RLS layer, so showing or hiding a
control can only improve UX — it can never widen permissions. A STAFF user who crafts a
destructive request passes no additional gate: the service rejects it and the RPC would
reject it again.

**Isolation:** `company_isolation_test.sql` proves Company B's STAFF sees none of
Company A's data or activity. The browser runs were executed in the seeded company
(`78554339-…`), where both accounts share one company dataset (the Batch 4S shared-data
model).

## 11. Reproducing this batch

```pwsh
# 1. static permission matrix
python tests\batch4w\permission_matrix_audit.py

# 2. browser verification (dev server must be running on :3000)
python tests\batch4w\staff_browser_verify.py
python tests\batch4w\admin_browser_verify.py

# 3. database regression (throwaway postgres:15 container, harness + 00001..00071 + seed)
pwsh -File tests\batch4u\replay_migrations.ps1
```

## 12. Notes and open items

- `tests/batch4u/replay_migrations.ps1` reports `SKIP (missing)` for
  `company_activity_test.sql`: that suite file does not exist in the repository. The
  Batch 4U activity behaviour is nevertheless asserted inside the isolation and
  normal-operations suites that do run.
- Batch 4V's audit marked the application layer as failing; every item it identified
  (services, actions, routes, UI controls) is addressed above and re-verified here.
- Pre-existing type-check noise in
  `lib/repositories/{notification,devCharge,installment}.repository.ts` comes from
  Supabase generated types that lag the database views/tables
  (`v_installments_with_payment_state`, `v_development_charges_with_payment_state`,
  `notification_preferences`). It predates Batch 4W and is unrelated to permissions; it
  is recorded rather than silently changed, to keep this batch scoped.
- No `git reset`, `git add .`, commit or push was performed; Batches 4S/4T/4U/4V are
  preserved as-is. Batch 4X was not started.
  (`Payment details`), avoiding the navigation race in `readyState` polling.
`components/bmr/tabs.tsx` comparison that exists unchanged at `HEAD`.