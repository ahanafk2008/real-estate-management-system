# Batch 4X — Company Signup & Company Membership Provisioning — REPORT

Date: 2026-09-19 · Scope: production-safe new-user/company onboarding, built on
top of the audited company architecture (00066–00072).

**Verdict: COMPLETE — all four regression baselines reproduced (19/19, 86/86,
60/60, 23/23), the new 4X suite passes 36/36, the supplementary probes pass
17/17, migrations 00001 → 00074 replay cleanly into a fresh container, and the
real browser signup/onboarding flow was exercised end-to-end with no
cross-company leakage.**

---

## 0. Pre-implementation integrity audit (baseline gate) — PASS

Before any change, the read-only gate was re-run (`tests/batch4x/run_audit.ps1`)
and passed on a fresh `postgres:15` replay of 00001 → 00072 + seed:

| Baseline | Result |
|---|---|
| migrations 00001 → 00072 replay | clean, ON_ERROR_STOP=1 |
| Company isolation (`company_isolation_test.sql`) | 60/60 |
| Security RLS (`security_rls_test.sql`) | 19/19 |
| STAFF normal operations (`company_staff_normal_operations_test.sql`) | 86/86 |
| Activity scope (`record_activity_scope_test.sql`) | 23/23 |
| Live production discrepancies | none |
| 00066–00072 modifications | none |

These are the baselines re-verified after the 4X changes below (all four still
pass unchanged). Full log: `tests/batch4x/audit-run.log`.

## 1. Current onboarding architecture (as found)

* **Profile creation** is a database trigger: `handle_new_user()` on
  `auth.users` (00026 auto-create + 00062 default role STAFF). The app never
  writes profiles for new users — `lib/server/auth.ts signUp()` documents the
  trigger as the single source of truth.
* **THE DEFECT (fixed by 00073):** 00070 §8 made `handle_new_user()` attach
  every new signup to the deployment's *sole active organization*. In a
  single-company deployment — exactly what this product is — any stranger who
  signed up (email **or** Google) received membership of the existing company
  and, via the 00068 read predicates, visibility of that company's entire
  business data set. Membership was implicit: no invitation, no operator
  decision, no relationship of any kind.
* **Existing protections kept:** 00069 already made `profiles.company_id`
  immutable from client sessions; 00043/00063 already made
  `profiles.role/is_active` ADMIN-gated and `mfa_enrolled_at` server-maintained;
  00052/00053 already hid profile PII behind a definer directory view.
* **Company joining:** no invitation/join mechanism exists in the product —
  confirmed by a full-repo search (`app/`, `lib/`, `components/` contain no
  invite surface and no `bootstrap_company` call site). Nothing was invented;
  the only membership paths are infrastructure (service-role/migrations) and
  the new bootstrap (below). A full invitation platform is **future work**
  (see §11).
* **Company creation:** no product surface existed. 00073 adds the minimum
  backend-safe provisioning the architecture requires
  (`public.bootstrap_company(text)`); no UI was built for it.

## 2. Files changed

**Production (new migrations only — 00066–00072 untouched):**

| File | Change |
|---|---|
| `supabase/migrations/00073_signup_company_provisioning.sql` | new — signup de-attachment, `bootstrap_company()`, membership guard re-application |
| `supabase/migrations/00074_profile_directory_company_scope.sql` | new — company-scoped `v_profile_directory` (closes a cross-company profile-enumeration leak found during browser verification) |

**Tests / tooling:**

| File | Change |
|---|---|
| `supabase/tests/batch4x_signup_company_test.sql` | new — 36-assertion 4X regression suite |
| `supabase/tests/profile_self_escalation_test.sql` | test 13 extended: signup auto-creates an active, company-less STAFF profile |
| `supabase/tests/company_isolation_test.sql` | extended: company-less signup scenarios + 00073/00074 blocks |
| `supabase/tests/company_staff_normal_operations_test.sql` | extended: company-less-member scenarios |
| `supabase/tests/run_tests.ps1` | 4X suite registered (docker cp + run block) |
| `tests/batch4x/run_audit.ps1`, `_supplementary_probes.sql`, `_probe_bootstrap.sql`, `_rls_probe.sql`, `_apply_suite_edits.ps1`, `audit-run.log` | batch artifacts (replay runner, probes, log) |

