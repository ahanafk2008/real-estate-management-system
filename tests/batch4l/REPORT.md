# Batch 4L — Product / Architecture Audit: the STAFF role and business-data ownership lifecycle

**Status:** `AUDIT COMPLETE — NOTHING IMPLEMENTED, NOTHING CHANGED`
**Mode:** READ-ONLY product/architecture audit. No schema, migration, RPC, RLS, service,
repository, authorization, role, UI, seed, fixture or production-file change. No Git mutation.
**Date:** 2026-09-17
**Question under audit:**

> Is the current STAFF model intentionally designed as a read/operational role with no
> independent business-data creation, or is there a missing ownership/assignment workflow
> in the product?

**Headline answer (evidence-backed):** The repository explicitly documents STAFF as a
read/operational role (`docs/BACKEND_ARCHITECTURE.md` §3), but migration 00022 *replaced*
the read model that documentation describes (role-based "staff read" RLS) with a
**per-user ownership model** in which "every user is the admin of their own ERP" — and that
replacement removed, silently, the only mechanism by which STAFF ever saw anything. The
result is a role that is still labeled, navigable, and guarded as "read/operational" in the
UI and docs, but that has **zero** operational data and **no implemented way to obtain
any**. The STAFF product contract is therefore **not contradictory in intent but is
stale in documentation and incomplete in lifecycle**: the per-user-ownership change was
implemented without re-deciding what STAFF is for.

**Final classification: C — PRODUCT/ARCHITECTURE GAP** (with a strong sub-finding that the
*implementation* is internally consistent; see §15 and §22).

**Artifacts:** `tests/batch4l/db-verification.txt`, `tests/batch4l/route-sweep.txt`,
`tests/batch4l/screens/*.png` (5), `tests/batch4l/next-dev-out.log`,
`tests/batch4l/next-dev-err.log`, `tests/batch4l/git-status-final.txt`.

---

## 1. Read Previous Batch Reports

Read in full before any work:

* `tests/batch4i/REPORT.md` — established: personal-ERP per-user ownership (00020/00022/00023);
  100% of demo data owned by ADMIN profiles; STAFF owns 0 rows (verified by exercising the real
  RLS engine under the staff identity); all seed scripts bind the acting subject to an ADMIN uid;
  ADMIN browser QA blocked by MFA (TOTP secret unavailable, consistent with Batches 3D/4C);
  recommended a dev-only STAFF-bound seed (PATH C).
* `tests/batch4j/REPORT.md` — proved the 4I recommendation **cannot be implemented**: every
  mutation RPC calls `require_admin()`, which rejects the STAFF actor; status `BLOCKED — NO SEED
  IMPLEMENTED`; live proof artifact `require-admin-proof.txt`; STAFF route sweep (empty-state
  only) performed.
* `tests/batch4k/REPORT.md` — design/security review of a privileged dev-only seed channel;
  verdict `NOT SAFE TO IMPLEMENT`; mechanically proved that `require_admin()` is
  schema-qualified and SECURITY DEFINER (uncircumventable without weakening authorization),
  and that "STAFF-owned rows" and "non-ADMIN actor" are mutually exclusive in this
  architecture.

All three findings were treated as verified prior evidence and re-confirmed against the
current tree/database in this batch where relevant (§8, §17).

## 2. Identify the Intended Role Model

### Roles present

`profiles.role` is `user_role` enum with exactly two values in the live DB:
`ADMIN` (4 profiles) and `STAFF` (1 profile). No other roles exist anywhere in the schema,
guards, or UI (`git grep` for role literals; `require_role`/`requireRole` do not exist — the
only two guards are `requireStaff()` and `requireAdmin()`).

### Current implementation (measured)

| Layer | STAFF | ADMIN |
|---|---|---|
| `requireStaff()` (`lib/server/auth.ts:65-71`) | pass (active profile; MFA only if enrolled) | pass |
| `requireAdmin()` (`lib/server/auth.ts:73-85`) | **throws `NotAdminError`** | pass + MFA mandatory |
| `proxy.ts` ADMIN-only lists (`proxy.ts:11-30`) | redirected to `/dashboard` for: `/land-registration`, `/audit-logs`, `/trash`, `/customers/new`, `/bmrs/new`, `/properties/new`, `/financial/payments/new`, `/financial/refunds/new`, `/financial/settlements/new`, `/financial/payments/{id}/edit`, `/bmrs/{id}/cancel`, `/bmrs/{id}/link-plot` | allowed |
| Nav config (`components/layout/nav.ts`) | `adminOnly` items (Land Registration, Audit Logs, Trash) hidden | all items |
| Detail/list pages | `requireStaff()` + `isAdmin` flags controlling action affordances (`dashboard/page.tsx:34-35`, `customers/page.tsx:23-24`, `bmrs/page.tsx:25-26`, all financial pages) | action affordances rendered |
| All 38 service-layer mutation entry points (`git grep "await requireAdmin()" -- lib/services`) | **blocked** | allowed |
| All 29 DB mutation RPCs (`require_admin()`) | **blocked** (DB-enforced) | allowed |
| Search (`app/(app)/search/page.tsx:34`) | reachable, owner-scoped results | reachable, owner-scoped results |
| Settings/Account (`settings/page.tsx:187`, `account/page.tsx:11`, `app/actions/account.ts`) | self-service (own profile, password, MFA, preferences) | same + MFA mandatory |

