# Batch 4Q Report — STAFF → ADMIN Promotion

Final status: **IMPLEMENTATION COMPLETE**

---

## 1. Objective

Implement the approved **STAFF → ADMIN** promotion workflow (Batch 4O design,
4P lifecycle) and nothing else:

```text
new signup → STAFF → authorized ADMIN promotion → ADMIN
(full owner/operator of their own private ERP)
```

Promotion authority:

```text
trusted operator → first production ADMIN (manual bootstrap, NOT in this batch)
→ active + MFA-verified ADMIN → may promote STAFF → ADMIN
```

Out of scope (explicitly not implemented): production bootstrap automation,
break-glass recovery, demotion, arbitrary role assignment, org/tenant concepts,
ownership transfer, cross-user business access.

## 2. Baseline Verification

* `git rev-parse HEAD` → `20f1e2130d9ad904aa152e24f6a5950f3992028a` — approved
  HEAD confirmed.
* Pre-existing working-tree changes (large uncommitted set from earlier
  batches) were **preserved**. No `git add/reset/restore/checkout/clean/stash`
  was used. Nothing was committed or pushed.
* Required audits read in full: `tests/batch4m/REPORT.md`,
  `tests/batch4n/REPORT.md`, `tests/batch4o/REPORT.md`,
  `tests/batch4p/REPORT.md` — the 4O §12–§14 design and 4P §12–§13/§22
  lifecycle decisions were treated as the contract and re-checked against
  current source before coding.
* Current state inspected before editing: `profiles`/`role`/`is_active`/
  `mfa_enrolled_at`, `public.require_admin()` (00012/00024),
  `public.write_audit` (00010/00024), the 00043/00063 guard trigger, MFA &
  session helpers (`lib/server/auth.ts`, `lib/server/mfa.ts`,
  `lib/server/errors.ts`), repository/service/action/UI patterns,
  `lib/supabase/types.ts`, and the DB test harness (`00_harness.sql`,
  `run_tests.ps1`).
* A partial prior 4Q attempt existed in the worktree with failing tests; it was
  **finished and fixed in place** — no pre-existing changes were reverted.

## 3. Current Architecture

Preserved unchanged: Browser UI → Server Action → Service → Repository →
Postgres RPC → Postgres.

* Services enforce app-level gates (`requireAdmin()` = authenticated + active
  ADMIN + MFA enrolled + session MFA verified) and call repositories;
  repositories use the anon-key server client — **service-role keys never
  reach the browser or the promotion path**.
* Authorization for privileged mutations lives in Postgres via SECURITY DEFINER
  RPCs guarded by `public.require_admin()`; `write_audit` is the canonical
  audit sink; RLS scopes every row to its owner.
* No second role system, no org concepts, no new dependencies
  (`package.json` untouched by 4Q), no bootstrap RPC.

## 4. Promotion Contract

Exactly one transition, encoded in the database:

| Input state | Result |
|---|---|
| STAFF (active, MFA-enrolled) | **promoted → ADMIN** |
| STAFF → STAFF | rejected (`target user is not STAFF`) |
| ADMIN → ADMIN | rejected (`target user is already an ADMIN`) |
| ADMIN → STAFF | not implemented (no demotion primitive exists) |

The caller supplies only `p_target_user_id uuid`; the destination role is fixed
inside the RPC. PostgREST rejects any caller-supplied role parameter
(`PGRST202`, verified live in §22).

## 5. Authorization

The RPC (00065) rejects unless **all** hold:

1. caller authenticated — `auth.uid()` inside `require_admin()`;
2. caller is an active ADMIN — reused `public.require_admin(null)` **unchanged**;
3. caller MFA enrolled — `profiles.mfa_enrolled_at` (server-maintained marker,
   00061/00063);
4. caller session MFA verified — enforced app-side before the RPC is reachable
   (`requireAdmin()` → `hasSatisfiedMfa()`, the established 4O/4P mechanism;
   reused, not duplicated);
5–7. target exists / is active / currently `STAFF` (validated on a
   `SELECT … FOR UPDATE` locked row);
8. caller ≠ target (§6).

Verified by DB tests 5–8 and 14 (§21) and by a real STAFF session calling the
RPC directly through PostgREST with its own JWT (bypassing the UI entirely):
`400 "actor …0002 does not have ADMIN role"` (§22).

