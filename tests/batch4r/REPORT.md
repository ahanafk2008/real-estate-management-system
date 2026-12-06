# Batch 4R — Shared-Company ERP Conversion: Architecture / Security / Design Audit

**Status:** `AUDIT COMPLETE — READ-ONLY. NOTHING IMPLEMENTED.`
**Mode:** READ-ONLY architecture/security/design audit. No application code, migration, RPC, RLS
policy, test, documentation, package file, configuration or git state was modified. Nothing
committed or pushed. This report is the single deliverable (new file, consistent with the prior
read-only audit batches 4I–4Q, whose reports are also files under `tests/batchN/`).
**Date:** 2026-09-18
**New client requirement under audit:** the product is a **shared company ERP** — all ADMIN and
STAFF users of a company work with the same business data; STAFF performs normal (including
financial) operations; only destructive/cancellation/reversal operations remain ADMIN-only; every
important record keeps a person-attributed Activity history; ADMIN gets a company-wide Activity view.

**Method:** every claim below was traced through UI → Server Action → Service → Repository → RPC →
RLS/DB guard in the actual working tree (commit `20f1e21` + uncommitted working-tree changes, which
are preserved untouched). Stale `.kilo/worktrees/*` duplicates were excluded. Prior verified audit
batches (4I–4M, 4O–4Q) are cited as prior evidence, not re-experimented.

**Key labels used throughout:**
- **FACT** — directly verified in code/migrations/tests/docs in this repository.
- **RECOMMENDATION** — proposed design for the future implementation (not present today).
- **FLAG** — ambiguity that requires a client/product decision before implementation.

---

## 1. Executive Summary

The current system is a **deliberate personal ERP**: since migrations 00020–00024 (commit
`fe2948c` "feat: convert ERP to personal user workspaces", tag `personal-erp-20260826`), every
business row carries a NOT NULL `owner_id`, every RLS policy filters `owner_id = auth.uid()`,
every mutating RPC calls `require_admin()` **and** an `owns_*()` ownership check bound to
`auth.uid()`, and every service method calls `requireAdmin()`. Under this model, **two ADMIN
users of the "same company" cannot see each other's data at all**, and STAFF is effectively a
non-operational role: it owns zero rows, has no creation path through the app (every service
mutation is `requireAdmin()`), and its documented meaning post-00062 is "a not-yet-promoted
signup of its own personal ERP" (verified in Batch 4M).

The new client requirement is the **exact inverse** of this model on three axes:

| Axis | Today (personal ERP) | Required (shared company ERP) |
|---|---|---|
| Visibility | `owner_id = auth.uid()` — nobody sees anyone else's rows | All company members see company records |
| STAFF mutations | Blocked at app + DB (`requireAdmin()` + `require_admin()`) | Allowed for normal ops, incl. financial |
| Destructive ops | Owner's ADMIN (= the user) can run them | ADMIN-only, DB-enforced |

Critically, **there is no company/organization/tenant boundary anywhere in the database** — no
`organization_id`, `company_id`, `tenant_id`, `team_id`, membership table, or staff-assignment
column exists (FACT; re-verified in §7). The only multi-user construct ever discussed was a
`workspaces` table in legacy dev scripts, and no such table exists in any migration. Replacing
`owner_id = auth.uid()` with "everyone sees everything" without first introducing a company
boundary would be a **cross-tenant data breach** in any multi-company deployment and is the single
largest production risk in this conversion (§7, §14).

**Good news:** the audit found a sound foundation to build on. The immutable `audit_logs` trail
(00010/00024) already records `actor_id` (bound to `auth.uid()` in-transaction), `action`,
`entity_type`, `entity_id`, `summary`, and `old_values`/`new_values` — everything the required
Activity UI needs (§11). The ADMIN Audit Logs screen already resolves actors to real person names
(`Rahim Ahmed`, not "STAFF") via `v_profile_directory` (00052), which is the safest canonical
identity source and must not be duplicated (§11.4). The RPC architecture (SECURITY DEFINER +
`require_admin` + `owns_*` + `write_audit` in-transaction) is exactly where the new
company-boundary and destructive-action guards belong, so the conversion is an **exchange of
predicates** (`owner_id = auth.uid()` → company membership), not a rewrite.

The report classifies every affected artifact (§6), produces the full permission/destructive/
financial matrices from the actual RPC inventory (§5, §8–§10), designs the Activity architecture
on top of the existing audit trail without a second source of truth (§11), and breaks the future
work into small safe batches with a verification plan (§15–§16). No changes are made now.
---

## 2. Current Architecture (FACTS, with exact references)

### 2.1 Data ownership model

| Artifact | Reference | Behavior |
|---|---|---|
| `owner_id` columns | `supabase/migrations/00020_owner_id_columns.sql` | NOT NULL `owner_id` on **root tables**: `projects`, `properties`, `customers`, `bmr_accounts`, `land_registrations`, `audit_logs`, `deleted_records` (+ indexes). Derived tables inherit ownership via parent FK. |
| Immutability + default | `supabase/migrations/00021_owner_id_immutable.sql` | `owner_id` defaults to `auth.uid()` on insert; immutable after creation on `bmr_accounts` ("a BMR cannot be transferred between users"); `bmr_accounts_guard` (00011, extended) treats `owner_id` as immutable. |
| Per-user RLS | `supabase/migrations/00022_rls_per_user.sql` | Every business-table policy rewritten to `owner_id = auth.uid()` (root tables) or parent-owner subqueries (derived tables: `nominees`, `bmr_properties`, `installments`, `development_charges`, `payments`, `payment_allocations`, `refunds`, `refund_allocations`, `ownership_history`, `customer_documents`, `bmr_documents`, `registration_charges` (00036), `customer_phone_numbers` (00038), `financial_adjustments` (00039), `land_registration_plots` (00055)). Old role-based read model (`is_staff()` select / `is_admin()` write, 00013) **dropped**. |
| Ownership helpers | `supabase/migrations/00023_owner_helpers.sql` | `owns_bmr / owns_customer / owns_project / owns_property / owns_land_registration / owns_deleted_record / owns_source_row` — SECURITY DEFINER, all `… and owner_id = auth.uid()`. |
| RPC re-authorization | `supabase/migrations/00024_financial_functions_owner_check.sql` | **Every** mutating RPC re-created with `v_actor := public.require_admin(p_actor_id)` at the top **plus** `owns_*` checks per entity; `write_audit` re-created to stamp `owner_id = auth.uid()` and reject any actor ≠ `auth.uid()`. |
| Per-user uniqueness/numbering | `supabase/migrations/00028_unique_constraints_per_user.sql`, `00029_bmr_per_user_sequence.sql` | Unique indexes are per-user (e.g. `uq_bmr_number_per_user on (owner_id, bmr_number)`); the **global** `uq_bmr_number` index was deliberately dropped in 00029 — two users can both have BMR-100. |
| Per-user storage | `supabase/migrations/00025_storage_per_user.sql` | Storage policies scoped to per-user path prefixes. |
| Signup model | `supabase/migrations/00026_profile_autocreate.sql`, `00062_signup_default_role_staff.sql` | New signup → **only** a `profiles` row, role **STAFF** by default; "no business rows" per 00026's own comment. |
| Executable spec | `supabase/tests/security_rls_test.sql:15-17`, `supabase/tests/personal_erp_isolation_test.sql`, `supabase/tests/personal_erp_bmr_numbering_test.sql` | "every user is the admin of their own ERP; there is no shared company dataset"; proves cross-user invisibility of rows, audit logs, and RPCs. |
### 2.2 Application layers

- **Route guard (UX-only):** `proxy.ts` — `ADMIN_ONLY_PATHS` (`/land-registration`, `/audit-logs`,
  `/trash`, `/customers/new`, `/bmrs/new`, `/properties/new`, `/financial/payments/new`,
  `/financial/refunds/new`, `/financial/settlements/new`) and `ADMIN_ONLY_DYNAMIC_PATHS`
  (`/financial/payments/{id}/edit`, `/bmrs/{id}/cancel`, `/bmrs/{id}/link-plot`). The file's own
  header states this is UX-only routing, never the enforcement layer.
- **App gate:** `lib/server/auth.ts` — `requireStaff()` = authenticated + active profile + MFA
  satisfied; `requireAdmin()` = `requireStaff()` + `role === "ADMIN"` + **mandatory enrolled MFA**
  (`MfaRequiredError`; `proxy.ts` routes non-enrolled admins to enrollment).
