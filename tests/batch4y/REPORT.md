# Batch 4Y — Minimal Company Onboarding — REPORT

Date: 2026-09-19 · Scope: the missing product surface for `bootstrap_company()`
(00073): a company-less, authenticated user can create their own company and
become its initial ADMIN through the normal app UI.

**Verdict: PASS — no migration, no dependency, no security-model change. One
new server action + one form + one dashboard branch, wired through the existing
repository → service → action architecture, verified end-to-end in the real
browser against the real Supabase stack.**

---

## 1. Files changed

**Production code (5 files — all edits; no migration):**

| File | Change |
|---|---|
| `lib/supabase/types.ts` | add `bootstrap_company: { Args: { p_name: string }; Returns: string }` to the typed `Functions` map (typed-RPC surface, same as `promote_staff_to_admin`) |
| `lib/repositories/profile.repository.ts` | new `bootstrapCompany(name)` — the only new DB call: `supabase.rpc("bootstrap_company", { p_name: name })` through `createClient()` + `throwOnError`, identical shape to `promoteStaffToAdmin` |
| `lib/services/profile.service.ts` | new `bootstrapCompanyForSession(name)` + `mapBootstrapError()` — `requireStaff()` session gate (authenticated + active + MFA satisfied), name-only validation via `requireString(name, "Company name", 120)`, duplicate-safe pre-check (`session.profile.company_id` → `ConflictError`), RPC rejection mapping to safe domain errors |
| `app/actions/company.ts` | **new** `createMyCompanyAction` — "use server" action accepting ONLY the `name` form field, logging via `createLogger`/`mapError`/`ok`/`fail` (identical pattern to `app/actions/promotion.ts`) |
| `app/(app)/dashboard/page.tsx` | company-less branch at the top of `DashboardPage`: if `!profile.company_id`, render the onboarding `EmptyState` (existing `drawing-board` variant) containing the create form, and return before ANY company-data query |

**New UI component (1 file):**

| File | Change |
|---|---|
| `components/company/create-company-form.tsx` | **new** client form — single `name` input (`maxLength=120`, `autoComplete="organization"`), `useActionState` like `SignupForm`, inline `role=alert` error text, busy state; on success `router.replace("/dashboard")` + `router.refresh()` to reload the authenticated profile/company state |

**Verification tooling (2 files, not product code):**

| File | Change |
|---|---|
| `tests/batch4y/totp-now.cjs` | RFC 6238 TOTP helper (same algorithm as `scripts/e2e-mfa-auth-matrix.py`) for driving the real ADMIN MFA challenge in browser tests |
| `tests/batch4y/REPORT.md` | this report |

## 2. Exact implementation

The user journey for a fresh signup (role STAFF, `is_active`, `company_id NULL`
— unchanged 00073 trigger behavior):

1. Signs in → `requireStaff()` in `app/(app)/layout.tsx` passes (active, no
   company requirement) → `/dashboard`.
2. `DashboardPage` checks `profile.company_id`. NULL → renders the onboarding
   `EmptyState` ("You're not part of a company yet") with a **single** primary
   action: **Create my company** (one text input: company name). No company
   query runs at all in this state — the isolation of the company-less render
   is exact, not just RLS-filtered.