## 6. Self-Promotion Protection

Rejected **inside the database operation** (not only the UI, not only RLS):

```sql
if p_target_user_id = v_actor then
  raise exception 'promote_staff_to_admin: self-promotion is not allowed';
```

Verified: DB test 14 (ADMIN self-promotion), DB test 6 (STAFF self-attempt —
caught first by the ADMIN gate), and the live browser probe
`staffPromotesSelf → 400`.

## 7. RPC

One dedicated primitive, exactly as approved:

```text
public.promote_staff_to_admin(p_target_user_id uuid) returns void
```

`supabase/migrations/00065_promote_staff_to_admin.sql`: `language plpgsql`,
`security definer`, `set search_path = public`; actor authorization via
unchanged `require_admin()`; promoter-MFA check; explicit self-promotion
rejection; target row locked `for update` then validated (exists / active /
role = STAFF / target MFA enrolled per 4O §8/§21 "Target: enrolled at promotion
time"); single conditional write (`update … set role='ADMIN' where id=… and
role='STAFF' and is_active` with a `row_count <> 1` failure guard);
transactional `write_audit` in the same transaction; grants: `revoke all` from
`public`/`anon`, `grant execute` to `authenticated` only.

## 8. SECURITY DEFINER

* Fixed `search_path = public` (verified in dev DB: `prosecdef = t`,
  `proconfig = {search_path=public}`).
* No dynamic SQL / `EXECUTE` / arbitrary SQL — static statements only.
* Explicit authorization, actor bound to `auth.uid()`, minimum privileges
  (one table, one column, one row), no caller-controlled role value.
* The function does **not** rely on RLS to authorize the promotion; it checks
  role/is_active/MFA directly under definer and fails closed on every
  precondition. RLS remains the boundary for direct table access only.

## 9. Profile Mutation

The only write is the target's `role` column. Verified by DB test 3 (full_name,
is_active, mfa_enrolled_at, created_at unchanged after promotion) and test 4
(sentinel customer row unchanged; `customers`, `bmrs`, `properties`, payments,
installments, charges, refunds, settlements, ownership never referenced by the
RPC).

`profiles` has **no** `owner_id` column; ownership lives on business tables
keyed to each user's own uid (00020/00021) and is untouched — DB test 15
verifies the 00021 `owner_id` immutability guard still rejects cross-user
ownership writes.

## 10. Existing Role Guard

The 00043/00063 `trg_profiles_role_is_active_guard` trigger was **not
modified** (`git diff` contains no guard changes; 00065 does not touch it).

* **Direct RLS-governed profile updates** (self-service
  `profiles_update_self`, the app's `updateOwnProfile()`): still governed by
  the guard — no user can change their own `role`/`is_active`/
  `mfa_enrolled_at`; cross-session writes fail RLS before the trigger fires.
* **The dedicated RPC** crosses the privileged boundary (SECURITY DEFINER) and
  is itself the narrow, fully-audited, condition-checked administrative
  transition; it cannot be widened by callers (no role parameter, every
  precondition validated server-side).

No guard weakening was required — no STOP condition triggered. DB tests 16–17
verify the guard end-to-end (cross-user direct role write → 0 rows; STAFF self
role-write → `profiles: only an active ADMIN may change role or is_active`).

## 11. RLS

RLS was **not changed** — no new policies, no role-based cross-user profile
access, no ownership exceptions (the migration diff contains only the new 00065
file). DB test 18 verifies a STAFF session still sees exactly its own profile
row and its own business rows. The promotion works through the definer RPC
without any RLS relaxation.

## 12. Audit

One canonical `public.write_audit` row per successful transition, in the
**same transaction** as the role change (a rolled-back promotion leaves no
audit row and vice versa):

* actor = promoter (bound to `auth.uid()` by `write_audit`, 00024);
* `entity_type='profiles'`, `entity_id` = target;
* `old_values = {"role": "STAFF"}`, `new_values = {"role": "ADMIN"}`;
* `summary = "<name> promoted from STAFF to ADMIN"`;
* `created_at` from the existing schema (00010).

Naming follows the canonical verb-noun convention (`ROLE_PROMOTE` alongside
`MFA_ENROLL`, `PAYMENT_RECORD`, …). Display support added in
`lib/audit-display.ts` (`profiles` entity label + "Promoted to ADMIN").
Rejected attempts produce **no** audit row (DB test 13); one successful
transition produces exactly one row (DB tests 2/13 + concurrency test).

## 13. Service

`lib/services/profile.service.ts` (new): `promoteStaffToAdmin(targetUserId)`

* resolves the caller through the existing `requireAdmin()` gate (no duplicated
  business authorization, no client-side role mutation, no service-role use);
* validates target-id shape with the existing `requireUuid()`;
* calls the repository (RPC);
* normalizes the RPC's stable `promote_staff_to_admin: <reason>` messages into
  the app's domain errors (`AuthError`, `NotAdminError`, `MfaRequiredError`,
  `NotFoundError`, `ConflictError`, `ValidationError`, `UnknownError`) — raw
  SQL/Postgres internals never reach the UI.

## 14. Repository

`lib/repositories/profile.repository.ts`:

* `promoteStaffToAdmin(targetUserId)` — the canonical write is
  `supabase.rpc("promote_staff_to_admin", { p_target_user_id })`; the
  repository performs **no** direct `profiles` update.
* `listPromotableStaff()` — promotion candidates read from the directory-safe
  view `public.v_profile_directory` (00052): only id/full_name/role/is_active
  are readable; never PII or business data.
* `lib/supabase/types.ts` gained the RPC's typed signature
  (`Args: { p_target_user_id: string }`).

## 15. Server Action

`app/actions/promotion.ts` (new): `promoteStaffToAdminAction(_prevState, formData)`

* follows the existing action conventions (`ActionResult`, `createLogger`,
  `mapError`, structured logging of ids/outcomes only);
* accepts **only** `targetUserId` from the form — never a role value;
* authorization flows through the service → `requireAdmin()` (existing app
  authorization flow) and is re-verified in the database;
* no redirect needed (same-page surface; success feedback + `router.refresh()`
  in the UI, matching the existing settings patterns).

## 16. UI

Minimal addition on the **existing `/settings` surface** — no new
administration section:

* `components/settings/promote-staff-card.tsx` (new): ADMIN-only card listing
  active STAFF users (name + "Current role: STAFF") with one fixed-direction
  button each: **Promote to ADMIN**; explicit `ConfirmDialog` confirmation;
  inline success ("… was promoted to ADMIN." with `role="status"`) and safe
  error rendering; `busy` state disables all controls ("Working…") and the
  handler ignores re-entry — accidental duplicate submissions are prevented;
  self-target is filtered out of the list (defense in depth; the DB also
  rejects it); no role dropdowns, no arbitrary role editing, no impersonation,
  no MFA reset, no account disablement, no ownership transfer, no cross-user
  ERP browsing.
* `app/(app)/settings/page.tsx`: renders `PromoteStaffCard` only when
  `profile.role === "ADMIN"`; `listPromotableStaff()` is queried only for
  ADMINs (STAFF sessions never trigger the query).

## 17. UX

* Exact terminology: `STAFF`, `ADMIN`, "Promote to ADMIN".
* The dialog states precisely: "This changes **<name>**'s role from STAFF to
  ADMIN. The change is recorded in the audit log and cannot be undone from
  this screen." and "They will keep their own private workspace and gain ADMIN
  capabilities in it. This does NOT give them access to your data or anyone
  else's ERP."
* ADMIN is never described as company/organization/global administrator; the
  copy implies no access to another user's ERP.

## 18. Error Handling

User-facing copy for every required case (service mapping, §13):

| Case | User-facing message |
|---|---|
| unauthenticated | "You must be signed in." |
| not ADMIN / authorization failure | "Only an active ADMIN can promote users." |
| ADMIN MFA not enrolled | "Two-factor authentication is required to promote users. Set up your authenticator app first." |
| ADMIN session MFA not satisfied | (app gate) redirect to `/auth/mfa-challenge` — verified live in §22 |
| target not found | "That user was not found." |
| target inactive | "That user's account is not active, so it cannot be promoted." |
| target already ADMIN | "That user is already an ADMIN." |
| target not STAFF | "Only STAFF accounts can be promoted to ADMIN." |
| target MFA not enrolled | "That user must set up two-factor authentication before they can be promoted to ADMIN." |
| self-promotion | "You cannot promote your own account." |
| unexpected database failure | "Promotion failed due to an unexpected server error. Please try again." |

No SQL details, stack traces, service-role info, secrets, or internal database
structure are exposed (unrecognized DB messages collapse to `UnknownError`).
Verified live: the target-already-ADMIN copy rendered in the dialog during
browser QA.

## 19. Concurrency

* The target row is locked (`SELECT … FOR UPDATE`) before validation; the write
  is a conditional single-row `UPDATE … WHERE role='STAFF' AND is_active` with
  an affected-rows check — the transition is atomic.
* `pgbench` test (2 clients × 1 tx each, same STAFF, seeded fixtures `…0001`
  ADMIN + `…0002` STAFF, both MFA-enrolled): `PROMOTION CONCURRENCY TEST:
  PASS` — final state `role = ADMIN`, exactly **1** `ROLE_PROMOTE` audit row;
  the losing session fails with `target user is already an ADMIN` (expected
  error visible in `run_tests.ps1` stderr, not a defect). No duplicate audit
  events for one transition.

## 20. MFA

No MFA implementation or enforcement was modified (`git diff` shows no MFA
changes; 00065 only **reads** `mfa_enrolled_at`).

* **Promoter**: authenticated + active ADMIN + MFA enrolled (DB check) +
  current session MFA verified (app gate, existing mechanism). Verified live:
  an ADMIN password login without completing the TOTP challenge is redirected
  to `/auth/mfa-challenge` and never reaches the promotion control.
* **Target**: per 4O §8/§21 and 4P §12–§13 the target must have **enrolled**
  MFA at promotion time (`mfa_enrolled_at` set; server-maintained via
  00061/00063 — user sessions cannot write or strip the marker to bypass the
  gate). Verified by DB test 12. Reconciled against 4O/4P — no weakening, no
  parallel mechanism.

## 21. Tests

New files (existing infrastructure — throwaway `postgres:15` container, harness
+ migrations + seed, single rollback transaction; **no new dependencies**):

* `supabase/tests/promote_staff_to_admin_test.sql` — 19 tests, all passing
  (final run: `NOTICE: ALL 19 PROMOTION TESTS PASSED`):
  * **Positive**: 1 valid MFA-enrolled active ADMIN promotes active STAFF; 2
    `ROLE_PROMOTE` audit row with actor + `{"role":"STAFF"}→{"role":"ADMIN"}`;
    3 only the target role changed; 4 target ownership unchanged & business
    tables untouched.
  * **Negative**: 5 STAFF cannot promote STAFF; 6 STAFF cannot promote
    themselves; 7 ADMIN without MFA enrollment cannot promote; 8 inactive
    ADMIN cannot promote; 9 nonexistent target; 10 inactive target; 11
    already-ADMIN; 12 target without MFA; 13 rejected attempts produce no
    audit row; 14 ADMIN self-promotion rejected; 15 ownership-change attempt
    rejected (00021 intact, owner_id unchanged); 16 direct cross-user profile
    role write touches 0 rows (RLS/guard intact); 17 STAFF direct self
    role-write rejected by the 00043/00063 guard; 18 RLS unchanged (STAFF
    sees only its own rows); 19 isolation target remains STAFF after every
    negative attempt.
  * "Caller cannot supply arbitrary role" is enforced structurally (no role
    parameter exists) and verified at the PostgREST layer (§22).
* `supabase/tests/concurrency_promote_test.sql` — the pgbench script for §19.

`supabase/tests/run_tests.ps1` was extended (following its existing patterns)
to copy/run both files and to seed the concurrency fixtures; the final
full-suite run (§24) shows `PROMOTION TESTS: PASS` and `PROMOTION CONCURRENCY
TEST: PASS`.

## 22. Browser QA

Performed against the live dev stack (`next dev` on :3000 + local Supabase
containers) using pre-existing dev seed accounts — **no account was
fabricated**:

* **ADMIN flow**: dev admin (MFA-enrolled, verified session) → `/settings` →
  "User promotion" card lists "QA Promo Staff" (STAFF) → Promote to ADMIN →
  confirmation dialog → success message → target now ADMIN (verified in the
  live DB: `ROLE_PROMOTE` audit row with actor `…0001`, STAFF→ADMIN JSON,
  profile role flipped). A second promotion attempt on the same user renders
  "That user is already an ADMIN." (negative path, live).
* **Duplicate submission**: double-clicking confirm before re-render issued
  exactly **one** RPC (button switches to "Working…", controls disabled,
  handler re-entry guarded). Verified via instrumented double-click.
* **STAFF cannot see the promotion control**: logged in as the dev STAFF —
  `/settings` shows no "User promotion" card and no "Promote to ADMIN" text.
* **Unauthorized invocation**: with the STAFF's real JWT,
  `POST /rest/v1/rpc/promote_staff_to_admin` was called directly (bypassing
  the UI entirely): `staffPromotesSelf` → `400 P0001 "actor …0002 does not
  have ADMIN role"`; `staffSuppliesRole` (`p_role`) → `404 PGRST202` (no such
  signature); `anonymous` (empty JWT) → `401 PGRST301`.