- **Services:** every mutation service calls `requireAdmin()` — `bmr.service.ts` (27/49/71/145/183),
  `customer.service.ts` (42/72/96/101), `project.service.ts` (22/38/50/55), `property.service.ts`
  (29/80/104), `payment.service.ts` (50/114/156/170), `refund.service.ts` (40/93),
  `settlement.service.ts` (26), `devCharge.service.ts` (14/41), `installment.service.ts` (12),
  `registrationCharge.service.ts` (19/46/71), `landRegistration.service.ts` (40/118),
  `document.service.ts` (25/41), `export.service.ts` (51), `removal.service.ts` (17/22),
  `trash.service.ts` (18/44), `app/actions/financial-edit.ts` (26/57/87/134). Read paths use
  `requireStaff()`.
- **Repository layer:** plain Supabase queries with **no explicit `owner_id` filters** in `lib/`
  (FACT; `git grep owner_id -- lib/` matches only `lib/supabase/types.ts` type definitions).
  Isolation is purely RLS-inherited; repositories need no change beyond the RLS semantics they inherit.
- **UI role gating:** `components/layout/nav.ts` (`adminOnly` nav filtering), `AppShell.tsx`
  (166/183/300), legacy "Staff: read-only" strings at `components/bmr/actions.tsx:85`,
  `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32`, plus per-page
  `isAdmin = profile.role === "ADMIN"` checks.

### 2.3 Audit trail (existing, immutable)

- `audit_logs` (00010): `actor_id` (FK profiles, ON DELETE RESTRICT), `action`, `entity_type`,
  `entity_id`, `summary`, `old_values jsonb`, `new_values jsonb`, `created_at`; `owner_id` added by
  00020. Indexes on `(entity_type, entity_id)`, `created_at`, `action`.
- Immutability: `audit_logs_immutable` trigger (00011:630) blocks UPDATE; **no UPDATE/DELETE policy
  exists at all** (00022:64-74: "immutable in spirit"); `write_audit` (00024) rejects any actor ≠
  `auth.uid()` and stamps `owner_id = auth.uid()` in the same transaction as the mutation it records.
- Written by **every** financial/removal RPC (00012/00019/00024/00036/00037/00039/00042/00047/
  00055/00057/00058) and by app-layer flows (trash restore/purge, `lib/services/trash.service.ts`).
- Reads: ADMIN-only page `app/(app)/audit-logs/page.tsx` (`requireAdmin()`); repository
  `lib/repositories/audit.repository.ts` supports `entityType`/`entityId`/`entityIds`/text-search
  filters and stable pagination — **already sufficient for per-record timelines**.
- Presentation: `lib/audit-display.ts` maps canonical machine actions (CREATE/UPDATE/CANCEL/BOUNCE/
  REVERSE/TRANSFER/STATUS_CHANGE/RESTORE/PURGE/ROLE_PROMOTE/MFA_*) to human labels;
  `lib/audit-enrichment.ts` + `app/(app)/audit-logs/AuditLogsTable.tsx` render before/after diffs
  (taka formatting, enum humanizing) and actor `full_name` (fallback "system").
- **Known gap (FACT):** `audit_logs` RLS selects on `owner_id = auth.uid()` — activity is currently
  invisible to everyone except the acting user (an ADMIN sees only their own actions). Under shared
  data this policy becomes the Activity visibility control (§11.3).

### 2.4 Identity / profiles (existing)

- `profiles` columns: `id` (= `auth.users.id`), `full_name`, `phone`, `role` (enum `user_role =
  ADMIN | STAFF`), `is_active`, `recovery_email`, `recovery_email_verified_at`, `mfa_enrolled_at`,
  timestamps (via `lib/server/auth.ts` Profile type + migrations 00004/00031/00061/00063).
- RLS: owner-only SELECT (`profiles_select_own`, 00052 — the 00022 `using (true)` directory policy
  was a **confirmed PII leak** and was closed); self-only UPDATE (`profiles_update_self`, 00022:237);
  anti-escalation trigger `profiles_role_is_active_guard` (00043/00063 — role and
  `mfa_enrolled_at` are not self-writable).
- Directory: `public.v_profile_directory` (00052) — plain view exposing **only** `id, full_name,
  role, is_active` to `authenticated`; write path revoked in 00053 after a demonstrated
  auto-updatable-view escalation. This is the sanctioned name-resolution surface and is already
  used for exactly that: `lib/repositories/profile.repository.ts` (`getProfilesByIds`,
  `listActiveAdmins`, `listPromotableStaff`), audit actor names (§2.3), and refund
  `approvedByName`/`recordedByName` (`app/actions/refund.ts:91,128-129`).
- `auth.users.email` is the only other identity field; it is never exposed to other users via PostgREST.
- **FACT:** person-level display identity is fully supported by `profiles.full_name` +
  `v_profile_directory`. No new identity source is needed (§11.4).

### 2.5 Role transition / MFA (existing, must be preserved)

- `promote_staff_to_admin` (00065): SECURITY DEFINER; caller must be active ADMIN
  (`require_admin(null)`) **and** MFA-enrolled (`profiles.mfa_enrolled_at`); target must be active,
  STAFF, MFA-enrolled; self-promotion rejected in-DB; target row locked FOR UPDATE; single
  conditional UPDATE of `role` only; `write_audit('ROLE_PROMOTE','profiles',…)` with before/after
  role in the same transaction. App layer (`components/settings/promote-staff-card.tsx`,
  `app/actions/promotion.ts`, `lib/services/profile.service.ts`) reaches it only through
  `requireAdmin()` + session-MFA satisfaction.
- ADMIN MFA: mandatory enrollment + session verification in `requireAdmin()` (§2.2); STAFF uses
  TOTP/recovery flows too (`mfa-challenge`, `mfa-enroll`, 00061/00063/00064).
- MFA lifecycle audit events (`MFA_ENROLL`, `MFA_DISABLE`, `MFA_CHALLENGE_TOTP`,
  `MFA_RECOVERY_CODE_USED`, `MFA_RECOVERY_CODES_REGENERATED`) already exist in `lib/audit-display.ts`.
---

## 3. New Requirement Model (RECOMMENDATION target state)

```
Company (organization)  ← NEW boundary entity, smallest safe form (§7.3)
├── ADMIN Ahanaf        ── full management + destructive ops + company Activity
├── STAFF Rahim         ── normal ops (customers, BMRs, properties, payments…)
├── STAFF Nadia         ── normal ops on the SAME records
└── shared business records (customers, BMRs, projects, properties, payments…)
        ↑ every row bound to the company; every member sees them per role
another company's users ──✗── must see NOTHING of this company
```

- **Shared data:** every business row belongs to the company, not to a person. `owner_id`'s
  access-control role is replaced by company membership; the column is retired or repurposed (§13).
- **Person-level attribution:** actors remain real people (`profiles.full_name` via
  `v_profile_directory`); the company is the sharing scope, the person is the attribution.
- **Role = capability class:** ADMIN = normal ops + destructive ops + company oversight;
  STAFF = normal ops only. STAFF is NOT made ADMIN, and no admin privileges leak into STAFF.
- **Activity:** a presentation layer over the existing immutable `audit_logs` (§11) — one source
  of truth, three views (record timeline, company feed, existing Audit Logs screen).
- **Enforcement layering (unchanged philosophy):** proxy = UX redirect only; server
  actions/services = routing + validation; RPCs + RLS = the authoritative boundary (§12.4 note in
  §8).

---

## 4. How the Current Model Conflicts With the Requirement (FACT)

| # | Current behavior (exact reference) | Why it conflicts |
|---|---|---|
| 1 | `owner_id = auth.uid()` on every root table (00020/00022) | ADMIN cannot open BMR-00125 created by STAFF Rahim — the row is invisible (RLS) and unmanageable (`owns_bmr` rejects the RPC). The requirement's headline example fails on both read and write. |
| 2 | `require_admin()` + `owns_*()` in every mutating RPC (00024 et al.) | A STAFF user is rejected **twice**: role gate and ownership gate. Normal financial work (record payment) is impossible for STAFF. |
| 3 | `requireAdmin()` in every service (§2.2) | STAFF has no UI path either — buttons hidden, routes redirected, server actions throw `NotAdminError`. |
| 4 | Per-user BMR numbering `uq_bmr_number_per_user (owner_id, bmr_number)` (00029) | Two staff could each create "BMR-00125" — numbers are only unique per person, not per company. The requirement assumes company-unique BMR numbers. |
| 5 | Per-user storage prefixes (00025) | A document uploaded by Rahim is stored under his prefix; ADMIN's storage policies cannot read it. |
| 6 | `audit_logs` RLS on `owner_id = auth.uid()` (00022:71) | Neither ADMIN nor teammates can see activity; an ADMIN company-wide Activity view is impossible. |
| 7 | Signup default STAFF + "no business rows" (00026/00062) | New STAFF signups land in a role with zero capabilities and zero data — under the new model they must immediately work in the shared company dataset, which requires an invitation/join mechanism that does not exist (§7.3). |
| 8 | No organization/company entity anywhere (§7.1) | There is nothing to "share" within; the entire visibility predicate must be re-founded. |
| 9 | Tests assert the personal model (`security_rls_test.sql`, `personal_erp_*_test.sql`) | The executable specification encodes the old contract; it must be re-specified, not merely updated (§16). |
| 10 | Legacy UI copy "Staff: read-only" (`components/bmr/actions.tsx:85`, `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32`) | Copy contradicts the new requirement and must be re-authored. |
---

