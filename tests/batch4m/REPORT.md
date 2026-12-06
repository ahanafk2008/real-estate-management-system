# Batch 4M — Final Requirements & Architecture Reconciliation: STAFF role and the per-user ownership model

**Status:** `AUDIT COMPLETE — NOTHING IMPLEMENTED, NOTHING CHANGED`
**Mode:** READ-ONLY requirements/architecture reconciliation. No application code, UI, schema,
migration, RPC, RLS, auth, role, ownership, seed, test-data or documentation change. No Git
mutation. No database mutation.
**Date:** 2026-09-17
**Question under audit:**

> What ownership and STAFF behavior was actually intended by the client/project after the
> ownership-model migration (00020–00023)?

**Headline answer:** The repository contains **explicit, repeated, written statements of the
per-user ("personal ERP") ownership model** — in migration comments (00022, 00027, 00028, 00029),
in the pivotal commit message (`fe2948c "feat: convert ERP to personal user workspaces"`, tagged
`personal-erp-20260826`), in DB tests ("there is no shared company dataset"), and in current
product-facing UI copy (`/signup`: "Your own private workspace. Empty until you add data.").
Migration **00062** explicitly designates STAFF as the **default role of every new signup**
("new users default to 'STAFF' … promoted explicitly") — i.e. STAFF's documented meaning
post-00022 is **"a not-yet-promoted user of their own personal ERP"**, not "a read-only employee
of a shared dataset". What the repository does **not** contain anywhere is an explicit statement
of any STAFF-specific *workflow* (no assignment, no shared records, no staff data-creation path).
The pre-00022 "staff read/operational" language survives only in **stale documentation**
(`BACKEND_ARCHITECTURE.md` §3, `PROJECT_OVERVIEW.md`, `DATABASE_ARCHITECTURE.md`) and in legacy
UI micro-copy ("Staff: read-only").

**Final product-intent classification: A — PERSONAL ERP MODEL IS EXPLICIT** (§20).
**Final architecture classification: Internally consistent** (implementation), with explicitly
stale documentation and an incomplete STAFF lifecycle (§21).

---

## 1. Previous Audit Reports (read before any work)

Read in full: `tests/batch4i/REPORT.md`, `tests/batch4j/REPORT.md`, `tests/batch4k/REPORT.md`,
`tests/batch4l/REPORT.md`. Their verified findings, used as prior evidence and not re-experimented:

| Batch | Established (verified) |
|---|---|
| 4I | Personal-ERP per-user ownership (00020/00022/00023); 100% of dev data owned by ADMIN profiles; STAFF owns 0 rows (proven by exercising the real RLS engine under the staff identity); all seeds bind the acting subject to an ADMIN uid; ADMIN browser QA blocked by MFA (TOTP secret unavailable — also true in 3D/4C); recommended a dev-only STAFF-bound seed (PATH C). |
| 4J | The 4I recommendation **cannot be implemented**: every mutation RPC calls `require_admin()`, which rejects the STAFF actor. Status `BLOCKED — NO SEED IMPLEMENTED`. Live proof `require-admin-proof.txt`. STAFF route sweep performed (empty states; one expected isolation 404). |
| 4K | Design/security review of a privileged dev-only seed channel: `NOT SAFE TO IMPLEMENT`. Mechanically proved `require_admin()` is schema-qualified SECURITY DEFINER (uncircumventable without weakening authorization), and that "STAFF-owned rows" and "non-ADMIN actor" are mutually exclusive in this architecture. |
| 4L | Final classification **C — PRODUCT/ARCHITECTURE GAP**: 00022 replaced the role-based read model with `owner_id = auth.uid()`; `owner_id` effectively immutable; STAFF owns 0 rows; STAFF has no business-data creation path; ADMIN has no implemented user-ownership assignment workflow; implementation internally consistent; intended post-00022 STAFF contract undocumented; older docs still describe STAFF as read-operational. |

No experiment from 4I–4L was repeated. This batch adds **new documentary evidence** the prior
batches had not fully mined: the commit history around the ownership pivot, migration 00062,
the working-tree UI copy, and a repo-wide requirements sweep.


---

## 2. Repository-Wide Requirements Search (explicit requirements concerning STAFF/ownership)

Searched the entire working tree via `git grep` (tracked files only — `.kilo/worktrees/*` copies
found by the raw search tool were **excluded as non-authoritative worktree duplicates**), plus
direct reads. Terms: `STAFF`, `ADMIN`, `employee`, `user`, `ownership`, `owner`, `assignment`,
`transfer`, `shared`, `operational`, `read-only`, `personal ERP`, `multi-user`, `team`,
`organization`, `tenant`, `company`, `workspace`, `BMR ownership`, `access control`, `invite`,
`promote`, `role change`.

### Where explicit requirements live

| Source | Nature | STAFF/ownership content |
|---|---|---|
| `docs/BUSINESS_RULES.md` | **Client-confirmed requirements** (Stage 2, "client's confirmed answers (REQ 1–20)") | **Zero STAFF mentions. Zero user-ownership mentions.** "Ownership" section = customer *property*-ownership transfer (retired 2026-09 per client). Security: "Admin controls the system." |
| `docs/PROJECT_OVERVIEW.md`, `DATABASE_PLAN.md`, `DATABASE_ARCHITECTURE.md`, `DATABASE_IMPLEMENTATION_REPORT.md` | Planning/design docs (pre-personal-ERP; last touched by commit `57e3d07`) | profiles = "Staff who operate the system"; role enum `ADMIN`/`STAFF`; "Staff are deactivated… never deleted"; scale "~≤10 staff"; "Only authorized admin staff operate the system". **No ownership/assignment model.** |
| `docs/BACKEND_ARCHITECTURE.md` | **STAGE 4A — "DESIGN ONLY"** (predates implementation) | §3 "Staff authentication / read-only access"; "RLS (staff-read/admin-write)" — describes pre-00022 architecture (see §4). |
| `supabase/migrations/00020–00023, 00026–00029, 00062` | Implementation comments = the only written statements of the new model | See §5. |
| Commit `fe2948c` message | Implementation intent statement | "feat: convert ERP to personal user workspaces" + enumerated scope (see §6). |
| `supabase/tests/security_rls_test.sql`, `personal_erp_isolation_test.sql`, `personal_erp_bmr_numbering_test.sql` | Executable specification | "every user is the admin of their own ERP; there is no shared company dataset" (`security_rls_test.sql:15-17`); staff-creates-own-row positive control. |
| Current UI (`app/`, `components/`) | Product-facing language | `app/signup/page.tsx:23` "Your own private workspace. Empty until you add data."; `AppShell.tsx:166,183` badge "Administrator"/"Staff"; `bmr/actions.tsx:85`, `payment/actions.tsx:42`, `refund/actions.tsx:32` "Staff: read-only" (see §7). |
| `tests/batch*` reports | Audit documentation, not product requirements | n/a |