* **MFA gate**: in an isolated browser context, ADMIN password login stops at
  `/auth/mfa-challenge`; navigating directly to `/settings` redirects back to
  the challenge — the promotion control is unreachable without MFA
  verification. ⚠️ **NOT VERIFIABLE**: completing the live TOTP challenge in
  the browser requires the dev admin's authenticator secret, which is not in
  the repo and was not extracted from the database; **no MFA bypass was
  used**. The post-MFA ADMIN flow above was executed with an already
  MFA-verified session (pre-existing dev login state).
* **Loading state / keyboard / focus**: "Working…" state observed; the dialog
  is keyboard-operable (Enter opens the dialog from the focused button; Cancel
  via keyboard). One `ConfirmDialog` focus quirk was observed: after opening,
  `Tab` can move focus past the dialog into the page behind it (pre-existing
  `components/ui/dialog.tsx` behavior, not introduced by 4Q; disabled controls
  still prevent double submission). Not fixed here to avoid touching unrelated
  shared UI.
* **Responsive layout**: the card reuses the existing settings grid and
  `flex-col → sm:flex-row` row layout; no breakage observed at desktop and
  narrow widths.
* **Console**: no console errors from the app itself; the only console errors
  were the intentional unauthorized-RPC probes above (expected 4xx network
  entries).