## 5. Canonical Mutation RPC Inventory + Permission Matrix

Every mutating business RPC in the live schema (latest definition per function; each is SECURITY
DEFINER, `set search_path = public`, calls `require_admin(p_actor_id)` which binds the actor to
`auth.uid()` and demands an active ADMIN, plus an `owns_*()` entity-ownership check, and writes a
`write_audit` row in-transaction):

| RPC (final definition) | Semantics | Today | STAFF should? | Destructive? | ADMIN-only (target) |
|---|---|---|---|---|---|
| `create_bmr` (00024; +00033 status) | Create BMR + 50 installments + initial ownership | ADMIN | **YES** | No | No |
| `generate_installments` (00024) | Generate/regenerate schedule | ADMIN | **YES** | No (verify regen semantics at impl) | No |
| `link_plot_to_bmr` (00024) | Book plot to BMR | ADMIN | **YES** | No | No |
| `apply_allocation_plan` (00034/00036) | Allocate a payment to installments/dev-charges/booking/reg-charges | ADMIN | **YES** | No | No |
| `record_payment` (00024) | Record payment + allocations | ADMIN | **YES** | No | No |
| `early_settlement` (00033/00036/00056) | Full prepayment, completes BMR, marks plots SOLD | ADMIN | **FLAG** | Semi (terminal state change, not removal) | **Recommend ADMIN** |
| `edit_payment` (00042) | Correct payment info/date/notes | ADMIN | **YES** | No (non-destructive correction) | No |
| `edit_installment_schedule` (00045) | Edit installment amounts/dates | ADMIN | **YES** (matches "ADMIN edits the payment schedule" being an ordinary edit) | No | No |
| `edit_development_charge` (00045) | Edit dev-charge terms | ADMIN | **YES** | No | No |
| `edit_registration_charge` (00036/00045) | Edit reg-charge terms | ADMIN | **YES** | No | No |
| `edit_bmr_property_booking_money` (00045) | Edit booking money | ADMIN | **YES** | No | No |
| `create_development_charge` (00058) | Add dev charge | ADMIN | **YES** | No | No |
| `create_registration_charge` (00036/00058) | Add reg charge | ADMIN | **YES** | No | No |
| `transfer_ownership` (00024) | Reassign BMR customer (ownership_history period) | ADMIN | **FLAG** | No (auditable, recoverable) | Recommend: allow STAFF (normal CRM); client to confirm |
| `create_land_registration` (00055) | Record deed (asserts full payment first) | ADMIN | **YES** | No | No |
| `correct_bmr_financials` (00039/00045) | Financial corrections/caches | ADMIN | **FLAG** | Potentially | **Recommend ADMIN** |
| `cancel_payment` (00042) | Reverse a payment + allocations | ADMIN | NO | **YES (reversal)** | **YES** |
| `bounce_cheque` (00042) | Reverse payment on bounced cheque | ADMIN | NO | **YES (reversal)** | **YES** |
| `refund_payment` (00042) | Money out, reverses allocations | ADMIN | NO | **YES (reversal)** | **YES** |
| `cancel_refund` (00024) | Reverse a refund | ADMIN | NO | **YES (reversal)** | **YES** |
| `cancel_settlement` (00047) | Undo an early settlement | ADMIN | NO | **YES (reversal)** | **YES** |
| `void_registration_charge` (00058) | Void a charge | ADMIN | NO | **YES (cancellation)** | **YES** |
| `cancel_bmr` (00057) | Cancel BMR, refund guard | ADMIN | NO | **YES (cancellation)** | **YES** |
| `remove_customer` (00040) | Soft-delete customer (+ dependencies) | ADMIN | NO | **YES (destruction)** | **YES** |
| `remove_project` (00024) | Soft-delete project | ADMIN | NO | **YES** | **YES** |
| `remove_property` (00024) | Soft-delete property | ADMIN | NO | **YES** | **YES** |
| `remove_customer_document` (00024) | Remove document | ADMIN | NO | **YES (destructive removal)** | **YES** |
| `remove_bmr_document` (00024) | Remove document | ADMIN | NO | **YES** | **YES** |
| `rebuild_bmr_caches` (00036) | Maintenance recomputation | ADMIN | NO (internal) | No | **YES** (or service-role only) |
| Trash `restore` / `purge` (app-only, `lib/services/trash.service.ts`) | Restore / hard-delete trashed row | ADMIN (app) | NO | **YES (purge); restore = destructive-state change** | **YES** |
| Non-financial direct writes (customers/projects/properties/documents via PostgREST from services, RLS-gated) | Create/update customers, projects, properties, documents, phones, nominees | RLS owner-only; service `requireAdmin()` | **YES** (create/update) | delete via RLS policy — see §9 | deletes: ADMIN |
| `promote_staff_to_admin` (00065) | Role transition | ADMIN | NO | Privilege change | **YES** (unchanged) |
| `mfa_regenerate_recovery_codes` (00064) | Self MFA maintenance | self | self | No | n/a (self-service) |

**Notes (FACT-grounded):**
- `installments_guard`/`payments_guard`/etc. (00011) plus 00044/00046/00048/00059 direct-write
  guards already **forbid direct PostgREST writes** to financial tables — STAFF (or anyone) cannot
  bypass the RPCs by writing tables directly. This is the property that makes the target matrix
  DB-enforceable without weakening anything.
- No existing RPC is classified "financial ⇒ ADMIN" by a blanket rule; each is classified by its
  semantics per §10.
---

## 6. Ownership/RLS Audit — every place `owner_id` / personal ownership affects behavior

Classification per the brief: **A** must change · **B** must remain · **C** can be adapted ·
**D** dead/legacy · **E** client decision.

### 6.1 Database