### Explicitly documented product intent

* `docs/BACKEND_ARCHITECTURE.md` §3 (lines 76–92), verbatim: *"Staff authentication /
  read-only access — STAFF members can sign in and read operational data, but cannot move
  money or write directly."* — reads via RLS staff-select policies, no audit/deleted-records,
  no writes, documents read-only.
* `docs/PROJECT_OVERVIEW.md` (lines 35–38): *"The system is administered internally. Only
  authorized admin staff operate the system."* (written before the role system existed).
* `docs/BUSINESS_RULES.md` §Security: *"Admin controls the system."*
* Migration `00062_signup_default_role_staff.sql`: new signups default to `STAFF`;
  *"ADMIN remains a promoted role"*, *"requireAdmin() protection is untouched"*.

### Inferred/uncertain

* The UI copy *"Staff: read-only"* (`components/bmr/actions.tsx:85`,
  `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32`) signals intended
  STAFF behavior at view level — inference from UI, consistent with §3 of the backend doc.
* **No document defines what data STAFF should see or own under the per-user model.**
  `docs/BACKEND_ARCHITECTURE.md` §3 still describes the *pre-00022* model (`is_staff()`
  read policies, "admin write"), which no longer exists — see §7, §21.

## 3. Trace STAFF Data Lifecycle

Searched actual code/schema/RPCs (git grep over `app/ lib/ components/ supabase/migrations/
docs/` plus live `pg_proc`) for: ownership assignment, ownership transfer, record
assignment, staff/employee assignment, reassignment, owner selection, `owner_id` mutation,
transfer ownership, assignment of customer/BMR/property/payment, staff-specific records.

Mechanisms found:

| Mechanism | Source | DB object | Route/UI | Role | Changes `owner_id`? | Reachable? |
|---|---|---|---|---|---|---|
| **Customer-level BMR ownership transfer** (changes which *customer* owns a BMR — `ownership_history.owner_customer_id`, NOT the profile `owner_id`) | `transfer_ownership` RPC (00012, live body verified); `docs/BACKEND_ARCHITECTURE.md:255-268` describes an `ownershipService`/`/ownership/transfers` UI | `public.transfer_ownership(uuid,uuid,date,uuid,text)` | **No UI in the current app** (`app/(app)/ownership/` contains only a hub page linking to `/land-registration`; no `/ownership/transfers`) | ADMIN (`require_admin` + `owns_bmr` + `owns_customer`, all `owner_id = auth.uid()`) | **No** — never touches `bmr_accounts.owner_id` | RPC exists in DB but no app path calls it |
| **Retirement of the above** | `docs/BUSINESS_RULES.md:137-145`: *"Update 2026-09: the **Ownership Transfer workflow is retired** (per client — 'Land Registration is the workflow used for registration'). The database transfer function and history tables remain for audit, but no active UI/action path uses transfers."* | — | — | — | — | retired |
| **`owner_id` immutability** | `supabase/migrations/00021_owner_id_immutable.sql:43-45`: *"bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users"* (trigger-enforced); `owner_id` defaults to `auth.uid()` on insert for all root tables | `bmr_accounts_guard()` trigger | n/a | n/a | forbidden by trigger | n/a — structurally impossible |
| **Profile ownership transfer / staff assignment** | none | none | none | — | — | — |

Everything else returned no hits: there is no `assign_*`, no staff-assignment table, no
owner-selection UI, no RPC that writes `owner_id` to anything other than `auth.uid()` of the
acting ADMIN, and no trigger that re-points an owner.

**`NO STAFF OWNERSHIP-ASSIGNMENT WORKFLOW FOUND`**

## 4. Trace Business Mutation Permissions

Actual authorization behavior, per category (verified at both the application layer —
`git grep "await requireAdmin()" -- lib/services` (38 hits) plus page-level `requireAdmin()` —
and the database layer — live `pg_proc` scan showing 29 `require_admin()` RPCs):

| Operation | STAFF | ADMIN | Ownership effect |
|---|---|---|---|
| Customer creation | Blocked: app `customer.service.ts:42` `requireAdmin()`; `/customers/new` admin-only + proxy redirect. *DB note:* RLS `customers_insert_own` permits any owner-scoped insert — the ADMIN gate here is application-layer only | Allowed (app-gated); row created with `owner_id = auth.uid()` of the ADMIN | Creates ADMIN-owned row |
| Customer editing | Blocked (app `requireAdmin()`; RLS update owner-scoped) | Allowed | none |
| BMR creation | Blocked: page + `bmr.service.ts:27` + `create_bmr` RPC (DB `require_admin`) | Allowed | RPC derives `owner_id` from the acting ADMIN (00024 owner checks) |
| BMR editing / plot linking | Blocked: `link_plot_to_bmr`, `edit_bmr_property_booking_money`, `edit_installment_schedule`, `generate_installments` RPCs | Allowed | none (owner immutable per 00021) |
| Installment creation/editing | Blocked (RPCs above) | Allowed | none |
| Payment recording / editing / cancel / bounce | Blocked: `record_payment`, `edit_payment`, `cancel_payment`, `bounce_cheque`, `apply_allocation_plan` + direct-write guards (00044/00046/00048/00059) | Allowed | none |
| Development charges | Blocked: `create_development_charge`, `edit_development_charge` | Allowed | none |
| Registration charges | Blocked: `create_registration_charge`, `edit_registration_charge`, `void_registration_charge` | Allowed | none |
| Refunds | Blocked: `refund_payment` (plus independent `assert_active_admin` approver check), `cancel_refund` | Allowed | none |
| Settlements | Blocked: `early_settlement`, `cancel_settlement`, `correct_bmr_financials` | Allowed | none |
| Land registration | Blocked at every layer: proxy redirect, page `requireAdmin()`, `create_land_registration` RPC | Allowed | Creates ADMIN-owned row |
| Document operations | Blocked: upload route handlers + `document.service.ts:25,41` `requireAdmin()`, `remove_*_document` RPCs; storage INSERT gated `is_admin()` | Allowed | Metadata rows inherit parent-owner via RLS |
| Trash / restore / removal | Blocked: `trash.service.ts:18,44`, `removal.service.ts:17,22`, `remove_*` RPCs | Allowed | Rows move to `deleted_records` owned by the acting ADMIN |
| Audit logs | Read: admin-only page; RLS `audit_logs_select_own` (owner-scoped) | Read own; writes occur only as ADMIN RPC side effects (`write_audit` stamps `owner_id = auth.uid()`) | Audit rows created ADMIN-owned |