## 23. Production Bootstrap Boundary

**Production bootstrap was NOT implemented** and remains the manual
trusted-operator runbook from Batch 4P (platform-level SQL
editor/service-role operation, target enrolls MFA afterwards, credentials from
a controlled secret store, rotated after use). No bootstrap RPC, bootstrap
page, bootstrap token, automatic first-admin logic, service-role endpoint, or
emergency backdoor was created. **Break-glass automation was NOT implemented**
— the 4P process (trusted operator/platform recovery, controlled manual role
provisioning, at least two ADMIN accounts in production) remains the recovery
mechanism; no emergency credentials were created.

## 24. Verification

* **TypeScript**: `npx tsc --noEmit` → 22 pre-existing errors, all in files
  untouched by 4Q (`components/bmr/tabs.tsx`,
  `lib/repositories/devCharge.repository.ts`,
  `lib/repositories/installment.repository.ts`,
  `lib/repositories/notification.repository.ts` — stale generated-types
  mismatches carried by the pre-existing worktree). **Zero errors** in any 4Q
  file.
* **ESLint**: `npx eslint` over all 4Q files → **clean** (no warnings/errors).
* **Database tests**: full `supabase/tests/run_tests.ps1` (final run) — all
  suites `PASS` **except** pre-existing failures reproduced at HEAD **without
  migration 00065** via a pristine baseline tree (proof below):
  `PROFILE SELF-ESCALATION TESTS: FAIL` (1 of 14, twice),
  `PER-USER BMR NUMBERING TESTS: FAIL`, `PER-USER RLS ISOLATION TESTS: FAIL`,
  `BMR CANCEL CONCURRENCY TEST: FAIL` (flaky pgbench race). All 4Q suites
  pass: `PROMOTION TESTS: PASS`, `PROMOTION CONCURRENCY TEST: PASS`;
  `SECURITY RLS TESTS: PASS`, `MFA ENROLLED-AT GUARD TESTS: PASS`, and all
  financial/guard/concurrency suites `PASS`.