**Requirement-search conclusion (FACT):** after 00022, **no client-requirements document and no
product document states any STAFF-specific workflow, record-assignment mechanism, shared dataset,
or employee relationship**. The only explicit post-00022 statements about STAFF are migration
comments (00062: default role, "promoted explicitly") — implementer statements, not
client-confirmed requirements. Technical comments were treated as implementer intent (not client
requirements) only where they are explicitly written as intent ("Goal:", "Concept:", "Decision
matrix:", "must", "should"); that flagging is maintained throughout this report.

---

## 3. `docs/BUSINESS_RULES.md` — what it does and does not say

Read in full (Stage 2 Revision; records client-confirmed REQ 1–20).

### What it says

* **Users/roles:** **no section on users or roles exists.** The only role-like statements are in
  *Security*: "Admin controls the system", "Important changes must be recorded in an audit
  history", "Customer information must not be publicly accessible".
* **"Ownership" section:** exclusively **customer→property ownership transfer** ("Ownership
  transfer keeps the same BMR, all financial history…"), **retired 2026-09** ("per client —
  'Land Registration is the workflow used for registration'"; DB transfer function and history
  tables remain for audit). This is *property* ownership of *customers*, not *user data*
  ownership.
* **BMR ownership:** "A customer can have multiple BMRs", "A BMR belongs to one project" —
  customer-level ownership only. No user/profile ownership of BMRs anywhere.
* **Transfer:** only the retired customer-ownership transfer. No user-to-user data transfer, no
  assignment, no shared data.
* **Data access / operational responsibilities:** none defined beyond "Admin controls the
  system".

### Determination

**FACT:** `BUSINESS_RULES.md` — the only document recording *client-confirmed* requirements — is
**entirely silent on the user-ownership model and on STAFF**. It neither requires nor forbids
per-user ownership, staff read access, assignment, or sharing. The client-confirmed security
requirement is exactly one line: **"Admin controls the system."** The doc's last revision
(`3c3bb28`, 2026-09-01) post-dates the pivot (`fe2948c`, 2026-08-26) but contains no
ownership-model language, so it neither documents nor supersedes the new model.

---

## 4. `docs/BACKEND_ARCHITECTURE.md` — current requirement vs historical description vs stale

Header (verbatim): *"Backend / Service Architecture (STAGE 4A — design only)… Status:
**DESIGN ONLY.**"*

### Current documented requirement

None. The document self-identifies as a design artifact for the app layer against migrations
`00001–00015`. It contains **no per-user-ownership / personal-ERP requirement** and no post-00022
STAFF contract.

### Historical architecture description

* §3 "Staff authentication / read-only access": "STAFF members can sign in and read operational
  data, but cannot move money or write directly — Reads: RLS `…_select` policies (`is_staff()`)
  give STAFF full read access to customers, projects, properties, BMRs…"; "No
  audit_logs/deleted_records for staff"; "No writes: RLS write policies require `is_admin()`".
* §1 Authentication flow: "Redirect by role: ADMIN and STAFF both land on the dashboard".
* Security boundaries: "RLS (staff-read/admin-write, no `USING(true)`) on every table".

This is a faithful description of **migrations 00013/00017 (pre-00022)** — the exact policy names
and shapes (`…_select` with `is_staff()`, `…_insert_admin`) that 00022 explicitly drops.

### Stale documentation

**FACT — explicitly stale:** §3 describes an RLS architecture that migration 00022 removed
("This migration drops every old staff-read / admin-write policy and replaces it"). No later
section of the document supersedes §3 — the file was never revised after the pivot (last doc
commit `3c3bb28`, 2026-09-01, is a financial/code commit; the doc text still matches 00013).

---

## 5. Migrations 00020–00023 (+ the adjacent ownership-defining 00026–00029, 00062)

All files read in full. All four target migrations were added by a **single commit**, `fe2948c`
(2026-08-26) — see §6 for the message.

### 00020_owner_id_columns.sql — why the ownership model changed

Header (verbatim, *explicit intent comment*): *"introduce per-user ownership at the root
tables… **Goal: every user's ERP data is owned by exactly one auth.users row**, and the ownership
is materialized as an `owner_id` column on the root tables so RLS policies can be a single, fast
predicate (`owner_id = auth.uid()`) instead of a chain of joins."* On `audit_logs`: *"The
actor_id column is kept (it identifies who performed the action, which may equal owner_id in
this product, **but is preserved for future staff/admin modeling**)… owner_id identifies whose
ERP the action belongs to."* — an explicit statement that staff/admin modeling was *anticipated
but not decided* at this point.

### 00021_owner_id_immutable.sql — intentional transfer prevention

Header: *"make owner_id immutable on bmr_accounts, and default-fill on insert… The
bmr_accounts_guard trigger (00011) is extended to include owner_id in the immutable-after-
creation set, so **it cannot be re-pointed at another user**."* The guard itself raises:
*"**bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users**."*
**FACT:** preventing inter-user transfer of BMRs is an *explicitly stated, deliberate* design
decision, with the message text written for users.

### 00022_rls_per_user.sql — the intended product model, explicitly described

Header (verbatim): *"rewrite every business-table RLS policy to be per-user. **Concept: a user
can only see / modify rows whose owner_id is auth.uid()** (root tables) or whose parent row's
owner_id is auth.uid() (derived tables). **ADMIN role checks are removed: every user is the admin
of their own ERP.** The `is_admin()` helper is kept for code that still references it (e.g.
service-layer logs) but is no longer required to gate data access. This migration drops every old
staff-read / admin-write policy and replaces it. **It is a single, atomic change to the access
model.**"* — **FACT:** 00022 explicitly describes the intended product model in its own header,
including the deliberate removal of the staff-read policies the old documentation describes.

### 00023_owner_helpers.sql

*"ownership helpers (security definer…)… the only thing standing between a malicious
authenticated user and another user's rows once a function is invoked."* Adds `owns_*` +
`owns_source_row`. No STAFF-specific behavior; enforces strictly per-user access for every
caller, STAFF and ADMIN alike.

### Adjacent (same commit unless noted): 00026, 00027, 00028, 00029; 00062 (later, `5fd5e84`)

* **00026_profile_autocreate.sql**: signup auto-creates `profiles` with role `'ADMIN'` (later
  changed by 00062); *"The profile is the single piece of data created at signup. **The trigger
  must NOT create any business rows** (projects, customers, etc.)."* — every new account starts
  with an **empty** ERP, by explicit design.
* **00027_seed_guard.sql**: `comment on schema public is 'Personal ERP.…'` — the **database
  schema itself is labeled "Personal ERP"**.
* **00028_unique_constraints_per_user.sql** — "Decision matrix": NID and project name become
  per-user because *"two unrelated users may legitimately have different people with the same
  NID"*, *"project names are user-ergonomic"* — an explicit product-semantic statement that
  users are **unrelated individuals**, not one team.
* **00029_bmr_per_user_sequence.sql**: *"**With per-user workspaces**, two unrelated users
  should each be able to have BMR 100, 101, 102, ... **in their own ERP** without colliding."*
* **00062_signup_default_role_staff.sql** (post-pivot): *"new signups default to STAFF (fixes
  MFA rollout problem)… new users default to 'STAFF' (MFA optional, **promoted explicitly**),
  existing profiles untouched, requireAdmin() protection is untouched — **ADMIN remains a
  promoted role**."* — the only explicit post-00022 statement of what STAFF *is*: the default,
  pre-promotion role. **No promotion mechanism is implemented anywhere in `app/`** (verified:
  role changes require an ADMIN actor via the 00043 guard and happen only through
  superuser/service-role/SQL channels — no in-app UI/action exists).

STAFF is described as an **employee/operator of a shared dataset** ("signed-in staff member",
"staff read"), never as an independent user. The document contains **no** personal-ERP /
per-user ownership requirement — that concept exists only in migration comments (00022/00027)
and UI copy (§7/§14). Sub-stale `is_staff()` read-gating language also survives in
`docs/DATABASE_ARCHITECTURE.md` and `docs/DATABASE_IMPLEMENTATION_REPORT.md` (pre-pivot DB docs).
Not edited (per audit rules).


---

## 6. Git History (READ-ONLY — no state-changing Git command was run)

### The ownership pivot commit

```
fe2948c 2026-08-26  feat: convert ERP to personal user workspaces   (tag: personal-erp-20260826)
pre-personal-erp-migration-20260826  (tag marking the state immediately before)
```

Commit body (verbatim — **explicit commit statement**):

> feat: convert ERP to personal user workspaces
> Phase 1-20 of the personal-ERP migration:
> * Owner column (owner_id) on every root business table with deterministic backfill…
> * Every RLS policy rewritten to scope rows by owner_id = auth.uid()…
> * Every SECURITY DEFINER financial function rewritten to call public.owns_* helpers…
> * write_audit() now stamps owner_id = auth.uid() so audit history is per-user.
> * Storage paths now prefixed with auth.uid()…
> * auth.users insert trigger (00026) auto-creates a profiles row with role = 'ADMIN' for
>   every new user (email signup AND Google OAuth).
> * Per-user unique constraints (NID, project name, BMR number).
> * Development seed gated behind app.environment = 'development' GUC.
> * Email/password signup + Google OAuth application flow.
> * /account page upgraded…
> * Two new RLS isolation tests under supabase/tests/.