No judgment attached; this is the measured behavior.

## 5. Determine Whether STAFF Can Ever Create Data

Every STAFF-reachable UI flow was swept live (§18, `route-sweep.txt`). All creation routes
(`/*/new`, `/bmrs/{id}/cancel|link-plot`, `/financial/payments/{id}/edit`) are redirected to
`/dashboard` by the proxy before any server action can run. Every server action/service that
survives a direct POST is `requireAdmin()`-gated. Every financial mutation that survives a
bypassed app layer is `require_admin()`-gated in the DB (29 RPCs re-verified live this batch).

Traced end-to-end for each flow class:

```text
UI (redirected or action button absent for STAFF)
→ Server Action (requireAdmin() throws NotAdminError)
→ Service (same gate)
→ Repository (server client, JWT-bound)
→ RPC / DB (require_admin() raises 'actor …0002 does not have ADMIN role')
→ owner_id (never created; ownership defaults derive from auth.uid())
→ RLS (owner-scoped; STAFF sees 0 rows)
```

Non-business mutations STAFF *can* perform: own profile name/phone
(`lib/repositories/profile.repository.ts` — `updateOwnProfile`, self-scoped by
`profiles_update_self` RLS), password change, MFA enrollment (optional for STAFF),
preferences/notification settings. None creates business rows.

**`STAFF HAS NO IMPLEMENTED BUSINESS-DATA CREATION PATH`**

## 6. Determine Whether ADMIN Can Assign STAFF Data

* **Assign a customer/BMR/property/financial record to STAFF:** no UI, no server action, no
  RPC, no table column for a "responsible staff" reference exists. Business tables carry
  only `owner_id` (the owning *profile*) and business-owner references (`customer_id`,
  `owner_customer_id`) — none of which can name a STAFF user as recipient.
* **Transfer a BMR/customer/properties/financial records to another user:** structurally
  impossible — `owner_id` is trigger-immutable (00021: *"a BMR cannot be transferred between
  users"*) and every ownership helper (`owns_bmr`, `owns_customer`, `owns_project`,
  `owns_property`, `owns_land_registration`, `owns_deleted_record`, `owns_source_row`;
  verified live) predicates on `owner_id = auth.uid()`. The only "transfer" function
  (`transfer_ownership`) moves a BMR between *customers* inside one owner's data and its
  workflow is retired (§3).