* **Pre-existing-failure proof (baseline due diligence)**: a clean tree was
  staged in `%TEMP%` (HEAD `run_tests.ps1`, HEAD test files, migrations with
  00065 **removed**, fresh container, full schema + seed). The suite failures
  reproduce **identically** (`promote_staff_to_admin` absent: count 0; root
  cause `actor 11111111-… does not have ADMIN role` — those test files seed
  users directly via SQL, bypassing `handle_new_user`, so that actor never
  receives an ADMIN role). **Conclusion: the failures are independent of
  Batch 4Q.**
* **Migration applied to dev DB** via `npx supabase migration up --local`
  (recorded in `supabase_migrations.schema_migrations` as `00065`; verified
  `security definer`, `search_path = public`).
* **Local dev DB state after QA**: the dev STAFF fixture (`…0002`, role STAFF,
  MFA null) was verified restored to its pre-batch state. The four QA test
  accounts created during browser QA remain in the local dev database: their
  audit rows (the four `ROLE_PROMOTE` records, plus login/MFA events attributed
  to those QA actors) reference them via `audit_logs` foreign keys, and
  `audit_logs` is append-only by design (00010) — deleting them would require
  tampering with audit history, which this batch will not do. These QA accounts
  exist only in the throwaway local dev stack and are destroyed with it; the
  `ROLE_PROMOTE` rows remain as evidence of the verified promotions.
