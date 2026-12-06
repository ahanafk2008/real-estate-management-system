# Batch 4N — Final Role-Semantics & Signup-Lifecycle Audit (STAFF / ADMIN / MFA / ownership)

**Status:** `AUDIT COMPLETE — NOTHING IMPLEMENTED, NOTHING CHANGED`
**Mode:** READ-ONLY audit. No application code, UI, schema, migration, RPC, RLS, auth, role,
signup, MFA, ownership, documentation, seed or test-data change. No Git mutation
(no commit/reset/restore/stash/clean/checkout/switch). No database mutation (catalog + `SELECT`
only). No account created, no row written, no MFA bypassed, no secret exposed.
**Date:** 2026-09-17
**Question under audit:**

> What is the **actual** role lifecycle currently implemented and documented — from new-account
> signup (default `STAFF`) through promotion to `ADMIN` — and how does it relate to the
> personal-ERP ownership model, MFA, and the current UI/documentation language?

**Headline answer (evidence-backed):** The implemented lifecycle is a **single-step, terminal
state**:

```
new auth.users row ──(AFTER INSERT trigger public.handle_new_user)──> profiles.role = 'STAFF'
        └── no application path, no RPC, no RLS policy, no server action and no API route
            can EVER change profiles.role to 'ADMIN' for that user.
```

The **only** channels that can set `role = 'ADMIN'` are the privileged ones the database guard
explicitly exempts: superuser / `service_role` / `BYPASSRLS` / table owner (migration `00043`,
"Trusted infrastructure bypass"), i.e. the SQL editor, the service-role REST key, and
migration/seed scripts. `ADMIN` in this repository is therefore **operator-provisioned, not
product-provisioned**, and every existing `ADMIN` account arises from one of exactly three
historical/dev mechanisms (§5). `STAFF` is simultaneously the **signup default** (migration
`00062`, verified live) and the **only non-privileged state** a real user can ever hold.

**Final role-lifecycle classification: B — STAFF IS THE DEFAULT PERSONAL-ERP USER STATE** (§23),
with the explicit caveat that B is currently *terminal* (no implemented transition out), and with
`ADMIN` provisionable only outside the product.

**Artifacts:** this file only. All database observations below were produced by read-only
`SELECT`/catalog queries against the local Supabase Postgres container and are quoted inline.

---

## 1. Previous Audits Read

Read in full before any work (used as verified prior evidence; no 4I–4M experiment was repeated):

| Batch | Established (verified) — used here |
|---|---|
| `tests/batch4i/REPORT.md` | Personal-ERP per-user ownership (00020/00022/00023); 100 % of dev data owned by ADMIN profiles; STAFF owns 0 rows (proved under the real RLS engine); all seeds bind an ADMIN uid; ADMIN browser QA blocked by MFA (TOTP secret unavailable). |
| `tests/batch4j/REPORT.md` | The 4I STAFF-bound-seed recommendation **cannot** be implemented: every mutation RPC calls `require_admin()`, which rejects a STAFF actor. Status `BLOCKED — NO SEED IMPLEMENTED`. |
| `tests/batch4k/REPORT.md` | `require_admin()` is schema-qualified SECURITY DEFINER (uncircumventable without weakening authorization); "STAFF-owned rows" and "non-ADMIN actor" are mutually exclusive in this architecture. |
| `tests/batch4l/REPORT.md` | Final classification **C — PRODUCT/ARCHITECTURE GAP**; 00022 replaced role-based reads with `owner_id = auth.uid()`; STAFF owns 0 rows and has no in-app creation path; older docs still describe STAFF as read-operational. |
| `tests/batch4m/REPORT.md` | **Product-intent classification A — PERSONAL ERP MODEL IS EXPLICIT**; 00062 makes every new signup `STAFF`; "Staff: read-only" language is stale pre-pivot prose; no STAFF workflow exists anywhere; the repository never states whether STAFF must remain a product role. |

**New in 4N (not established by 4I–4M):** the live `handle_new_user()` body, the live trigger
inventory, the live policy/grant matrix per table, the count of `require_admin()` callers, the
absence of any role parameter in any SQL function, the provenance of each existing ADMIN account,
and one correction to 4M (§9, §14: the `sr-only` "Staff mode: read/operational access only" string
exists **only** in stale `.kilo/worktrees/*` copies — it is in neither HEAD nor the working tree).

---

## 2. Signup End-to-End Trace

Traced from browser to database; every step below is a verbatim source location, nothing inferred.

