# ENV FIX — `/account` SUPABASE_SERVICE_ROLE_KEY RUNTIME ERROR — REPORT

Date: 2026-09-17
Scope: local-environment configuration fix only. **Zero application-code changes.** Zero database mutations. Zero git mutations.

---

## 1. Problem

`/account` crashed during server rendering with:

```text
Error Type: Runtime Error
Error Message:
  Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY. Check .env.local.
Stack:
  serviceRoleKey (lib/supabase/service.ts)
  createServiceClient (lib/supabase/service.ts)
  countUnusedRecoveryCodes (lib/server/mfa.ts)
  AccountPage (app/(app)/account/page.tsx)
```

Next.js 16.3.1, Turbopack.

## 2. Initial Environment State

* `.env.local` existed (635 bytes, git-ignored) and contained exactly four variables:
  `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54999`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (new-format
  `sb_publishable_…`, value redacted), `SMTP_HOST=localhost`, `SMTP_PORT=54995`.
* **`SUPABASE_SERVICE_ROLE_KEY` was MISSING** from `.env.local` (cause category 1 of the task list).
* Shell/process environment: `SUPABASE_SERVICE_ROLE_KEY` **MISSING** in the ambient environment.
* No root `.env` / `.env.development.local` existed. Root `.env.example` contains only a
  commented-out `# SUPABASE_SERVICE_ROLE_KEY=` placeholder.
* `supabase/.env` (CLI env-substitution file) contains only `GOTRUE_EXTERNAL_GOOGLE_CLIENT_ID/SECRET`
  — no service-role key.
* The local Supabase stack was **running** (Docker containers up; auth health HTTP 200 at
  `127.0.0.1:54999`); `next dev` was running on `:3000` with the pre-fix (stale) environment.
* `supabase` CLI not on this shell's PATH; the running stack is managed via Docker
  (`supabase_kong_real-estate-management-system`, etc.) and the project's `supabase/config.toml`
  (`project_id = real-estate-management-system`, api port 54999, db 54998, studio 54997).
* Git working tree before work: **181 entries**, exactly matching `tests/batch4g/git-status-final.txt`.

## 3. Files Inspected

* `lib/supabase/service.ts` — correct: `import "server-only"`; reads
  `process.env.SUPABASE_SERVICE_ROLE_KEY`; throws with the exact error message from the report.
  **Variable name matches the project convention** (`.env.example`, worktree `.env.local` copies,
  and every project verification script use the same name). No code defect.
* `lib/server/mfa.ts` — `countUnusedRecoveryCodes` (lines 341–350) constructs
  `createServiceClient()` and performs `select(id, {count:"exact", head:true})` on
  `mfa_recovery_codes` where `user_id` matches and `used_at` is null. Correct service-role-only read.
* `app/(app)/account/page.tsx` — correct: the service-role path runs only when
  `profile.mfa_enrolled_at` is set (MFA-enrolled accounts). The page is NOT incorrectly requiring
  the service-role client.
* Other server-only consumers (for exposure analysis): `lib/server/mfa-grant.ts`,
  `lib/server/pending-password.ts`, `lib/server/pending-recovery-email.ts`,
  `app/auth/recovery-email-verify/route.ts`.
* `.env.local`, `.env.example`, `supabase/.env`, `supabase/.temp/start-secrets/**`,
  `supabase/config.toml`, `supabase/migrations/00061_mfa_foundation.sql` (mfa_recovery_codes:
  RLS enabled with NO policies — service-role only, BYPASSRLS), seed file (demo accounts),
  project test harness (`tests/settlement-runtime-verify.py`), batch reports
  (`tests/batch4b/`, `tests/batch4c/`, `tests/batch4d/`, `tests/batch4e/`, `tests/batch4f/`,
  `tests/batch4g/`).

## 4. Root Cause

**Category 1: `.env.local` was missing the variable.** The application code (`service.ts`) is
correct and the variable name is the established project convention. The running `next dev`
process had loaded `.env.local` at startup without `SUPABASE_SERVICE_ROLE_KEY`, so the first
server-side construction of the service-role client threw. Not a stale-env problem (category 5),
not a wrong-variable-name problem (category 3/7), not a wrong-page-requirement problem
(category 8).