**Application code: none.** No 4X change was needed in `app/`/`lib/`: the
signup page already advertises "Your own private workspace. Empty until you
add data.", `signUp()` delegates profile creation to the trigger, and the
`lib/server/auth.ts` working-tree diff belongs to earlier batches.

## 3. Database changes

### 00073 — signup company provisioning

1. **`handle_new_user()` no longer consults `organizations`.** Every new
   signup — email/password and Google OAuth alike (both end in the same
   trigger) — creates a profile with `role='STAFF'`, `is_active=true`,
   **`company_id=NULL`**. Provider-agnostic, fail-closed: a company-less
   profile is a member of nothing, so every company predicate in
   00066/00068/00070/00071/00072 stays false for it — zero access to any
   existing company's records before membership exists.
2. **`public.bootstrap_company(p_name text)`** — the only self-service
   membership path:
   * caller is `auth.uid()` and nothing else (no identity/actor parameter —
     nothing to forge);
   * caller supplies a **name only**; the company id is generated server-side
     by `INSERT … RETURNING` inside the same transaction (an existing company
     can never be selected or guessed);
   * caller supplies **no role**; the caller becomes initial ADMIN because it
     created an *empty* company at that instant (elevates nobody's access to
     pre-existing records);
   * caller must be authenticated, `is_active`, and **company-less** — so the
     function cannot move between companies, grant a second membership, or let
     a STAFF member of company A acquire ADMIN of company B;
   * `SECURITY DEFINER` (owner = table owner = the documented 00069 trusted
     channel), audited via `write_audit` in the new company's scope;
   * `EXECUTE` granted to `authenticated` only; revoked from `public` and
     `anon`; `organizations` remains write-closed (DML revoked in 00066,
     restated).
3. **`profiles_role_is_active_guard()` re-applied** with `company_id` in the
   protected column set, raising *first*:
   `company membership is provisioned by trusted infrastructure and cannot be
   changed from a client session`. The trusted-infrastructure bypass
   (superuser / BYPASSRLS / table owner) is unchanged — that is exactly the
   channel `bootstrap_company()` uses. Fast path preserved (no-op writes and
   harmless self-edits still work).
4. Compatibility: nothing rewrites an existing row; every seeded/dev user
   keeps role, `is_active` and `company_id`.

### 00074 — profile directory company scope

During browser verification a **second leak** was found and fixed: the 00052
`v_profile_directory` definer view had *no* predicate, so `grant select` to
`authenticated` exposed **every profile on the platform, across every
company**, to any signed-in user (live reproduction: a fresh company-less
signup saw eight foreign profile names on `/settings`).

* Redefined: own row always visible; other rows only when they carry the
  caller's **same non-null company_id** and the caller is an **active**
  member of it (membership from `current_company_id()` only — never
  caller-supplied). Column list unchanged (`id, full_name, role, is_active`),
  so `lib/repositories/profile.repository.ts` and audit actor-name resolution
  keep working in-company.
* ACLs restated: SELECT → `authenticated` only; anon revoked; DML revoked.
* No RLS touched — the view is the definer-rights boundary itself.

**Live dev DB:** both migrations applied and registered
(`supabase_migrations.schema_migrations` = 74 rows, 00066–00074, no
duplicates).

## 4. Signup flow (browser-verified, real stack)

`POST /signup` (React server action, `signUp()` in `lib/server/auth.ts`) →
Supabase auth with `emailRedirectTo /auth/confirm` → **"Check your email"
state, no session** → Mailpit receives the Supabase confirmation mail → link
`…/auth/v1/verify?token=pkce_…&type=signup&redirect_to=/auth/confirm` → app
route `/auth/confirm` exchanges PKCE → lands on **`/login?confirmed=1`**
("Email confirmed. Your account is active") → sign in → `/dashboard`.