**Labeling per the brief:** the subject line *"convert ERP to personal user workspaces"* and the
bullet *"every new user (email signup AND Google OAuth)"* are **explicit commit statements** of
the personal-workspace intent. The commit bundles 32 files (migrations + UI + tests) in one
commit, so **no per-migration rationale exists in history beyond the file headers themselves**
(no commit mentions STAFF at all). That STAFF was left without a re-decided contract is an
**INFERENCE** from absence — nothing in the commit, tags, or surrounding commits states what
STAFF should become.

### Related commit history

| Commit | Date | Message | Relevance |
|---|---|---|---|
| `57e3d07` | (pre-pivot) | "feat: implement real estate ERP app with notification system" | Last commit touching `docs/` planning docs (staff-read era) |
| `fe2948c` | 2026-08-26 | "feat: convert ERP to personal user workspaces" | 00020–00030; explicit personal-workspace intent |
| `f3627f2` | (post-pivot) | "fix(auth): enforce admin-only financial mutations" | Confirms ADMIN-only mutation gate retained post-pivot (technical change) |
| `5fd5e84` | (post-pivot) | "fix(auth): repair MFA enrollment/challenge routing and silent auth query failures" | Introduced **00062** (signup default = STAFF); the MFA-rollout motivation is explicit in 00062's header; **no STAFF product intent stated** |
| `3c3bb28` | 2026-09-01 | "feat(rems): finalize financial and ownership workflow updates" | Last `docs/` touch; did **not** reconcile BACKEND_ARCHITECTURE §3 with 00022 |

**No commit anywhere** (verified: `git log --all --grep` for owner/staff/erp/personal) contains
the words "remove staff sharing", "security hardening of staff", "employee access", "multi-user
support", or any statement about STAFF's intended post-pivot behavior. Commit-message search hits
are only the ones tabled above.

---

## 7. Current UI Language (working tree, read-only inspection)

Verified strings in the **current working tree** (uncommitted modifications from earlier batches
exist but none were made by this batch; the strings below are present in both HEAD and tree
unless noted):

| Location | String | Assessment |
|---|---|---|
| `app/signup/page.tsx:23` | **"Your own private workspace. Empty until you add data."** | **Current and supported** — the only explicit per-user-ERP statement in the UI; aligns exactly with 00026 (no business rows at signup) and 00022 (own ERP) |
| `components/layout/AppShell.tsx:166,183` | Role badge: `profile.role === "ADMIN" ? "Administrator" : "Staff"` | **Current and supported** — STAFF exists as a first-class labeled role |
| `components/bmr/actions.tsx:85` | "Staff: read-only" (rendered when `!isAdmin`) | **Historical but still visible** — describes mutation affordances (accurate: STAFF cannot mutate via the app) but inherits the old shared-dataset framing; under the per-user model it can appear on the STAFF user's *own* records too |
| `components/payment/actions.tsx:42` | `if (!isAdmin) return "Staff: read-only"` | Same as above |
| `components/refund/actions.tsx:32` | "Staff: read-only" | Same as above |
| `components/layout/AppShell.tsx` (HEAD) | `sr-only` "Staff mode: read/operational access only" | Present in HEAD (`4cca846` line ~271 per search) but **already removed in the current uncommitted working tree**; in HEAD it is **Contradictory** (a "read/operational" mode under per-user RLS means 0 rows — see 4L) |
| `app/(app)/dashboard/page.tsx` | "Signed in as {name} · Administrator/Staff" subtitle (HEAD; tree version differs but same role labels) | Current; role label only |
| `app/login/page.tsx:15` | "This account has no staff profile." (error for missing profile) | **Historical but still visible** — "staff profile" here means "any profiles row", old employee-era vocabulary |
| `app/(app)/settings/page.tsx:359` | "System — Read-only information about this deployment." | Unrelated (describes the settings card, not STAFF) |

**Determination (FACT):** the current UI communicates STAFF as a *labeled role with mutation
affordances withheld* ("Staff: read-only") and communicates the per-user model on `/signup`.
It **does not** tell a STAFF user that their data universe is expected to be empty, nor that they
should see anyone else's data. The old "read/operational employee" story survives only in the
HEAD-era `sr-only` line (removed in the tree) and in the docs. UI not modified.


---

## 8. Role Creation / Account Flows (inspection only — nothing created, nothing modified)

Verified by reading `app/signup/*`, `app/login/*`, `app/auth/confirm/route.ts`,
`app/auth/callback/route.ts`, `app/actions/auth.ts`, `lib/server/auth.ts`,
`supabase/migrations/00026`, `00062`, `00043`, and `supabase/seed/seed.sql`:

* **Signup** is public (`/signup`, email/password; plus Google OAuth via `/login`).
  `supabase.auth.signUp` creates the `auth.users` row; the `on_auth_user_created` trigger
  (`00026`, rewritten by `00062`) auto-creates **only** a `profiles` row — explicitly *"must NOT
  create any business rows"*.
* **Default role of a new account: `STAFF`** (00062; previously `ADMIN` under 00026). 00062's
  header says such users are *"promoted explicitly"* — but **no promotion mechanism exists in the
  app**; role changes require an ADMIN actor and only through superuser/service-role/SQL channels
  (00043 comments), i.e. by a DB operator, not via any product flow.
* **New account data scope: an independent, empty ERP.** `owner_id` columns default to
  `auth.uid()` (00021); RLS is `owner_id = auth.uid()` (00022); no business rows are created;
  `/signup` states it explicitly ("Empty until you add data.").
* **Can ADMIN create another ADMIN or a STAFF from the app?** **No.** There is no user-management
  UI or action (searched `app/`, `components/`, `lib/` for user creation/invitation/role
  assignment — none). Admin-created users exist only as SQL/service-role operations outside the
  product (as the seeded dev profiles are).
* **Can STAFF join an existing ERP?** **No** — there is no invitation, no join mechanism, and
  RLS structurally forbids cross-owner visibility.
* **Can users share a business dataset?** **No** — `owner_id = auth.uid()` on every root table,
  parent-FK subqueries on derived tables, `owns_*` in every financial RPC (00024), immutable
  `owner_id` (00021), per-user storage prefixes (00025). The executable spec states it:
  *"there is no shared company dataset"* (`security_rls_test.sql:15-16`).
* **What can a new STAFF signup actually do in-app?** Browse all routes (`requireStaff()`
  passes), manage their own account, read their own (empty) data. **They cannot create business
  data:** every service mutation path (`customer.service.ts`, `project.service.ts`,
  `property.service.ts`, `bmr.service.ts`, `payment.service.ts`, `document.service.ts`,
  `trash.service.ts`, …) calls `requireAdmin()`, and every financial RPC calls `require_admin()`
  (4J/4K). RLS would permit an owner-bound direct INSERT, but the application never issues one
  for a STAFF session.
* **Do not confuse the two senses of "staff" in code:** `requireStaff()` is the generic
  *authenticated-active-session* gate used by all app pages (both ADMIN and STAFF pass it); the
  `STAFF` role is the specific non-promoted role. The naming is a historical artifact of the
  employee-era model.

---

## 9. Client / Organization Model

Searched schema (migrations 00001–00064), profiles, metadata, routes, services, repositories, and
UI for: organization, company, tenant, workspace, team, employee, manager, assigned user.

Findings:

* `profiles` has only: `id`, `full_name`, `phone`, `role`, `is_active`, timestamps, recovery
  email, `mfa_enrolled_at`. **No organization_id, company_id, tenant_id, team_id, manager_id,
  employee relationship, or assignment column anywhere.**
* The word "workspace" appears **only in the per-user sense** ("personal user workspaces"
  commit; 00029 "per-user workspaces"; `/signup` "Your own private workspace"; settings
  "account workspace").