## 5. Credential Source Classification

`SUPABASE_SERVICE_ROLE_KEY: PRESENT — value intentionally redacted`

The legitimate credential for **this exact running stack** was found in the Supabase CLI's own
generated secrets file:

* `supabase\.temp\start-secrets\supabase_edge_runtime_real-estate-management-system\env\docker.env`
  → variable `SUPABASE_SERVICE_ROLE_KEY` (CLI-generated for `project_id = real-estate-management-system`).
* Format classification: legacy JWT API key, 164 characters, decoded payload claims
  `iss=supabase-demo`, `role=service_role`, `exp=1983812996` (a standard CLI-generated local
  service-role key). The secret value itself was never displayed, logged, or echoed.

Validation performed (all value-blind):

| Check | Result |
|---|---|
| Gateway acceptance, `GET /rest/v1/` with the key as `apikey`+`Bearer` | HTTP 200 |
| Gateway acceptance, `GET /auth/v1/settings` | HTTP 200 |
| `SUPABASE_INTERNAL_SECRET_KEY` (new-format `sb_secret_…` from the same file) also accepted | HTTP 200 |
| Client-bundle safety (no browser exposure — see §14) | confirmed |
| Anon-key control probe (known-good key) | HTTP 200 (method validated) |

Not used as sources (checked and rejected): the three `.kilo/worktrees/*/.env.local` copies
contain a same-format key, but they belong to the OLD stack layout (`NEXT_PUBLIC_SUPABASE_URL =
http://localhost:54321`, legacy JWT anon key) — stale relative to the current stack at port
54999; the CLI start-secrets file was chosen as the authoritative source for the running stack.

## 6. Environment Fix

Minimal append to `.env.local` (all existing variables and their order preserved verbatim):

```text
# Server-only Supabase service-role key for the LOCAL Supabase stack.
# Sourced from the Supabase CLI-generated secrets for this project
# (supabase/.temp/start-secrets, produced by supabase start). NEVER commit,
# never expose to the browser, never print.
SUPABASE_SERVICE_ROLE_KEY=<redacted — copied programmatically from the CLI secrets file; never displayed>
```

* The value was transferred inside a single PowerShell pipeline (file → variable → file);
  it was never printed to the terminal, never logged, and is not reproduced anywhere in this report.
* Post-write structural verification: exactly one `SUPABASE_SERVICE_ROLE_KEY=` line, strict
  `NAME=value` format (no spaces around `=`), value length 164, and
  `git check-ignore .env.local` → ignored (never committable).

## 7. Application-Code Changes

**NONE. Zero production files modified.** Inspection proved the code was correct:
`service.ts` uses the right variable name with a proper guard, `mfa.ts` uses the service-role
client only for the service-role-only `mfa_recovery_codes` table, and the account page gates the
call on `profile.mfa_enrolled_at`. The server-only boundary
(server-only code → service-role client → privileged operation) is untouched.

## 8. Security Verification

* `SUPABASE_SERVICE_ROLE_KEY` referenced in exactly **4 production files**, all of which begin
  with `import "server-only"` and none of which is a Client Component:
  `lib/supabase/service.ts`, `lib/server/mfa-grant.ts`, `lib/server/mfa.ts`,
  `lib/server/pending-password.ts`. (Worktrees under `.kilo/` and local dev/test scripts also
  reference the name — server-side tooling only.)
* `NEXT_PUBLIC_SUPABASE_SERVICE…`: **0 matches** in the entire tree — no `NEXT_PUBLIC_` variant
  was added.
* `.env.local` is git-ignored (`git check-ignore` → ignored); the key was never committed and
  never appears in any tracked file.
* The key value was never logged, echoed, or rendered; all verification was value-blind
  (existence/length/format/claims only, or HTTP status only).

## 9. `/account` Verification

After the fix **and a dev-server restart** (necessary because the running process had loaded the
stale environment):