The `handle_new_user()` trigger fires at the `auth.users` INSERT — i.e. at
signup, before confirmation — and creates the profile exactly once. The
profile is provisioned safe *even for an unconfirmed account*: STAFF, active,
company-less, with zero company visibility until infrastructure attaches
membership.

## 5. Company bootstrap behavior

* `bootstrap_company(name)` is the product's **only** self-service company
  creation path; it exists at the database layer, narrowly scoped as §3.2.
* **Missing product surface (documented, deliberately not built):** there is
  no UI/RPC call site for it in `app/`/`lib/`/`components/`. Until a future
  batch adds a minimal "Create my company" surface, a self-serve signup lands
  in a functional but company-less private workspace; infrastructure
  (service-role / SQL) provisions memberships. No large UI system was
  invented, per the batch constraints.

## 6. Membership security

* `profile.company_id` **cannot be forged**: direct client DML raises
  `profiles: company membership is provisioned by trusted infrastructure…`
  (trigger-checked; 4X suite tests 2/5/26 + escalation suite).
* No arbitrary join: there is **no** RPC that accepts a caller-supplied
  company_id for membership; STAFF and ADMIN alike get the same rejection
  (suite test 5). Joining by guessing an id is impossible — the only paths
  are infrastructure and `bootstrap_company()` (which only ever creates a
  *new* company).
* Inactive members: `current_company_id()` returns NULL, all company
  predicates go false, every company RPC refuses them; reactivation restores
  visibility with the *same* membership (suite tests 31–34).
* Cross-company reads remain impossible (RLS + RPC boundary; suite tests
  7/16–19 and the 60/60 isolation baseline).

## 7. Role security

* STAFF cannot self-promote (00043 rule unchanged; suite test 4).
* ADMIN cannot create another ADMIN through an unapproved path: role changes
  require an active ADMIN actor (00043/00065), promotion flows through
  `promote_staff_to_admin` (00065), and 00073 adds no role-taking parameter
  anywhere; `bootstrap_company` grants ADMIN only to the creator of an empty
  new company.
* `mfa_enrolled_at` remains server-maintained (00063; suite test 10, MFA
  suite unchanged); destructive-operation boundary (00070) unchanged; MFA
  challenge verified live in the browser (§10, admin login).

## 8. OAuth findings

* `signInWithGoogle()` **is implemented** in `lib/server/auth.ts` (buttons on
  `/signup` and `/login`; PKCE callback `/auth/callback` → `/dashboard`), but
  the Google provider is **not configured** in the local stack
  (`supabase/config.toml` has no external-provider entry), so it could not be
  exercised in the browser here.
* Safety is independent of configuration: OAuth signups go through the same
  `handle_new_user()` trigger, which after 00073 is **provider-agnostic and
  fail-closed** — an OAuth user gets an active, company-less STAFF profile,
  is never assumed to be a company member, and can never be attached to an
  existing company by metadata. Hostile metadata (forged `role`,
  `company_id`, provider flags) is ignored — proven by suite test 1 with a
  Google-provider signup carrying hostile `raw_user_meta_data`.

## 9. Tests

**New:** `supabase/tests/batch4x_signup_company_test.sql` — 36 assertions,
one rollback-only transaction, harness-shim style (`set role authenticated` +
`auth.uid()` GUC). Maps the required checks:

| # | Required check | Suite coverage (all PASS) |
|---|---|---|
| 1 | brand-new user: no unauthorized company access | hostile-metadata signups (forged role/company_id, Google provider) → company-less; zero business rows |
| 2 | forged company_id rejected | direct DML on profiles → membership trigger error |
| 3 | forged ADMIN role rejected | direct DML / signup metadata role=ADMIN → rejected/ignored |
| 4 | STAFF cannot self-promote | 00043 rule intact |
| 5 | cannot join arbitrary company | STAFF **and** ADMIN both refused; no join RPC exists |
| 6 | valid company bootstrap works | `bootstrap_company` atomic, audited, exactly once, hostile input rejected |
| 7 | company A cannot access company B | RLS + RPC boundary (cross-company ids via definer helpers) |
| 8 | inactive member: no company data | NULL company scope; every RPC refuses; reactivation restores |
| 9 | existing users remain functional | dev admin still ADMIN of Main Company; seeded data reachable; RPCs intact |
| 10 | MFA/role lifecycle intact | `mfa_enrolled_at` guard, promotion, deactivation unchanged |