| Artifact | Class | Rationale / required change |
|---|---|---|
| `owner_id` on `projects, properties, customers, bmr_accounts, land_registrations` (00020) | **A** | Replace access semantics with `company_id`; keep as data or retire (§13). |
| `owner_id` on `audit_logs` (00020; stamps in `write_audit` 00024) | **C** | Repurpose: `company_id` for visibility + existing `actor_id` for the person. |
| `owner_id` on `deleted_records` (00020) | **C** | Same as above. |
| `owner_id` default `auth.uid()` + NOT NULL (00020/00021) | **A** | Replace with company-boundary default (§7.3). |
| `owner_id` immutability on `bmr_accounts` (00021 guard) | **C** | Under the company model "re-pointing" becomes harmless, but keep immutability as defense-in-depth. |
| All `*_select_own` policies (00022 + 00036/00038/00039/00055) | **A** | Predicate → company membership (`is_company_member(entity)`). |
| All `*_insert_own / _update_own / _delete_own` (00022 et al.) | **A/C** | Insert/update: membership. **Delete: company + ADMIN role** (`is_company_admin()`), so destructive direct DELETE stays ADMIN-gated even within the company. |
| Derived-table parent-owner subqueries (00022:103-226) | **A** | Parent predicate → company membership (a parent `company_id` column makes these single-row checks again). |
| `owns_*` helpers (00023) | **A** | `owner_id = auth.uid()` → company membership (`in_company_bmr()` etc.). |
| `require_admin()` (00012) in **every** mutating RPC | **A/C** | Split semantics: normal ops → new `require_active_member(actor)` (same `auth.uid()` binding, active profile; session MFA satisfaction stays app-enforced); destructive ops → keep `require_admin` (+ `is_company_admin()` where the entity's company matters). |
| `write_audit` (00024) | **C** | Stamp `company_id` (or company anchor); actor binding to `auth.uid()` **must remain**. |
| Per-user unique constraints (00028) & `uq_bmr_number_per_user` (00029) | **A** | Scope uniqueness to company (`(company_id, bmr_number)`); client decision on existing numbers (§13.3). **FLAG** |
| Storage per-user prefixes (00025) | **A** | Company-scoped path prefix + membership policies. |
| Notifications (00018/00030, per-recipient) | **B** | Notifications are personal; keep. |
| Profiles RLS (00052/00053) + directory view | **B** | Unchanged: owner-only PII, directory-safe names — exactly what Activity needs. |
| Profiles role/is_active guard (00043/00063) | **B** | Unchanged. |
| `promote_staff_to_admin` (00065) | **B** | Unchanged (§8 note). |
| Financial direct-write guards (00044/00046/00048/00059, 00011 guards) | **B** | Unchanged — role-agnostic tamper protection. |
| `is_staff()` / `is_admin()` (00013, retained for logging) | **C/D** | Post-conversion `is_admin()` may gain the authoritative company-ADMIN destructive gate (or a new `is_company_admin()` supersedes it); `is_staff()` legacy use can be retired. |

### 6.2 Application

| Artifact | Class | Change |
|---|---|---|
| `requireAdmin()` in mutation services (§2.2 list) | **A** | Normal ops → `requireStaff()` (already includes MFA-satisfied session + active profile); destructive ops keep `requireAdmin()`. |
| `app/actions/financial-edit.ts` (4 × `requireAdmin()`) | **A** | Same split by op semantics (all four are non-destructive edits → staff-allowed). |
| `lib/services/removal.service.ts`, `trash.service.ts` | **B** | Remain ADMIN-only (destructive). |
| `lib/services/export.service.ts` (`requireAdmin`) | **E** | Data export is read-only but sensitive (bulk PII). Client decision. |
| `app/api/documents/*` + `land-registrations/documents/*` routes (upload = `requireAdmin`, download = `requireStaff`) | **A** | Upload → STAFF allowed (normal business). Download stays session-gated + RLS. |
| Repository layer (no owner filters) | **B** | Unchanged mechanics; inherits new RLS. |
| `lib/supabase/types.ts` (generated) | **C** | Regenerate after schema change. |
### 6.3 Frontend / routing

| Artifact | Class | Change |
|---|---|---|
| `proxy.ts` ADMIN_ONLY_PATHS / ADMIN_ONLY_DYNAMIC_PATHS | **A** | Membership pages (`customers/new`, `bmrs/new`, `properties/new`, payments-new, land-registration) become STAFF-accessible; destructive routes stay admin-only (`bmrs/{id}/cancel`); payment-edit is a non-destructive edit → becomes staff-accessible; `/trash`, `/audit-logs` remain ADMIN. |
| Nav `adminOnly` items (`components/layout/nav.ts`) | **A** | Same split. |
| Legacy "Staff: read-only" copy (bmr/payment/refund actions) | **A** | Remove/re-author. |
| Per-page `isAdmin` rendering gates | **C** | Keep for destructive affordances only. |

### 6.4 Tests

| Artifact | Class | Change |
|---|---|---|
| `security_rls_test.sql` (personal-model scenarios) | **A** | Re-specify: company isolation + shared visibility + role gates. |
| `personal_erp_isolation_test.sql`, `personal_erp_bmr_numbering_test.sql` | **A** | Become `company_isolation_test.sql` / company numbering tests. |
| All RPC suites (`bmr_test`, `payment_*`, `refund_*`, `settlement_test`, `removal_test`, …) | **C** | Add STAFF-actor positive cases for normal ops; keep ADMIN destructive cases; add STAFF destructive-denial cases. |
| `concurrency_*` suites | **B/C** | Keep; add staff-vs-admin concurrency on shared records. |
| `promote_staff_to_admin_test.sql`, `concurrency_promote_test.sql`, `profiles_privacy_test.sql`, `profile_self_escalation_test.sql`, `mfa_enrolled_at_guard_test.sql` | **B** | Unchanged (MFA/role invariants). |

---

## 7. Organization / Company Boundary Analysis

### 7.1 What exists today (FACT)

- **No `organization_id`, `company_id`, `tenant_id`, `workspace_id`, or `team_id` column exists on
  any table.** Repo-wide `git grep` for these identifiers returns only: legacy dev scripts
  (`scripts/diag-rls2.py`, `scripts/e2e-account-profile.py`, `scripts/e2e-privacy-security.py`,
  `scripts/theme-probe2.py`) that reference a **`workspaces` table which exists in NO migration**
  (dead legacy, class **D**), a prose mention inside 00029's header comment, and Supabase platform
  metadata (`supabase/.temp/linked-project.json` — platform organization, unrelated).
- `profiles` has only: `id, full_name, phone, role, is_active, recovery_email(+verified_at),
  mfa_enrolled_at, timestamps` — no manager, team, assignment, or membership column.
- Batch 4M (§9/§10 of its report) independently confirmed the same: no organization/tenant/team/
  membership model anywhere; "workspace" is used only in the per-user sense.
- **Conclusion: there is NO company/organization boundary. The database cannot currently express
  "users of the same company" at all.**

### 7.2 Is a company model required before implementation? — YES (RECOMMENDATION, with production risk statement)

Replacing `owner_id = auth.uid()` with any predicate that does not route through a company entity
produces one of two failure modes:

1. **"Everyone can see everything"** — a global shared dataset. If a second company (or any second
   signup — 00062 lets anyone self-register as STAFF) joins the deployment, all business data,
   customer PII, and financials become visible across companies. This is a cross-tenant breach,
   and it also breaks invariant 1 of §14bis.
2. **Per-user visibility unchanged, just relaxed writes** — fails the requirement (ADMIN still
   cannot see STAFF records).

Therefore the visibility predicate must be **membership in the same company**, which requires a
company entity. This is not optional scaffolding; it is the security foundation of the entire
conversion.

### 7.3 Smallest production-safe company model (RECOMMENDATION — NOT implemented now)

```
organizations(id uuid pk, name, is_active, created_at, …)
profiles.company_id uuid → organizations(id)   -- nullable during transition, NOT NULL after backfill
root tables (projects, properties, customers, bmr_accounts, land_registrations):
    company_id uuid → organizations(id) NOT NULL (backfilled from creator's company)
derived tables: inherit through parent (no column) — mirroring today's owner_id/derived pattern
```

Rationale for profiles-company over a junction table: the current system already treats a profile
as belonging to exactly one workspace (personal ERP) — "profile belongs to one company" is the
minimal delta, matches the product's documented scale ("~≤10 staff", `docs/PROJECT_OVERVIEW.md`),
keeps RLS predicates to a single subquery, and avoids a membership lifecycle (join/leave/
roles-per-company) that no requirement demands. A junction table can be introduced later without
schema rework if multi-company membership is ever required.
Membership administration (who joins a company) is an existing gap: today there is **no
invitation/join flow** — signups are self-service STAFF (00062). Company assignment for new users
is an **E — client decision**: (a) ADMIN-managed invite/join flow, (b) trusted-operator
provisioning (as with the first ADMIN, 00065 header), or (c) self-signup joins a default company
(unsafe for multi-company; acceptable only single-company). **FLAG.**

Why `company_id` on root tables rather than deriving through a chain: derived tables already
inherit through parents, and root tables are the entry points for every read — one indexed column
on five tables keeps every RLS predicate a fast, single-subquery check (same performance shape as
today's `owner_id` predicates).

### 7.4 Boundary helpers (RECOMMENDATION, mirroring 00023's proven pattern)

```
public.current_company_id() → uuid            -- security definer; profiles.company_id of auth.uid()
public.is_company_member(p_company_id) → bool -- current user active in that company
public.is_company_admin() → bool              -- active member + role ADMIN
owns_*(entity) helpers                        -- rewritten to company membership per entity
```

All SECURITY DEFINER, `REVOKE FROM public`, `GRANT TO authenticated` — identical hardening to 00023.
---

## 8. Mutation / Access Audit — "what currently prevents STAFF?"

Every blocker found, classified by layer (final implementation must eliminate **B-layer**
restrictions for normal ops while **keeping C-layer** restrictions for destructive ops):

| # | Operation | UI-only (A) | App layer (B) | DB/RPC (C) | Notes |
|---|---|---|---|---|---|
| 1 | Create customer | nav/new-page gating (`proxy.ts` ADMIN_ONLY_PATHS, hidden button) | `customer.service.ts:42 requireAdmin()` | RLS `customers_insert_own owner_id=auth.uid()` — STAFF could insert only own-owner rows; cannot share | DB does not role-block inserts; ownership blocks sharing |
| 2 | Create BMR | same | `bmr.service.ts:27 requireAdmin()` | `create_bmr` → `require_admin()` **role-blocks STAFF outright** (00024:55) | Hard wall |
| 3 | Link plot | link-plot page | `bmr.service.ts:49` | `link_plot_to_bmr` → `require_admin()` | Hard wall |
| 4 | Record payment | payments/new page | `payment.service.ts:50` | `record_payment` → `require_admin()` | Hard wall |
| 5 | Edit payment | payments/{id}/edit route | `payment.service.ts:114` | `edit_payment` → `require_admin()` | Non-destructive; target = staff-allowed |
| 6 | Edit installment schedule / dev-charge / reg-charge / booking money | financial-edit actions | `app/actions/financial-edit.ts:26/57/87/134` | `edit_*` RPCs → `require_admin()` | All non-destructive edits |
| 7 | Dev charge create/edit | UI conditional | `devCharge.service.ts:14/41` | `create_development_charge` → `require_admin()` | |
| 8 | Reg charge create/edit/void | UI conditional | `registrationCharge.service.ts:19/46/71` | `void_registration_charge` destructive → stays ADMIN | |
| 9 | Refund create/cancel | refunds/new page | `refund.service.ts:40/93` | `refund_payment`/`cancel_refund` — destructive reversal | stays ADMIN |
| 10 | Early settlement | settlements/new page | `settlement.service.ts:26` | `early_settlement` — completes BMR (terminal) | **FLAG** §5 |
| 11 | Land registration create/view | `/land-registration` admin-only | `landRegistration.service.ts:40/118` | `create_land_registration` → `require_admin()` | Non-destructive; target = staff-allowed |
| 12 | Document upload | upload UI | `document.service.ts:25/41`, upload routes `requireAdmin` | RLS insert (parent-owned) | STAFF-allowed target |
| 13 | Remove customer/project/property/documents | trash/remove buttons admin-only | `removal.service.ts:17/22` | `remove_*` → `require_admin()` | **Destructive — stays ADMIN** |
| 14 | Trash restore/purge | `/trash` admin-only | `trash.service.ts:18/44` | repository table writes — RLS `deleted_records_*_own` + guard triggers | **Destructive — stays ADMIN** |
| 15 | Export data | admin nav | `export.service.ts:51 requireAdmin()` | — | **E** client decision |
| 16 | Promote staff | settings card admin-only | `app/actions/promotion.ts` | `promote_staff_to_admin` → `require_admin` + MFA | stays ADMIN |
| 17 | Notifications | personal | `notification.service.ts requireStaff` | RLS per-recipient | **B** keep |
| 18 | PDF generation | staff-accessible | `pdf.service.ts requireStaff` | read-only derived | **B** keep |

**Key structural fact (FACT):** for operations flowing through **direct table writes**
(customers/projects/properties/documents), the DB layer does **not** role-block STAFF — only
ownership does. For financial RPCs, `require_admin()` inside the SECURITY DEFINER function is the
hard wall — no UI change can enable STAFF there. Hence the conversion is precisely:
(1) swap ownership predicates for company predicates everywhere (RLS + `owns_*`),
(2) replace `require_admin` with a member-gate in the RPCs classified staff-allowed in §5,
(3) keep `require_admin` in the destructive set. Server-action/service guards are then aligned to
mirror the DB (defense in depth, never the sole boundary).

---

## 9. Destructive Operation Matrix (complete inventory)

| Operation | Mechanism | STAFF now | STAFF target | DB-enforced now? | App-enforced now? | Target enforcement |
|---|---|---|---|---|---|---|
| Delete customer | `remove_customer` RPC (00040) | ✗ | ✗ | ✓ (`require_admin` + owns) | ✓ (`removal.service requireAdmin`) | keep both |
| Remove project | `remove_project` (00024) | ✗ | ✗ | ✓ | ✓ | keep both |
| Remove property | `remove_property` (00024) | ✗ | ✗ | ✓ | ✓ | keep both |
| Remove customer document | `remove_customer_document` (00024) | ✗ | ✗ | ✓ | ✓ + upload route | keep both |
| Remove BMR document | `remove_bmr_document` (00024) | ✗ | ✗ | ✓ | ✓ | keep both |
| Cancel BMR | `cancel_bmr` (00057) | ✗ | ✗ | ✓ | ✓ (`bmr.service.ts:71`) | keep both |
| Cancel payment | `cancel_payment` (00042) | ✗ | ✗ | ✓ | ✓ (`payment.service.ts:156`) | keep both |
| Bounce cheque | `bounce_cheque` (00042) | ✗ | ✗ | ✓ | ✓ (`payment.service.ts:170`) | keep both |
| Refund payment | `refund_payment` (00042) | ✗ | ✗ | ✓ | ✓ (`refund.service.ts:40`) | keep both |
| Cancel refund | `cancel_refund` (00024) | ✗ | ✗ | ✓ | ✓ (`refund.service.ts:93`) | keep both |
| Cancel settlement | `cancel_settlement` (00047) | ✗ | ✗ | ✓ | settlement cancel path | keep both |
| Void registration charge | `void_registration_charge` (00058) | ✗ | ✗ | ✓ | ✓ (`registrationCharge.service.ts:71`) | keep both |
| Trash purge (hard delete) | app-layer repository delete | ✗ | ✗ | ✓ (RLS + RESTRICT FKs + no-delete triggers 00011:709) | ✓ (`trash.service.ts:44`) | keep both |
| Trash restore | app-layer repository restore | ✗ | ✗ | ✓ (RLS) | ✓ (`trash.service.ts:18`) | keep both (state-destructive) |
| Direct DELETE on any business table | PostgREST | own rows only | ✗ | ✓ (`_delete_own` — scoped to owner, not role) | n/a | **Target gap:** add `is_company_admin()` to DELETE policies so STAFF cannot direct-DELETE even company rows (§6.1) |
| Cancel account (self) | No such feature exists | — | — | — | — | **E** — none today; if ever added, ADMIN-only by this matrix |
| Delete financial records | No delete path exists (immutability triggers 00011:161/609, `raise_delete_forbidden` 00011:709) | ✗ | ✗ | ✓ | ✓ | **B** — unchanged; cancellation/reversal RPCs are the only path and are ADMIN-only |

**Direct-RPC bypass analysis (FACT):** every destructive operation is reachable **only** through
its SECURITY DEFINER RPC (direct table writes are blocked by guards/trigger immutability), and
`require_admin()` runs inside the database. A STAFF session calling `supabase.rpc('cancel_bmr',…)`
directly is rejected by the DB, not the UI. After conversion the same holds — the destructive set
keeps `require_admin()`. This satisfies the client's "STAFF must not bypass the UI" requirement
**by existing architecture**, provided the destructive set is exhaustively covered (§5 + §9 is
that exhaustive list).
---

## 10. Financial Operation Matrix (each operation classified by semantics, no blanket rules)

| Operation | RPC | Money moves? | Reverses state? | Classification | Target access |
|---|---|---|---|---|---|
| Record payment | `record_payment` | In | No | **Normal financial** | STAFF ✓ |
| Allocate payment (partial plans) | `apply_allocation_plan` | In | No | **Normal financial** | STAFF ✓ |
| Early settlement | `early_settlement` | In | Marks BMR COMPLETED, plots SOLD — **terminal, reversible only via `cancel_settlement`** | **Normal-but-terminal** | **FLAG** — recommend ADMIN (a STAFF mistake locks the BMR; reversal requires ADMIN anyway) |
| Edit payment details | `edit_payment` | No | No (correction) | **Normal financial** | STAFF ✓ |
| Generate installment schedule | `generate_installments` | No | Regeneration replaces ACTIVE rows — verify regen semantics at impl | **Normal financial** | STAFF ✓ (FLAG if regeneration can destroy history) |
| Edit installment schedule | `edit_installment_schedule` | No | No | **Normal financial** | STAFF ✓ |
| Create dev charge | `create_development_charge` | No | No | **Normal financial** | STAFF ✓ |
| Edit dev charge | `edit_development_charge` | No | No | **Normal financial** | STAFF ✓ |
| Create reg charge | `create_registration_charge` | No | No | **Normal financial** | STAFF ✓ |
| Edit reg charge | `edit_registration_charge` | No | No | **Normal financial** | STAFF ✓ |
| Void reg charge | `void_registration_charge` | No | Yes (voids a charge) | **Destructive** | ADMIN only |
| Edit booking money | `edit_bmr_property_booking_money` | No | No | **Normal financial** | STAFF ✓ |
| Financial corrections | `correct_bmr_financials` | Can move money | Potentially | **Destructive-capable** | **FLAG** — recommend ADMIN |
| Refund payment | `refund_payment` | **Out** | Yes (reverses allocations) | **Destructive reversal** | ADMIN only |
| Cancel refund | `cancel_refund` | — | Yes | **Destructive reversal** | ADMIN only |
| Cancel payment | `cancel_payment` | — | Yes | **Destructive reversal** | ADMIN only |
| Bounce cheque | `bounce_cheque` | — | Yes | **Destructive reversal** | ADMIN only |
| Cancel settlement | `cancel_settlement` | — | Yes (un-completes BMR) | **Destructive reversal** | ADMIN only |
| Cancel BMR | `cancel_bmr` | — | Yes (cancels account + refund guard) | **Destructive cancellation** | ADMIN only |
| Transfer BMR ownership | `transfer_ownership` | No | No (auditable period change) | **Normal CRM** | STAFF ✓ — **FLAG** for client confirmation |

**Financial invariants preserved (FACT, must remain true):** money math stays in PostgreSQL only;
payment allocations keep consistency triggers + cache verification (00011); the completed-BMR
freeze (00042/00045/00058) prevents mutations on finished BMRs; refund approval requires
`assert_active_admin` today — **note:** under the new model STAFF cannot create refunds anyway
(destructive), so `assert_active_admin` stays coherent unchanged.

---

## 11. Activity Architecture (RECOMMENDATION — one audit source, three views)

### 11.1 Audit Log vs Activity UI — adopt the layered model

```
DATABASE AUDIT TRAIL (audit_logs — immutable, actor-bound, in-transaction)
        ↓ reads (RLS: company-scoped)
Record-specific Activity timeline  (BMR page, Customer page, …)
Company-wide ADMIN Activity view   (ADMIN Activity center)
Existing /audit-logs screen        (raw trail, ADMIN, unchanged role)
```

**FACT — the existing audit events already contain the required fields:**

| Requirement | audit_logs field | Sufficient? |
|---|---|---|
| Actor | `actor_id` (FK profiles, bound to `auth.uid()` in `write_audit` 00024 — cannot be spoofed) | ✓ |
| Actor name | resolved via `v_profile_directory.full_name` (00052) — existing pattern in `AuditLogsTable.tsx` and refund details | ✓ |
| Action | `action` (canonical machine code; humanized by `lib/audit-display.ts`) | ✓ |
| Entity type / ID | `entity_type`, `entity_id` (+ indexes 00010:21) | ✓ |
| Timestamp | `created_at` | ✓ |
| Details | `summary` (free text written by each RPC) | Mostly — some summaries are terse; enrichment closes the gap |
| Before/after | `old_values`/`new_values` jsonb — already rendered with taka/enum formatting in the audit modal | ✓ |

**What must change for the Activity layer (FACT + RECOMMENDATION):**
1. **Visibility:** `audit_logs_select_own` (00022:71) must become company-scoped so teammates and
   ADMIN can read the company's activity; direct INSERT stays blocked (write path = `write_audit`
   RPC only). Immutability (trigger + no UPDATE/DELETE policies) is untouched.
2. **Cross-entity resolution:** many events name the *child* row (e.g. a payment) rather than the
   BMR/customer. Existing `lib/audit-enrichment.ts` + `listAuditLogs({entityIds})` already resolve
   related-entity sets; extend with a company-scoped join (or a lightweight related-entity
   resolution map) so a record timeline includes events about its children.
3. **Optional smallest schema addition (FLAG for decision):** nullable
   `audit_logs.root_entity_type / root_entity_id` stamped by `write_audit` when the acting RPC
   knows the parent (BMR/customer) — makes record timelines a direct indexed query instead of
   enrichment joins. Recommend deferring unless timeline queries prove costly.
### 11.2 Which events appear on which record (recommendation by entity relationships)

Entity graph: `customer 1—n bmr 1—n {payments, installments, dev-charges, reg-charges,
bmr_properties, ownership_history, bmr_documents, land_registrations}`; `project 1—n properties
1—1 bmr_properties`. **Recommendation: related-activity mechanism, not duplication** — every event
is stored **once** (`entity_type/entity_id` of the directly-affected row), and each record page
shows events on the record itself **+ events on its descendants** (resolved via the entity graph).
Rationale: no double-counting, no denormalized copies, deterministic queries, and the existing
`entityIds` repository filter already implements this exact query shape
(`audit.repository.ts:32-33` documents it for a BMR + its settlement payment + refunds).

- **Customer page Activity** = events on the customer row + events on each of its BMRs
  (CREATE_CUSTOMER, UPDATE_CUSTOMER, phone changes (00038), CREATE_BMR (points at the BMR —
  resolved to its customer), payments, refunds, cancellations…). Rahim's "Created BMR for
  Plot 103 · BMR-00125 · Customer: Karim" appears on **both** BMR-00125 and Karim — through the
  related-activity mechanism, stored once.
- **BMR page Activity** = events on the BMR + its children (payments, installments, charges, plot
  links, ownership transfers, land registrations, documents).
- **Other entities:** Project (creation, property changes), Property (status changes,
  link/unlink); the registration-charge details dialog already demonstrates a per-record history
  section (`registration-charge.ts:46`).
- Deleted rows: events survive the deletion — enrichment must degrade gracefully to raw
  `entity_type/entity_id` (already does).

### 11.3 Event structure & access (no new table)

- Source of truth: `audit_logs` unchanged in shape (except §11.1-1 visibility and optional §11.1-3).
- Write path: unchanged — only SECURITY DEFINER RPCs / `write_audit` (actor = `auth.uid()`, in-transaction).
- Read path (RECOMMENDATION): `activity.repository.ts` = thin wrapper over `listAuditLogs` with
  company RLS; filters: entity (type+id or related set), actor, action category, date range, text
  search (existing `q` chain); pagination via the existing clamp mechanics.
- STAFF sees company activity on the records they can open (role permits reads); the
  **company-wide feed is an ADMIN surface** (mirrors admin-only `/audit-logs`), while record-level
  timelines are shown to any member who can open the record. Today the registration-charge history
  section is ADMIN-only (`registration-charge.ts:44-49`) — a product choice to revisit per the
  client's "activity on every record" requirement. **FLAG.**

### 11.4 Actor attribution — canonical identity (must not be duplicated)

- **Canonical actor = `audit_logs.actor_id` → `profiles.full_name` via `v_profile_directory`.**
  FACT: already implemented end-to-end for the audit table (`AuditLogsTable.tsx:868,883` render
  `actorMap.get(r.actor_id)?.full_name ?? "system"`) and for refunds (`refund.ts:128-129`
  `approvedByName`/`recordedByName`).
- Never trust client input for names: `write_audit` binds actor to the session; the directory is
  read-only (00053); names come from server-side `getProfilesByIds`.
- Role is available (`v_profile_directory.role`) and may be shown as a secondary chip — the
  **primary label is the person's name** (§12), exactly as the client requires.
- Do **not** store `actor_name` snapshots in audit rows: duplication would break renames and
  create a second identity source. (Name snapshots for future privacy purges = separate **E**.)

### 11.5 Before/after handling & sensitive data

- `old_values/new_values` are already captured by RPCs and rendered value-type-aware. Keep as is.
- Sensitive-data rule (recommendation): render before/after **only** for fields already visible on
  the record to the viewer (RLS already guarantees record access); never render other users'
  `recovery_email`/phone or MFA material — none of these appear in business-event values today
  (verified: RPC payloads contain business fields only).

### 11.6 Filtering & pagination (existing capabilities, reused)

- `listAuditLogs` supports `entityType`, `entityId`, `entityIds[]`, free-text `q`, stable offset
  pagination with 416-avoidance clamp — reusable for both timeline and company feed.
- Recommended company-feed filters: actor (person), action category, entity type, date range, text
  search; server-side, paginated (page size 30 as today).
---

## 12. UX Recommendation (Activity UI + terminology)

### 12.1 Record-level Activity (timeline card on BMR / Customer / Project / Property pages)

```
┌──────────────────────────────────────────────┐
│ Activity                          [View all] │
│                                              │
│ ● Rahim Ahmed                     (avatar/initials chip)
│   Created BMR                                │
│   17 Sep 2026 · 11:42 PM                     │
│   Created BMR for Plot 103                   │
│                                              │
│ ● Ahanaf                                     │
│   Updated payment schedule                   │
│   17 Sep 2026 · 12:03 AM                     │
│   Changed installment amount                 │
│   ৳5,000 → ৳6,000                            │
│                                              │
│ ● Nadia Ahmed                                │
│   Updated customer information               │
│   17 Sep 2026 · 12:18 AM                     │
└──────────────────────────────────────────────┘
```

- Structure per entry: person (name primary, role as subtle secondary text where useful) → human
  action label → timestamp → detail line (summary) → optional before→after diff rows (reusing the
  audit modal's value renderer, incl. taka formatting).
- Grouping: day headers on dense days ("Today", "Yesterday", dates); newest first; lazy "load
  more" or pagination (existing mechanics); latest 5–10 entries inline with a link to the full
  filterable list.
- Icons/categories (recommendation): green `+` create (BMR, customer, payment, charge), blue
  pencil edit, amber warning for bounces/voids/cancellations, red arrows for refunds/reversals,
  doc icon for documents/registrations, key icon for role events. Map every canonical action code
  through one shared `lib/audit-display.ts` extension — the mapping file already exists and is
  the right single place (`CREATE_BMR → "Created BMR"` etc.).
- Never render raw enum/action codes in the primary UI; keep them visible only in the ADMIN raw
  trail (/audit-logs), where they aid support/debugging.
- Mobile: card list mirroring the existing `AuditLogsTable` mobile pattern (activity chip,
  timestamp, description, performed-by) — proven responsive layout already in the codebase.

### 12.2 ADMIN company-wide Activity center (recommendation: `/activity`, distinct from `/audit-logs`)

- Human-first feed (exactly the client's example format: timestamp · person · action · record ·
  details), filterable by person, action category, entity type, and date; entity links open the
  record. Implemented over the same repository; `/audit-logs` remains the raw immutable trail for
  security forensics. (Alternative: extend `/audit-logs` with a "human view" toggle — smaller
  surface, but conflates the two audiences; the two-screen model is recommended.)

### 12.3 Terminology (final recommendations)

| Concept | UI term | Do NOT use |
|---|---|---|
| Shared dataset scope | **Company** (e.g. "Company data", "Your company") | workspace, tenant, organization, "owner" |
| Record timeline | **Activity** (section title) | "worked with", "audit", "changelog" |
| Company-wide view | **Activity** (ADMIN nav item, subtitle "Everyone's work across the company") | "Audit Logs" for the human view |
| Immutable trail (ADMIN) | **Audit Logs** (existing) — keep for forensics | — |
| Actor | the person's **full name** ("Rahim Ahmed", "Ahanaf"); role as secondary chip | "STAFF Rahim", "ADMIN Ahanaf" |
| Activity event | **action label** ("Created BMR", "Updated payment schedule") | raw codes (CREATE_BMR) in human views |
| Destructive actions | "Remove", "Cancel", "Refund" with ADMIN-only affordance + confirmation | mixed delete/void/purge vocabulary; keep machine codes in audit |
| Normal actions | unmarked, no special warnings | "read-only" badges (remove legacy "Staff: read-only" copy) |

### 12.4 Where role labels remain appropriate

Role stays visible where it is operationally meaningful: team/settings directory, promotion card,
and (optionally) as the secondary chip in Activity entries. It must disappear from attribution
primary text and from any "STAFF can't do X" copy — permissions become invisible when granted,
and clearly explained when denied (standard ERP practice).
---

## 13. Migration Plan (how the old personal-ownership model transitions — design, not migration)

### 13.1 Existing data inventory (FACT)

- Ownership assumptions are concentrated in: 00020 (7 root tables with `owner_id`), 00022 (~17
  tables' policies), 00023 (7 helpers), 00024 (+ every later RPC re-creation), 00021 (default +
  immutability), 00025 (storage), 00028/00029 (per-user uniqueness/numbering).
- Do existing records have `owner_id`? **Yes — all root rows, NOT NULL since 00020**; derived rows
  inherit via parents.
- Does existing data have a clear company? **No company entity exists.** In the dev database all
  seeded rows belong to the dev ADMIN profile (`…0001`) per 00020's backfill and Batch 4I ("100%
  of dev data owned by ADMIN profiles; STAFF owns 0 rows"). 00020 describes production as "fresh:
  no rows to backfill" — but this must be verified, not assumed, at migration time.
- Existing STAFF data: **none** (Batch 4I/4J: STAFF owns 0 rows, no creation path). The seed's
  `staff@rems-dev.test` owns nothing.
- Existing ADMIN data: each ADMIN's rows are their own ERP; the first real company anchors to the
  **production ADMIN** profile.

### 13.2 Transition design (production-safe order)

1. **Create `organizations` + `profiles.company_id`** (nullable) — no behavior change yet.
2. **Backfill profiles:** for each active ADMIN create/assign a company (operator designates the
   "main" company); every profile assigned to exactly one company. STAFF own zero rows, so their
   assignment carries no data risk.
3. **Backfill `company_id` on the 7 root tables** from `owner_id`-anchored profiles; derived-table
   scope via parents (no column). Refuse to ship rows whose owner has no company (mirrors 00020's
   "refuse to ship orphan data" convention).
4. **Flip RLS atomically per table group** (00022 style: drop old + create new policies in one
   transaction): select/insert/update → company members; delete → company ADMINs;
   `audit_logs_select_own` → company scope.
5. **Rewrite `owns_*` helpers** to company membership (00023 pattern); recreate staff-allowed RPCs
   with the member gate; keep `require_admin` for the destructive set (§5).
6. **Numbering/storage:** per-user unique scopes → per-company (§6.1); storage prefix policies →
   company membership (path audit at impl — **E**).
7. **Regenerate types; align service/action guards; update UI.**
8. **Tests:** re-specify RLS suites first (executable contract), then the RPC matrix (§16).

### 13.3 Data-transition answers required by the brief

- **Records have owner_id?** Yes — all root business rows, NOT NULL.
- **Clear company?** Not yet — but derivable per-ADMIN from `owner_id` (each ADMIN's rows = that
  person's ERP) → deterministic backfill to that ADMIN's company. The production lifecycle
  (4O/4P/4Q) prescribes exactly one bootstrap ADMIN, making the mapping unambiguous. If multiple
  ADMINs with overlapping-intent rows exist, row assignment is an **E** client decision
  (recommended default: rows follow their owner's company; conflicts flagged for manual review).
- **Default company/workspace needed?** Yes, for signup-time assignment — **E** (§7.3).
- **Existing ADMIN data migrated?** By the rule above — nothing is lost; visibility widens only
  within its company.
- **Existing STAFF data?** None exists (FACT) — no STAFF-data migration needed.
- **Could anything become inaccessible?** No data disappears; the real risk is the opposite —
  **over-exposure** if policies flip before backfill/validation.
- **Could an RLS transition accidentally expose data?** The dangerous window is between company
  backfill and policy flip. Mitigation: backfill + policy flip in one transaction per phase, with
  assertions (no NULL company_id, no profile without company, per-table row counts unchanged) and
  rollback-on-violation — the repo's established migration convention (00020).
- **BMR numbers:** company-unique numbering requires a decision on existing numbers (dev BMR-100
  etc.) — **FLAG/E**: renumber to a company sequence vs keep legacy numbers as seed-range.
---

## 14. Security Risks (and how the future implementation must prevent them)

| # | Risk | Prevention |
|---|---|---|
| 1 | Cross-company data exposure after policy change | Company boundary + membership predicate (§7); isolation tests as executable contract; phased migration with assertions (§13) |
| 2 | STAFF destructive ops via direct RPC | Destructive set keeps `require_admin()` inside SECURITY DEFINER RPCs (§9 exhaustive list); regression tests call every destructive RPC under a STAFF session and expect rejection |
| 3 | STAFF direct table DELETE/UPDATE bypassing RPCs | DELETE/UPDATE policies add `is_company_admin()` where the op is destructive; financial tables already blocked by guards (00044/00046/00048/00059, 00011) — **B** keep |
| 4 | Client-spoofed actor names / audit tampering | Keep `write_audit` actor binding; no client-supplied actor/role anywhere; `audit_logs` immutability unchanged |
| 5 | Privilege escalation | `profiles_role_is_active_guard` (00043/00063), `profiles_update_self`, directory DML revoked (00053), `promote_staff_to_admin` unchanged (**B**) |
| 6 | MFA bypass through relaxed guards | New member-gate must reuse `requireStaff()`'s MFA-satisfied check in the app layer; DB-side role checks unchanged; ADMIN MFA-mandatory untouched |
| 7 | Storage path escape | Company-scoped prefix policies replacing per-user prefixes (00025) |
| 8 | Activity spoofing via client values | Activity reads only from `audit_logs`; enrichment server-side; no client-computed attribution |
| 9 | BMR-number collisions/leakage after numbering change | Company-unique numbering with an explicit migration decision (§13.3) |
| 10 | Over-broad profile directory | `v_profile_directory` stays minimal (id/full_name/role/is_active) — do not widen columns when integrating Activity |
| 11 | Legacy direct-write paths resurrecting | Keep/re-run `payments_direct_write_guard`, `refund_direct_write_guard`, `financial_children_direct_write_guard` suites after every policy change |

---

## 14bis. Security Invariants (must remain true after implementation)

1. Users cannot access another company's data (RLS membership predicate on every table).
2. All company members can access company records according to role/permission.
3. STAFF can create normal records (customers, BMRs, properties/plots, documents).
4. STAFF can perform allowed normal mutations (incl. §10 normal financial ops).
5. STAFF cannot execute destructive/cancellation/reversal operations (§9 list, ADMIN-only).
6. STAFF cannot bypass restrictions through direct RPC calls (SECURITY DEFINER gates, §9).
7. ADMIN can manage all company records (membership predicate, not owner predicate).
8. ADMIN can execute destructive operations.
9. Every important mutation records the authenticated actor (`write_audit` in-transaction).
10. Activity attribution cannot be spoofed by client input (actor bound to `auth.uid()`).
11. Audit events cannot be modified/deleted by normal users (trigger + missing policies — keep).
12. Actor identity resolved securely from session/profile (`v_profile_directory`), never client input.
13. Role changes remain protected (00043/00063 guard + 00065 RPC contract).
14. MFA protections remain intact (ADMIN mandatory enrollment/session; STAFF flows unchanged).
15. Financial invariants remain unchanged (DB-only money math, allocation consistency, freeze rules).
16. Existing business rules unchanged except where the shared-company architecture requires it.

---

## 15. Implementation Batches (future work — NOT executed now)

| Batch | Scope | Depends on |
|---|---|---|
| **R+1: Company foundation** | `organizations` table; `profiles.company_id`; boundary helpers (`current_company_id`, `is_company_member`, `is_company_admin`); backfill of profiles; no RLS change yet; new SQL tests for helpers | — |
| **R+2: Shared visibility (read)** | Backfill `company_id` on root tables; flip SELECT policies (root + derived + `audit_logs`) to company scope; regenerate types; RLS test suite re-specification (company isolation + shared visibility) | R+1 |
| **R+3: STAFF creation + normal writes** | Flip INSERT/UPDATE policies to company scope (DELETE → company-ADMIN); recreate staff-allowed RPCs (§5) with member gate; relax service/action guards to `requireStaff()` for the same set; align `proxy.ts` + nav; re-run all RPC suites with STAFF-actor positive cases | R+2 |
| **R+4: Attribution + Activity UI** | Company-scoped audit reads; `activity.repository.ts`; Activity timeline component (reuse `audit-display` + enrichment); embed on BMR/Customer/Project/Property pages; person-name attribution everywhere; browser tests | R+2 (reads), R+3 (writes produce events) |
| **R+5: ADMIN Activity center + company feed** | `/activity` page (ADMIN), filters (person/category/type/date), pagination; keep `/audit-logs` raw trail; browser + RLS tests | R+4 |
| **R+6: Numbering/storage/uniqueness** | Per-company BMR numbering + unique constraints; storage prefix policy migration; numbering regression tests | R+3 (decision from §13.3) |
| **R+7: Hardening sweep** | Direct-RPC destructive denial tests under STAFF; concurrency suites on shared records; direct-write guard re-runs; security review of every changed policy | R+3–R+6 |

Each batch keeps the repo convention: SQL-first (migration + `supabase/tests/*.sql`), then
services/actions, then UI, then browser verification — and never flips a guard without its
regression test in the same batch.

**Client decisions required before R+1 (E/FLAG items consolidated):**
1. Early settlement: STAFF-allowed or ADMIN-only? (§5/§10 recommendation: ADMIN)
2. `correct_bmr_financials` (corrections that can move money): ADMIN-only? (recommendation: yes)
3. `transfer_ownership` as normal CRM for STAFF? (recommendation: yes)
4. Company assignment for new signups: invite flow vs provisioning vs default company (§7.3)
5. Data export (`export.service.ts`): STAFF-allowed? (recommendation: ADMIN-only — bulk PII)
6. BMR numbering on conversion: renumber vs legacy ranges (§13.3)
7. Record-level Activity visibility for STAFF (recommendation: yes — readable where the record is readable)
8. Optional `audit_logs.root_entity_*` column (recommendation: defer, §11.1-3)
---

## 16. Verification Plan (tests required to prove the target model)

**SQL / RLS (supabase/tests, harness style unchanged):**
- `company_isolation_test.sql` — two companies; every table: A sees only A's rows; B (STAFF and
  ADMIN separately) sees zero of A's rows; derived tables scoped via parent company.
- `company_shared_visibility_test.sql` — within one company: STAFF sees ADMIN-created rows and
  vice versa (the BMR-00125 scenario at SQL level); `audit_logs` visibility (both see company
  activity; neither sees the other company's).
- `staff_mutations_test.sql` — STAFF session executes every §5 staff-allowed RPC + direct
  create/update on customers/projects/properties/documents → success; audit row actor correct.
- `staff_destructive_denial_test.sql` — STAFF session calls **every** §9 destructive RPC + direct
  DELETE / destructive UPDATE paths → all rejected with DB errors (PostgREST-equivalent role).
- `company_admin_destructive_test.sql` — ADMIN executes the destructive set on STAFF-created
  records → success (the "ADMIN manages Rahim's BMR" scenario).
- Re-specified `security_rls_test.sql` (replaces personal-model scenarios), keeping anon /
  no-profile / inactive-profile denials.
- `payments_direct_write_guard`, `refund_direct_write_guard`,
  `financial_children_direct_write_guard` re-run unchanged (**B**).
- MFA/role suites re-run unchanged: `promote_staff_to_admin_test`, `concurrency_promote_test`,
  `profiles_privacy_test`, `profile_self_escalation_test`, `mfa_enrolled_at_guard_test`.

**RPC / service / server-action tests:**
- For every §5 row: member-gate RPC allows STAFF; destructive set rejects STAFF via **direct
  `supabase.rpc` invocation** (no UI) — proves invariant 6.
- Server-action layer mirrors the DB (NotAdminError only for the destructive set).
- Attribution: after each mutation, `audit_logs.actor_id = session uid`; `old_values/new_values`
  populated where the RPC writes them.

**Browser tests (Playwright, existing suite conventions):**
- STAFF creates BMR-00125 for customer Karim → visible to ADMIN immediately; ADMIN edits the
  payment schedule → STAFF sees the update (shared record, two sessions).
- STAFF destructive denial in UI: no affordances AND direct navigation to `/bmrs/{id}/cancel`
  redirects (proxy) while the action itself fails at RPC level (defense-in-depth check).
- Activity: BMR page timeline shows "Rahim Ahmed — Created BMR — <time>"; shows ADMIN's schedule
  edit with ৳ before→after; Customer page shows the same creation event via related activity.
- ADMIN Activity center lists the above with person names; STAFF cannot open `/activity` or
  `/audit-logs` (redirect/403).
- MFA: STAFF normal ops still require a satisfied session per existing policy; ADMIN promotion
  flow unchanged.

**Concurrency / security:**
- Two STAFF members mutating the same BMR concurrently (allocation + edit) — ledger consistency
  triggers hold (extend `concurrency_*` suites).
- Cross-company direct-RPC attack matrix: every destructive RPC under a foreign-company ADMIN
  session → rejected by the rewritten `owns_*` company checks (extends
  `personal_erp_isolation_test` intent).

---

## 17. FACT vs RECOMMENDATION index (constraint-compliance statement)

- **Read-only compliance:** no code, migration, RPC, RLS policy, test, documentation, package, or
  config file was modified; no git operation performed; all pre-existing working-tree changes are
  untouched. The only artifact created is this report file (`tests/batch4r/REPORT.md`), consistent
  with prior read-only batches (4I–4Q).
- **FACTs** (verified in-repo, cited with file/migration references): everything in §2, §4, §5
  "Today" column, §6 current-state halves, §7.1, §8, §9 current columns, §11.1 field table,
  §13.1, and the identity/audit findings of §2.3/§2.4.
- **RECOMMENDATIONs** (not implemented; require client sign-off): §3 model, §5 target column
  (with FLAGs), §7.2–§7.4 company model, §10 target access + FLAGs, §11 architecture, §12 UX +
  terminology, §13 transition design, §14bis invariants, §15 batching, §16 verification plan.
- **Client decisions (E/FLAG)**: consolidated list in §15.