| # | Step | Where it happens | Exact mechanism |
|---|---|---|---|
| 1 | User opens `/signup` | `app/signup/page.tsx` | Public route (`proxy.ts:41-48` `isPublicAuthRoute`) — served without any Supabase call. Copy: "Create your account" / "Your own private workspace. Empty until you add data." |
| 2 | Browser submits form | `app/signup/SignupForm.tsx:85` → `signUpAction` | Client-side rules only (length ≥ 8, confirm match); re-validated server-side. |
| 3 | Server action validates | `app/actions/auth.ts:28-55` (`signUpAction`) | `requireString` on email/fullName/password; `password.length < 8` → `ValidationError`; confirm-password equality re-checked server-side. |
| 4 | Auth account creation | `app/actions/auth.ts:48` → `lib/server/auth.ts:163-192` (`signUp`) | `supabase.auth.signUp({ email, password, options: { data: { full_name }, emailRedirectTo: <origin>/auth/confirm } })`. **Nothing is written to `profiles` here.** |
| 5 | Profile creation | **Database trigger** `on_auth_user_created` (`AFTER INSERT ON auth.users`) → `public.handle_new_user()` | Live definition verified (§3). `SECURITY DEFINER`, `set search_path = public`, `INSERT INTO public.profiles (…) ON CONFLICT (id) DO NOTHING`. `lib/server/auth.ts:184-187` states it explicitly: "The 00026 trigger creates the matching profiles row automatically … The trigger is the single source of truth; we do not create the profile here." |
| 6 | Role assignment | same trigger | `values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)), 'STAFF', true)` — hard-coded literal `'STAFF'` (migration `00062`). |
| 7 | Email confirmation | `supabase/config.toml:62` `enable_confirmations = true` → `/auth/confirm` (`app/auth/confirm/route.ts`) | PKCE `exchangeCodeForSession` marks the email confirmed, then **signs out** ("so the confirmation session never becomes a full login") and redirects to `/login?confirmed=1`. Until then sign-in is declined (`SignupForm.tsx:69-72`). |
| 8 | Google signup | `app/signup/page.tsx:7-15` (`startGoogle`) → `signInWithGoogleAction` → `lib/server/auth.ts:194-217` | `signInWithOAuth({ provider: "google", options: { redirectTo: <origin>/auth/callback } })` → `app/auth/callback/route.ts` exchanges the code and redirects to `safeNextPath(...)` = `/dashboard`. The **same** `auth.users` insert trigger fires, so the role is identical (`'STAFF'`); the provider (`google` vs `email`) never reaches the role decision. |
| 9 | First sign-in / MFA state | `app/login/LoginForm.tsx:47-59` + `lib/server/auth.ts:114-151` | `signInWithPassword` → profile read → `mfa` outcome: `mfa_enrolled_at ? "challenge" : role === "ADMIN" ? "enroll" : "ok"`. A fresh signup has `mfa_enrolled_at = NULL` **and** role `STAFF` → **`"ok"`** → `/dashboard` with **no MFA step** (also asserted by the repo's own regression script, `scripts/e2e-mfa-auth-matrix.py` step 4). |
| 10 | Session gate | `proxy.ts:186-259` + `lib/server/auth.ts:65-71` (`requireStaff`) | Active profile ⇒ pass; `ADMIN_ONLY_PATHS`/`ADMIN_ONLY_DYNAMIC_PATHS` redirect non-ADMIN to `/dashboard`; `/land-registration` is additionally page-gated by `requireAdmin()`. |
| 11 | Workspace/data ownership | migration `00021` (`owner_id` default `auth.uid()`), `00022` (RLS `owner_id = auth.uid()`) | The new account owns **zero** rows — no trigger creates business rows (`00026` comment: "The trigger must NOT create any business rows (projects, customers, etc.)"). Its workspace is empty by construction. |

**FACT:** the whole signup lifecycle performs exactly **one** database write (the `profiles` row),
and it is performed by a `SECURITY DEFINER` trigger, not by application code.
**FACT:** no step consults a feature flag, role choice, plan, invite, organization or tenant — the
flow has no notion of "joining" anything.

---

## 3. Default-Role Assignment Trace (source-of-truth map)

### 3.1 Why the database defaults a new signup to `STAFF`

`supabase/migrations/00062_signup_default_role_staff.sql` (header, verbatim):

> `-- 00062: new signups default to STAFF (fixes MFA rollout problem).`
> `-- Migration 00026's handle_new_user() inserted every auto-created profile as 'ADMIN'. Because ADMIN accounts are mandatorily routed into MFA enrollment (proxy.ts / requireAdmin), every Google OAuth or email signup was immediately forced into MFA setup.`
> `-- This migration changes ONLY the default role for NEW signups:`
> `--   * new users default to 'STAFF' (MFA optional, promoted explicitly)`
> `--   * existing profiles (including the seeded admin account) are untouched`
> `--   * requireAdmin() protection is untouched — ADMIN remains a promoted role`

**FACT:** the documented reason is **operational** (avoid forcing MFA enrollment onto every new
signup), not a product/role decision. **INFERENCE:** "promoted explicitly" states that promotion is
expected to happen deliberately, yet the migration defines **no** mechanism for it.

### 3.2 Live database state (read-only) — the mechanism is the trigger, nothing else

* Live function body (`select prosrc from pg_proc … proname='handle_new_user'`) returns exactly:
  `insert into public.profiles (id, full_name, role, is_active) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)), 'STAFF', true) on conflict (id) do nothing; return new;`
* Live trigger inventory (non-internal triggers on `auth.users`): **exactly one** —
  `on_auth_user_created | auth.users | CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user()`.
* `supabase_migrations.schema_migrations` contains `00062` (and `…00064`), i.e. the default is applied.
* Live `profiles` policies: **only** `profiles_select_own` (SELECT, `id = auth.uid()`) and
  `profiles_update_self` (UPDATE, `using/with check (id = auth.uid())`). There is **no** INSERT policy.
* Live `profiles` triggers: `trg_profiles_updated_at`, and
  `trg_profiles_role_is_active_guard BEFORE UPDATE OF role, is_active, mfa_enrolled_at`.

| Mechanism | Enforces the role? | Evidence |
|---|---|---|
| **Database trigger (only one)** | **YES** — the sole assignment for real signups | Above. |
| Column default on `profiles.role` | **Not used** (the trigger passes the literal) | Trigger body. |
| Application code | **NO** | `lib/server/auth.ts:184-187` deliberately does not insert a profile; no `INSERT`/`.insert(` against `profiles` exists in `app/`, `lib/`, `components/`. |
| Auth metadata | **NO** | The trigger reads only `raw_user_meta_data->>'full_name'`; it never reads a role claim. (`request.jwt.claim.role` occurs only in seed files and means the **Postgres** role `authenticated`.) |
| Server action | **NO** | `signUpAction` → `signUp()` → GoTrue only. |
| RLS policy | **NO** | No INSERT policy on `profiles`; only the `SECURITY DEFINER` trigger (and privileged roles) can insert a profile. |

### 3.3 Complete map of every location where a role can be assigned or changed

| # | Location | Kind | Scope | Can produce `ADMIN`? |
|---|---|---|---|---|
| 1 | `public.handle_new_user()` (`00026`, replaced by `00062`) | `SECURITY DEFINER` AFTER INSERT trigger on `auth.users` | INSERT only | No (literal `'STAFF'`) |
| 2 | `supabase/seed/seed.sql:48-56` | dev seed, gated by `app.environment = 'development'` (`00027` contract) | `INSERT … ON CONFLICT DO UPDATE` → `…0001` = ADMIN, `…0002` = STAFF | Yes (dev only) |
| 3 | `supabase/seed/demo_seed.sql:119-127` | dev seed (same GUC gate) | re-asserts the two seeded roles | Yes (dev only) |
| 4 | `supabase/tests/*.sql` fixtures (`profile_self_escalation_test.sql:108`, `financial_children_direct_write_guard_test.sql:154`, `payments_direct_write_guard_test.sql:126`, `refund_direct_write_guard_test.sql:129`, `mfa_enrolled_at_guard_test.sql:107`) | test fixtures running as superuser | create/force STAFF or ADMIN fixtures inside a rollback transaction | Yes (test only) |
| 5 | `scripts/e2e-mfa-auth-matrix.py:415-417` | dev E2E script | `PATCH {SUPA}/rest/v1/profiles?id=eq.{uid}` with the **service-role key**, `data={"role": "ADMIN"}` | Yes (dev script, out-of-product) |
| 6 | SQL editor / `service_role` / `BYPASSRLS` / table owner | manual operator channel | any row | Yes — explicitly exempted by `00043`/`00063` |

**FACT:** the repository contains **no** application-level, RPC-level, or RLS-level way to assign or
change `profiles.role`. Verified three ways: (a) live catalog query for functions whose argument
list mentions `role` **and** whose body contains `set role` / `update profiles` → **0 rows**;
(b) repo-wide grep for `update profiles set role` → only comments in `00043`, test fixtures and
audit reports; (c) `app/actions/account.ts:382-384` documents "email, **role**, id, and all
timestamps are non-editable" and `lib/repositories/profile.repository.ts:49-59` updates only
`full_name` and `phone`.
**FACT:** live count of public functions whose body references `require_admin` = **29**; the only
public function containing the literal `'STAFF'` is `handle_new_user`.

---

## 4. Admin-Promotion Trace (`STAFF → ADMIN`)

Repository-wide search (tracked working tree; `.kilo/worktrees/*` excluded as non-authoritative):
SQL functions/RPCs, migrations, server actions, API routes, admin pages, settings, account pages,
scripts, CLI tooling, dev utilities, Supabase-dashboard instructions, documentation, and the
literal patterns `UPDATE profiles SET role`, `role = 'ADMIN'`, `role: "ADMIN"`, `promote`.

| Candidate channel | Found? | Evidence |
|---|---|---|
| SQL function / RPC accepting or setting a role | **NO** | Live catalog: **0** public/auth functions have `role` in their argument list, and **0** contain `set role` / `update profiles`. `UPDATE public.profiles SET role …` hits exist **only** in `supabase/tests/*.sql` fixtures and audit reports. |
| Migration that promotes users | **NO** | `00043` *prevents* it; `00062` documents "ADMIN remains a promoted role" but adds no promotion; `00063` extends the same guard. No `UPDATE … SET role = 'ADMIN'` exists in any migration. |
| Server action / API route | **NO** | `app/actions/account.ts:386-407` accepts only `fullName`/`phone`; no action or route reads a `role` input (`git grep 'formData.get("role")'` → 0 hits). |
| Admin page / settings / account page | **NO** | `/settings` *displays* `profile.role` (`settings/page.tsx:212-213`) and lists active admins; `/account` *displays* a role badge. Neither writes a role. |
| Role-management UI | **NO** | No user-administration screen exists in `components/layout/nav.ts` (no "Users"/"Team"/"Members" entry). |
| Scripts / CLI tooling | **DEV ONLY** | `scripts/e2e-mfa-auth-matrix.py:415-417` — `PATCH /rest/v1/profiles?id=eq.{uid}` with the service-role key, `{"role": "ADMIN"}` ("[setup] temp user explicitly promoted to ADMIN"). It requires `SUPABASE_SERVICE_ROLE_KEY` and targets a *temporary* account; it is a local test harness, not a product feature. |
| Documentation / dashboard instructions | **NONE for promotion** | `git grep -i 'promote\|first admin\|create an admin\|becomes an admin\|bootstrap'` over `docs/`, `README.md`, `supabase/seed`, `scripts`, `supabase/config.toml` → only `00062`, `profile_self_escalation_test.sql`, and the e2e script above. No runbook says who promotes whom, or how, in production. |
| Service-role / SQL editor | **YES — the only working channel** | `00043:63-77` and `00063:59-74` explicitly return early for `rolsuper`, `rolbypassrls`, and the `public.profiles` table owner ("These can already do anything to the table; gating them here would only break legitimate administration"). |

**Classification of promotion:** **Implemented only through privileged SQL / manual operator
administration.** It is *not* implemented in the application; it is *not* exposed through Supabase
tooling as a documented product workflow (the Supabase **dashboard** does host a SQL editor, which
is the practical privileged channel, but no repository document prescribes it); and it is *not*
"not implemented" — the mechanism exists and is exercised by the dev E2E script and the test suites.

**Precision worth recording (new in 4N):** even an authenticated `ADMIN` **cannot** promote another
user through the RLS-governed API, because the only UPDATE policy on `profiles` is
`profiles_update_self` (`id = auth.uid()`) — own row only. The guard trigger's ADMIN-actor
exemption therefore only ever permits an ADMIN to change **their own** `role`/`is_active`
(e.g. self-demotion, asserted by `profile_self_escalation_test.sql` scenario 2). Cross-user
promotion requires the privileged channel. No promotion was performed in this batch.

---

## 5. Admin-Creation Trace (how the existing ADMINs are expected to exist)

Live inventory (read-only; `public.profiles` ⨝ `auth.users`):

```
admin@rems-dev.test                   | ADMIN | mfa=t | email  | 2026-09-06 | 15 BMRs, 12 customers, 6 projects, 30 properties
ahanaf376@gmail.com                   | ADMIN | mfa=t | google | 2026-09-09 | 20 BMRs, 30 customers, 5 projects, 40 properties
mfa-matrix-admin-1788991506@rems.test | ADMIN | mfa=t | email  | 2026-09-09 | 0 rows
mfa-matrix-admin-1789059311@rems.test | ADMIN | mfa=t | email  | 2026-09-10 | 0 rows
staff@rems-dev.test                   | STAFF | mfa=f | email  | 2026-09-06 | 0 rows
```

Role mix: `ADMIN` = 4, `STAFF` = 1. STAFF-owned BMRs = **0**; only `ADMIN` profiles own BMRs.

| Provenance | Account(s) | Mechanism | Classification |
|---|---|---|---|
| Development provisioning | `admin@rems-dev.test` (`…0001`), `staff@rems-dev.test` (`…0002`) | `supabase/seed/seed.sql:30-56` (and `demo_seed.sql:119-127`), gated by `app.environment = 'development'` (`00027`) | **Development-only.** The seed header says "CLEARLY FAKE records only. Never used in production." |
| Historical signup behaviour | `ahanaf376@gmail.com` (provider `google`, created 2026-09-09) | Migration `00026`'s default `'ADMIN'` — **before** `00062`, a normal Google/email signup produced an `ADMIN` profile | **Historical.** Proves `ADMIN` once *was* the normal initial signup role; `00062` deliberately changed that. |
| Dev test-harness leftovers | `mfa-matrix-admin-1788991506@rems.test`, `mfa-matrix-admin-1789059311@rems.test` | `scripts/e2e-mfa-auth-matrix.py`: GoTrue admin-API user creation + service-role `PATCH {"role":"ADMIN"}`. The script states the accounts are "hard-deleted afterwards", but two remain in this local dev database | **Development-only.** Not a production mechanism. |
| Product provisioning | *none exists* | — | **UNKNOWN/absent.** No documented way for a real production user to become ADMIN. |

**Development provisioning vs intended production provisioning — separated:**
**FACT:** development ADMINs are seeded (`seed.sql`); development promotion is performed by a
service-role script.
**FACT:** the repository contains **no** production provisioning story. `docs/BUSINESS_RULES.md`
(the only client-confirmed requirements file) says nothing about users, roles, invites or admins
beyond "Admin controls the system"; `README.md` contains no role-setup step; no bootstrap /
first-admin runbook exists anywhere.
**OBSERVATION (recorded, not fixed):** because `00062` removed signup-time `ADMIN` and no in-product
provisioning exists, a production deployment whose only provisioning channel were the application
would end up with **zero** `ADMIN` accounts.

**Therefore `ADMIN` is: not the normal initial signup role (post-`00062`); not a promotion
implemented in the application; not seeded in production — it is manually/operator provisioned, and
seeded only for development.**

---

## 6. MFA Relationship Trace

| Question | Answer | Evidence |
|---|---|---|
| Must **STAFF** enroll MFA? | **No — optional** | `lib/server/auth.ts:92-99` `assertMfaSatisfied`: "STAFF enrollment is optional; only enrolled accounts are gated here" (`if (!session.profile.mfa_enrolled_at) return;`). `app/auth/mfa-enroll/page.tsx:13` "STAFF may enroll voluntarily"; `mandatory={isAdmin \|\| !!profile.mfa_enrolled_at}` (line 92). The account UI offers a voluntary path: `components/account/mfa-security-card.tsx:104-110` renders a "Set up now" link to `/auth/mfa-enroll` when not enrolled. |
| Must **ADMIN** enroll MFA? | **Yes — mandatory** | `lib/server/auth.ts:73-83` `requireAdmin()`: after the role check, `if (!session.profile.mfa_enrolled_at) throw new MfaRequiredError("Two-factor authentication is mandatory for ADMIN accounts. …")`. `proxy.ts:217` `isAdminWithoutEnrollment = profile.role === "ADMIN" && profile.mfa_enrolled_at === null` → redirected to `/auth/mfa-enroll` (lines 225-229). `lib/server/auth.ts:144-148`: a password sign-in for an ADMIN without the marker yields `mfa = "enroll"` → `LoginForm.tsx:54-55` routes to `/auth/mfa-enroll`. `app/auth/mfa-enroll/page.tsx:77-85` shows the ADMIN notice. |
| Does MFA enrollment change the role? | **No** | `lib/server/mfa.ts` writes **only** `profiles.mfa_enrolled_at` (set ≈line 168, cleared ≈line 316) and the service-role-only `mfa_recovery_codes` table; `git grep 'role' lib/server/mfa.ts app/actions/mfa.ts` returns only the words "service-role" (the key), never `profiles.role`. Migration `00061:25-29` adds the column and documents it as server-maintained; `00063` enforces that. |
| Must MFA be enrolled before promotion? | **Not applicable** | No promotion mechanism exists (§4). Nothing anywhere reads `mfa_enrolled_at` as a promotion precondition. |
| Is MFA state used in authorization? | **Yes** | Two independent uses: (a) *gating* — `assertMfaSatisfied` makes an enrolled session require `aal2` or a valid recovery grant (`hasSatisfiedMfa`), mirrored in `proxy.ts:220-234`; (b) *ADMIN readiness* — `requireAdmin()` + `proxy.ts` require the **marker** for ADMIN accounts. `00063` prevents any non-privileged session (including an authenticated ADMIN) from writing the marker, so it cannot be forged to skip the gate. |
| Are role changes guarded by MFA? | **No** | The only channel that can change a role is the privileged one, which `00043`/`00063` exempt from the guard and which is entirely outside the MFA-gated request path. There is no MFA-gated role-change path to protect because no role-change path exists in the product. |
| Can ADMIN MFA be verified in a browser here? | **`ADMIN BROWSER VERIFICATION NOT VERIFIABLE`** | All four ADMIN profiles have `mfa_enrolled_at` set (live query, §5) and the TOTP secret is not in the repository (`scripts/_mfa_secret.txt` → **absent**; repo-wide search for `*mfa*secret*` / `*totp*` files → none). Consistent with Batches 3D, 4C, 4I, 4J, 4K, 4L. No MFA bypass, no secret generation and no security weakening was performed to obtain verification. |

**FACT:** role is never derived from MFA state, and MFA state is never derived from role, in either
direction; the two are independent inputs to separate guard branches (`role` → ADMIN-only
routes/actions; `mfa_enrolled_at` → enrollment/challenge routing and the ADMIN readiness check).

---

## 7. Role → Authorization Map (verified behaviour only)

| Capability | STAFF | ADMIN | Evidence |
|---|---|---|---|
| Own ERP data | **Allowed by the schema; owns 0 rows live** | **Allowed; owns all live rows** | `00021` `owner_id` default `auth.uid()`; `00022` RLS `owner_id = auth.uid()`; live counts: STAFF 0 BMRs, ADMIN 45+ BMRs. |
| Read own data | **Yes** | **Yes** | `requireStaff()` on every app page (`app/(app)/layout.tsx:7` and all list/detail pages); RLS `*_select_own`. |
| Create business records | **No via the application** (the DB layer does permit own-row INSERTs on four root tables — §10) | **Yes** | Every creation route is in `proxy.ts` `ADMIN_ONLY_PATHS` (`/customers/new`, `/bmrs/new`, `/properties/new`, `/financial/…/new`) and every creating service method calls `requireAdmin()` (`lib/services/*.service.ts`). |
| Modify business records | **No** | **Yes** | `requireAdmin()` in the customer/project/property/bmr/devCharge/installment/payment/refund/registrationCharge/settlement/landRegistration/removal/trash services and in `app/actions/financial-edit.ts`, `refund.ts`, `landRegistration.ts`; ADMIN-only dynamic proxy routes `payments/{id}/edit`, `bmrs/{id}/cancel`, `bmrs/{id}/link-plot`. |
| Financial mutations | **No** | **Yes** | Live: **29** public functions call `require_admin`; `00024` adds `owns_*` checks after it. `security_rls_test.sql:203-212` asserts "staff cannot execute financial functions (needs ADMIN)". Live grants: `payments`, `refunds`, `installments`, `bmr_accounts` carry **no** INSERT/UPDATE/DELETE for `authenticated` at all. |
| Audit logs | **Own activity only** (full trail: no) | **Yes** | `/audit-logs` calls `requireAdmin()` (`app/(app)/audit-logs/page.tsx:18`) and its nav item is `adminOnly`; but `/account` uses only `requireStaff()` and calls `listAuditLogs(...)` (`app/(app)/account/page.tsx:11-13`, `lib/repositories/audit.repository.ts:39-79`), which is RLS-scoped to `owner_id = auth.uid()` → a STAFF user sees their own activity rows. `security_rls_test.sql:163-167` asserts staff sees no *other user's* audit data. |
| Trash | **No** | **Yes** | `app/(app)/trash/page.tsx:51` `requireAdmin()`; `/trash` in `ADMIN_ONLY_PATHS`; nav `adminOnly`; all five removal RPCs (`00019`) call `require_admin`. |
| Land registration | **No** | **Yes** | `proxy.ts:12` `ADMIN_ONLY_PATHS`; page guards `land-registration/page.tsx:25`, `new/page.tsx:8`, `[id]/page.tsx:30`; `app/actions/landRegistration.ts`; both document route handlers (`requireAdmin`). |
| Settings | **Yes** | **Yes** | `app/(app)/settings/page.tsx:187` `requireStaff()`; ADMIN-only rows are conditionally rendered (`isAdmin`, line 189) — Audit Logs, Trash & Recovery, Data export. |
| Account | **Yes** | **Yes** | `app/(app)/account/page.tsx:11` `requireStaff()`; self-service name/phone (`app/actions/account.ts:386-407`), password, recovery email, sessions, MFA. |
| MFA | **Optional** | **Mandatory** | §6. |

**No ordering, scoring or ranking is implied by this table** — each cell records verified behaviour.

---

## 8. Ownership Relationship Trace

Source of truth: `00020` (adds `owner_id` to every business table), `00021` (immutability +
`default auth.uid()`), `00022` (per-user RLS), `00023` (`owns_*` helpers), `00024` (RPC ownership
checks), `00025` (per-user storage prefixes).

| Question | Answer | Evidence |
|---|---|---|
| Is `STAFF + owner_id = auth.uid()` a valid supported state? | **Yes — valid and test-enforced at the DB layer.** No policy, trigger or function anywhere requires `role = 'ADMIN'` to own a row. | Live policies are role-blind: `customers_insert_own … with check (owner_id = auth.uid())`, etc. `00021` sets `default auth.uid()` on `projects, properties, customers, bmr_accounts, land_registrations, audit_logs, deleted_records`. Executable spec: `security_rls_test.sql:171-179` "Per-user model: staff creates their OWN operational row (owner_id defaults to auth.uid()) and reads it back immediately" → assertion named *"staff can create and read OWN operational data"*. **Live data:** the seeded STAFF profile owns **0** rows in every business table (verified: `staff_owned_bmrs = 0`; the only owners with BMRs are both ADMIN profiles). |
| Is `ADMIN + owner_id = auth.uid()` a valid supported state? | **Yes.** | Same policies; live data confirms it for two ADMIN profiles (15 + 20 BMRs, 12 + 30 customers, 6 + 5 projects, 30 + 40 properties). |
| Can any role own (or obtain) **another** user's data? | **No.** | Ownership is not a caller-chosen parameter: `00021` `bmr_accounts_guard` raises `'bmr_accounts: owner_id is immutable; a BMR cannot be transferred between users'`; `00024` re-creates every financial RPC with an explicit `public.owns_*` check; storage paths are prefixed by `auth.uid()` (`00025`). All RLS policies are `owner_id = auth.uid()` or an owner-subquery on the parent row. `security_rls_test.sql` asserts staff cannot update another user's customer and sees zero of the admin's rows. |
| Does role affect RLS ownership? | **No** (with one narrow exception). | Live policies for `customers, projects, properties, bmr_accounts, land_registrations, audit_logs, deleted_records` contain **zero** role predicates. The only role-aware policy anywhere is `deleted_records_select_admin … USING (is_admin())` — an *additional* ADMIN-only read path over rows that remain owner-gated, not an ownership grant. `00022` header: "ADMIN role checks are removed: every user is the admin of their own ERP." |
| Does role affect the *application* data path? | **Yes — decisively, for writes.** | Every mutation is `requireAdmin()`; every read is `requireStaff()`. Role does not change **which rows** a user may see (ownership does); it changes **whether the product offers them any mutation at all**. |

**FACT:** the ownership predicate and the role predicate are orthogonal. Every role can only ever
touch rows it owns; only `ADMIN` is offered a product path that writes them.

---

## 9. Is STAFF Actually "Read-Only"?

Classification of every current/historical statement about STAFF found in the repository.

| Artifact | Wording | Classification | Reasoning |
|---|---|---|---|
| `supabase/migrations/00062` | "new users default to 'STAFF' (MFA optional, **promoted explicitly**)"; "ADMIN remains a promoted role" | **Current implementation — accurate** | Matches the live trigger exactly (verified body: literal `'STAFF'`, `on conflict do nothing`). |
| `supabase/tests/security_rls_test.sql:7-17` | STAFF "sees/creates ONLY OWN rows, never another user's data, never audit data, cannot execute financial functions"; "there is no shared company dataset"; "the seeded STAFF (…0002) owns nothing until it **creates** rows itself" | **Current implementation — accurate** (executable spec) | Exactly what the live policies/grants produce. Conspicuously, the test does **not** say "read-only" — it says staff **creates** its own rows. |
| `supabase/tests/profile_self_escalation_test.sql:132-135` | "STAFF → ADMIN self-promotion must be rejected by the guard trigger" | **Current implementation — accurate** | Live `trg_profiles_role_is_active_guard` matches. |
| `lib/server/auth.ts:92-94` | "STAFF enrollment is optional" | **Current implementation — accurate** | §6. |
| `app/auth/mfa-enroll/page.tsx:13` | "ADMIN accounts are routed here by proxy.ts until enrollment completes; STAFF may enroll voluntarily" | **Current implementation — accurate** | §6. |
| `components/bmr/actions.tsx:85`, `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32` | "Staff: read-only" | **Stale framing, still visible in the current UI** | Literally true of the in-app affordances (every mutation requires ADMIN — verified 4J/4K and again here), but it is the vocabulary of the pre-00022 *shared-dataset* model in which "read-only" distinguished STAFF from ADMIN over one dataset. Post-00022 a STAFF user is not a reader of anyone's data; they are an owner who is not given write affordances, and the badge renders on their own (empty) screens. |
| `components/layout/AppShell.tsx:166,183`; `components/account/account-settings-workspace.tsx:70-71` | role badge "ADMIN → Administrator / else → Staff" | **Current implementation — accurate as a label / ambiguous as a meaning** | Faithful to `profiles.role`; carries no permission claim. |
| `app/(app)/settings/page.tsx:212-213` (tree) / `settings/page.tsx:22` (HEAD) | "Role: {profile.role}" (raw enum) / "Administrator"/"Staff" (HEAD) | **Current implementation — accurate** | Displays the stored value; no explanation of what it permits. |
| `app/login/page.tsx:15` (tree), `:22` (HEAD) | "This account has no staff profile." | **Historical vocabulary, still visible** | "staff profile" here means "any `profiles` row"; employee-era wording, functionally harmless. |
| `components/layout/AppShell.tsx` `sr-only` "Staff mode: read/operational access only" | — | **Historical artifact — NOT present in HEAD or the working tree** | `git grep 'Staff mode' HEAD -- .` → no hits; `git grep 'read/operational' HEAD -- .` → no hits. The string exists **only** in three stale worktree copies (`.kilo/worktrees/{dapper-math,royal-swoop,sumptuous-calliandra}/components/layout/AppShell.tsx`). **Correction to Batch 4M**, which reported it as present in HEAD. |

| Artifact | Wording | Classification | Reasoning |
|---|---|---|---|
| `docs/BACKEND_ARCHITECTURE.md:76-92` (§3 "Staff authentication / read-only access") | "STAFF members can sign in and read operational data"; "RLS `…_select` policies (`is_staff()`)"; "No writes: RLS write policies require `is_admin()`" | **Stale documentation** | Describes the policy set `00022` *dropped*. The live DB has no `is_staff()`-based policy at all (the only surviving role-aware SELECT policy is `deleted_records_select_admin`). The document header itself says "STAGE 4A — DESIGN ONLY". |
| `docs/BACKEND_ARCHITECTURE.md:51,391,523,545` and `:99,117,143,181,279,282,322,333,456` | "ADMIN and STAFF both land on the dashboard"; "RLS (staff-read/admin-write, no `USING(true)`)"; "reads (RLS staff)" | **Stale documentation** | Same pre-pivot model; contradicted by `00022`. |
| `docs/PROJECT_OVERVIEW.md:10,37` | "designed for **company staff only**"; "Only authorized admin staff operate the system" | **Historical (pre-pivot planning), still visible** | Silent on per-user ownership; "admin staff" conflates the two roles. |
| `docs/DATABASE_ARCHITECTURE.md:88,136,146,159,1009,1214` | `profiles` = "Staff who operate the system"; "Staff are deactivated (`is_active = false`), never deleted"; "≤10 staff"; "authenticated staff with an active `profiles` row can read" | **Historical (pre-pivot planning), still visible** | Pre-personal-ERP scale/role assumptions. |
| `docs/DATABASE_PLAN.md:27` | "Staff who operate the system (Supabase Auth-backed)" | **Historical** | As above. |
| `docs/DATABASE_IMPLEMENTATION_REPORT.md:94,98,100,108,150,162,179` | "profiles: self-read or staff-read; writes admin-only"; "staff SELECT, admin INSERT/UPDATE/DELETE"; "STAFF reads ops not audit_logs" | **Historical implementation record** (documents `00013`, superseded by `00022`) | Accurate about the migration it describes, not about the running system. |
| `docs/BUSINESS_RULES.md` (client-confirmed REQ 1–20) | **No STAFF mention at all**; security: "Admin controls the system." | **Ambiguous for the STAFF question** | The authoritative requirements document neither grants nor denies STAFF write ability. |
| `supabase/seed/seed.sql:43-56` | creates `staff@rems-dev.test` with role `STAFF` | **Development fixture** | Not a product flow; its comment already reflects `00062` ("new signups default to role=STAFF (00062)"). |
| `supabase/seed/demo_seed.sql:44` | `v_admin2 … -- staff: approver-side references only` | **Ambiguous / unimplemented** | The variable is declared but never used anywhere in the file — dead intent, not behaviour. |
| `.kilo/worktrees/*` (4 copies) | employee-era AppShell/role prose, including the `sr-only` "Staff mode" line | **Historical artifact — explicitly excluded as non-authoritative** | Worktree duplicates, not the current product (§14). |

**FACT:** the sentence "Staff: read-only" survives in exactly three current UI files; every other
read-only / read-operational statement is stale `docs/` prose, a historical implementation record,
or a `.kilo/worktrees/*` copy.
**FACT:** no current artifact asserts that STAFF is a *permanent product role*, an *employee*, or a
*viewer of shared data*; the newest artifact (`00062`) calls `STAFF` the default that is
"promoted explicitly".
**AMBIGUOUS:** because "read-only" is literally true of the in-app affordances, the UI phrase is not
false — it is simply not the whole story (§10).

---

## 10. Can STAFF Create Its Own ERP Data?

Two distinct layers, reported separately. The **canonical application path** = app route →
server action → `lib/services/*` → RPC/table (the only path the product offers).

### 10.1 Canonical application path — all blocked

| Business operation | Canonical path | STAFF result | Evidence |
|---|---|---|---|
| Create customer | `/customers/new` → `customer.service.create` | **Blocked** | `proxy.ts:17` ADMIN-only path + `requireAdmin()` in `lib/services/customer.service.ts:31`. |
| Create project | project sheet → `project.service` | **Blocked** | `requireAdmin()` (`project.service.ts:29,38,50,55`). |
| Create property | `/properties/new` → `property.service.create` | **Blocked** | `proxy.ts:19` + `requireAdmin()` (`property.service.ts:29`). |
| Create BMR | `/bmrs/new` → `bmr.service.create` → `create_bmr` RPC | **Blocked** | `proxy.ts:18` + `requireAdmin()` (`bmr.service.ts:19`) + live RPC `create_bmr` calls `require_admin`. |
| Record payment | `/financial/payments/new` → `payment.service` → `record_payment` | **Blocked** | `proxy.ts:20` + `requireAdmin()` (`payment.service.ts` ×4) + `record_payment` in the 29-`require_admin` list; `payments` has **no** INSERT grant for `authenticated`. |
| Create/regenerate installments | `installment.service` → `generate_installments` / `edit_installment_schedule` | **Blocked** | `requireAdmin()` (`installment.service.ts`) + RPC + `installments` has no write grant for `authenticated`. |
| Create development / registration charges | `devCharge.service`, `registrationCharge.service` → `create_development_charge`, `create_registration_charge` | **Blocked** | `requireAdmin()` (`devCharge.service.ts` ×2, `registrationCharge.service.ts` ×3) + RPCs + neither table grants writes to `authenticated`. |
| Create land registration | `/land-registration/new` → `landRegistration.service` → `create_land_registration` | **Blocked** | 4 layers (§7 row "Land registration"). |
| Upload documents | `/api/documents/upload`, `/api/land-registrations/documents/upload` → `document.service` | **Blocked** | Both route handlers open with `await requireAdmin()`; `document.service.ts` calls `requireAdmin()` ×2. |
| Download documents (own) | same route family, GET | **Allowed** | `requireStaff()` (`app/api/documents/download/route.ts:19`) + owner-scoped storage paths (`00025`). |
| Link plot, cancel BMR, refunds, settlements, transfer ownership, edit financials | various services | **Blocked** | All in the 29 `require_admin` functions / `requireAdmin()` services. |
| Trash restore / purge, data export | `trash.service`, `export.service` | **Blocked** | `requireAdmin()` in both; `/trash` is an ADMIN-only route. |

**Result: zero canonical product operations are available to a STAFF user.** There is no STAFF
creation wizard, no "my data" seeding flow, and no role-aware affordance that would produce a
business row. Live confirmation: the STAFF profile owns 0 rows.

### 10.2 Database / API layer — own-row writes on four root tables are permitted

Using only the normal `authenticated` role (no service role, no superuser, no trigger bypass, no
faked JWT — this is a *reading* of the live catalog, not an executed write):

| Table | `authenticated` privileges (live) | Own-row RLS policy | Consequence |
|---|---|---|---|
| `customers` | SELECT, INSERT, UPDATE, DELETE | `customers_insert_own … with check (owner_id = auth.uid())` (default `auth.uid()` from `00021`) | A hand-crafted PostgREST insert is permitted by the database. |
| `projects` | SELECT, INSERT, UPDATE, DELETE | `projects_insert_own` | Same. |
| `properties` | SELECT, **INSERT** (no UPDATE/DELETE) | `properties_insert_own` | Same (insert only). |
| `land_registrations` | SELECT, INSERT, UPDATE, DELETE | `land_registrations_insert_own` | Same. |
| `payments`, `refunds`, `installments`, `bmr_accounts`, `development_charges`, `registration_charges`, `refund_allocations` | **SELECT/REFERENCES/TRIGGER/TRUNCATE only** | owner-based policies exist, but base DML grants were revoked | Direct writes are impossible for `authenticated` — RPC-only. |
| Derived tables (`payment_allocations`, `ownership_history`, `nominees`, `*_documents`, `land_registration_plots`, `notifications`) | SELECT, INSERT, UPDATE, DELETE | parent-owner subquery policies | Writable only in relation to a parent row the user owns. |

**FACT:** the repository's own executable spec **asserts this DB behaviour as intended**:
`supabase/tests/security_rls_test.sql:171-179` inserts a customer as the STAFF identity and asserts
*"staff can create and read OWN operational data"*.
**FACT:** no UI, route, action, or service uses that capability. The product never offers it.
**CONCLUSION (no judgement):** STAFF **cannot** create its own ERP data through any supported
product path, **and** the database layer does permit it for four root tables if the API is called
directly. Both statements are true; only the first is "product behaviour".

---

## 11. What a Brand-New User Can Actually Do

```
Sign up (email+password or Google)
        ↓
auth.users row inserted
        ↓
profiles row created by trigger:  role = 'STAFF',  is_active = true,  mfa_enrolled_at = NULL
        ↓
(Email signup only) confirm email → /auth/confirm → session dropped → sign in
        ↓
Sign in → mfa outcome "ok" (no MFA step; enrollment is optional)
        ↓
/dashboard  (proxy allows; every app page passes requireStaff())
        ↓
CAN:
  • view own (empty) Dashboard / Customers / BMRs / Properties / Projects /
    Payments / Installments / Dev Charges / Registration Charges / Refunds /
    Settlements / Documents / Ownership — all empty, because owner_id = own uid
  • Settings (own role shown as STAFF; sees the active-admins list)
  • Account: edit own name/phone; change password; recovery email; sign out other
    sessions; enroll / enable / disable MFA voluntarily; see own activity
  • Search own data; download own documents (none exist)
        ↓
CANNOT:
  • create any business record (customer, project, property, BMR, payment,
    installment, charge, registration, document upload) → proxy redirect / no affordance
  • modify any business record; move money; link/cancel/refund/settle/transfer
  • reach /audit-logs, /trash, /land-registration, data export (ADMIN-only)
  • see any other user's data (RLS: 0 rows)
        ↓
CANNOT become ADMIN.
  There is no UI, action, RPC, policy, or documented procedure for promotion.
  Only a privileged operator (SQL editor / service_role / seed) can set role = 'ADMIN'.
```

Every arrow above is grounded in a source location cited in §2–§8; **no step has been invented**,
and no step exists that the repository does not implement.

---

## 12. Signup UI Language

`app/signup/page.tsx` (verbatim, short excerpts): heading **"Create your account"**; subtitle
**"Your own private workspace. Empty until you add data."**; the Google path is labelled
**"Continue with Google"**; the footer says **"Already have an account? Sign in"**.
`app/signup/SignupForm.tsx` labels: **"Full name"**, **"Email"**, **"Password"** ("At least 8
characters."), **"Confirm password"**, submit **"Create account"** / **"Creating account…"**, and the
post-submit state **"Check your email"** / "We sent a confirmation link to … Open it to activate
your account."

| Concept | Communicated to the user? |
|---|---|
| **private workspace** | **YES** — "Your own private workspace." |
| **empty workspace** | **YES** — "Empty until you add data." |
| account | YES — "Create your account", "activate your account" |
| staff / STAFF | **NO** — the word never appears on `/signup` |
| admin / ADMIN | **NO** |
| role | **NO** |
| employee | **NO** |
| business owner | **NO** (the concept of owning the data is implied by "your own private workspace" + "add data") |
| pricing / plan / invite / team / organization | **NO** |

**Determination:** the signup UI describes a **personal ERP user** (a private, initially empty
workspace that the user fills), and says **nothing** about staff, roles, employees or
administration. This matches the pre-existing 4M finding and the live default of `STAFF` — the UI
and the database agree that a new account is an independent, empty personal workspace; the UI simply
never mentions that such a user is technically labelled `STAFF`.

---

## 13. Account / Settings UI Language

| Surface | What it says | What it does **not** say |
|---|---|---|
| `/settings`, "Account" card (`settings/page.tsx:206-223`) | Name, **"Role" → raw enum value** (`{profile.role}`, i.e. literally `STAFF`), Email, Phone | No explanation of what the role permits, no promotion hint |
| `/settings`, "Active admins (N)" card (lines 232-246) | Lists every active ADMIN by name with the literal "ADMIN" tag — **visible to STAFF users too** (`listActiveAdmins()` under `requireStaff()`) | No "contact them to be promoted" call to action; no promotion mechanism |
| `/settings`, "Data & Records" (lines 320-356) | For ADMIN: Audit Logs, Trash & Recovery, Data export. For STAFF: only **"My Activity"** ("Recent actions recorded under your account.") | Nothing about denied capabilities or a path to obtain them |
| `/settings`, "Security" (lines 260-291) and "System" (358-370) | Password, recovery email, other sessions, "Two-factor authentication — Set up an authenticator app (TOTP) and manage recovery codes."; Version/Environment | No statement that MFA is optional for STAFF / mandatory for ADMIN |
| `/account` (`account-settings-workspace.tsx:70-71`, `:827`) | Role badge: `ADMIN → "Administrator"`, otherwise **`"Staff"`**; header "Your personal workspace and application preferences." | No permissions matrix, no promotion, no explanation of "Staff" |
| `/account` activity list (`:1252`) | "Your recent activity in this workspace." | — |
| `/account` MFA card (`mfa-security-card.tsx:75-110`) | "Two-factor authentication … Require a one-time code from an authenticator app (TOTP) when signing in." + **"Set up now"** link for non-enrolled users | Silent about ADMIN mandatory enrollment (that copy lives only on `/auth/mfa-enroll:77-85`) |

**FACT:** the account/settings surfaces treat the role as a **label** (`Staff` / `Administrator`)
and a raw enum in Settings, expose a **voluntary MFA** control, and expose **no** statement about
promotion, permissions, or becoming ADMIN. A STAFF user is told the name of their state but nothing
about how to leave it. The only role-adjacent content is the list of active admins, which is
informational.
**FACT:** no UI was modified in this batch.

---

## 14. Role Terminology in User-Facing Text (categorised)

### A. Current user-facing UI (the running product)

| Location | String | Nature |
|---|---|---|
| `app/signup/page.tsx:23` | "Your own private workspace. Empty until you add data." | **Only** workspace-ownership statement in the app |
| `components/account/account-settings-workspace.tsx:604` | "Your personal workspace and application preferences." | personal-ERP wording |
| `components/bmr/actions.tsx:85`, `components/payment/actions.tsx:42`, `components/refund/actions.tsx:32` | "Staff: read-only" | role-labelling |
| `components/layout/AppShell.tsx:166,183`; `components/account/account-settings-workspace.tsx:71` | "Administrator" / "Staff" | role badge |
| `app/(app)/settings/page.tsx:213` | raw enum `{profile.role}` (i.e. `STAFF`) | role label |
| `app/(app)/settings/page.tsx:241` | "ADMIN" (active-admins list tag) | role label |
| `app/(app)/settings/page.tsx:323` | "Your activity history and the records available to your role." | role reference (ADMIN-only card) |
| `app/login/page.tsx:22` | "This account has no staff profile." | historical vocabulary |
| `app/auth/mfa-enroll/page.tsx:82-83` | "ADMIN accounts must enable two-factor authentication before they can continue using the application." | role-labelling |
| `app/auth/mfa-challenge/*`, `app/auth/mfa-enroll/MfaEnrollForm.tsx` | no role wording (only `role="alert"` ARIA attributes) | — |
| `components/layout/nav.ts` | "Land Registration", "Audit Logs", "Trash" carry `adminOnly: true` | structural, not prose |

### B. Documentation (`docs/`, root `*.md`)

`docs/BACKEND_ARCHITECTURE.md` §2/§3/§4/service-layer/§"Security" — stale pre-`00022` staff-read model.
`docs/PROJECT_OVERVIEW.md` ("company staff only"), `docs/DATABASE_ARCHITECTURE.md`,
`docs/DATABASE_PLAN.md`, `docs/DATABASE_IMPLEMENTATION_REPORT.md`, `docs/DATABASE_REVIEW.md` — historical
pre-pivot planning/implementation records. `docs/BUSINESS_RULES.md` — **no** role/STAFF content beyond
"Admin controls the system." `docs/SECURITY_PRINCIPLES.md`, `docs/ARCHITECTURE.md`, `docs/FINANCIAL_RULES.md`,
`docs/DATABASE_ERD.md` — role-free (they use "service-role" only for the key; ERD shows `enum role "ADMIN | STAFF"`).
`ARCHITECTURE_AUDIT_REPORT.md` (untracked, not product documentation) — "admin" used generically for the
operator; no role model statement.

### C. Test fixtures (`supabase/tests/*.sql`)

14 suites mention `STAFF` (5–56 lines each): `bmr_cancel_test`, `financial_children_direct_write_guard_test`,
`mfa_enrolled_at_guard_test`, `notification_preferences_test`, `notification_test`, `payment_bounce_test`,
`payment_cancel_test`, `payment_edit_test`, `payment_test`, `payments_direct_write_guard_test`,
`profile_self_escalation_test`, `refund_direct_write_guard_test`, `security_rls_test`, `settlement_test`.
These are executable fixtures, not product statements; their semantics are verified in §8 and §16.

### D. SQL comments / migrations

`00013` (original `is_staff()`/`is_admin()` RLS — historical), `00022` ("every user is the admin of their
own ERP"), `00026` (profile auto-create), `00027` ("Personal ERP" schema comment), `00043` (self-escalation
guard), `00061` (MFA marker), `00062` (signup default STAFF), `00063` (marker guard). These are the only
written statements of the current model.

### E. Historical artifacts / worktrees

* `.kilo/worktrees/{dapper-math,helix-freeze,royal-swoop,sumptuous-calliandra}` — four duplicate
  checkouts holding employee-era prose, including `sr-only>Staff mode: read/operational access only` in
  three of them. **Excluded as non-authoritative** — not production behaviour, and not present in HEAD or
  the working tree (§9).
* `tests/batch*` audit reports — documentation of past audits, not product text.

**FACT:** the only *current* user-facing role terminology is the two-word badge pair
("Administrator"/"Staff"), the raw enum in Settings, "Staff: read-only" on three action components, and
the ADMIN-MFA notice. **FACT:** the only current statements of *workspace* semantics are the signup line
and the account header.

---

## 15. The Implemented Role State Machine

```
                    ┌─────────────────────────────────────────────────────────┐
                    │  privileged channel ONLY                                │
                    │  (superuser / service_role / BYPASSRLS / table owner)   │
                    └─────────────────────────────────────────────────────────┘
                                        │  manual SQL / seed / dev script
                                        ▼
   NEW ACCOUNT ──trigger(00062)──>    STAFF    <──────  self-demotion  ──────  ADMIN
   (auth.users insert)                  │                                      ▲
                                        │                                      │
                                        ────────  NO SUPPORTED TRANSITION  ───┘
                                                   (nothing in the product)
```

| Transition | Implemented? | Who can initiate | Application-supported? | Evidence |
|---|---|---|---|---|
| (none) → `STAFF` | **Yes** | the signup itself (DB trigger) | **Yes** (automatic, unavoidable) | `00062` + live trigger. |
| `STAFF` → `ADMIN` | **No** | only a privileged operator, out-of-band | **No** | §3.3, §4 — no path anywhere. |
| `ADMIN` → `STAFF` | **Partially** | an ADMIN can demote **itself** through the RLS-governed API (own row only); a privileged operator can demote anyone | **Self-demotion only, and only via raw API — no UI** | `profiles_update_self` + the `00043` ADMIN-actor exemption; asserted by `profile_self_escalation_test.sql` scenario 2 ("ADMIN → STAFF succeeds"). |
| `ADMIN` → (deactivated) | Privileged / own-row only | operator, or the ADMIN itself | No UI | `00043` guard on `is_active`; `profile_self_escalation_test.sql:150,182`. |
| `STAFF` → (deactivated) | Privileged only | operator | **No** | `profile_self_escalation_test.sql:139` ("STAFF: cannot deactivate self"). |
| `STAFF` → `STAFF` (no-op) | Yes | anyone | n/a | Guard fast path (`new.role is not distinct from old.role`). |
| `STAFF` → `ADMIN` **self-initiated** | **Invalid — rejected** | — | — | `00043` trigger raises `'profiles: only an active ADMIN may change role or is_active'`; test-asserted. |
| Any user changing **another** user's role | **Invalid — invisible/rejected** | — | — | RLS `profiles_update_self` scopes UPDATE to `id = auth.uid()` ⇒ 0 rows. |

**Missing transitions (absent, not merely undocumented):**
1. **Promotion** `STAFF → ADMIN` — no application path, no RPC, no RLS policy, no UI, no documented procedure.
2. **User administration** (an ADMIN creating/deactivating/role-managing another user) — no UI and no RLS
   path exists; the `/settings` "Active admins" card is read-only.
3. **Initial ADMIN provisioning in production** — no documented or implemented mechanism (§5).

**VALID:** `(new) → STAFF`; no-op writes; ADMIN self-demotion.
**INVALID:** STAFF self-promotion; STAFF self-deactivation; any cross-user role change through the API.
**REQUIRES A HUMAN OPERATOR:** `STAFF → ADMIN`, `ADMIN → STAFF` (for someone else), any `is_active` change.

---

## 16. Security of Role Transitions (self-promotion audit)

| Attack surface searched | Found? | Evidence |
|---|---|---|
| Client-side role update | **No** | No component sends a role field; `updateProfileAction` accepts `{ fullName, phone }` only, and `updateOwnProfile()` writes only those two columns. |
| Writable `role` field on a profile mutation endpoint | **No** | `profiles_update_self` allows the UPDATE statement, but the column-aware `BEFORE UPDATE OF role, is_active, mfa_enrolled_at` trigger rejects any `role`/`is_active` change unless the actor (`auth.uid()`) is an active ADMIN or the session is privileged infrastructure. |
| RPC accepting a target role | **No** | Live catalog: **0** functions have `role` in their signature; **0** contain `set role` / `update profiles`. |
| Server action accepting role input | **No** | `git grep 'formData.get("role")'` → 0 hits (repo-wide, excluding worktrees). |
| API route that writes `profiles` | **No** | The only `profiles` writes in `app/`/`lib/` are `updateOwnProfile` (name/phone) and the MFA flows (`mfa_enrolled_at`, service role). |
| Direct PostgREST `PATCH /profiles?id=eq.<self>` with `{"role":"ADMIN"}` | **Rejected** | `00043` guard: actor is not an active ADMIN ⇒ `raise exception`. Independently asserted by `profile_self_escalation_test.sql` test 2 (*"STAFF: cannot self-promote to ADMIN"*), which the suite runs against the real trigger under a downgraded `authenticated` role. |
| Direct PostgREST `PATCH` of **another** user's profile | **Rejected / 0 rows** | RLS `profiles_update_self` (`id = auth.uid()`) ⇒ invisible row; asserted by tests 4–5. |
| Forging `mfa_enrolled_at` to skip the ADMIN gate | **Rejected** | `00063` guard: marker writes are refused for every API session, including an authenticated ADMIN (no admin-actor exemption for the marker). Asserted by `mfa_enrolled_at_guard_test.sql`. |
| Forging role via `is_admin()` indirection | **Not possible** | `public.is_admin()` is `SECURITY DEFINER` but binds to `auth.uid()` (never to the row being modified, never to table ownership) — analysed and mechanically proved in Batch 4K; unchanged here. |

**Conclusion of the security audit:** `STAFF → ADMIN` **cannot** be triggered by an unprivileged user
through any channel found (application, server action, API route, PostgREST, RPC). No unauthorized role
escalation was found, nothing was exploited, and nothing was changed in this batch.

---

## 17. Personal-ERP Consistency (role semantics vs the explicit 4M model)

The model 4M established: *each user owns an independent ERP; a new account is empty; no sharing, no
assignment, no transfer.*

| Role | Can it conceptually own an ERP? | Can it conceptually **operate** its own ERP? | Verdict |
|---|---|---|---|
| **STAFF** | **Yes** — nothing in the schema ties ownership to role: `owner_id` defaults to `auth.uid()` (`00021`) and every RLS policy is role-blind (`00022`). The repo's own test asserts a STAFF identity creating and reading its own row. | **No** — no product path writes anything: all creation/edit routes and services require ADMIN; there is no STAFF wizard, no first-run setup, no "add your first customer" affordance. Its workspace stays permanently empty. | **Ownership: supported. Operation: not supported.** |
| **ADMIN** | **Yes** | **Yes** — the full product write surface (`requireAdmin()` on every mutation; RPCs bound to `auth.uid()`). | **Ownership: supported. Operation: supported.** |

**FACT:** the personal-ERP *data model* is complete and role-agnostic; the personal-ERP *product
experience* is wired only for `ADMIN`. A normal user (i.e. any signup) therefore owns an ERP they cannot
fill through the product.
**FACT:** the repository contains **no** statement that STAFF should be able to operate its own ERP, and
no statement that it should not. Whether that is desirable is explicitly **not** decided here.

---

## 18. Role vs Account State

| Reading | Supporting evidence | Weight |
|---|---|---|
| **A genuine long-term authorization role** | It is *evaluated as an authorization input on every request*: `proxy.ts` ADMIN-only routing (`profile.role !== "ADMIN"`), `requireAdmin()` (29 RPCs + every service mutation), nav filtering (`visibleNavSections(role)`), role badges, and the MFA branch (`assertMfaSatisfied` treats STAFF enrollment as optional; `requireAdmin()` requires the marker for ADMIN). RBAC suites exist for the STAFF actor (`security_rls_test.sql`, `profile_self_escalation_test.sql`). A user holds it indefinitely — no expiry, no session scope, no "pending" marker. | **Strong (implementation) / unstated (intent)** |
| **A default / new-account state** | Migration `00062` — the *only* post-pivot statement about STAFF — defines it purely as the default for new signups, with "promoted explicitly" and "ADMIN remains a promoted role" (STAFF framed as *before* promotion). It is assigned unconditionally by a trigger and never reconsidered. | **Strong (single wording) / freshly written** |
| **Both** | The readings do not conflict in code: STAFF is the state every account is *born* into **and** the state that determines authorization for as long as the account exists (because nothing can change it). | **Best-supported** |
| **Ambiguous** | Only with respect to *product intent*: no requirements document says STAFF should exist as a role, and no document says promotion should exist. | **Partially** |

**Determination (implementation): BOTH.** `STAFF` is simultaneously the signup-default account state and
the only non-privileged long-term authorization state in the running system, because no transition out of
it is implemented. Its intent as a *permanent product role* is **not** established by any document (§21).

---

## 19. Production vs Development Separation

### Production-supported (shipped product behaviour)

| Item | Evidence |
|---|---|
| Signup creates `role = 'STAFF'`, `is_active = true`, `mfa_enrolled_at = NULL` | Migration `00062` trigger (live body verified) |
| Email/password + Google signup, email confirmation required | `supabase/config.toml:44,57,62`; `lib/server/auth.ts:163-217`; `/auth/confirm`, `/auth/callback` |
| STAFF session reaches `/dashboard` with no MFA step | `lib/server/auth.ts:144-148`; `proxy.ts:217-235` |
| ADMIN-only routing, pages, actions, and 29 RPCs | `proxy.ts:11-30,252-259`; `lib/server/auth.ts:73-83`; live catalog |
| Per-user ownership + RLS (`owner_id = auth.uid()`) | `00020`–`00025`; live policies |
| Self-service MFA enrollment (optional for STAFF) | `components/account/mfa-security-card.tsx`; `app/actions/mfa.ts` → `/auth/mfa-enroll` |
| Mandatory MFA for ADMIN before app use | `requireAdmin()`; `proxy.ts:217,225-229` |
| Role self-escalation blocked | `00043` trigger (live) |
| `mfa_enrolled_at` writes blocked for API sessions | `00063` trigger (live) |

### Development-only

| Item | Evidence |
|---|---|
| `admin@rems-dev.test` (ADMIN) and `staff@rems-dev.test` (STAFF) accounts | `supabase/seed/seed.sql`, `demo_seed.sql`; gated by `app.environment = 'development'` (`00027`) — "CLEARLY FAKE records only. Never used in production." |
| All demo business data (owned by an ADMIN uid) | `demo_seed.sql`; live counts (§5) |
| Promotion of a *temporary* user to ADMIN via the service-role REST key | `scripts/e2e-mfa-auth-matrix.py:415-417` |
| Test fixtures that force roles | `supabase/tests/*.sql` (superuser, rollback) |
| The two leftover `mfa-matrix-admin-*` ADMIN accounts in the local DB | Dev-script residue (the script intends to hard-delete them) |

### Manual / operator-only

| Item | Evidence |
|---|---|
| `STAFF → ADMIN` promotion of a real account | Only via SQL editor / `service_role` / table owner (`00043:63-77`, `00063:59-74`) |
| `is_active` changes for any user other than self | Same privileged channel; RLS restricts UPDATE to the own row |
| Creating the **first** production ADMIN | No documented procedure exists |
| Managing/disabling another user's MFA | `disableMfa()` is self-service only; no admin tooling exists |

### Historical

| Item | Evidence |
|---|---|
| Pre-`00062` signups defaulted to `ADMIN` | `00026`; live proof: `ahanaf376@gmail.com` (Google, 2026-09-09) is ADMIN |
| `is_staff()` / `is_admin()` read/write RLS model | `00013`, dropped by `00022`; still described in `docs/BACKEND_ARCHITECTURE.md` §3 |
| "Staff read operational data" documentation and `sr-only` "Staff mode" markup | `docs/*`, `.kilo/worktrees/*` only (§9, §14) |

**FACT:** no development script, seed, or fixture is a production feature. **FACT:** the only production
paths that touch a role are (a) the signup trigger writing `'STAFF'` and (b) read-only role checks; there
is no production write path for `profiles.role`.

---

## 20. Role Semantics Matrix

| Question | STAFF | ADMIN | Evidence |
|---|---|---|---|
| Own private ERP | **Yes** (owns 0 rows today) | **Yes** (owns all live rows) | `00021` default `auth.uid()`; `00022` RLS; live counts |
| Read own data | **Yes** | **Yes** | `requireStaff()` on all pages; `*_select_own` policies |
| Create own business data | **No** (through the product) / technically permitted at the DB layer for 4 root tables | **Yes** | §10.1 / §10.2 |
| Modify own business data | **No** (through the product) | **Yes** | `requireAdmin()` in every mutating service |
| Access another user's data | **No** | **No** | owner-blind RLS; `00021` immutability; `owns_*` in RPCs; 4K proof |
| Financial mutation | **No** | **Yes** | 29 `require_admin` functions; no write grants for `authenticated` on financial tables |
| Admin-only routes | **No** (`/land-registration`, `/audit-logs`, `/trash`, creation/edit routes) | **Yes** | `proxy.ts:11-30`; page guards |
| MFA requirement | **Optional** | **Mandatory** | §6 |
| Can self-promote | **No — rejected by trigger** | n/a (already ADMIN); can self-demote | `00043`; `profile_self_escalation_test.sql` |
| Can promote another user | **No** | **No** (not through the API — own-row RLS only; privileged channel required) | `profiles_update_self`; `00043` |
| Normal signup state | **Yes** — the default for every new account | **No** (post-`00062`; it was before) | `00062` trigger; historical `ahanaf376@gmail.com` |

---

## 21. Fact / Inference / Unknown

### 1. Why is STAFF the signup default?
* **FACT:** migration `00062` states the reason verbatim — `00026`'s `'ADMIN'` default forced every new
  Google/email signup into mandatory MFA enrollment, because `proxy.ts`/`requireAdmin()` route un-enrolled
  ADMIN accounts there. `00062` changed **only** the default role for new signups.
* **FACT:** `'STAFF'` was the only other value in the `user_role` enum (live: `ADMIN | STAFF`).
* **INFERENCE:** "STAFF" was selected as the available non-ADMIN value that avoids the MFA gate, not as a
  statement that new users are employees.
* **UNKNOWN:** whether the client was consulted on this change, and whether the client knows signups are
  labelled `STAFF`.

### 2. Is STAFF intended to be a permanent product role?
* **FACT:** no requirements document, product document, or UI text states that STAFF is (or is not) permanent.
* **FACT:** nothing in the product can change a role, so STAFF is *de facto* permanent for every signup.
* **UNKNOWN:** whether permanence is intended or merely unimplemented.

### 3. Is STAFF intended to mean "new/unpromoted user"?
* **FACT:** the only post-pivot wording is `00062`: "new users default to 'STAFF' (MFA optional,
  **promoted explicitly**)" and "ADMIN remains a **promoted** role".
* **INFERENCE (implementer):** that wording frames STAFF as the pre-promotion state.
* **UNKNOWN (client):** no client statement exists.

### 4. Is ADMIN intended to mean "owner/operator"?
* **INFERENCE (strong, implementation-level):** `ADMIN` is the only role the product lets mutate anything
  (29 RPCs + every service) and the only role for which all features are enabled; `docs/BUSINESS_RULES.md`
  says "Admin controls the system."
* **UNKNOWN:** whether ADMIN designates the *business owner* of a personal ERP, a *platform operator*, or
  both. The code requires ADMIN for **any** user's own mutations (fits "owner of own ERP"); the docs say
  "administers the system" (fits "platform operator"). No document disambiguates.

### 5. How should production users become ADMIN?
* **FACT:** no mechanism, procedure, runbook, or documentation exists. Only privileged manual SQL /
  service-role operations can do it.
* **UNKNOWN:** the intended production procedure, and who is authorized to perform it.

### 6. Is there supposed to be a promotion workflow?
* **FACT:** none exists (no UI, action, RPC, policy, or documented step).
* **FACT:** `00062`'s wording ("promoted explicitly", "ADMIN remains a promoted role") presumes promotion
  happens.
* **UNKNOWN:** whether a promotion workflow was meant to be built, and if so by whom it would be initiated.

### 7. Is STAFF supposed to create its own ERP data?
* **FACT:** the application blocks it completely; the database permits it for four root tables and the
  repo's own test asserts it as intended ("staff can create and read OWN operational data").
* **UNKNOWN:** which layer expresses the client's intent. The two layers disagree in effect.

### 8. Is STAFF employee functionality intentionally retired?
* **FACT:** no employee-specific functionality exists anywhere: no assignment, no shared dataset, no
  staff-only screens, no staff workflow, no `is_staff()` policy (dropped by `00022`).
* **FACT:** the employee-era vocabulary survives only in stale `docs/`, three UI strings, and stale
  worktree copies.
* **INFERENCE:** the employee model was superseded by the personal-ERP pivot (`fe2948c`, tag
  `personal-erp-20260826`) and its vocabulary was simply not swept up.
* **UNKNOWN:** whether the retirement was deliberate or an unnoticed consequence of the pivot.

**No answer above is fabricated**: each carries the exact artifact that supports it, and "UNKNOWN" means
no artifact in the repository answers the question.

---

## 22. Concrete Security Bugs

**None found.** Every issue class in the audit scope was checked and each came back negative:

| Issue class | Result | Evidence |
|---|---|---|
| Unauthorized role escalation (`STAFF → ADMIN`) | **Not present** | `00043` guard trigger rejects it; asserted by `profile_self_escalation_test.sql` (test 2). No exploit attempted. |
| Client-controlled role assignment | **Not present** | No role input in any action/route/component; `updateOwnProfile` writes name/phone only. |
| STAFF access to ADMIN-owned records | **Not present** | All business-table policies are `owner_id = auth.uid()`; `security_rls_test.sql` asserts zero visibility; live STAFF-owned row count is 0. |
| Cross-owner data exposure | **Not present** | Same evidence; `v_profile_directory` exposes only `id, full_name, role, is_active` (no PII) and `profiles_select_own` restricts the base table. |
| Missing server-side authorization | **Not present** | Every mutation is guarded server-side by `requireAdmin()`; the proxy is documented as UX-only and the server layers re-check. |
| Insecure role mutation / writable role field | **Not present** | `00043`, extended by `00063`; the MFA marker is likewise protected. |
| MFA bypass via marker forgery | **Not present** | `00063` rejects marker writes from every API session, including an authenticated ADMIN. |

**Deliberately NOT reported as vulnerabilities** (they are product/architecture facts, not security
defects):

1. **STAFF can INSERT its own `customers` / `projects` / `properties` / `land_registrations` rows through
   the raw Supabase API.** This is the documented per-user RLS design (`*_insert_own … owner_id =
   auth.uid()`) and is asserted as intended by `security_rls_test.sql`. It grants access only to rows the
   user owns, cannot be pointed at another user's data, and is not reachable through the product. It is a
   *layer disagreement* (§10), not an escalation.
2. **All signed-in users can read the active-admin directory** (`listActiveAdmins()` via
   `v_profile_directory`: `id`, `full_name`, `role`, `is_active`). Intended by `00052:37-38`
   ("`is_active` IS required by an existing caller: `listActiveAdmins()` …"), limited to non-PII columns.
3. **Two leftover `mfa-matrix-admin-*@rems.test` ADMIN accounts exist in the local dev database** (created
   by `scripts/e2e-mfa-auth-matrix.py`, which intends to hard-delete them). This is **dev-environment
   hygiene** with no production exposure and no privilege crossing; recorded as an observation only.
4. **Stale "Staff: read-only" UI copy and stale `docs/` prose.** A labels/documentation inconsistency, not
   a vulnerability (§9).

No secret was printed, no MFA was bypassed, no privileged SQL was executed, and no database row or Git
object was modified while producing this analysis.

---

## 23. Final Role-Lifecycle Classification

### **B — STAFF IS THE DEFAULT PERSONAL-ERP USER STATE**

Rationale, strictly from the evidence above:

* The **only** post-pivot statement about `STAFF` (migration `00062`) defines it as the default role for
  every new signup, with `ADMIN` explicitly described as "a promoted role" and the default described as
  "promoted explicitly".
* The **only** product-facing descriptions of a new account are personal-ERP statements: "Your own private
  workspace. Empty until you add data." (`/signup`), "Your personal workspace and application
  preferences." (`/account`).
* The **ownership model** is per-user and role-blind: every user owns exactly the rows bound to their
  `auth.uid()`; there is no organization, team, tenant, invite, assignment or shared-dataset concept
  anywhere in the schema, services, RLS, or docs (4M, re-verified here).
* `STAFF` has **no** STAFF-specific capability, workflow, screen, or dataset — the only differences from
  `ADMIN` are *denials* (mutations, ADMIN-only routes) and the MFA obligation.
* Every employee-era/read-only statement is either stale `docs/` prose, an old implementation record, a
  dev fixture, or a `.kilo/worktrees/*` copy (§9, §14). None of them describes the running system.

**Why not A (permanent employee/operational role):** no artifact asserts an employee relationship, a
shared dataset, an assignment mechanism, or staff-only functionality; the read-model such a role would
require (`is_staff()` RLS) was removed by `00022`.

**Why not C (both meanings intentionally supported):** no artifact shows an *intentional* dual meaning.
The employee reading survives only as un-swept legacy vocabulary — nothing depends on it, and no feature
implements it. `STAFF` and "employee" are not both true by design; one is simply leftover text.

**Why not D (unresolved):** the *lifecycle* is not unresolved — it is fully determinable and consistently
implemented (signup → STAFF → no transition). What remains open is a **product decision** about whether
that lifecycle should change, which is §24, not an evidence gap about current behaviour.

**Qualification attached to B:** the classification is about *meaning*, not about permanence. Because the
repository implements **no** transition out of `STAFF`, B currently behaves as a terminal state for every
real user — that is an *implementation* fact, not evidence that permanence was intended.

---

## 24. Final Product-Contract Gap (smallest remaining unresolved question)

> **In production, should a newly registered personal-ERP user remain `STAFF` permanently, or must there
> be a supported way for them to become `ADMIN` — and who is authorized to provision or promote `ADMIN`
> accounts in production?**

*This is a client/product decision. It is deliberately left unanswered and is not accompanied by any
implementation proposal.*

---

## 25. Final Verification

**Nothing was modified.** Confirmed by action, not by assertion:

| Prohibition | Status | How confirmed |
|---|---|---|
| Application code modified | **No** | No `editor`/shell write to any tracked file; `git status --short` shows the same tracked set as before this batch (89 `M`/`D` entries, all pre-existing). |
| UI modified | **No** | Same. |
| Database schema changed | **No** | Only `SELECT` / catalog queries were executed against the local container. |
| Migrations changed | **No** | No write to `supabase/migrations/**`. |
| RPCs changed | **No** | No DDL; `CREATE`/`ALTER`/`DROP` never issued. |
| RLS changed | **No** | Same. |
| Auth changed | **No** | No auth code or Supabase config touched. |
| Role definitions changed | **No** | `profiles.role` values untouched; no promotion performed; `STAFF` not renamed; no `USER`/member role introduced. |
| Signup default changed | **No** | `00062` / trigger untouched. |
| MFA behaviour changed | **No** | `00061`/`00063` untouched; no enrollment, no challenge, no bypass, no secret generated or exposed. |
| Ownership changed | **No** | No `owner_id` written; ownership model untouched. |
| Documentation modified | **No** | `docs/**` untouched; the only new file is inside `tests/batch4n/`. |
| Seed data / test data modified | **No** | `supabase/seed/**`, `supabase/tests/**` untouched. |
| Database rows mutated | **No** | Zero `INSERT`/`UPDATE`/`DELETE`/DDL; no accounts created. |
| Privileged SQL | **No** | No `service_role` key used, no `SET ROLE`/`session_replication_role` used, no superuser session used for verification beyond the container's default catalog reads. |
| Secrets exposed | **No** | No key, token, TOTP secret or recovery code printed; `scripts/_mfa_secret.txt` confirmed absent. |
| Git mutated | **No** | No commit/reset/restore/stash/clean/checkout/switch/branch. `git show`/`git grep`/`git status`/`git diff` are read-only. |
| MFA/RLS bypassed | **No** | Not attempted. |

**Command run:** `git status --short`

```
$ git status --short | Measure-Object -Line   → 189 entries (before this batch's file was written: 188)
$ git status --short | ?{ $_ -notmatch '^\?\?' } | Measure-Object -Line → 89  (unchanged tracked M/D entries)
$ git status --short | ?{ $_     -match '^\?\?' } | Measure-Object -Line → 100 (99 pre-existing + tests/batch4n/)
$ git status --short | Select-String -Pattern 'batch4n|REPORT'
?? ARCHITECTURE_AUDIT_REPORT.md      (pre-existing, untouched by this batch)
?? tests/batch4n/                    (this batch's only addition)
```

Full output saved verbatim to `tests/batch4n/git-status-final.txt` (189 lines).

**Created by this batch:** `tests/batch4n/REPORT.md` (this file) and
`tests/batch4n/git-status-final.txt`. Nothing else.

**Prior batches intact:** `tests/batch4a` … `tests/batch4m` were read only.

**Honesty statement:** every behavioural claim in this report is tied to a verbatim source location or
a read-only live-database query quoted in place. No experiment from 4I–4M was repeated; the new evidence
is the live trigger body, live policy/grant matrix, live account provenance, the absence of any role
parameter in any SQL function, and the correction to 4M regarding the `sr-only` "Staff mode" string.
No promotion was performed, no STAFF data was created, and no security control was weakened at any point.

**CLOSING — FINAL RULE:** this is the last role/signup audit. No follow-up audit is created. Nothing was
fixed, renamed, redesigned, or implemented. The role lifecycle is established as: **signup → `STAFF`
(default, owned workspace, non-mutating, MFA-optional) → no implemented transition → `ADMIN` reachable
only outside the product.** The single remaining decision is the product question in §24.