Plus: anon gets nothing; the organization registry stays write-closed; 00074
directory scoping (company-less user sees only their own row).

**Results on the fresh replay (00001 → 00074 + seed), `tests/batch4x/audit-run.log`:**

| Suite | Result |
|---|---|
| `security_rls_test.sql` | **19/19 PASS** |
| `company_staff_normal_operations_test.sql` | **86/86 PASS** |
| `company_isolation_test.sql` | **60/60 PASS** |
| `record_activity_scope_test.sql` | **23/23 PASS** |
| `batch4x_signup_company_test.sql` | **36/36 PASS** |
| `_supplementary_probes.sql` | **17/17 PASS** |
| File ledger | 74 files, 00001..00074 contiguous |
| Live ledger | 74 rows, 00066–00074 registered, no duplicates |
| **Overall** | **BATCH 4X INTEGRITY AUDIT: PASS** |

## 10. Browser results (real stack: Next dev :3000, Supabase :54999, Mailpit :54996)

Driven through the actual Chromium browser (Playwright), not mocks:

1. **Email/password signup** — `b4x-browser-2609@rems.test`: inline form →
   "Check your email" state, **no session created**. PASS
2. **Confirmation** — Mailpit message opened; Supabase verify link → app
   `/auth/confirm` → `/login?confirmed=1`. PASS
3. **Login afterward** — sign-in succeeds → `/dashboard`. PASS
4. **New-account landing state** — dashboard renders with **all-zero**
   portfolio (0 collections, 0 customers, 0 BMRs, 0 properties, ৳0). PASS
5. **Company association** — DB check: profile `STAFF`, `is_active=t`,
   **`company_id = NULL`**; `current_company_id()` → NULL; directory shows
   **exactly 1 row** (own). PASS
6. **No leaked existing company records** — `/customers` shows "0 customers /
   No customers found" while the seeded company holds 42 customers;
   `/settings` shows **"Active admins (0)"** (before 00074 this same state
   listed the foreign company's admins — the leak that motivated 00074). PASS
7. **Google signup** — button present; provider not configured locally, not
   exercised (§8). N/A — documented.
8. **Existing users remain functional** — signed in as seeded
   `admin@rems-dev.test`: **MFA challenge enforced** (valid TOTP accepted),
   then dashboard shows the full workspace (41 customers, 20 active BMRs, 69
   properties, ৳27,345,400 collections). PASS
9. Settings renders correctly for the company-less user (account workspace,
   appearance, activity; no foreign data). PASS

## 11. Known limitations / future work

1. **No invitation/join platform.** A user can join an existing company only
   via infrastructure provisioning. Building invitations (tokenized join
   links, ADMIN-issued invites, expiry) is a future batch — deliberately not
   started here.
2. **No company-creation UI.** `bootstrap_company()` is backend-complete but
   has no product surface; a minimal "Create my company" action is future
   work.
3. **Google OAuth unconfigured locally.** The app supports it; the provider
   must be configured per environment. 4X makes the outcome safe regardless.
4. **Company-less UX.** Until either surface above exists, a self-serve
   signup sees an empty private workspace with no banner explaining how to
   obtain membership. Product decision required.
5. Cleanup note: the browser-verification account
   (`b4x-browser-2609@rems.test`) remains in the dev DB as evidence.

## 12. Constraint compliance

* Inspected before editing; no git reset / `git add .` / commit / push ✅
* 00066–00072 untouched; no RLS weakened; no MFA weakened; destructive
  permissions unchanged; company architecture not redesigned; Batch 4Y not
  started ✅
* All suites/probes run in rollback-only transactions; throwaway container
  for replay; live dev DB only received the two new migrations ✅