* "Company" appears only as generic business context ("small real-estate company in
  Bangladesh", "the company's business process").
* No invitation/join flow exists (§8).

**NO ORGANIZATION/TEAM OWNERSHIP MODEL FOUND.**


---

## 10. Reconstructed Post-00022 Product Model (as actually implemented — description, not proposal)

From 00020–00030 + 00024/00025 + 00062 + guards, all read directly:

* **New user:** signup → `profiles` row with role **`STAFF`** (00062), `is_active = true`, and
  **zero business rows** (00026). They land in their own empty ERP: every future row they could
  legitimately create would carry `owner_id = auth.uid()`. RLS gives them visibility of exactly
  their own rows.
* **ADMIN:** owns whatever their own `uid` created (in dev: 100% of seeded/demo data — Batch 4I
  verified). ADMIN can mutate **only their own** rows (RLS + `owns_*`), and is the only role that
  can pass `require_admin()`/`requireAdmin()` — i.e. ADMIN is simultaneously (a) a data owner and
  (b) the only *mutation-privileged* role. ADMIN's "extra" power over STAFF is exclusively the
  mutation gate, **not** data visibility — an ADMIN sees **0 rows of any other user**, including
  other ADMINs (proven by `personal_erp_isolation_test.sql` and Batches 4I/4L).
* **STAFF:** owns nothing (0 rows, 4I/4L), can see only rows it owns (currently none), and can
  mutate **nothing** in-app: financial RPCs reject the actor (`require_admin`), and every
  non-financial mutation path is `requireAdmin()`-gated at the app layer. STAFF *can* read its
  own profile, the profiles directory (00022 `profiles_select_own_or_directory`, for audit-actor
  name resolution), its own notifications, and its own (empty) business data.
* **Cross-user access:** impossible in every direction, ADMIN or STAFF. All 00022 policies are
  owner-predicates; 00023 helpers re-check ownership inside every SECURITY DEFINER function;
  storage paths are per-user prefixed (00025) and download routes verify the prefix.
* **Ownership transfer:** impossible. `owner_id` is immutable (00021 guard: *"a BMR cannot be
  transferred between users"*), the 00043 guard forbids role/self-escalation, and **no
  assignment/transfer workflow exists in the app** (4L searched; re-confirmed this batch). The
  only "transfer" in the domain is the *retired customer property-ownership transfer*
  (BUSINESS_RULES.md, 2026-09), which transfers a BMR between **customers**, never between
  **users**.

---

## 11. Old Documented Model vs Current Implemented Model (factual comparison, no ranking)

| Aspect | Old documented model (00013/00017 era; BACKEND_ARCHITECTURE §3, DATABASE_* docs) | Current implemented model (00020–00030, 00062 + app layer) |
|---|---|---|
| STAFF visibility | Full read of ALL operational data (customers, projects, properties, BMRs, installments, dev charges, payments, allocations, refunds, ownership history, documents) via `is_staff()` RLS | Only rows whose `owner_id` is its own `uid` — currently **0 rows** (verified 4I/4L). Plus own profile, profiles directory, own notifications |
| STAFF mutation | No writes (RLS write policies `is_admin()`; financial RPCs ADMIN-only) | No in-app writes (financial RPCs `require_admin()`; all service mutations `requireAdmin()`); RLS would allow owner-bound direct writes but no app path issues them for STAFF |
| Ownership | Not modeled per user — one shared operational dataset; `profiles` = "Staff who operate the system" | `owner_id` on every root table; *"every user's ERP data is owned by exactly one auth.users row"* (00020) |
| RLS | Role-based: staff read / admin write (`is_staff()` / `is_admin()`), no `USING(true)` | Per-user: `owner_id = auth.uid()` (+ parent-FK subqueries); role predicates removed from data access (00022) |
| ADMIN relationship | ADMIN = supervisor tier over a shared dataset; staff see what admin oversees | ADMIN = same per-user data isolation as everyone, plus exclusive mutation privilege; ADMIN sees **0 rows** of other users |
| Data sharing | Implicitly shared (all staff read the same operational data) | Structurally impossible (*"there is no shared company dataset"*; per-user storage prefixes) |
| Ownership transfer | n/a (not modeled at user level) | Explicitly forbidden: *"owner_id is immutable; a BMR cannot be transferred between users"* (00021) |
| STAFF meaning | Employee/operator with read access to the company dataset | Non-promoted user (00062: default role, *"promoted explicitly"*) of an independent empty ERP |


---

## 12. Is STAFF a Product Requirement? (evidence classification)

Evidence inventory with classification per the brief's scheme:

| # | Evidence | Classification |
|---|---|---|
| 1 | `docs/BUSINESS_RULES.md` (client-confirmed REQ 1–20): **no mention of STAFF or any role other than "Admin controls the system"** | **No evidence found** (at client-requirements level) |
| 2 | `docs/PROJECT_OVERVIEW.md`: "designed for company staff only", "Only authorized admin staff operate the system" | **Historical/legacy evidence** — pre-role-system language where "staff" = the people operating the system; says nothing about the STAFF *role* |
| 3 | `docs/DATABASE_PLAN.md` / `DATABASE_ARCHITECTURE.md`: `profiles` = "Staff who operate the system", role enum `ADMIN`/`STAFF`, "~≤10 staff", deactivation policy | **Historical/legacy evidence** — pre-pivot design docs |
| 4 | Migration `00002`: `create type public.user_role as enum ('ADMIN', 'STAFF')` | **No evidence found** by itself (per brief: enum existence is not a requirement) |
| 5 | Migration `00013`: full staff-read RLS era | **Historical/legacy evidence** — removed by 00022 |
| 6 | Migration `00021` comment on `audit_logs.actor_id`: "preserved for future staff/admin modeling" | **Strong implementation evidence** that multi-role modeling was anticipated — but explicitly *future*, not a stated requirement |
| 7 | Migration `00062` (post-pivot): new signups default to `STAFF`, "promoted explicitly"; "ADMIN remains a promoted role" | **Strong implementation evidence** — post-00022, STAFF is deliberately retained and given a defined meaning (default signup role); but it is an implementer statement about MFA ergonomics, not a client requirement |
| 8 | Dev seed creates a STAFF profile (`staff@rems-dev.test`, uid `…0002`) and all RBAC tests exercise STAFF rejection paths (`supabase/tests/payment_test.sql` etc.: "STAFF … rejected (ADMIN required)") | **Strong implementation evidence** — STAFF is repeatedly implemented and tested as the non-privileged actor; test names assert ADMIN-only mutation, never a STAFF workflow |
| 9 | UI: role badge "Staff"; "Staff: read-only" affordance text; `requireStaff()` naming | Mixed: badge = strong implementation evidence; "Staff: read-only" + HEAD `sr-only` "Staff mode: read/operational access only" = **historical/legacy** |
| 10 | Any staff-specific workflow, staff dashboard, staff data path post-00022 | **No evidence found** |

**Verdict (FACT + labeled inference):** STAFF is **not documented as a client-confirmed product
requirement**. It is, however, **deliberately retained post-00022** (00062 makes it the default
role of every signup) — live infrastructure with a defined post-pivot meaning (non-promoted
user), not dead code. **INFERENCE:** STAFF persists because (a) the signup-default mechanism
needs a non-ADMIN default so MFA is not forced on every signup, and (b) the `requireAdmin()`
mutation gate needs a non-admin role to exist to be meaningful. **UNKNOWN:** whether the client
wants STAFF users to ever receive promoted access or any workflow.


---

## 13. Is Populated STAFF Data a Requirement?

The question: *is STAFF actually expected to operate on customers/BMRs/financial records
belonging to another user?*

Search performed across `docs/`, migrations, tests, UI, services, and git history for: staff
workflows, employee workflows, assigned records, staff dashboards, staff customer management,
staff BMR management, operational staff requirements, assignment, "shared".

* The **only** staff-workflow description ever written is BACKEND_ARCHITECTURE §3 (staff reads
  the shared operational dataset) — **removed by 00022**; no post-pivot document or commit
  re-states any staff workflow.
* `00022` removed the read mechanism; `00021` forbids transfer; `00024` binds every financial
  mutation to `owner_id = auth.uid()`; `require_admin()` (00012, retained post-pivot per
  `f3627f2`) rejects the STAFF actor outright; the app layer gates all mutations with
  `requireAdmin()`.
* No test anywhere asserts a STAFF workflow *on another user's data*; every STAFF test asserts
  **rejection** ("STAFF … rejected (ADMIN required)") or, post-pivot, **self-scoped** behavior
  (`security_rls_test.sql`: "staff can create and read OWN operational data" — via direct RLS,
  not via any app path).

**NO EXPLICIT REQUIREMENT FOUND FOR POPULATED STAFF BUSINESS DATA.**

Per the brief: this is *not* interpreted as "STAFF is unnecessary". It means the repository
establishes neither expectation — shared STAFF operation is neither required nor explicitly
excluded post-00022; it is simply **absent from every requirements source**.

---

## 14. Is "Personal ERP" Explicit?

The proposition: *"Every user owns an independent ERP/data universe."*

| Level | Evidence |
|---|---|
| **Explicitly documented** | Migration headers: 00022 *"every user is the admin of their own ERP"*; 00020 *"Goal: every user's ERP data is owned by exactly one auth.users row"*; 00029 *"two unrelated users should each be able to have BMR 100… in their own ERP"*; schema comment "Personal ERP…" (00027) |
| **Explicitly stated in migration comments** | All of the above; plus 00021's user-facing guard message (*"cannot be transferred between users"*) and 00026 (*"The trigger must NOT create any business rows"*) |
| **Strongly implied by multiple implementation artifacts** | Commit `fe2948c` "convert ERP to personal user workspaces" + tag `personal-erp-20260826`; `/signup` UI "Your own private workspace. Empty until you add data."; executable tests (`personal_erp_isolation_test.sql`, `security_rls_test.sql:15-17`, `personal_erp_bmr_numbering_test.sql`); per-user storage (00025); per-user uniqueness (00028) |
| **Only technically implied** | Nothing — the model is stated in prose in at least five independent artifacts |

**FACT:** the per-user ERP model is **explicitly documented in plain-language intent comments**,
not merely technically implied. **Caveat (labeled):** every explicit statement is an
**implementer** statement (migration/commit/UI copy). No *client-confirmed requirements
document* (BUSINESS_RULES.md, REQ 1–20) mentions it. So "explicit in the repository" = yes;
"explicit as a client-confirmed requirement" = UNKNOWN.

---

## 15. Client-Specific Language

Searched all docs, README, comments, and UI for: employees, staff, multiple users, admin,
business owner, company, team, office, shared records, personal account, independent account.

Explicit findings (all pre-personal-ERP except the last):

* `README.md` / `PROJECT_OVERVIEW.md`: *"Internal management system for a small real-estate
  company in Bangladesh"*; *"designed for **company staff** only"*; *"The system is administered
  internally. Only authorized admin staff operate the system."*
* `docs/DATABASE_PLAN.md`: `profiles` = *"Staff who operate the system"*. `DATABASE_ARCHITECTURE.md`:
  scale *"(~1,000 customers, ~600 plots, ≤10 staff)"*; *"Staff are deactivated (`is_active =
  false`), never deleted — historical audit"*.
* `docs/BUSINESS_RULES.md` (client-confirmed): the only client-voice role statement is *"Admin
  controls the system"*.
* `app/signup/page.tsx` (post-pivot UI): *"Your own private workspace."* — implementer copy.

**If there were an explicit client statement about multiple users, employees, shared records, or
independent accounts, it is not in this repository.** No phrase like "multiple admins", "staff
should see all customers", "each office", "team", or "shared records" exists anywhere in the
client-facing documentation. **No client requirement about STAFF behavior, sharing, or
independence is recorded.** Nothing is fabricated here; the absence is the finding.

---

## 16. Account / Signup Implications (current account model — no flow modified)

| Question | Answer (evidence) |
|---|---|
| Is every signup a new independent ERP? | **Yes** — 00026 creates only `profiles`; `owner_id` defaults to `auth.uid()` (00021); RLS scopes to `auth.uid()` (00022). The commit message states signup is for "every new user (email signup AND Google OAuth)". |
| Does the new account start empty? | **Yes** — 00026 explicitly forbids creating business rows; `/signup` UI: "Empty until you add data." |
| Organization invitation mechanism? | **None exists** (searched; §9). |
| Can an ADMIN create another ADMIN (in-app)? | **No** — no user-management UI/action; role changes only via ADMIN-actor DB writes (00043) through superuser/service-role/SQL channels. |
| Can an ADMIN create STAFF (in-app)? | **No** — same as above. (Dev seed creates a STAFF profile, but the seed is a development fixture, not a product flow.) |
| Can STAFF join an existing ERP? | **No** — no join/invite mechanism; RLS makes cross-owner access structurally impossible. |
| Can users share a business dataset? | **No** — §8/§9/§10. The executable spec asserts "there is no shared company dataset". |

**Open item recorded here:** whether any of these flows is *intended* to change (invitations,
in-app user creation, promotion, joining an existing ERP) is **UNKNOWN** — no requirement document
in this repository addresses account provisioning or data sharing.

---

## 17. Is the Current STAFF Language Stale? (per-artifact classification)

Classification uses only the brief's four labels. No file was edited.

| Artifact | Current STAFF wording | Classification | Evidence |
|---|---|---|---|
| Migration `00062` (signup default role) | "new users default to 'STAFF' … promoted explicitly"; "ADMIN remains a promoted role" | **Current and supported** | Newest statement about STAFF (post-pivot) and consistent with the running system: `on_auth_user_created` really does assign `STAFF` |
| Migration `00022` (RLS) | no role wording for data access (role predicates removed); `is_admin()` kept only for service-layer logging | **Current and supported** | Describes exactly the deployed policy set (`owner_id = auth.uid()`); STAFF terminology is simply no longer part of the access model |
| RLS in the live DB (4I/4L + `security_rls_test.sql`) | "staff can create and read OWN operational data" (test assertion) | **Current and supported** | Executable, post-pivot, consistent with 00021/00022 defaults (`owner_id = auth.uid()`) |
| Authorization layer (`lib/server/auth.ts`) | `requireStaff()` = the generic authenticated+active session gate used by *all* app pages; `requireAdmin()` = mutation gate | **Ambiguous** | Behaviour matches the docs, but the *name* `requireStaff` encodes the old employee-era assumption that a session equals a staff member. Both ADMIN and STAFF pass `requireStaff()` |
| `components/layout/AppShell.tsx` | role badge `ADMIN ? "Administrator" : "Staff"` | **Current and supported** as a label / **Ambiguous** as a meaning | Accurate to profile data; says nothing about what "Staff" may see or do |
| `bmr/actions.tsx:85`, `payment/actions.tsx:42`, `refund/actions.tsx:32` | "Staff: read-only" | **Historical but still visible** | Accurate about affordances (STAFF cannot mutate in-app — verified 4J/4K) but inherits the old shared-dataset framing; it also renders on the STAFF user's *own* records, where "read-only" is a policy choice, not a sharing statement |
| `AppShell.tsx` in HEAD | `sr-only` "Staff mode: read/operational access only" | **Contradictory** | A "read/operational mode" is meaningless under `owner_id = auth.uid()` (the mode would show 0 rows). Already absent from the current uncommitted working tree (this batch did not remove it) |
| `app/login/page.tsx:15` | "This account has no staff profile." | **Historical but still visible** | "staff profile" here means "any `profiles` row"; employee-era vocabulary, functionally harmless |
| `docs/BACKEND_ARCHITECTURE.md` §3 | "STAFF members can sign in and read operational data"; "RLS (staff-read/admin-write)" | **Contradictory** with 00022 — i.e. stale | Describes policies 00022 explicitly drops; never reconciled (last `docs/` touch `3c3bb28` did not update it) |
| `docs/PROJECT_OVERVIEW.md`, `DATABASE_PLAN.md`, `DATABASE_ARCHITECTURE.md` | "company staff only", `profiles` = "Staff who operate the system", "≤10 staff" | **Historical but still visible** | Pre-pivot planning language; not contradicted in tone (people still operate the system) but silent on per-user ownership |
| `supabase/seed/seed.sql` (dev fixture) | creates `staff@rems-dev.test` with role `STAFF` | **Ambiguous** | A dev fixture, not a product flow; it implies "a STAFF account exists to test against", not that STAFF owns data |

**FACT:** the newest STAFF language in the repository (00062 + RBAC tests) is **consistent with the
current implementation**; the *contradictory* STAFF language is confined to (a) `docs/` pre-pivot
descriptions and (b) one `sr-only` UI string that the working tree no longer contains.
**INFERENCE:** the repository exhibits "product contract updated in migrations, not updated in
`docs/` and UI prose".

---

## 18. Product-Contract Matrix

| Question | Evidence | Confidence |
|---|---|---|
| Is STAFF a required role? | **No client requirement found** (`BUSINESS_RULES.md` is silent on roles; its only role sentence is "Admin controls the system"). Strong implementation evidence: 00062 makes `STAFF` the **default role of every new signup**; RBAC tests exist for the STAFF actor; the UI badges the role. No STAFF-specific workflow, dashboard, or capability exists anywhere | **Medium** (deliberately retained and load-bearing for the auth/MFA model; *not* established as a client-requested product role) |
| Is STAFF read-only? | App layer: every service mutation calls `requireAdmin()`; every financial RPC calls `require_admin()` (00012, retained post-pivot by `f3627f2`); every STAFF RBAC test asserts rejection. UI: "Staff: read-only". **But** 00022 removed role-based *read* gating and `security_rls_test.sql` asserts "staff can create and read OWN operational data" at the RLS layer | **Medium** — high confidence that STAFF **cannot mutate through the application** (mechanically proven 4J/4K); low confidence that "read-only" is an intended *product contract*, since post-00022 there is no data for STAFF to read |
| Should STAFF see ADMIN data? | Implementation: no — 00022 owner predicate, per-user storage prefixes (00025), `owns_*` checks in RPCs. Executable spec: `security_rls_test.sql:15-17` "there is no shared company dataset". Requirement: **none found** in either direction. The only statement that ever said yes is BACKEND_ARCHITECTURE §3, which is stale | **Low** as a requirement statement; **High** that the current implementation forbids it |
| Should STAFF own business data? | 00021: `owner_id` defaults to `auth.uid()` and is immutable after creation; 00022 RLS permits owner-bound writes; `security_rls_test.sql` asserts a staff actor can create and read OWN rows as a positive control. The application issues no owner-bound insert for a STAFF session | **Medium** — the *mechanism* clearly supports STAFF ownership; no source states STAFF is *expected* to own data |
| Should ADMIN assign records to STAFF? | No `assigned_to`/`staff_id` column anywhere; `owner_id` immutable (00021, with a user-facing message); no assignment/transfer UI or action (searched app/components/lib/services/repositories); no requirement text | **High** that no mechanism exists; **Medium** that assignment is not intended (absence of requirement, not a prohibition) |
| Should users share an ERP? | Explicitly denied by five independent artifacts: `security_rls_test.sql:15-16` ("there is no shared company dataset"), 00022 ("every user is the admin of their own ERP"), 00028 ("two unrelated users"), 00029 ("two unrelated users … in their own ERP"), commit `fe2948c` subject ("convert ERP to personal user workspaces") + `/signup` copy | **High** |
| Is per-user ERP intentional? | Explicit in-repo at implementer level: commit `fe2948c` subject/body + tag `personal-erp-20260826`; migration headers 00020/00022/00025/00027/00028/00029; schema comment `'Personal ERP…'`; `/signup` "Your own private workspace. Empty until you add data." **Caveat:** no *client-confirmed* requirements document states it | **High** that it is intentionally implemented and stated in-repo; **Unknown** as a client-signed requirement |
| Is populated STAFF QA required? | No STAFF workflow, staff dashboard, assigned-records feature, or "staff operates on X" requirement exists post-pivot. 4I/4J/4K proved there is no legitimate path to populate a STAFF-owned dataset without weakening authorization (`require_admin()` is SECURITY DEFINER and schema-qualified; "STAFF-owned rows" and a non-ADMIN actor are mutually exclusive in this architecture) | **Medium** that populated STAFF QA is **not** a product requirement; **High** that it is currently **not achievable** without an architecture-level decision |

---

## 19. FACT vs INFERENCE vs UNKNOWN

### FACT (directly supported by code, migration, doc, test, or DB evidence)

1. Migration 00022 rewrote every business-table policy to `owner_id = auth.uid()` and **removed the
   role-based read model** (`is_admin()` retained only for logging) — file header + diff.
2. `owner_id` is immutable after creation on `bmr_accounts` (00021 guard, explicit message: *"a BMR
   cannot be transferred between users"*) and defaults to `auth.uid()` on insert.
3. Every new signup receives **only** a `profiles` row (00026: *"The trigger must NOT create any
   business rows"*) and, since 00062, that row's role is **`STAFF`**.
4. `requireStaff()` is a generic authenticated-and-active gate; `requireAdmin()` gates every service
   mutation; every financial RPC calls `require_admin()` (4J/4K, re-confirmed).
5. STAFF owns **0 business rows** in the current database and has no in-app creation path
   (4I/4J/4K).
6. There is **no** organization/tenant/team/manager/assignment model anywhere (§9).
7. There is **no** in-app user-creation, invitation, role-promotion, or record-assignment flow (§8).
8. `docs/BUSINESS_RULES.md` — the only client-confirmed requirements record — **never mentions
   STAFF, roles, ownership, sharing, or assignment** except "Admin controls the system".
9. `docs/BACKEND_ARCHITECTURE.md` §3 documents the pre-00022 staff-read/admin-write model and was
   never revised after 00022.
10. The per-user model is stated in prose in ≥5 independent artifacts (00020, 00022, 00027, 00028,
    00029, `security_rls_test.sql`, `fe2948c`, `/signup`).

### INFERENCE (reasonable interpretation of multiple facts — not proof)

1. The 00022 rewrite was a deliberate architectural pivot toward a **personal-ERP product** (commit
   and tag names say so; client signature is absent).
2. STAFF was retained post-pivot primarily for **auth ergonomics** (non-MFA default signup role) and
   to keep the ADMIN mutation gate meaningful, rather than because a STAFF *workflow* was designed.
3. STAFF's lack of a re-decided contract is best explained by the pivot having been executed at the
   migration/UI layer without a documentation pass.
4. "Staff: read-only" UI strings were inherited from the old model rather than re-authored for the
   new one.

### UNKNOWN (not established by available evidence)

1. Whether the **client** signed off on the per-user ("personal ERP") model or whether it was an
   implementer decision.
2. Whether the client expects STAFF users to ever operate on any dataset other than their own.
3. Whether STAFF is required as a **product** role at all, or only as an implementation detail of the
   signup/MFA design.
4. Whether ADMIN accounts are intended to be created only by a DB operator (as today) or by a future
   in-app flow.
5. Whether the retired customer-property "ownership transfer" workflow is to be replaced by anything
   user-facing.
6. Whether populated STAFF business data is required for acceptance, and if so under which ownership
   relationship.

---

## 20. Final Product-Intent Classification

### **A — PERSONAL ERP MODEL IS EXPLICIT**

The repository explicitly establishes, in its own words, that each user owns an independent
ERP/data universe:

* commit `fe2948c` — *"feat: convert ERP to personal user workspaces"*, with the enumerated change
  list ("Owner column (`owner_id`) on every root business table…", "Every RLS policy rewritten to
  scope rows by `owner_id = auth.uid()`…", "auth.users insert trigger (00026) auto-creates a
  profiles row … for every new user (email signup AND Google OAuth)") and annotated tag
  `personal-erp-20260826`;
* migration 00020 — *"Goal: every user's ERP data is owned by exactly one auth.users row"*;
* migration 00022 — *"ADMIN role checks are removed: every user is the admin of their own ERP"*;
* migration 00029 — *"With per-user workspaces, two unrelated users should each be able to have
  BMR 100 … in their own ERP"*;
* migration 00027 — the schema itself is commented `'Personal ERP. …'`;
* shipped UI — `/signup`: *"Your own private workspace. Empty until you add data."*;
* executable specification — `security_rls_test.sql`: *"every user is the admin of their own ERP;
  there is no shared company dataset"*.

**Why not the other options:**

* **B** — no artifact post-00022 asserts that STAFF should operate on another user's or a shared
  dataset; the only such statement is the pre-pivot BACKEND_ARCHITECTURE §3, which 00022 supersedes.
* **C** — the two models do not coexist as explicit *requirements*; the shared/staff model survives
  only as unreconciled documentation and legacy UI micro-copy.
* **D** — STAFF is not clearly *required* as a product role; it is clearly *implemented* as the
  default signup role. Classification D would overstate the evidence for a STAFF **product
  requirement**.
* **E** — the repository *does* contain explicit product-intent statements (A). What is missing is
  client confirmation, recorded as UNKNOWN in §19 rather than as absent evidence.

**Scope caveat (FACT):** every explicit statement of the personal-ERP model is authored by the
implementer (migration comments, commit text, UI copy, tests). No *client-confirmed* requirements
document (BUSINESS_RULES REQ 1–20) mentions ownership, workspaces, or STAFF. Classification A
therefore describes **what the repository explicitly intends**, not **what the client has signed**.

---

## 21. Architecture Classification (of the CURRENT implementation)

### **Internally consistent**

Evidence:

* The RLS model (`owner_id = auth.uid()`, parent-FK subqueries for derived tables) matches the
  helper functions (`owns_*`, 00023) and the financial RPC guards (`require_admin()`, 00024).
* Storage is per-user prefixed (00025); upload/download routes verify the prefix.
* Uniqueness is per-user (00028); BMR numbering is per-user (00029).
* Signup creates only a profile (00026) with role `STAFF` (00062) — consistent with "independent
  empty ERP".
* Executable tests (`security_rls_test.sql`, `personal_erp_isolation_test.sql`,
  `personal_erp_bmr_numbering_test.sql`) pass against this model and assert both isolation and the
  positive control (a staff actor can create/read **own** rows at the RLS layer).
* No live code path attempts cross-user access; the only stale artifacts are documentation and UI
  micro-copy, which do not execute.

**Distinction from the product classification:** the implementation is consistent with the
personal-ERP model it enforces; whether that model is the client's requirement is the separate
product question answered in §20 and §23. The implementation is also **incomplete** with respect to
the STAFF lifecycle (STAFF exists as the signup default, but no promotion path and no documented
STAFF capability set exist) — an incompleteness in the *product contract*, not an internal
contradiction in the *enforcement layer*.

---

## 22. QA Consequences (direct consequence of the established model)

The established model — **each user owns an independent ERP; a new account is empty; STAFF is the
default non-promoted role; no sharing, no assignment, no transfer** — has these direct QA
consequences. *None of these is implemented or proposed here.*

1. **Populated STAFF QA is not reachable through the product.** A STAFF account legitimately has
   zero business rows (4I/4L) and the application provides no path for a STAFF session to create
   one (every mutation path is `requireAdmin()`-gated; every financial RPC rejects the STAFF actor).
   A "populated STAFF" scenario could therefore only be produced by a mechanism outside the product
   (direct SQL/service-role insertion of `owner_id` = the STAFF uid, or an architecture change).
   Batch 4K already concluded a privileged dev-only seeding channel for this purpose is
   `NOT SAFE TO IMPLEMENT` under the current authorization design, and 4J proved the
   `require_admin()` route is unavailable to STAFF.
2. **The valid STAFF acceptance surface today is the empty-state surface.** Under this model the
   correct STAFF QA expectation is: signup/login succeeds, MFA is not forced, all routes render
   without authorization errors, lists show empty states, and every mutation affordance is withheld
   or rejects the actor. That is what 4J's route sweep observed (empty states plus one expected
   cross-owner 404).
3. **If the intended contract were instead "STAFF operates on another user's data"**, QA would
   require a legitimate shared/assigned dataset — which does not exist in the schema (no
   organization/team/assignment columns, immutable `owner_id`, no transfer workflow). Populated
   STAFF QA would then be blocked until a product-level ownership decision is made; it cannot be
   manufactured from the current schema without relaxing authorization.
4. **If STAFF is not a required product role**, the current empty STAFF account is legacy/default
   infrastructure (the 00062 signup default) and populated STAFF QA is **N/A**, not a gap.
5. **ADMIN QA is independent of this question.** ADMIN data ownership is already populated
   (dev/demo data is 100% ADMIN-owned), but ADMIN *browser* verification remains `NOT VERIFIABLE`
   in this environment because MFA credentials (TOTP secret) are unavailable — unchanged from
   3D/4C/4I.

**No QA mechanism (seed, fixture, bypass, or privileged path) was created, and none is recommended
here.**

---

## 23. Final Decision Input

1. **What does the repository explicitly say STAFF is?**
   Exactly one post-pivot statement exists, and it is a migration comment (00062): *"new users
   default to 'STAFF' (MFA optional, promoted explicitly) … requireAdmin() protection is untouched
   — ADMIN remains a promoted role."* Its content: STAFF = the **default, pre-promotion role of
   every new account**; ADMIN = a promoted role. Every other STAFF description in the repository
   (BACKEND_ARCHITECTURE §3 "staff can read operational data", "≤10 staff", `is_staff()` RLS) is
   pre-00022 and stale. `BUSINESS_RULES.md` (client-confirmed) says nothing about STAFF at all.

2. **What does the current implementation actually make STAFF?**
   A **non-promoted owner of an independent, currently empty ERP**: it can authenticate, pass the
   generic `requireStaff()` session gate on all pages, manage its own account, see its own profile
   plus the profiles directory, and see exactly the business rows whose `owner_id` equals its own
   uid (currently 0 — verified 4I/4L). It **cannot** mutate anything through the application, cannot
   see any other user's rows, cannot be assigned anything, and cannot be promoted through any UI.

3. **What ownership model is explicitly documented?**
   The **per-user ("personal ERP") model**, explicit in the repository at implementer level in at
   least eight artifacts (§14/§20): commit `fe2948c` (+ tag `personal-erp-20260826`), migration
   headers 00020, 00022, 00025, 00027, 00028, 00029, the executable test `security_rls_test.sql`,
   and the `/signup` UI copy. **It is not documented in any client-confirmed requirements document**
   (BUSINESS_RULES.md is silent).

4. **Is there an explicit requirement for STAFF to operate on another user's data?**
   **No.** No client document, product document, test, or post-pivot commit states it. The only
   statement of that kind is pre-pivot BACKEND_ARCHITECTURE §3, which 00022 removed. (§13:
   `NO EXPLICIT REQUIREMENT FOUND FOR POPULATED STAFF BUSINESS DATA`.)

5. **Is there an explicit requirement for populated STAFF business data?**
   **No.** No staff workflow, staff dashboard, staff customer/BMR management requirement, or
   assigned-records requirement exists anywhere (§13). Populated STAFF business data is currently
   *impossible through the product* and *not required by any documented source*.

6. **Is the current per-user ownership model explicitly intentional?**
   **Yes, at the repository level** — stated in plain language in migration comments, the pivot
   commit/tag, and shipped UI copy, and enforced by RLS, per-user storage prefixes, per-user
   uniqueness, and per-user sequences. It is **not** confirmed by any client-signed requirements
   document; that confirmation is `UNKNOWN` (§19).

7. **What remains genuinely unknown?**
   (a) whether the client signed off on the personal-ERP pivot or whether it was an implementer
   decision; (b) whether STAFF is intended as a *product* role with capabilities beyond "default
   signup state"; (c) whether any STAFF user is expected to operate on another user's or shared
   data; (d) whether populated STAFF business data is required for acceptance; (e) how an ADMIN is
   meant to be provisioned in production (today only outside the app); (f) whether any
   team/organization dimension is planned (none exists in the schema or in requirements).

**This audit does not make the product decision.** It records that the repository's explicit intent
is a personal-ERP model while the client-confirmed requirement set is silent, and that the STAFF
role's post-pivot contract is an implementation-level default rather than a documented workflow.

---

## 24. Known Limitations

**Verification limits**

* **ADMIN browser verification remains `NOT VERIFIABLE`** in this environment: no MFA credentials
  (TOTP secret) are available, and this audit was forbidden from bypassing MFA. Unchanged from
  3D / 4C / 4I / 4L. All ADMIN claims here rest on prior batches' verified SQL/RLS evidence, not on
  a live browser session.
* **STAFF owns 0 business rows** — verified previously by exercising the real RLS engine under the
  staff identity (4I) and re-confirmed by 4L; this batch did not re-run database experiments
  (per instruction not to repeat prior work).
* **No live database session was used in this batch.** All database statements are derived from
  migration files, test files, and the verified findings of 4I–4L. No SQL was executed, no RPC was
  called, no row was read or written.

**Missing client/product documentation**

* There is **no client-confirmed requirements document covering the ownership model or the STAFF
  role**. `BUSINESS_RULES.md` records client-confirmed REQ 1–20 and contains no such content; its
  only role statement is "Admin controls the system".
* There is **no post-pivot specification of STAFF capabilities**, no promotion workflow document,
  and no plan for ADMIN provisioning.
* There is **no organization/team/tenant documentation** of any kind to reconcile against.

**Inaccessible or absent historical artifacts**

* Migrations 00020–00030 arrived in **one commit** (`fe2948c`, 32 files). There is therefore **no
  per-migration rationale in Git history** beyond the migration file headers themselves.
* **No commit in the repository mentions STAFF at all** (verified with a read-only
  `git log --all --grep=owner|staff|erp|personal` style search), so STAFF's post-pivot intent cannot
  be recovered from history.
* No PRs, review threads, issue trackers, chat logs, e-mails, or meeting notes are present in the
  repository; any such requirement source lives outside the audited artifacts and was not available.
* The repository has only the audit-era tags `personal-erp-20260826` and
  `pre-personal-erp-migration-20260826` relevant to this question; no release tags or versioned
  requirement baselines exist.

**Ambiguity in commit history**

* The pivot commit bundles schema, RLS, storage, seed-gating, auth UI, and tests in one subject
  line; the *motivation* for the pivot (client request vs implementer initiative) is **not stated**
  and is recorded as INFERENCE/UNKNOWN, not fact.
* `5fd5e84` introduced 00062 (STAFF signup default) with a stated MFA-rollout motivation but **no
  STAFF product intent** — the STAFF role's post-pivot meaning is inferred from that migration
  comment alone. `f3627f2` confirms ADMIN-only mutation was retained intentionally post-pivot
  (technical change; no STAFF statement).

**Conflicting evidence (recorded, not resolved)**

| # | Conflict | Evidence A | Evidence B |
|---|---|---|---|
| 1 | STAFF data visibility | `BACKEND_ARCHITECTURE.md` §3: STAFF reads all operational data | 00022 + `security_rls_test.sql`: only own rows; "no shared company dataset" |
| 2 | STAFF semantics in UI | `AppShell.tsx` (HEAD) `sr-only` "Staff mode: read/operational access only" | Per-user RLS makes a "read/operational mode" show 0 rows; the string is absent from the working tree |
| 3 | "read-only" as a product concept | UI "Staff: read-only" on mutation affordances | 00062: STAFF is the **default signup role**, i.e. a normal user of their own ERP, not a read tier |
| 4 | Employee-era vocabulary | `requireStaff()` name; login copy "no staff profile"; `is_staff()` helper retained | `is_staff()` is no longer used to gate data access after 00022 |
| 5 | STAFF ownership | 00021/00022 permit owner-bound writes; `security_rls_test.sql` asserts "staff can create and read OWN operational data" | The application never issues such a write for a STAFF session; 00062 treats STAFF as pre-promotion |

**Scope limits of this reconciliation**

* Documentation coverage: `docs/BUSINESS_RULES.md`, `docs/BACKEND_ARCHITECTURE.md`,
  `docs/PROJECT_OVERVIEW.md`, `README.md` were read in full/at length; the remaining `docs/` files
  (`DATABASE_PLAN.md`, `DATABASE_ARCHITECTURE.md`, `DATABASE_IMPLEMENTATION_REPORT.md`, setup
  docs) were searched systematically by pattern for STAFF/ownership/organization language rather
  than re-read end to end. All hits are reported in §2/§15/§17.
* UI coverage: only files matched by the STAFF-related and role-related searches were inspected;
  no exhaustive render of every route was performed this batch (that was 4J's route sweep).
* No conclusion here should be read as a client requirement. Absence of evidence in this repository
  is recorded as absence of evidence — not as evidence of absence.

---

## 25. Final Verification

### Filesystem / repository state (read-only checks performed at the end of the audit)

```
git status --short -- docs/          ->  0 lines   (no documentation modified)
git log -1 --format='%H %s'          ->  20f1e2130d9ad904aa152e24f6a5950f3992028a fix(theme): prevent React script warning
```

`git status --short` (full): **188 entries — 79 ` M` modified, 10 ` D` deleted, 99 `??` untracked.**
Breakdown of responsibility:

* **Every ` M` / ` D` tracked entry and every other `??` entry pre-dates this batch** (they are the
  accumulated uncommitted work of the earlier batches/development sessions recorded in 4I–4L and
  before). This batch authored **none** of them.
* **The only entry attributable to this batch is `?? tests/batch4m/`** — i.e. this report file.
* No `docs/` path appears anywhere in `git status --short` (independently confirmed by the
  path-filtered run above).

### Checklist

| Requirement | Result | Evidence |
|---|---|---|
| No production files modified | **PASS** — nothing modified by this batch | `git status --short`; only `?? tests/batch4m/` is new |
| No docs modified | **PASS** | `git status --short -- docs/` → 0 lines |
| No schema changes | **PASS** — no DDL executed, no migration file edited | migrations read-only; no untracked migration authored |
| No migrations changed | **PASS** | 00020–00023 + neighbours read via `read_files`; no writes |
| No RPC changes | **PASS** — `require_admin()`, `owns_*` etc. inspected only | 4J/4K findings reused; no SQL run |
| No RLS changes | **PASS** | policies inspected from migration text only |
| No auth changes | **PASS** — signup/login/MFA files read only | §8 inspection; no code edit |
| No role changes | **PASS** — no profile row written, no role assigned | no DB session opened |
| No ownership changes | **PASS** — no `owner_id` value written, no transfer created | no DB session opened |
| No database mutations | **PASS** — no connection, no SQL, no RPC call | §24 "No live database session was used" |
| No test data created | **PASS** | no INSERT/seed/fixture of any kind |
| No privileged seed mechanism created | **PASS** | 4K's `NOT SAFE TO IMPLEMENT` conclusion respected; nothing built |
| No secrets exposed | **PASS** — no tokens, keys, TOTP secrets, or connection strings printed | commands used were `git status`/`git log`/file reads only |
| No Git mutations | **PASS** — no commit/add/reset/restore/stash/clean/checkout/switch/tag/remote operation | HEAD is the same commit as at session start (`20f1e21`); no state-changing Git command was run |

### Deliverable

* Created: `tests/batch4m/REPORT.md` (this file) — **sections 1–25 exactly as specified**:
  §1 prior audits; §2 requirements search; §3 BUSINESS_RULES; §4 BACKEND_ARCHITECTURE;
  §5 migrations 00020–00023; §6 read-only Git history; §7 UI language; §8 account flows;
  §9 organization model; §10 reconstructed post-00022 model; §11 old-vs-new comparison;
  §12 STAFF as requirement; §13 populated STAFF data; §14 is "personal ERP" explicit;
  §15 client-specific language; §16 account/signup implications; §17 staleness classification;
  §18 product-contract matrix; §19 fact/inference/unknown; §20 product-intent classification
  (**A**); §21 architecture classification (**Internally consistent**); §22 QA consequences;
  §23 final decision input; §24 known limitations; §25 this verification.

**No fix, no implementation, no decision, and no data change was made by Batch 4M. The final
product decision remains with the client/project owner.**