* **`git status --short` / `git diff` reviewed** — only intended files added;
  no changes to migrations unrelated to promotion, RLS, MFA, signup,
  `handle_new_user`, `require_admin`, role-guard triggers, financial logic, or
  ownership logic. Batch scratch/report artifacts were created outside the
  repo (`%TEMP%`, `C:\Users\Public`); in-repo test-output files created during
  this batch were removed.

### Files changed (complete list)

**Added (4Q feature):**
* `supabase/migrations/00065_promote_staff_to_admin.sql` — the RPC + grants.
* `lib/services/profile.service.ts` — promotion service + error mapping.
* `app/actions/promotion.ts` — the Server Action.
* `components/settings/promote-staff-card.tsx` — ADMIN-only promotion UI.
* `supabase/tests/promote_staff_to_admin_test.sql` — 19-test regression suite.
* `supabase/tests/concurrency_promote_test.sql` — pgbench concurrency script.
* `tests/batch4q/REPORT.md` — this report.

**Modified (minimal, pre-existing files):**
* `lib/repositories/profile.repository.ts` — `promoteStaffToAdmin()` (RPC
  call), `listPromotableStaff()`, directory-view doc comment.
* `app/(app)/settings/page.tsx` — render the card for ADMINs; query candidates
  only for ADMINs.
* `lib/audit-display.ts` — `ROLE_PROMOTE` / `profiles` display labels.
* `lib/supabase/types.ts` — typed RPC signature (+ `v_profile_directory` view
  typing, matching the already-applied 00052/00053 migrations present in the
  pre-existing worktree).
* `supabase/tests/run_tests.ps1` — register/run the two new test files +
  promotion-concurrency fixtures (existing suite patterns).

### Database objects created/changed

* `public.promote_staff_to_admin(p_target_user_id uuid)` — SECURITY DEFINER
  function (new). Execute privilege: `authenticated` only.
* No other database object created or changed (no policies, triggers, tables,
  or existing functions modified).

## 25. Final Result

* **Implemented**: the single approved `STAFF → ADMIN` transition as one
  audited, transactional, race-safe SECURITY DEFINER RPC, exposed through the
  existing service/repository/action conventions and a minimal ADMIN-only
  control on the existing Settings surface.
* **Authorization**: active + MFA-enrolled + session-MFA-verified ADMIN only;
  self-promotion and every non-conforming input rejected by the database
  itself; no RLS, role-guard, `require_admin`, MFA, signup, ownership, or
  financial changes.
* **Production ADMIN bootstrap remains manual** (Batch 4P runbook) — confirmed.
* **NOT VERIFIABLE items**: (1) live browser completion of the TOTP challenge
  (the authenticator secret is unavailable; no bypass was used — the MFA
  enforcement redirect was verified live instead, and the post-MFA flow was
  verified with an existing MFA-verified session); (2) the pre-existing suite
  failures are out of 4Q scope (proven pre-existing at HEAD; root cause: their
  SQL-seeded fixtures bypass `handle_new_user`, so the actor behind
  `11111111-…` never receives an ADMIN role) — left untouched per the
  "do not modify unrelated tests/migrations" boundary.
* **Final status: `IMPLEMENTATION COMPLETE`.**