3. Submit → `createMyCompanyAction` → `bootstrapCompanyForSession`:
   - `requireStaff()` re-resolves the session server-side;
   - duplicate/subsequent attempt → `ConflictError` "Your account already
     belongs to a company." (the DB enforces the same rule);
   - name validated (required, trimmed, ≤120 — the RPC's own limits);
   - `supabase.rpc("bootstrap_company", { p_name })` — the RPC takes the name
     ONLY. There is **no company_id parameter and no role parameter anywhere**
     in the action, service, repository or RPC signature; the company id is
     minted inside the SECURITY DEFINER function and the initial ADMIN grant is
     hard-coded there (00073 §3).
4. On success the client form calls `router.replace("/dashboard")` +
   `router.refresh()`, which re-runs the server layout/page with the fresh
   profile. The user is now ADMIN of the new company, so `proxy.ts` routes
   through mandatory MFA enrollment (existing behavior — unchanged), then the
   normal dashboard renders with normal navigation.

**What was deliberately NOT built:** no onboarding framework, no invitations,
no company joining, no route changes, no new RPC, no migration, no dependency.


## 3. Security verification

| Requirement | Result |
|---|---|
| No arbitrary company joining | ✅ no join surface exists; the only membership paths remain infrastructure + `bootstrap_company()` |
| No client-supplied `company_id` | ✅ verified on the wire (§4, test 9): the action POST contains only `name`; extra form fields are ignored by the action code; the RPC signature has no id parameter |
| No self-selected role | ✅ no role field in the form/action/service/repository/RPC |
| No STAFF self-promotion | ✅ `bootstrap_company` grants ADMIN only to the creator of a *brand-new empty* company; a company-less STAFF cannot reach another company's ADMIN; a STAFF of an existing company gets `ConflictError` from the service pre-check and from the RPC |
| RLS untouched | ✅ zero migration files touched; 00066–00074 unmodified |
| `bootstrap_company()` reused, not bypassed | ✅ the RPC is the only write path; no direct `organizations`/`profiles` write in the new code |
| No second provisioning RPC | ✅ no new SQL function created |
| 00073/00074 untouched | ✅ verified via `git status` (no migration file modified) |
| Ownership transfer stays retired | ✅ untouched |
| Destructive-operation permissions unchanged | ✅ untouched |
| MFA behavior unchanged | ✅ the new company ADMIN was forced into enrollment at first workspace access and into the challenge at next login (§4) |


## 5. Regression results

| Check | Result |
|---|---|
| `npx tsc --noEmit` (full) | changed files: **0 errors** (`tests/batch4y-tsc2.txt`); remaining errors are the pre-existing baseline set (`components/bmr/tabs.tsx`, `lib/repositories/devCharge.repository.ts`, `lib/repositories/installment.repository.ts`, `lib/repositories/notification.repository.ts` — identical file set to the pre-batch baselines) |
| `npx eslint` on all 6 changed files | **exit 0** |
| Seeded ADMIN regression (browser) | PASS (test 1) |
| Company-less isolation regression (browser) | PASS (tests 2, 3, 8) |
| DB-side `bootstrap_company` semantics | unchanged — exercised as-is through the UI; the 4X suite (`batch4x_signup_company_test.sql`, 36/36) covers the RPC itself and was NOT re-run because nothing DB-side changed in this batch |

## 6. Known limitations

1. **Duplicate attempts are structurally impossible in the UI** (the form only
   exists for company-less users and disappears after provisioning), and the
   service + RPC both reject them. A *concurrent* double-submit is handled by
   the RPC's transaction guard (00073: `expected exactly 1` rollback) — not
   separately exercised in the browser (single-user flows only).
2. **The onboarding form is only on the dashboard.** Other routes still render
   their normal empty-data states for company-less users (pre-4Y behavior,
   verified for `/customers`, `/settings` in 4X). Kept deliberately — the task
   prefers existing behavior over broad route changes.
3. **No invitation/join flow** — joining an existing company remains an
   operator/infrastructure action (unchanged from 4X).
4. **Google OAuth: NOT VERIFIED** — provider not configured locally and not
   configured for this batch. 00073 makes the outcome identical regardless
   (OAuth and email signups land in the same `auth.users` trigger with
   `company_id NULL`).
5. Test accounts left as evidence in the dev DB: `b4y-onboard-1@rems.test`
   (ADMIN of "B4Y First Company"), `b4y-onboard-2@rems.test` (STAFF,
   company-less), plus one created customer and one new organization ("B4Y
   First Company"). No seeded data was modified or removed.

## 7. Constraint compliance

* No git reset / clean / discard / `git add .` / commit / push ✅
* No new migration; 00073/00074 and all of 00066–00072 untouched ✅
* No dependency added (`package.json` untouched) ✅
* No RLS change, no MFA change, no destructive-permission change, no ownership
  transfer restoration ✅
* No other batch started ✅

## 4. Browser tests (real stack: Next dev :3000, Supabase :54999, Mailpit :54996)

Driven through the actual Chromium browser (Playwright), not mocks:

| # | Test | Result |
|---|---|---|
| 1 | Seeded ADMIN (`admin@rems-dev.test`) still works: fresh login → mandatory TOTP challenge → dashboard with full workspace (41 customers, 20 active BMRs, 69 properties, ৳27,345,400 — identical to the 4X baseline) | PASS |
| 2 | New email signup (`b4y-onboard-1@rems.test`) → "Check your email" (no session) → Mailpit confirmation link → `/login?confirmed=1` → login → DB check: `STAFF`, active, `company_id NULL` | PASS |
| 3 | New user sees the onboarding state on `/dashboard`: "You're not part of a company yet" + **Create my company** (screenshot: `tests/batch4y/onboarding-state.png`) | PASS |
| 4 | Company creation through the real form: "B4Y First Company" → RPC succeeds (audit rows `COMPANY_BOOTSTRAP` + `MFA_ENROLL` written) | PASS |
| 5 | Creator became initial ADMIN through existing backend behavior: DB shows `role=ADMIN`, company attached, TOTP factor enrolled | PASS |
| 6 | Normal workspace: after mandatory MFA enrollment, `/dashboard` renders the normal company dashboard (Portfolio Pulse) with full navigation | PASS |
| 7 | Company data created after provisioning is visible to that company: customer "B4Y Company One Customer" created via `/customers/new` inside the new company, visible on the company dashboard (Customers: 1) | PASS |
| 8 | Second company-less/new user (`b4y-onboard-2@rems.test`) sees the onboarding state; `/customers` → "0 customers / No customers found"; direct URL to company 1's customer → **404**; forged-action attempt (name + forged `companyId` + forged `role` fields) → **500**, no organization created (`org_count=0`), profile stays `STAFF`/`company_id NULL` | PASS |
| 9 | Client cannot select a different `company_id` or role: the actual network POST body contains exactly one form field `name` (captured via Playwright network capture); no company/role field exists in the UI at all | PASS |
| 10 | MFA/security intact: seeded ADMIN challenge (test 1), new ADMIN forced enrollment (test 5/6 path), fresh login of the bootstrapped ADMIN required a NEW TOTP code; enrollment/verification flows untouched | PASS |
| 10b | Error path (requirement 10): whitespace name through the real form → inline `role=alert` "Company name is required."; no company created | PASS |

**Server-action error responses are HTTP 500 with a generic body** (Next.js
server-action transport behavior — the mapped error message travels in the
action-result payload to the client form, not in the HTTP status/body). The UI
error path displays the mapped message. No database internals surfaced anywhere.