* `GET /account` → **HTTP 200**, h1 “Account Settings” (exactly one `<h1>`), no Runtime Error,
  no missing-environment error, no server exception.
* Security section (`/account?section=security`) renders: “Two-factor authentication — Set up
  now” is the legitimate state for the currently signed-in account (STAFF, not MFA-enrolled, so
  the page legitimately reports zero / no recovery-code state).
* The service-role construction path inside the **running Next server process** was exercised
  through `/auth/recovery-email-verify?pt=<probe>` (route creates `createServiceClient()` before
  token validation; an invalid probe token performs **no database mutation**): HTTP 307 → normal
  redirect chain, **no 500, no missing-env throw**. Before the fix this exact call threw.
* The exact privileged read behind `countUnusedRecoveryCodes` was verified value-blind with the
  `.env.local` credential (read-only HEAD-count): HTTP 206 (PostgREST ranged-count success),
  content-range count resolved to **10 unused recovery codes** for the seeded ADMIN — matching
  `RECOVERY_CODE_COUNT = 10`. No code was created, read, or modified beyond this count.
* Honest limitation: the **MFA-enrolled** account (seeded `admin@rems-dev.test`) cannot be signed
  into live — see §11. The `/account` recovery-code count for that account was therefore verified
  by exercising the identical query path (above) rather than by an enrolled browser session.

## 10. Login Verification