* **Promote STAFF → ADMIN (the only way a "STAFF" account could acquire data through the
  app's own gates):** no promotion UI or action exists anywhere in the app
  (`git grep promote|changeRole|setRole` over `app/ lib/services/` — no role-mutation code;
  the only profile update writes name/phone). Role changes happen only outside the
  application (seed/DB).
* ADMIN viewing a record does **not** imply assignment capability: ADMIN pages are read/
  write over ADMIN-owned rows only; no "assign" affordance exists in any component
  (`components/` swept).

**`NO IMPLEMENTED ADMIN→STAFF OWNERSHIP ASSIGNMENT FOUND`**

## 7. Analyze RLS Intent

* `supabase/migrations/00022_rls_per_user.sql` header (lines 1–10), verbatim:
  *"Concept: a user can only see / modify rows whose owner_id is auth.uid() (root tables) or
  whose parent row's owner_id is auth.uid() (derived tables). ADMIN role checks are removed:
  **every user is the admin of their own ERP**. The `is_admin()` helper is kept for code that
  still references it (e.g. service-layer logs) but is no longer required to gate data
  access. … It is a single, atomic change to the access model."*
* All root-table policies: `using/with check (owner_id = auth.uid())`; derived tables: parent
  `owner_id = auth.uid()`; audit/deleted records: owner-scoped; profiles:
  `profiles_select_own_or_directory` (`using (true)` — directory visibility for actor-name
  resolution, later privacy-hardened by 00052) + `profiles_update_self`.
* **Exceptions:** ADMIN gets **no** RLS exception. STAFF gets **no** exception. service_role
  is not referenced by any policy. There are no shared records and no internal-tool bypass.
  The *only* owner-independent visibility is the profiles directory (names/roles, no phone).
* Intent is therefore unambiguous and consistent: `owner_id = auth.uid()` is THE visibility
  boundary, by design, for every role.
* Consequence the migration introduced (factual, not a judgment): the *previous* model
  (`00013`/`00017`, dropped by 00022) had role-based policies (staff read / admin write);
  00022 replaced them with ownership-scoped ones. `docs/BACKEND_ARCHITECTURE.md` §3 still
  documents the dropped model.

## 8. Analyze require_admin()

Live definition (re-verified read-only this batch; `db-verification.txt`):

1. `auth.uid()` must be non-null (session required);
2. caller-supplied `p_actor_id`, when present, must equal `auth.uid()` (no impersonation);
3. the **same actor's** `public.profiles` row must exist and be active;
4. that role must be `ADMIN`, else `raise exception 'actor % does not have ADMIN role'`.

* `SECURITY DEFINER` with a schema-qualified `public.profiles` lookup — caller-side tricks
  cannot substitute the row (mechanically established by Batch 4K, T2/T3).
* `PUBLIC EXECUTE` revoked; only `authenticated` may invoke the gated functions.
* **Coverage re-verified live: exactly 29 public functions contain `require_admin`**
  (`apply_allocation_plan`, `bounce_cheque`, `cancel_bmr`, `cancel_payment`, `cancel_refund`,
  `cancel_settlement`, `correct_bmr_financials`, `create_bmr`, `create_development_charge`,
  `create_land_registration`, `create_registration_charge`, `early_settlement`,
  `edit_bmr_property_booking_money`, `edit_development_charge`, `edit_installment_schedule`,
  `edit_payment`, `edit_registration_charge`, `generate_installments`, `link_plot_to_bmr`,
  `rebuild_bmr_caches`, `record_payment`, `refund_payment`, `remove_bmr_document`,
  `remove_customer`, `remove_customer_document`, `remove_project`, `remove_property`,
  `transfer_ownership`, `void_registration_charge`) — matching Batches 4J (§6) and 4K (T14).
* **Scope:** the gate is **database-enforced** for every financial/derived/land-registration/
  removal mutation and is **universal within that RPC set** (not financial-only, not
  record-type-specific). However, it is *not* the only authorization mechanism: creation of
  customers, projects, properties and document *metadata* happens through direct table
  writes guarded by `requireAdmin()` **at the application layer only** (RLS write policies
  are owner-scoped, not role-scoped — 00022). The DB-level direct-write guards that do exist
  (00011 triggers, 00044/00046/00048/00059) protect financial children and cache columns,
  not root-table creation. So: ADMIN-only mutation is **universal in the application layer,
  DB-enforced for all 29 RPCs, and application-layer-only for direct root-table creation**.
  This nuance creates no STAFF path (all app entry points are gated), but it is a fact about
  where each gate lives.

## 9. Investigate the Meaning of STAFF

Explicit statements found, attributed to exact sources:

| Source | Statement |
|---|---|
| `docs/BACKEND_ARCHITECTURE.md:76-92` (§3 "Staff authentication / read-only access") | "STAFF members can sign in and read operational data, but cannot move money or write directly"; staff read via RLS; "No writes: RLS write policies require `is_admin()`; financial functions raise for non-ADMIN actors" (**describes the pre-00022 policy set**) |
| `docs/BACKEND_ARCHITECTURE.md:51` | "ADMIN and STAFF both land on the dashboard; the UI shows admin-only screens based on role" |
| `docs/PROJECT_OVERVIEW.md:35-38` | "The system is administered internally. Only authorized admin staff operate the system." |
| `docs/BUSINESS_RULES.md:182` | "Admin controls the system." |
| `supabase/migrations/00062_signup_default_role_staff.sql` | new signups default to STAFF; "ADMIN remains a promoted role"; promotion happens "explicitly" (outside the app — no in-app promotion path exists) |
| `components/bmr/actions.tsx:85`, `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32` | UI labels for non-admins: "Staff: read-only" |
| `app/(app)/ownership/page.tsx:38-44` | STAFF card: "Admin access required — Land registration records are managed by administrators only." |
| `app/login/page.tsx:15` | error copy: "This account has no staff profile." (uses "staff" generically for any profile) |
| `docs/BACKEND_ARCHITECTURE.md:117` | RPC calls "carry the user's JWT, so `auth.uid()` resolves to the signed-in staff member" (generic usage) |

No document describes STAFF as a data-entry, financial-operator, assigned-records, or
personal-records role. No document defines STAFF's data visibility under the per-user model.
Isolated wording ("read-only", "read operational data") is treated as directional, not as a
full product requirement (per the brief).

## 10. Audit STAFF-Reachable Routes

Live sweep as the signed-in STAFF account (full transcript: `route-sweep.txt`):

| Route | Classification (STAFF) |
|---|---|
| `/dashboard` | reachable — populated-capable *only if* STAFF owned data; currently all counters 0, "No payments yet", "No BMR accounts yet"; Audit card hidden |
| `/customers` | reachable — empty-state only (0 customers) |
| `/customers/new` | redirect → `/dashboard` (admin-only) |
| `/customers/[id]` | reachable but **inaccessible due to ownership** for ADMIN-owned rows (isolation 404 — verified §18) |
| `/bmrs` | reachable — empty-state only |
| `/bmrs/[id]` | same as `/customers/[id]`; verified HTTP 404 for an ADMIN-owned BMR |
| `/bmrs/new`, `/bmrs/[id]/cancel`, `/bmrs/[id]/link-plot` | redirect (admin-only) |
| `/properties`, `/properties/[id]` | reachable — empty-state only (0 plots) |
| `/properties/new` | redirect (admin-only) |
| `/projects`, `/projects/[id]` | reachable — empty-state only (0 projects) |
| `/financial/payments` | reachable — empty-state only (0 payments) |
| `/financial/payments/new`, `/financial/payments/[id]/edit` | redirect (admin-only) |
| `/financial/installments` | reachable — empty-state only |
| `/financial/dev-charges` | reachable — empty-state only (0 charges) |
| `/financial/registration-charges` | reachable — empty-state only (0 charges) |
| `/financial/refunds` | reachable — empty-state only (0 refunds) |
| `/financial/refunds/new` | redirect (admin-only) |
| `/financial/settlements` | reachable — empty-state only (0 active settlements) |
| `/financial/settlements/new` | redirect (admin-only) |
| `/land-registration` | redirect (admin-only, proxy) + page-level `requireAdmin()` |
| `/ownership` | reachable — hub renders a disabled "Admin access required" card for STAFF |
| `/documents` | reachable — hub page with browse links; no owned documents exist to list |
| `/audit-logs` | redirect (admin-only, proxy) + page `requireAdmin()` |
| `/trash` | redirect (admin-only, proxy) + page `requireAdmin()` |
| `/settings` | reachable — self-service; shows role "STAFF" and the active-profiles directory (names/roles) |
| `/account` | reachable — self-service account workspace |
| `/search` | reachable — owner-scoped; returns "No results" for STAFF (verified §13/§18) |
| `/dashboard` recent-activity panel | admin-only (`dashboard/page.tsx:56`, `:381`) |

## 11. Land Registration

STAFF exclusion is enforced at four independent layers, all verified in the current tree:

1. **Proxy:** `proxy.ts:11-13` lists `/land-registration` in `ADMIN_ONLY_PATHS`; non-ADMIN
   → redirect to `/dashboard` (`proxy.ts:252-259`).
2. **Page:** `app/(app)/land-registration/page.tsx:25`, `new/page.tsx:8`,
   `[id]/page.tsx:30` all `await requireAdmin()`.
3. **Service:** `landRegistration.service.ts:40,118` `requireAdmin()`.
4. **RPC/DB:** `create_land_registration` is one of the 29 `require_admin()` functions.
5. **RLS:** `land_registrations` is a root table — `owner_id = auth.uid()` for all
   operations (00022); STAFF sees 0 rows regardless.

Intentionality signals from the implementation/docs: nav item is `adminOnly: true`
(`nav.ts`); the `/ownership` hub explicitly renders *"Land registration records are managed
by administrators only"* for STAFF; `docs/BUSINESS_RULES.md:139-142` names Land
Registration as the workflow that replaced ownership transfer (an admin-performed legal
process). All signals point the same way: ADMIN-only by design, with STAFF exclusion both
implemented and surfaced deliberately. Not changed.

## 12. Documents / Audit / Trash / Settings

| Area | STAFF visibility | STAFF mutation | ADMIN visibility | ADMIN mutation | Ownership behavior |
|---|---|---|---|---|---|
| `/documents` | Hub page reachable; lists only documents of customers/BMRs the user owns → 0 for STAFF | Upload/replace/remove all `requireAdmin()`-gated (routes + service + RPCs) | Own documents only (RLS-derived) | Allowed | `customer_documents`/`bmr_documents` policies derive from parent `owner_id`; storage INSERT gated `is_admin()` |
| `/audit-logs` | **Redirected away** (proxy + page `requireAdmin()`); RLS `audit_logs_select_own` would show only own rows anyway (0 for STAFF) | None (immutable trigger) | Own audit rows only (987 rows owned by dev-admin in DB) | None (writes happen as RPC side effects) | `owner_id = auth.uid()` at write time by `write_audit` |
| `/trash` | **Redirected away** (proxy + page `requireAdmin()`); `trash.service.ts:18,44` gated | None | Own `deleted_records` (2 rows, owned by dev-admin) | Restore/remove via `require_admin` RPCs + `owns_deleted_record` | `deleted_records.owner_id = auth.uid()` |
| `/settings` | Reachable: profile name/phone (self), password, optional MFA, appearance/preferences, notification preferences; sees directory of active profiles (names/roles only — phone hidden by 00052) | Self-service only | Same self-service + mandatory MFA | Self-service only | `profiles_update_self` (`id = auth.uid()`); no user-management UI exists for anyone |
| `/account` | Reachable: own sessions/security activity, recovery email | Self-service only | Same | Self-service only | Session/identity self-scoped |

## 13. Search Behavior

* Implementation: `lib/repositories/globalSearch.repository.ts` — *"Every query runs on the
  cookie-bound authenticated server client, so the signed-in user's RLS visibility is
  authoritative (no service-role client, no new RPCs, no schema/RLS changes). A record the
  user cannot select simply never becomes a candidate."* (`globalSearch.repository.ts:16-19`);
  the `/search` page re-affirms RLS scoping (`search/page.tsx:23-27`).
* Owner-scoped: yes — entirely. No role-based exception exists anywhere in the search path.
* STAFF with 0 owned records: verified live — `?q=Asif` (an ADMIN-owned customer name) and
  `?q=100` (an ADMIN-owned BMR number) both return "No results" for STAFF.
* ADMIN search: same code path; would see ADMIN-owned records only (not verifiable in
  browser this batch due to MFA; code-derived).
* RLS respected: yes — by construction (authenticated client) and by live observation.
  Not modified.

## 14. Product Workflow Reconstruction

As currently implemented (evidence: services, RPCs, RLS, seed scripts, live data):

### Customer lifecycle
Who creates: **ADMIN only** (`requireAdmin()` service + admin-only `/customers/new`).
Who owns: the creating ADMIN (`owner_id = auth.uid()`). Who can edit: the owning ADMIN
(RLS owner-scoped; app-layer `requireAdmin()`). No hand-off mechanism exists.

### BMR lifecycle
Who creates: **ADMIN only** (`create_bmr` RPC). Who owns: the creating ADMIN. Who can modify:
the owning ADMIN (all 29 RPCs; `owner_id` trigger-immutable). No re-assignment exists.

### Financial lifecycle
Who records payments / creates charges / processes refunds and settlements: **ADMIN only**,
always through the 29 `require_admin()` RPCs; refunds additionally require an active-ADMIN
approver (`assert_active_admin`). All financial children are bound to the owning ADMIN's
BMRs (00024 owner checks + direct-write guards).

### Staff lifecycle
How does a STAFF user receive useful business data?
**There is currently no implemented mechanism.** Not by creation (§5), not by assignment
(§6), not by role promotion in-app (§6), not by shared visibility (§7), not by transfer
(structurally forbidden, §3). The only theoretical routes are outside the product entirely:
direct DB seeding bound to the STAFF uid (blocks on `require_admin`, Batches 4J/4K) or a
manual role change in the database (outside the application; no in-app promotion path).

## 15. Architectural Consistency

```text
ADMIN-only mutations        (38 app-layer gates + 29 DB-enforced RPCs)  ✔ implemented
+ per-user owner_id         (00020/00021 — immutable, default auth.uid()) ✔ implemented
+ owner-scoped RLS          (00022/00023 — no role exceptions)           ✔ implemented
+ no ownership assignment   (§3, §6 — none exists; transfer forbidden)   ✔ implemented
= STAFF cannot obtain business data                                      ✔ follows necessarily
```

The implementation is **internally consistent**: every layer agrees, and the empty STAFF
environment is the deterministic product of the four stated invariants. What is *not*
consistent is the **narrative layer**:

* `docs/BACKEND_ARCHITECTURE.md` §3 still documents the pre-00022 role-based read model
  ("staff read operational data" via `is_staff()` policies, "admin write") that 00022
  explicitly dropped ("ADMIN role checks are removed… every user is the admin of their own
  ERP").
* The UI still labels non-ADMIN affordances "Staff: read-only" and gives STAFF full
  navigation of operational screens whose data model guarantees emptiness.
* The role still exists, is still the default for new signups (00062), and is still
  "promoted" to ADMIN out-of-band — but no document explains what a STAFF user is *for*
  after the access-model change.

Per the brief's taxonomy, this is **Apparently incomplete** at the product level (STAFF
functionality — navigation, read-only labels, an operational shell — suggests STAFF should
operate on business data, but no ownership/data lifecycle exists), *superimposed on* an
implementation that is internally consistent. It is **not** Contradictory: no two
implemented parts disagree about STAFF's actual capabilities. It is **not** Explicitly
intentional: no document states STAFF is meant to be permanently dataless. The decisive
question — was dropping the staff-read model in 00022 meant to retire STAFF's purpose, or
was the lifecycle simply never re-designed? — is answered nowhere in the repository.

## 16. Requirement Gap (no solution designed)

The gap, stated as a requirement question only: **the product has no defined answer to
"what business data, if any, is a STAFF user supposed to see or work on, and through which
legitimate lifecycle does any STAFF user acquire it?"** Resolution requires a product
decision (role purpose, ownership/visibility model, or explicit retirement of the role's
operational framing). Per the brief, no RPC, RLS change, transfer mechanism, shared-ownership
model, organization layer, seed bypass or privileged SQL is proposed here.

This batch deliberately separates the two things Batches 4I–4K had been circling:

* **QA problem:** the *absence of populated STAFF test data* — a consequence.
* **Product/architecture problem:** the *absence of any legitimate STAFF ownership
  lifecycle* — the cause. Creating test data would address the consequence while leaving
  the cause undecided.

## 17. Database Verification (read-only; full transcript `db-verification.txt`)

* Roles: `ADMIN|4`, `STAFF|1`.
* BMR ownership: `ahanaf376@gmail.com` (ADMIN) 20, `admin@rems-dev.test` (ADMIN) 15,
  two MFA-matrix test admins 0, `staff@rems-dev.test` (STAFF) **0**.
* Owner distribution: every business row in `customers` (42), `bmr_accounts` (35),
  `properties` (70), `projects` (11), `land_registrations` (3), `deleted_records` (2) is
  owned by one of the two ADMIN uids. `audit_logs` (1009 rows) owned by the dev-admin
  (987) plus eight rows from other test-session actors. **STAFF owns 0 rows in every
  business table.**
* Tables carrying an `owner_id` column: `audit_logs`, `bmr_accounts`, `customers`,
  `deleted_records`, `land_registrations`, `projects`, `properties` (financial children
  inherit via parent-owner policies). No `assigned_to`/`responsible_staff`-type column
  exists on any business table.
* Ownership-related DB objects: 29 `require_admin()` functions (incl. the retired
  `transfer_ownership`); `owns_*` helpers all predicate on `owner_id = auth.uid()`;
  `bmr_accounts_guard` forbids `owner_id` change. **No assignment/transfer-of-user-ownership
  object exists.**
* No secrets, passwords, TOTP factors, or keys were queried or exposed.

## 18. Browser Verification (STAFF account, normal authentication only)

Signed in through the standard `/login` form (dev seed account; no MFA is enrolled for
STAFF, none bypassed). Full transcript: `route-sweep.txt`; screenshots in
`tests/batch4l/screens/`. Highlights:

* Dashboard/customers/BMRs/properties/projects/all six financial routes/documents/
  settings/account: **200, rendered, empty-state** (all counters 0).
* `/land-registration`, `/audit-logs`, `/trash`, and all seven creation routes:
  **redirected to `/dashboard`** by the proxy.
* `/ownership`: rendered with the "Admin access required" disabled card.
* RLS isolation probe: `/bmrs/0dedbafb-…` (an ADMIN-owned BMR) as STAFF → **HTTP 404**.
* Search probes: ADMIN-owned customer name and BMR number → "No results" (owner-scoped).
* Settings: role shown "STAFF"; active-profiles directory visible (names/roles only).
* Nav: Land Registration, Audit Logs, Trash hidden; Workspace/Financial/Records/System
  sections present.

Screenshots: `staff-dashboard.png`, `staff-customers-empty.png`,
`staff-ownership-admin-gated.png`, `staff-settings.png`,
`staff-bmr-detail-rls-404.png`.

**ADMIN browser testing: NOT VERIFIABLE** — `admin@rems-dev.test` is MFA-enrolled and the
TOTP secret is unavailable; this is the same environment limitation recorded by Batches
3D, 4C, 4I, 4J and 4K. Not bypassed. No ADMIN authorization behavior was asserted from the
browser; ADMIN-side statements in this report are code/DB-derived and marked as such.

## 19. QA Implications

**Currently possible:**

* STAFF — authorization QA (route access, redirect behavior, action gating) ✔ (performed
  this batch and in 4F/4G/4J)
* STAFF — RLS isolation QA ✔ (isolation 404 verified live)
* STAFF — empty-state QA ✔ (every reachable route, verified live)
* STAFF — responsive/navigation QA ✔ (layout renders; nav filtering verified)
* STAFF — restricted-route QA ✔ (§10 table)
* STAFF — search-empty-state QA ✔ (verified live)
* ADMIN — populated business QA: data exists (35 BMRs, 42 customers, 70 properties, …) but
  browser authentication is blocked by the missing TOTP secret — **NOT VERIFIABLE** until
  ADMIN MFA credentials become available (an environment limitation, unchanged across six
  batches).

**Populated STAFF QA:** **Unsupported** — not because tooling is missing, but because the
product itself provides no legitimate lifecycle by which a STAFF account can own business
rows (Batches 4I→4K characterized every candidate mechanism; this batch confirms at the
product level that none is intended-or-implemented). "Intentionally unnecessary" cannot be
claimed: no document states STAFF populated QA is unnecessary, and no document states STAFF
should have data either. The label depends on the §22/§23 product decision, not on QA
tooling.

## 20. Test-Data Implication

The distinction required by the brief is directly evidenced here:

* **QA data problem** would mean: STAFF legitimately can own business data in production,
  and only test tooling fails to produce it. That is **not** what the repository shows.
* **Product ownership problem** is what the repository shows: even a perfect seed cannot
  create *legitimate* STAFF-owned data without either (a) driving RPCs as a non-ADMIN actor
  (impossible — §8), (b) weakening the ADMIN gate (forbidden/unsafe — 4K), (c) hand-writing
  rows as a superuser (falsifies ownership/audit provenance and violates the "caches are
  never hand-written" invariant — 4J), or (d) changing the STAFF profile's role (a product
  role decision, not a test-data task).

Therefore: creating a fake STAFF seed would not merely paper over a test-data gap — it
would conceal an unanswered product question about STAFF's purpose and data lifecycle.
Nothing was created or solved in this batch; the question is handed to the maintainers.

## 21. Documentation Gap

Explicit documentation that **exists**: role-gating summary (BACKEND_ARCHITECTURE §3 —
stale relative to 00022), signup default role (00062), ownership-transfer retirement
(BUSINESS_RULES §Ownership), security principles, "admin controls the system" statements.

Explicit documentation that **does not exist** anywhere in the repository (searched:
`docs/`, root `*.md`, migration comments, code comments):

* STAFF responsibilities under the per-user ownership model
* the ownership model itself as a product concept (it exists only as a migration comment
  in 00022: "every user is the admin of their own ERP")
* ADMIN responsibilities as a data-owner role (vs. merely a permission tier)
* record assignment (no document mentions any)
* data visibility for a role with zero owned rows
* whether STAFF populated QA is needed or unnecessary

**`STAFF PRODUCT CONTRACT IS NOT EXPLICITLY DOCUMENTED`** — evidenced above. No
documentation was created in this batch.

## 22. Final Classification

**C — PRODUCT/ARCHITECTURE GAP.**

Evidence chain: (1) the repository explicitly documents STAFF as a read/operational role
(BACKEND_ARCHITECTURE §3) and the UI still frames it that way ("Staff: read-only", full
operational navigation); (2) migration 00022 silently replaced the role-based read model
that documentation describes with strict per-user ownership, without any recorded product
decision about STAFF's new role; (3) no creation path (§5), assignment path (§6), promotion
path (§6), transfer path (§3 — structurally forbidden by 00021), or shared visibility (§7)
exists; (4) therefore STAFF is a role the product still presents as operational but which
can never hold operational data. That is neither
A (no document states STAFF is intentionally dataless), nor B (no assignment workflow
exists to be "incomplete" — there is none at all), nor D (no two implemented parts
conflict), nor E (the evidence is extensive and consistent). The gap is between the
**stated intent** (operational staff) and the **implemented lifecycle** (none) — a product
decision that was never made or never recorded.

Not chosen out of QA convenience: classification B would be the convenient one for
populated STAFF QA, and the evidence does not support it.

## 23. Recommendation (neutral; no implementation)

Next investigation / product decision, in priority order:

1. **Clarify and document the STAFF business-data ownership requirement**: does a STAFF
   user in production need to see or own business data at all? This is the decision every
   downstream item depends on. (Product decision — owner: maintainers/client.)
2. If STAFF is read/operational **within an ADMIN's business**, the per-user visibility
   boundary introduced by 00022 needs an explicit re-statement of intended visibility
   (the current docs describe a model that no longer exists). (Requirement clarification.)
3. If STAFF is to remain a non-operational or administratively-created role, update
   `docs/BACKEND_ARCHITECTURE.md` §3 and the STAFF-facing UI copy to state that
   explicitly, and treat STAFF as empty-state-only for QA. (Documentation decision.)
4. If populated STAFF QA is required regardless, the unblocking decision is the one
   recorded by 4J §24 / 4K §23 — an architecture/product decision, not a coding task.
5. Consider reconciling the stale §3 documentation with migration 00022's access-model
   change as a standalone documentation task (separate from this audit).

None of these are implemented here.

## 24. Known Limitations

* **ADMIN MFA browser limitation:** `admin@rems-dev.test` is TOTP-enrolled; the secret is
  unavailable (`tests/batch4i` re-verified `scripts/_mfa_secret.txt` absent). ADMIN-side
  browser behavior was therefore **not** verified this batch; ADMIN statements are
  code/database-derived. Same limitation as Batches 3D, 4C, 4I, 4J, 4K.
* **STAFF owns 0 business rows** (verified live); all STAFF observations are of the
  empty-state environment.
* **No product-requirements document exists** beyond `docs/` (REQ 1–20 era) and migration
  comments; the client's intent for STAFF post-00022 is nowhere recorded. STAFF intent
  conclusions are attributed to their exact sources and flagged where they predate 00022.
* `/bmrs/[id]`, `/customers/[id]` and other detail routes were probed only via the
  ADMIN-owned isolation case (404) — a *populated* STAFF detail-route experience does not
  exist to verify.
* The dev server used for the browser sweep was started detached by this batch (the
  surviving log, `tests/batch4l/next-dev-out.log`, is from the second run — the first
  run's log, which contained the sign-in record, was overwritten by the restart; the
  sign-in line is quoted verbatim in `route-sweep.txt` from the live observation) and
  stopped afterwards; the sweep observed the working tree as it stands (which includes
  pre-existing uncommitted modifications from earlier batches — this batch modified none
  of them).
* Role promotion exists only outside the application; its real-world procedure (who
  promotes, with what checks) is not documented and was not inferred.

## 25. Final Verification

* **`git status --short`** captured after all work → `tests/batch4l/git-status-final.txt`
  (187 entries = the 183 pre-existing entries recorded by Batch 4I plus this batch's
  untracked `tests/batch4l/` additions; no tracked file was modified by this batch).
* No production file, schema, migration, RPC, RLS policy, auth mechanism, role, seed, or
  fixture modified. This batch created only: `tests/batch4l/REPORT.md` (this file),
  `tests/batch4l/db-verification.txt`, `tests/batch4l/route-sweep.txt`,
  `tests/batch4l/screens/*.png` (5), `tests/batch4l/next-dev-out.log`,
  `tests/batch4l/next-dev-err.log`, `tests/batch4l/git-status-final.txt`.
* Database: all queries were read-only (`SELECT`, catalog, `pg_get_*`); zero
  INSERT/UPDATE/DELETE/DDL; zero rows mutated; no ownership altered; RLS untouched.
* No MFA bypass, no RLS bypass, no privileged seed, no STAFF data created, no ADMIN data
  touched, no secrets exposed (dev seed credentials were used solely through the normal
  login form and are already in the committed seed file; not reproduced in this report).
* No Git mutations: no commit/reset/restore/stash/clean/checkout/switch/branch. The dev
  server process was started and stopped (`next dev`, PIDs 12216/19104) — an environment
  action, not a repository or database mutation.
* Previous batches intact: `tests/batch4b` … `tests/batch4k` present and untouched
  (read-only listings).
* Honesty statement: every "NOT VERIFIABLE" above was genuinely not verifiable and is
  labeled; all counts/behaviors come from executed read-only probes or verbatim sources.