* `/login` → HTTP 200, h1 “Sign in”, email + password fields present, no errors.
* Full round-trip through the real UI with the repo-documented STAFF dev account
  (`staff@rems-dev.test`, documented in the project's own verification harness): signed out via
  the app's own “Sign out” control → landed on `/login` → signed back in → landed on `/dashboard`
  (h1 “Dashboard”). Login works end-to-end after the fix. Session restored to its original state.

## 11. MFA Challenge Verification

* Direct navigation to `/auth/mfa-challenge` under the (non-enrolled STAFF) session → HTTP 200,
  correctly routed to `/auth/mfa-enroll?next=%2Fdashboard` — the documented routing for a session
  without a verified factor. No crash, no exception.
* **Honest limitation (same as `tests/batch4c/REPORT.md`):** every ADMIN account on this instance
  is MFA-enrolled with a verified TOTP factor (verified read-only: `auth.mfa_factors` rows exist;
  `profiles.mfa_enrolled_at` set). The only enrollment secret (`scripts/_mfa_secret.txt`) is
  **absent from this machine**. Completing the TOTP challenge would require a live code I cannot
  generate; deriving it from GoTrue's encrypted storage would be an MFA bypass and was **not
  attempted**. MFA challenge completion could therefore not be exercised live; MFA security was
  not bypassed, weakened, or modified.

## 12. MFA Enroll Verification

* `/auth/mfa-enroll` → HTTP 200, renders “Set up two-factor authentication” with the “Begin
  setup” form and a “Cancel — I'll do this later” link to `/account?section=security`.
* The form was **not** interacted with — no factor was enrolled, no TOTP secret issued, no
  recovery codes generated (zero MFA mutations).

## 13. Browser Console

* Fresh full-page loads of `/account`, `/account?section=security`, `/financial/payments`:
  **0 console errors, 0 warnings, 0 page errors** (verified with a live console listener across
  three consecutive fresh navigations).
* Historical (whole-session, `all=true`) — two transient, non-reproducible artifacts of the
  authorized dev-server restart window (§6), not application issues:
  * 5× HMR WebSocket `ERR_CONNECTION_REFUSED` — logged while the tab stayed open during the
    brief server downtime.
  * 1× CSS “preloaded but not used” warning on `/account?section=security` — did **not**
    reproduce on fresh loads immediately after.

## 14. Service-Role Exposure Check

* Source census: `SUPABASE_SERVICE_ROLE_KEY` appears only in server-only production modules
  (§8) plus local dev/test tooling (`scripts/`, `tests/`, worktrees). No Client Component
  (“use client”) references it.
* Built artifacts (Turbopack dev output):
  * `.next/static` (production static dir): **0** files reference the variable name.
  * All `.next` references are confined to `dev/server/chunks/ssr/*.js` — server-side SSR chunks
    (variable *name* only; expected for server code).
  * Client-served chunks (`dev/static/chunks/*.js`): 14 JWT-shaped string literals found;
    **0 equal to the service-role key**; decoded-claims scan → **0** with
    `role=service_role`, 7 with `role=anon` (the public anon key — public by design, not a secret).
* No `NEXT_PUBLIC_`-prefixed service variable exists anywhere.
* The key is not rendered into any HTML, not returned by any API response, and not logged by the
  server (dev log reviewed — contains only routing lines and a pre-existing supabase-js
  advisory unrelated to this fix).

## 15. Batch 4B Regression

Live measurement (Batch 4B's own method: financial nav links whose indicator span has a
non-transparent computed background), 1280×800:

| Route | Active item(s) | Result |
|---|---|---|
| `/financial/payments` | `/financial/payments` only | PASS |
| `/financial/installments` | `/financial/installments` only | PASS |
| `/financial/dev-charges` | `/financial/dev-charges` only | PASS |
| `/financial/registration-charges` | `/financial/registration-charges` only | PASS |
| `/financial/refunds` | `/financial/refunds` only | PASS |
| `/financial/settlements` | `/financial/settlements` only | PASS |

Exactly one correct active item per route; the item-scoped rule
(`item.href === "/financial/payments" && active.startsWith("/financial/payments")`,
AppShell.tsx:33) is present and untouched. `AppShell.tsx` was not modified by this task.

## 16. Batch 4D Regression

At **390×844** and **320×690**: the mobile header exposes exactly one “Search” trigger control;
clicking it opens the **existing** `GlobalSearch` (combobox input rendered, visible, and
auto-focused). No new search system; `AppShell.tsx` / `page-header.tsx` untouched by this task.
**Intact — Confirmed.**

## 17. Batch 4E Regression

| Route | `<h1>` | Count | Result |
|---|---|---|---|
| `/search` | “Search” | 1 | PASS |
| `/financial/registration-charges` | “Registration Charges” | 1 | PASS |
| `/dashboard` | “Dashboard” | 1 | PASS |
| `/account` | “Account Settings” | 1 | PASS |
| `/financial/payments` | “Payments” | 1 | PASS |
| `/customers` | “Customers” | 1 | PASS |

Exactly one `<h1>` per representative page with the correct route title. **Intact — Confirmed.**

## 18. Batch 4F Regression

All `a.filter-chip` chips measured live (1280×800) — every chip exactly **28px** tall with
computed `min-height: 28px` (the Batch 4F `inline-flex min-h-7 items-center` strings unchanged):

* `/bmrs`: All / Active / Cancelled — h=28 each.
* `/financial/payments`: All / Active / Cancelled / Bounced — h=28 each.
* `/financial/installments`: BMR chips + payment chips — h=28 each.
* `/financial/dev-charges`: BMR chips + charge chips — h=28 each.
* `/financial/refunds`: All / Active / Cancelled — h=28 each.
* `/financial/registration-charges`: All / Active / Voided — h=28 each.

(`/financial/settlements` has no chips by design — custom dropdown; route regression-tested via §15.)
**Intact — Confirmed.**

## 19. Batch 4G Regression

* All four Batch 4G production class strings verified present and unchanged in source
  (`inline-flex min-h-[28px] items-center …`):
  * `app/auth/mfa-challenge/MfaChallengeForm.tsx:109` — recovery-code mode toggle.
  * `app/auth/mfa-challenge/page.tsx:79` — “Use a different account — sign out”.
  * `app/login/LoginForm.tsx:86` — “Forgot password?”.
  * `app/login/page.tsx:81` — “Create an account”.
* Live measurement on `/login`: “Forgot password?” = **97 × 28**, “Create an account” =
  **115.8 × 28** — identical to Batch 4G's recorded values.
* Live measurement limitation for the two `/auth/mfa-challenge` controls: reaching a rendered
  challenge page requires an MFA-enrolled session whose TOTP credential is unavailable (§11).
  Their source class strings are confirmed unchanged and the files were not modified by this
  task (working tree exactly matches the Batch 4G final record, §23).
* `tests/batch4g/` artifacts untouched.

## 20. TypeScript

`npx tsc --noEmit` compared with `tests/tsc-batch3d-baseline.txt`:

* Current output: **61 lines / 28 error lines** — **byte-for-byte identical** to the baseline
  (order-insensitive compare: True; no differing lines).
* Expected baseline 61/28 — matched exactly. No unrelated TypeScript errors were fixed or introduced.

## 21. ESLint

Production files changed by this task: **none** (environment fix only). ESLint run on the
task-relevant production files (`lib/supabase/service.ts`, `lib/server/mfa.ts`,
`app/(app)/account/page.tsx`):

* Errors: **0** — Warnings: **0** (empty output).

## 22. Database Safety

Database mutations: **ZERO**. Only read operations were performed:

* `psql` SELECTs against `auth.users` / `public.profiles` / `auth.mfa_factors` (read-only).
* PostgREST GET/HEAD-count reads with the service-role key (fixtures/counts only).
* No inserts, updates, deletes, RLS changes, RPC calls, or MFA changes. No recovery codes were
  generated or consumed. The invalid-token probe on `/auth/recovery-email-verify` resolves
  before any write and performed no mutation.

## 23. Git Safety

* `git status --short` before work: 181 entries — exactly matching
  `tests/batch4g/git-status-final.txt` (verified by full diff: no new or lost entries).
* After work: same 181 entries preserved, plus the new deliverable directory
  `tests/env-fix/` (untracked, this report).
* No `git add / commit / push / reset / revert / stash / clean / checkout / restore / switch`
  was executed. Every pre-existing working-tree modification preserved.

## 24. Files Changed

| Path | Change | Nature |
|---|---|---|
| `.env.local` | Appended `SUPABASE_SERVICE_ROLE_KEY` (+comment block) | Local config only (git-ignored); existing variables preserved |
| `tests/env-fix/REPORT.md` | Created | Deliverable (this report) |

Application code: **0 files changed.** Previous-batch artifacts
(`tests/batch2c/`, `tests/batch3*/`, `tests/batch4{a..g}/`): **untouched.**

Operational note: the running `next dev` process was restarted (the old `npm run dev` process
tree was stopped and a fresh one started, logging to `%TEMP%\rems-dev-out.log`) so the server
reloaded `.env.local`. Startup banner confirmed: `▲ Next.js 16.3.1 (Turbopack)`,
`Environments: .env.local`, `✓ Ready in 2.8s`.

## 25. Final Status

**FIXED — no blockage.**

1. `/account` no longer crashes: HTTP 200 with one `<h1>` “Account Settings”, no runtime error. ✅
2. The legitimate service-role credential is loaded server-side from `.env.local`
   (`SUPABASE_SERVICE_ROLE_KEY: PRESENT — value intentionally redacted`), sourced from the
   Supabase CLI-generated secrets for this running stack. ✅
3. The credential remains secret: never printed, logged, committed, or rendered. ✅
4. No service-role key in any browser-facing bundle or HTML (client chunks: 0 service-role
   material). ✅
5. MFA/recovery-code security unchanged (no code changes at all; MFA not bypassed). ✅
6. Zero database mutations. ✅
7. Zero git mutations (tree byte-identical to the Batch 4G final record, plus this report). ✅
8.–12. Batch 4B / 4D / 4E / 4F / 4G: all intact (§15–§19). ✅
13. TypeScript baseline unchanged (61 lines / 28 errors, byte-identical). ✅
14. ESLint clean (0 errors / 0 warnings). ✅
15. This complete report. ✅

Known limitation (honest, pre-existing, matches `tests/batch4c/REPORT.md`): live completion of a
TOTP MFA challenge is impossible on this machine because every ADMIN account is enrolled and the
only enrollment secret file is absent. Nothing was invented, substituted, or bypassed.




