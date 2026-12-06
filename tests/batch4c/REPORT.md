# BATCH 4C — ADMIN FRONTEND BROWSER QA (READ-ONLY AUDIT)

**Project:** `E:\real-estate-management-system`
**Mode:** AUDIT / TEST ONLY — no fixes, no production code changes, no DB mutations, no Git mutations, no MFA bypass
**Dev server:** `http://localhost:3000` (Next.js dev server, already running; unauthenticated pages load fine)
**Audit window:** 2026-09-16, ≈16:50Z – 17:19Z (local 22:50 – 23:19; machine TZ = Bangladesh Standard Time, UTC+6)
**Result:** STOP condition triggered → all ADMIN-gated routes reported **NOT AUDITED** (details in §0/§4)

---

## 0. STOP CONDITION TRIGGERED (declared up front)

> **STOP: legitimate admin authentication cannot be completed without bypassing MFA.**

The repo-documented DEV ADMIN account (`admin@rems-dev.test`) is **MFA-enrolled with a verified TOTP
factor** (`profiles.mfa_enrolled_at = 2026-09-11 16:28:40+00`; `auth.mfa_factors` holds 4 verified TOTP
factors, i.e. every ADMIN on this instance is enrolled). Its password sign-in **succeeds**, and the
application then correctly routes the session to `/auth/mfa-challenge`. Completing the challenge requires
one of:

* the **TOTP secret** — *not present anywhere on this machine*. The earlier enrollment output
  `scripts/_mfa_secret.txt` (referenced by `tests/batch3d/STOP-REPORT.md:50`) is **absent**
  (`Test-Path` → `False`), and a recursive filename search for `*mfa_secret*` / `*mfa-secret*` found
  nothing. Without the shared secret the code cannot be derived; guessing would be a bypass attempt.
* a **recovery code** — consuming one **mutates authentication state** (stamps `used_at` in
  `public.mfa_recovery_codes`), which this batch's DB-safety rules forbid.
* **re-enrollment / any MFA-config change** — also an authentication-state mutation, explicitly forbidden.

Therefore, per this batch's own STOP CONDITIONS, **every ADMIN-gated application route is reported as
NOT AUDITED (§4)**, and no MFA bypass, auth-config change, credential invention or recovery-code
consumption was performed.

This is the **same** condition independently recorded by Batch 3D (`tests/batch3d/STOP-REPORT.md:49-52`), so
it is a pre-existing, reproducible property of this environment — not a regression introduced by this batch.

Everything reachable **without** bypassing MFA was still audited and is reported below: the admin login
entry path, the MFA-gate UX, direct-load/redirect behaviour for every admin route, layout/viewport/
constrained-height/accessibility/console checks, native-`<select>` re-verification, the TypeScript
baseline, and Git/DB safety.

---

## 1. Authentication / session result

### 1.1 The repo-documented DEV ADMIN account (inspected, not invented)

| Source | Evidence |
|---|---|
| `supabase/seed/seed.sql:34` | `admin@rems-dev.test` / `crypt('password123', gen_salt('bf'))` — seeded **ADMIN** |
| `supabase/seed/seed.sql:37` | `staff@rems-dev.test` / `crypt('password123', gen_salt('bf'))` — seeded **STAFF** |
| Live DB (`auth.users` ⋈ `profiles`) | `admin@rems-dev.test` → role `ADMIN`, `is_active = t`, `mfa_enrolled_at = 2026-09-11 16:28:40+00` |
| Live DB role counts | **4 × ADMIN, 1 × STAFF** |
| `auth.mfa_factors` | **4** verified TOTP factors (one per ADMIN) — all ADMINs are MFA-enrolled |

### 1.2 Login flow result (normal application flow — no shortcuts)

| Step | Result |
|---|---|
| Anonymous → `/login` | **Pass** — form renders, single `h1`, 0 console errors |
| Submit `admin@rems-dev.test` + seeded password through the app's own form | **Pass** — password sign-in accepted by Supabase Auth |
| Post-password routing | **Correct** — redirected to `/auth/mfa-challenge` (session at aal1, MFA gate active) |
| MFA challenge page render | **Pass** — `h1` "Two-step verification"; labelled code input `#totp-code` (`autoFocus`, `inputMode=numeric`, `autoComplete=one-time-code`, `maxLength=6`); recovery-code toggle; sign-out escape hatch |
| TOTP verification | **NOT PERFORMED** — secret unavailable (§0); guessing would be a bypass attempt and a recovery code would mutate auth state |
| Session cleanup | **Pass** — used the app's own "Use a different account — sign out" control (`app/auth/mfa-challenge/page.tsx:76-83`) → `/login`; no manual cookie tampering |

**Conclusion:** authentication *partially* completed **by design**, halted at the legitimate second factor.
No credentials invented, no account created, no MFA disabled/reset/re-enrolled, no role or `is_active`
change, no authentication configuration modified.

### 1.3 Disclosed side effects of the *required* login (honest accounting)

| Item | Detail |
|---|---|
| Auth session row | A Supabase Auth session was created by the required password login and then removed by the app's own `signOutAction` (`app/auth/mfa-challenge/page.tsx:76-83`). `auth.sessions` currently = **7** rows (pre-existing; created by earlier batches/other clients). |
| `public.mfa_recovery_codes` | **42 rows total — 40 unused, 2 previously consumed** ; both redemptions pre-date this audit (`used_at` = 2026-09-09 22:05Z and 2026-09-10 16:55Z). **No recovery code was consumed by this audit.** |
| `auth.mfa_factors` | **4** — unchanged |
| `public.audit_logs` rows created during this audit | **0** (`select count(*) where created_at > '2026-09-16T16:45:00Z'` → `0`; newest pre-existing row = `2026-09-16 09:25:45Z` `CREATE`, from a prior batch) |
| Application data (customers, BMRs, payments, …) | **0 mutations** (see §18) |
---

## 2. Admin routes discovered (source-level, authoritative)

Route names alone were **not** trusted: `proxy.ts` is documented as UX-only routing while
`lib/server/auth.ts` + RLS are the enforcement layer (`proxy.ts:8-10`), so both were inspected.

### 2.1 `proxy.ts` ADMIN-only redirect map

`ADMIN_ONLY_PATHS` (STAFF is redirected to `/dashboard`, enforced at `proxy.ts:252-259`):

1. `/land-registration` 2. `/audit-logs` 3. `/trash` 4. `/customers/new` 5. `/bmrs/new`
6. `/properties/new` 7. `/financial/payments/new` 8. `/financial/refunds/new`
9. `/financial/settlements/new`

`ADMIN_ONLY_DYNAMIC_PATHS` (regex, `proxy.ts:26-30`):

10. `/financial/payments/{id}/edit` 11. `/bmrs/{id}/cancel` 12. `/bmrs/{id}/link-plot`

### 2.2 Server-side `requireAdmin()` page gates (authoritative enforcement)

Full-repo sweep (`tests/batch4c/admin-surface-sweep.py`, 66 call sites) — **page** routes:

| Route | File:line |
|---|---|
| `/audit-logs` | `app/(app)/audit-logs/page.tsx:19` |
| `/trash` | `app/(app)/trash/page.tsx:51` |
| `/land-registration` | `app/(app)/land-registration/page.tsx:25` |
| `/land-registration/new` | `app/(app)/land-registration/new/page.tsx:8` |
| `/land-registration/[id]` | `app/(app)/land-registration/[id]/page.tsx:30` |
| `/customers/new` | `app/(app)/customers/new/page.tsx:7` |
| `/bmrs/new` | `app/(app)/bmrs/new/page.tsx:14` |
| `/bmrs/[id]/cancel` | `app/(app)/bmrs/[id]/cancel/page.tsx:12` |
| `/bmrs/[id]/link-plot` | `app/(app)/bmrs/[id]/link-plot/page.tsx:12` |
| `/properties/new` | `app/(app)/properties/new/page.tsx:9` |
| `/financial/payments/new` | `app/(app)/financial/payments/new/page.tsx:23` |
| `/financial/payments/[id]/edit` | `app/(app)/financial/payments/[id]/edit/page.tsx:20` |
| `/financial/refunds/new` | `app/(app)/financial/refunds/new/page.tsx:23` |
| `/financial/settlements/new` | `app/(app)/financial/settlements/new/page.tsx:17` |

*(The sweep's hit at `app/auth/mfa-challenge/page.tsx:16` is text inside a JSDoc comment, not a call —
confirmed by reading the file. Non-page `requireAdmin()` sites in server actions / services / route handlers
were inventoried separately; they are not routes.)*

### 2.3 Sidebar/navigation definition — `components/layout/nav.ts`

`adminOnly: true` appears on exactly **three** nav items — **Land Registration** (L32), **Audit Logs**
(L33), **Trash** (L34) — filtered by `visibleNavSections(role)`.

### 2.4 Scope correction — `/settings` is NOT ADMIN-only

The batch brief listed `/settings` as an admin route. Inspected reality:

* `app/(app)/settings/page.tsx:187` → **`requireStaff()`**, not `requireAdmin()`.
* `components/layout/nav.ts` → Settings carries **no** `adminOnly` flag (System section, all roles).
* `proxy.ts` `ADMIN_ONLY_PATHS` does **not** contain `/settings`.

So `/settings`, `/settings/notifications` and `/account` are **STAFF-accessible**, not ADMIN-gated. They were
still unreachable in *this* session because the MFA gate blocks **all** app routes for an MFA-enrolled user at
aal1 (`proxy.ts:220-235`).

### 2.5 `/audit` does not exist as a route

The brief's `/audit` path has **no route directory** (`app/(app)/` contains `audit-logs`, not `audit`).
Requests to `/audit` are masked by the auth gate and never reach a 404 (see §5.3). The real route is
**`/audit-logs`**.

---

## 3. Admin routes successfully audited

| Route | Audited as authenticated ADMIN? |
|---|---|
| `/auth/mfa-challenge` (reached *after* the admin password step) | **YES** — full layout/viewport/a11y/console QA (§7–§11) |
| `/login` (admin login entry point) | **YES** — full layout/viewport/a11y/console QA (§7–§10) |
| `/forgot-password` (auth-flow navigation target) | Partial — navigation / Back-Forward only (§6) |

**Zero ADMIN-only application page renders were obtained** (no aal2 session), so no sidebar, PageHeader,
admin table, filter, dialog or confirmation flow could be rendered for an ADMIN — see §4.
---

## 4. Admin routes NOT AUDITED — exact reason

**Reason (identical for every row):** the authenticated DEV ADMIN session sits at **aal1**; the MFA gate
(`proxy.ts:230-234`) redirects every non-MFA-flow path to `/auth/mfa-challenge?next=<path>`. The TOTP secret
is absent from this machine, and consuming a recovery code or re-enrolling would mutate authentication state
— both forbidden by this batch. Reaching these pages therefore requires an MFA bypass.

| # | Route | Not audited because |
|---|---|---|
| 1 | `/land-registration` | ADMIN MFA gate → `/auth/mfa-challenge?next=%2Fland-registration` |
| 2 | `/audit-logs` | ADMIN MFA gate → `?next=%2Faudit-logs` |
| 3 | `/audit` | **Not a route** in this app (real route is `/audit-logs`); request additionally gated pre-404 |
| 4 | `/trash` | ADMIN MFA gate → `?next=%2Ftrash` |
| 5 | `/settings` | **Not ADMIN-only** (`requireStaff()`), but still blocked by the MFA gate → `?next=%2Fsettings` |
| 6 | `/settings/notifications` | MFA gate → `?next=%2Fsettings%2Fnotifications` |
| 7 | `/land-registration/new` | ADMIN MFA gate |
| 8 | `/land-registration/{id}` | ADMIN MFA gate |
| 9 | `/customers/new` | ADMIN MFA gate |
| 10 | `/bmrs/new` | ADMIN MFA gate |
| 11 | `/properties/new` | ADMIN MFA gate |
| 12 | `/financial/payments/new` | ADMIN MFA gate |
| 13 | `/financial/payments/{id}/edit` | ADMIN MFA gate |
| 14 | `/financial/refunds/new` | ADMIN MFA gate |
| 15 | `/financial/settlements/new` | ADMIN MFA gate |
| 16 | `/bmrs/{id}/cancel` | ADMIN MFA gate |
| 17 | `/bmrs/{id}/link-plot` | ADMIN MFA gate |
| 18 | `/dashboard` (control case) | Also blocked at aal1 — the gate is **global** for MFA-enrolled users, not ADMIN-specific |
| 19 | `/account` (control case) | Same (global MFA gate for MFA-enrolled users) |

Consequently **sidebar active state, page title/banner, PageHeader, admin tables, filters, search,
pagination, row actions, dialogs, confirmation flows and admin empty/error states could not be observed**
(§12, §13).

---

## 5. Direct-load results

### 5.1 Unauthenticated (no session) — all correct

```
/land-registration -> /login     /dashboard -> /login
/audit-logs        -> /login     /account   -> /login
/trash             -> /login     /settings  -> /login
/audit             -> /login
```

No blank screen, no error page, no HTTP 500, no flash of protected content.

### 5.2 Authenticated ADMIN at aal1 — uniform, `next`-preserving MFA gate (14 paths probed)

```
/bmrs/new                          -> /auth/mfa-challenge?next=%2Fbmrs%2Fnew
/customers/new                     -> /auth/mfa-challenge?next=%2Fcustomers%2Fnew
/properties/new                    -> /auth/mfa-challenge?next=%2Fproperties%2Fnew
/financial/payments/new            -> /auth/mfa-challenge?next=%2Ffinancial%2Fpayments%2Fnew
/financial/refunds/new             -> /auth/mfa-challenge?next=%2Ffinancial%2Frefunds%2Fnew
/financial/settlements/new         -> /auth/mfa-challenge?next=%2Ffinancial%2Fsettlements%2Fnew
/financial/payments/{uuid}/edit    -> /auth/mfa-challenge?next=%2Ffinancial%2Fpayments%2F{uuid}%2Fedit
/bmrs/{uuid}/cancel                -> /auth/mfa-challenge?next=%2Fbmrs%2F{uuid}%2Fcancel
/bmrs/{uuid}/link-plot             -> /auth/mfa-challenge?next=%2Fbmrs%2F{uuid}%2Flink-plot
/land-registration/new             -> /auth/mfa-challenge?next=%2Fland-registration%2Fnew
/land-registration/{uuid}          -> /auth/mfa-challenge?next=%2Fland-registration%2F{uuid}
/settings/notifications            -> /auth/mfa-challenge?next=%2Fsettings%2Fnotifications
/dashboard                         -> /auth/mfa-challenge?next=%2Fdashboard
/audit                             -> /auth/mfa-challenge?next=%2Faudit
```

**Pass:** correct redirect target, no loop, `next` correctly URL-encoded in every case, challenge page
rendered each time, no hydration/runtime error, no blank screen.

### 5.3 Observation (not a bug): the auth gate masks 404s

`/audit` (a non-existent path) is answered with an auth redirect before the router can 404 — by design for
`proxy.ts`'s matcher: an anonymous visitor cannot distinguish an existing route from a missing one.
Reported as an **informational observation**, not a defect.

---

## 6. Navigation results

| Check | Result |
|---|---|
| Sidebar active state on admin routes | **NOT AUDITED** — app shell unreachable at aal1 |
| Page title / banner on admin routes | **NOT AUDITED** — same reason |
| `PageHeader` on admin routes | **NOT AUDITED** — same reason |
| Mobile drawer open/close on admin routes | **NOT AUDITED** — app shell unreachable |
| Auth-flow link navigation (`/login` → `/forgot-password`) | **Pass** |
| Browser Back (`/forgot-password` → `/login`) | **Pass** |
| Browser Forward (`/login` → `/forgot-password`) | **Pass** |
| Sign-out from the MFA gate → `/login` | **Pass** |
| Post-sign-out re-request of an admin route | **Pass** → `/login` (no stale protected render) |
| Document title on reachable pages | `Real Estate ERP` consistently |

> Sidebar/drawer behaviour was already exercised for the STAFF role by earlier batches; this batch could not
> add ADMIN-role coverage of it.

---

## 7. Desktop QA

Reachable surfaces only: `/login`, `/auth/mfa-challenge`.

| Viewport | `/login` | `/auth/mfa-challenge` |
|---|---|---|
| **1280×800** | No h-overflow; card 384px centred; `h1`×1; 2 inputs (38px) + 2 buttons (38/36px) + 2 links | No h-overflow; card 384px centred; `h1`×1; code input 384×46; Verify 384×36 |
| **1024×768** | No h-overflow; identical structure, centred | No h-overflow; code input 384×46; Verify 384×36 |
| **390×844** | No h-overflow; card 342px; all controls full-width | No h-overflow; card 358px; input 358×46; Verify 358×36 |
| **320×690** | No h-overflow; card 272px; all controls full-width and reachable | No h-overflow; card 288px; input 288×46; Verify 288×36 |

* `documentElement.scrollWidth === window.innerWidth` at every size → **no horizontal overflow**.
* No clipped content; no broken dialogs/popovers (none exist on these pages); no sticky/fixed overlay
  collisions (the only fixed element is the Next.js dev-tools button).
* Both pages are single-column and reflow correctly down to 320px.
* Screenshots: `tests/batch4c/login-*.png`, `tests/batch4c/mfa-challenge-*.png` (6 viewports each).

---

## 8. Mobile QA

| Check | Result |
|---|---|
| 390×844 layout | **Pass** — no h-overflow; full-width controls; logical stacking |
| 320×690 layout | **Pass** — no h-overflow; nothing clipped |
| Touch targets (primary controls) | Verify / Sign in / Google / inputs = **36–46px** tall → meet the 24×24 px minimum comfortably |
| Touch targets (secondary text controls) | `Lost your device? Use a recovery code` **207×16**, `Use a different account — sign out` **186×16**, `Forgot password?` / `Create an account` (~16px line box) → **below the WCAG 2.2 AA 2.5.8 24×24 px minimum** (confirmed measurement; low severity; pre-existing pattern, not introduced by this batch — see C1 in §20.1) |
| Zoom / text-scaling behaviour | Not exercised (no zoom harness in this batch) — **NOT AUDITED** |

---

## 9. Constrained-height QA

| Viewport | Result |
|---|---|
| **1280×430** | `/login`: no h-overflow; content taller than the viewport (`scrollHeight` 609 > 430) → page **scrolls vertically** (normal flow). "Sign in" is initially below the fold (top 465) and **becomes visible and clickable after scrolling** (verified with an `elementFromPoint` hit-test). `/auth/mfa-challenge`: **no** vertical overflow (`scrollHeight` 430) — fully visible. |
| **1024×500** | `/login`: same vertical-scroll behaviour (`scrollHeight` 609); no clipping, no h-overflow. `/auth/mfa-challenge`: `scrollHeight` 500 — fully visible, no overflow. |

* Nothing was clipped or made unreachable at constrained heights.
* No fixed/sticky element overlapped content (the challenge card stays centred; the login column scrolls as
  one unit).
* `scrollWidth < innerWidth` at both constrained sizes → **no horizontal overflow** even when vertically
  constrained.

---

## 10. Accessibility findings

Measured on the reachable admin-auth surfaces (`/login`, `/auth/mfa-challenge`).

| # | Check | Result |
|---|---|---|
| 1 | Focus visibility — text inputs | **Pass** — focused input shows a real accent ring: `box-shadow: 0 0 0 2px #4c8b6a` (`--tw-ring-shadow: 0 0 0 calc(2px + 0px) #4c8b6a`) on both `/login` inputs and `#totp-code` |
| 2 | Focus visibility — buttons/links | **Pass** — `outline-style: auto` (1px UA focus ring) while focused |
| 3 | Logical Tab order | **Pass (usable)** — `/login@390`: Google → email → "Forgot password?" → password → Sign in → "Create an account" → (dev portal). `/auth/mfa-challenge`: Verify → recovery toggle → sign-out → (dev portal) → wrap |
| 4 | First Tab stop on challenge page | `Verify` (the code input carries `autoFocus`, so it already owns focus on entry) |
| 5 | Buttons have usable names | **Pass** — "Verify", "Use recovery code", "Lost your device? Use a recovery code", "Use a different account — sign out", "Continue with Google", "Sign in" |
| 6 | Labelled inputs | **Pass** — `#totp-code` ← `<label htmlFor>` "Verification code" (`MfaChallengeForm.tsx:45-47`); `/login` email + password labelled |
| 7 | Heading structure | **Pass** — exactly one `h1` per page on both reachable pages |
| 8 | `lang` attribute | **Pass** — `document.documentElement.lang === "en"` |
| 9 | Dialog semantics | **NOT AUDITED** — no dialogs reachable without the aal2 session |
| 10 | Escape closes applicable overlays | **N/A / observed no-op** — no overlay exists on `/login`; Escape did not navigate or mutate anything (correct) |
| 11 | Focus returns after closing overlays | **NOT AUDITED** — no overlays reachable |
| 12 | Error announcing | **Not triggered** — `role="alert"` exists in source (`MfaChallengeForm.tsx:62`, `:93`), but no invalid submission was made (deliberately, to avoid auth-state churn) |
| 13 | Click-only containers | **Pass (reachable pages)** — every interactive control is a real `<button>`/`<a>`/`<input>`; zero `div`-with-`onClick` controls on `/login` and `/auth/mfa-challenge` |
| 14 | Touch-target minimum (WCAG 2.2 AA 2.5.8, 24×24) | **Finding C1** — three secondary text controls measure **16px tall** (§8). They are standalone, so the inline-in-sentence exception does not apply. Confirmed measurement; low severity; pre-existing. |
| 15 | Next.js dev-tools button in the Tab order | Framework/dev-only artifact (`NEXTJS-PORTAL`, invisible, `outline: none 3px`) — **pre-existing dev noise**, not an application issue, absent from production builds |

---

## 11. Console errors / warnings

Playwright console capture, **whole browser session** (`browser_console_messages` with `all: true`).

| Surface | Console errors | Console warnings | Other |
|---|---|---|---|
| `/login` (all 6 viewports) | **0** | **0** | 2 INFO lines |
| `/auth/mfa-challenge` (all 6 viewports) | **0** | **0** | 2 INFO lines |
| 14 admin-route gated loads + 5 additional gated route loads (18 distinct app paths total) | **0** | **0** | only the same 2 INFO lines |

The entire session produced exactly **two** messages, both framework noise:

```
[INFO] Download the React DevTools for a better development experience: https://react.dev/link/react-devtools
[LOG]  [HMR] connected
```

Neither is an application error. **No application console error or warning was observed on any reachable
surface**, and none was suppressed or filtered to obtain that result — the list above is the complete
unfiltered capture (2 messages total).

**Classification:** the 2 INFO entries are **pre-existing browser/framework noise** (React DevTools hint;
Next.js HMR connection). No application-level console issue exists on the reachable surfaces.

> Limitation: server-side `console.error` output from the *blocked* admin pages could not be observed from the
> browser, because those pages never rendered. Server logs are outside this read-only browser audit's scope.

---

## 12. Functional UI findings

| Area | Status |
|---|---|
| Tables (admin) | **NOT AUDITED** — `/trash`, `/audit-logs`, `/land-registration` unreachable at aal1 |
| Filters / search (admin) | **NOT AUDITED** — same |
| Pagination (admin) | **NOT AUDITED** — same |
| Row actions (admin) | **NOT AUDITED** — same |
| Dialogs / confirmation flows (admin) | **NOT AUDITED** — same |
| Empty states (admin) | **NOT AUDITED** — same |
| Error states (admin) | **NOT AUDITED** — same |
| Loading states (admin) | **NOT AUDITED** — same |
| Money / date formatting | **NOT AUDITED** — no ADMIN financial surface reachable |
| Responsive behaviour of admin tables | **NOT AUDITED** — same |
| Auth-surface flows that *were* exercised | Password login submit → correct MFA routing; recovery-mode toggle present (client-only, deliberately **not** submitted); sign-out control works; Back/Forward works; Escape is a safe no-op; login form validation left untouched |

### 12.1 Why "not audited" ≠ "empty data"

The admin pages are **blocked, not empty**. Read-only row counts taken via `psql` (`SELECT count(*)` only):

| Table | Rows |
|---|---|
| `profiles` | 5 |
| `customers` | 42 |
| `bmr_accounts` | 35 |
| `payments` | 67 |
| `refunds` | 16 |
| `installments` | 1750 |
| `land_registrations` | 3 |
| `deleted_records` (trash) | 2 |
| `audit_logs` | 1091 |
| `notifications` | 40 |
| `development_charges` | 20 |
| `projects` | 11 |
| `properties` | 70 |

No record was created or mutated to produce this inventory — it is a read-only observation of pre-existing
(seeded / prior-batch) data.

---

## 13. Empty-data limitations

**None apply to this batch.**

* The backend **is** populated (§12.1), so the label `NOT VERIFIABLE — database contains no records` is
  **not** correct for any admin page here.
* The correct label for every admin page is **`NOT AUDITED — blocked by the ADMIN MFA gate`** (§4).
* Equally, no populated-data claim is made: no admin table, row action, dialog, filter, pagination or
  confirmation flow was observed rendering at all in this session.
* The two seeded `deleted_records` (trash) rows and 3 `land_registrations` rows are recorded **only** as
  existing data; they were not inspected in the UI and no trash/restore/delete action was attempted.

---

## 14. Authorization observations

| # | Observation | Classification |
|---|---|---|
| 1 | Unauthenticated access to any app path → `/login` (no protected render, no 500, no flash) | **Confirmed correct** |
| 2 | Authenticated ADMIN at aal1 → every app path (admin **and** non-admin) → `/auth/mfa-challenge?next=…`, with `next` preserved and URL-encoded | **Confirmed correct** — the MFA gate runs *before* the role check (`proxy.ts:220-235` precedes `252-259`), i.e. step-up precedes authorization. This is the safe ordering (a STAFF user with a stolen password cannot reach even STAFF pages without the second factor). |
| 3 | `/land-registration`, `/audit-logs`, `/trash` are the only `adminOnly` **nav** items, matching both `ADMIN_ONLY_PATHS` and the `requireAdmin()` page gates | **Confirmed consistent** across `proxy.ts`, `lib/server/auth.ts`, `components/layout/nav.ts` |
| 4 | `/settings` is **STAFF-gated**, not ADMIN-gated — contradicting the batch brief's assumption (verified, not assumed) | **Confirmed by source** (`app/(app)/settings/page.tsx:187` → `requireStaff()`; no `adminOnly` in `nav.ts`; absent from `ADMIN_ONLY_PATHS`) |
| 5 | STAFF-only / admin-only control leakage in the UI | **NOT AUDITED** — no app shell rendered for this ADMIN session. (The MFA gate also intentionally hides role differences at aal1, so this could not even be inferred.) |
| 6 | An ADMIN who loses the TOTP device is fully dependent on the recovery-code path (`MfaChallengeForm.tsx:74-104`) or manual/admin-side recovery; the challenge page offers no self-service re-enroll | Observation (see S2, §20.2) — not exercised, since it would require an auth-state change |
| 7 | Non-existent paths (`/audit`) are masked by the auth redirect rather than 404-ing | Observation (§5.3) |
| 8 | `requireAdmin()` also re-asserts MFA for ADMINs (`lib/server/auth.ts:73-80`), so the gate is defence-in-depth rather than proxy-only | **Confirmed by source** |

No authorization weakening, bypass, role change or permission change was attempted or performed.

---

## 15. Native `<select>` verification

### 15.1 Source-level sweep (required deliverable) — **0 live production native `<select>` elements**

Production source only: `node_modules/`, `.next/`, `.git/`, `.kilo/worktrees/*`, `tests/` and
`test-results/` were **excluded**; `.kilo/worktrees/*` was deliberately **not** treated as production source.

| Script | Purpose | Result |
|---|---|---|
| `tests/batch4c/select-sweep.py` | every `"<select"` token in `.tsx/.ts/.jsx/.js` (comment lines excluded when the line starts with `*`, `//`, `/*`) | 17 hits — **all but one are JSDoc comments that *mention* native `<select>`**; the single real tag is the dead primitive below |
| `tests/batch4c/select-jsx-check.py` | stricter real-JSX-tag detection | 2 hits — one JSDoc comment line (`add-sheet.tsx:403`, prose describing the removed native `<select defaultValue=…>`) and the dead primitive |
| `tests/batch4c/select-dynamic-sweep.py` | `createElement("select")`, `innerHTML`/`dangerouslySetInnerHTML` select injection, `type="select"` | 1 hit — `components/theme/inline-script.tsx:26` (`dangerouslySetInnerHTML` writing the theme CSS bootstrap; **not** a select) |
| `tests/batch4c/select-import-check.py` | does any production file import the `Select` primitive? | **0 imports** |

**The only real `<select>` token in production code:**

* `components/ui/input.tsx:25` — the shared `Select` primitive (`forwardRef` → `<select class={baseField + " h-9 pr-8"}>`).

It is **not a live selector instance**: no production file imports `Select` (only `Field`, `Input`, `Textarea`,
`ActionError` are consumed). Per the batch instruction, this unused primitive was **not removed or
refactored**. The `native <select>` mentions in `status-filter.tsx`, `TrashFilters.tsx`,
`account-settings-workspace.tsx`, `preferences-panel.tsx`, `link-plot-form.tsx`, `add-sheet.tsx`,
`edit-sheet.tsx` and `settlement/form.tsx` are JSDoc prose explaining why a native element was avoided —
documentation, not markup.

### 15.2 Runtime confirmation (live DOM)

| Surface | `document.querySelectorAll("select").length` |
|---|---|
| `/login` @ 1280×800, 1024×768, 390×844, 320×690, 1280×430, 1024×500 | **0** |
| `/auth/mfa-challenge` @ 1280×800, 1024×768, 390×844, 320×690, 1280×430, 1024×500 | **0** |

**Conclusion: 0 live production native `<select>` elements — confirmed at source level and in the live DOM on
every surface reachable in this session.** Admin-route DOMs could not be re-confirmed at runtime this batch
(they were covered by Batch 3D's authenticated sweep, `tests/batch3d/STOP-REPORT.md:40-48`); the source files
for those routes are unchanged since Batch 3D and were re-verified above.

---

## 16. TypeScript result vs baseline

| Step | Command |
|---|---|
| Run | `npx tsc --noEmit` → `tests/batch4c/tsc-batch4c-run.txt` |
| Baseline | `tests/tsc-batch3d-baseline.txt` |
| Compare | `Compare-Object (Get-Content tests/tsc-batch3d-baseline.txt) (Get-Content tests/batch4c/tsc-batch4c-run.txt)` |

Measured results:

| Metric | Run | Baseline | Verdict |
|---|---|---|---|
| Output lines | **61** | 61 | **match** |
| Error entries (`error TS`) | **28** | 28 | **match** |
| `Compare-Object` difference count | — | — | **0 → byte-for-byte identical** |

**Result: identical to the expected baseline (61 lines / 28 error entries); zero differences.** No TypeScript
error was fixed, introduced, or worked around. The tsc output was written only to the permitted artifact path
under `tests/batch4c/`.

---

## 17. Git status before / after

### 17.1 Commands used (read-only)

* Before testing: `git status --short`
* After testing: `git --no-pager status --short` → saved to `tests/batch4c/git-status-after.txt`
* Plus: `git rev-parse HEAD`, `git rev-parse --abbrev-ref HEAD`, `git check-ignore`

### 17.2 Result (identical before and after)

| Metric | Value |
|---|---|
| `git status --short` entries | **169** (same before and after; `git-status-after.txt` = 169 lines) |
| Breakdown | **10 deleted** (` D`), **72 modified** (` M`), **87 untracked** (`??`) |
| HEAD commit | `20f1e2130d9ad904aa152e24f6a5950f3992028a` — **unchanged** (identical to the workspace's recorded `latestGitCommitHash`) |
| Branch | `master` — unchanged |

### 17.3 Evidence that this batch changed nothing in the Git tree

* A repo-wide mtime scan for files modified inside the audit window, excluding `.next/`, `node_modules/`,
  `.git/`, `tests/` and `.kilo/`, returns **0 files**. The newest modified tracked file in that scope
  pre-dates the audit window, i.e. the dirty tree is entirely inherited from earlier batch work.
* The pre-existing dirty tree (Batch 1–4B modifications, the 10 deletions, and ~87 untracked artifacts such
  as `ARCHITECTURE_AUDIT_REPORT.md`, `tsc-*.txt`, `supabase/migrations/00049-00058`, earlier `tests/batch*`
  directories) was **recorded, preserved and neither reverted nor cleaned**.
* The `tests/` tree was scanned separately (`tests/batch4c/mtime-verify-tests.py`) with the **tightest
  defensible cutoff** — this batch's own first artifact (`tests/batch4c/select-sweep.py`) was written at
  `22:51` local, so the scan uses `22:50`: files written after `22:50` local, **excluding**
  `tests/batch4c/`, = **0**. No prior-batch artifact inside `tests/` was created, altered or removed.
  (`tests/batch4a/AUDIT-REPORT.md` carries a `22:43` local mtime — **8 minutes before** this batch's first
  write — written by Batch 4A's own session, whose directory mtime is `22:33`. It is also untracked, so it
  cannot affect Git either way.)
* The only **new** path contributed by this audit is `tests/batch4c/` (untracked), exactly as instructed.
* `.git/` internals may have their stat-cache refreshed by *read-only* Git commands (`status`, `rev-parse`);
  no ref, HEAD, index content, stash or history was mutated — HEAD hash is identical before and after.

### 17.4 Forbidden commands — none executed

No `git add`, `git commit`, `git push`, `git reset`, `git revert`, `git stash`, `git clean`,
`git checkout`, `git restore` or `git switch` was run. No previous batch artifact was altered or removed.

---

## 18. Database mutation confirmation

**ZERO application-data mutations.**

| Check | Evidence |
|---|---|
| Application-data writes during the audit | **None issued.** No `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE` or data-mutating `RPC` was called by this audit — neither from the UI nor from SQL. All SQL executed was `SELECT` / `count(*)`. |
| `public.audit_logs` rows created in the audit window | **0** — `select count(*) from public.audit_logs where created_at > '2026-09-16T16:45:00Z'` → `0`; newest pre-existing row = `2026-09-16 09:25:45Z` (`CREATE`, prior batch). |
| Trash semantics | No record deleted, trashed, restored or purged; `deleted_records` unchanged (2 rows, pre-existing). |
| Settings | No setting, notification preference or permission changed. `/settings` was never rendered (blocked by the MFA gate). |
| Money | No payment, refund, settlement, installment, registration charge or development charge was created, edited or voided; no financial mutation was submitted. |
| Land registration | No registration created or modified; the `/land-registration/new` form was never rendered. |
| MFA / auth state | No factor added/removed/reset/re-enrolled; **no recovery code consumed** (`mfa_recovery_codes` = 42 rows, 40 unused — identical to before the audit); no role or `is_active` change; no auth configuration change. |
| Session artifact | The single side effect is the required password login's session row, which was removed by the application's own sign-out control (§1.3). |

**Confirmation: database mutations = 0.**

---

## 19. Screenshots / artifacts

Everything created by this batch lives under `tests/batch4c/` — the only new path; no production file was
touched. 25 files total; `REPORT.md` is 675 lines / 42,318 bytes.

| Artifact | Purpose |
|---|---|
| `REPORT.md` | This report |
| `login-1280x800.png`, `login-1024x768.png`, `login-390x844.png`, `login-320x690.png`, `login-1280x430.png`, `login-1024x500.png` | `/login` viewport matrix (§7–§9) |
| `mfa-challenge-1280x800.png`, `mfa-challenge-1024x768.png`, `mfa-challenge-390x844.png`, `mfa-challenge-320x690.png`, `mfa-challenge-1280x430.png`, `mfa-challenge-1024x500.png` | `/auth/mfa-challenge` viewport matrix (§7–§9) |
| `login-password-focused-390.png` | Focus-ring evidence on `/login` inputs (§10 #1) |
| `challenge-input-focused-1280.png`, `challenge-focus-input-1280.png` | Focus-ring evidence on `#totp-code` (§10 #1) |
| `tsc-batch4c-run.txt` | Raw `npx tsc --noEmit` output (§16) |
| `git-status-after.txt` | Raw `git status --short` after testing (§17) |
| `admin-surface-sweep.py` | `requireAdmin()` call-site inventory (§2.2) |
| `select-sweep.py`, `select-jsx-check.py`, `select-dynamic-sweep.py`, `select-import-check.py` | Native-`<select>` source sweeps (§15) |
| `mtime-verify.py`, `mtime-verify-tests.py` | Repo-wide and `tests/`-tree mtime scans proving zero files outside `tests/batch4c/` were written (§17.3) |

Playwright browser-session snapshots and console logs were emitted outside the repository tree
(`.playwright-mcp/` does not exist inside the project), so no additional repo artifacts were created.

---

## 20. Exact confirmed bugs

### 20.1 Confirmed

| # | Finding | Evidence | Severity |
|---|---|---|---|
| C1 | **Secondary text controls on the admin-auth surfaces are only 16px tall**, below the WCAG 2.2 AA 2.5.8 minimum target size (24×24 px). Measured: `Lost your device? Use a recovery code` **207×16**, `Use a different account — sign out` **186×16**. Components: `app/auth/mfa-challenge/MfaChallengeForm.tsx:106-114` (`text-xs` mode toggle) and `app/auth/mfa-challenge/page.tsx:77-82` (`text-xs` sign-out). The same `text-xs` pattern exists on `/login` (`Forgot password?`, `Create an account`). | Direct `getBoundingClientRect()` measurements at 1280px and 320px (§8, §10 #14) | Confirmed measurement / **low** severity |

**C1 is the only confirmed defect.** No application console error or warning was observed, no horizontal
overflow occurred at any of the 6 tested viewports, there was no blank screen, no broken redirect, no
hydration/runtime error, no native-select regression and no TypeScript regression.

### 20.2 Suspected

| # | Finding | Why it is only suspected |
|---|---|---|
| S1 | `Forgot password?` sits *between* the email and password fields in the `/login` Tab order, which is unusual for a form. | Observed via Tab traversal only; cannot be judged a defect without design intent. Not verified as a bug. |
| S2 | An ADMIN who loses their TOTP device has no self-service re-enroll path on the challenge page — they depend on the recovery-code path or manual admin intervention. | Source inspection: the re-enroll branch exists only in `app/auth/mfa-enroll/page.tsx:52-64` and only for a *stale marker*, not for "lost device". Not exercised (would require an auth-state change), so not confirmed. |

### 20.3 Not Verifiable

| # | Item | Why not verifiable |
|---|---|---|
| NV1 | Admin table / filter / search / pagination / row-action / dialog / confirmation / empty-state / error-state / loading-state behaviour, money & date formatting, sidebar active state, PageHeader, mobile drawer on admin routes | The ADMIN session cannot pass the MFA gate; only an MFA bypass (forbidden) would expose these. This is a **reachability** limitation, **not** an empty-database limitation — the DB is populated (§12.1). |
| NV2 | ADMIN-vs-STAFF control leakage in the UI | No app shell rendered for this ADMIN session; the MFA gate also keeps role differences invisible at aal1. |
| NV3 | Dialog semantics, Escape-to-close overlays, focus restoration after closing an overlay | No dialog/overlay is reachable on the auth surfaces. |
| NV4 | Zoom / text-scaling behaviour | Not exercised in this batch. |

### 20.4 Not Audited

Every ADMIN-gated application route listed in §4 (19 entries), plus all admin dialogs/flows — **not audited**
solely because of the MFA STOP condition (§0). Per the batch rules, this limitation is **not** reported as a
bug.

---

## Final classification summary

* **Confirmed:** 1 low-severity accessibility measurement (**C1**). Everything else examined on the reachable
  surfaces passed — 0 console errors/warnings, no horizontal overflow across 6 viewports, correct
  `next`-preserving redirect behaviour on all 25 route probes (18 authenticated + 7 anonymous), visible focus
  rings, one `h1` per page, no
  click-only controls, **0 live native `<select>` elements**, TypeScript baseline byte-identical.
* **Suspected:** 2 items (**S1** Tab-order nuance, **S2** no self-service re-enroll from the challenge page).
* **Not Verifiable:** 4 items (**NV1–NV4**) — reachability-limited, not data-limited.
* **Not Audited:** all ADMIN-gated routes and admin UI flows — blocked by the ADMIN MFA gate (§0, §4).

## Safety statement

* Production source files changed: **0** — proved by a repo-wide mtime scan (§17.3); no write targeted any
  path outside `tests/batch4c/`.
* Database mutations: **0** (§18).
* Git mutations: **0** — HEAD still `20f1e2130d9ad904aa152e24f6a5950f3992028a`; no
  add/commit/push/reset/revert/stash/clean/checkout/restore/switch (§17.4).
* MFA: not bypassed, disabled, reset or re-enrolled; no recovery code consumed; no credential invented; no
  account created; no role or `is_active` change; no authentication configuration modified.
* Scope: not expanded — nothing was fixed, and no out-of-scope code (e.g. the unused `Select` primitive) was
  refactored.

**Batch 4C status: STOPPED at the admin MFA gate, with all non-MFA-gated read-only QA completed and reported.**

---

## Appendix A — reproduction commands

```powershell
# 1. Admin account + MFA state (read-only)
docker exec supabase_db_real-estate-management-system psql -U postgres -d postgres -tAc `
  "select u.email, p.role, p.is_active, p.mfa_enrolled_at from auth.users u join public.profiles p on p.id=u.id order by p.role, u.email"

# 2. Admin-route inventory (source)
python tests/batch4c/admin-surface-sweep.py

# 3. Native <select> sweeps (source)
python tests/batch4c/select-sweep.py
python tests/batch4c/select-jsx-check.py
python tests/batch4c/select-dynamic-sweep.py
python tests/batch4c/select-import-check.py

# 4. TypeScript baseline comparison
npx tsc --noEmit 2>&1 | Out-File tests/batch4c/tsc-batch4c-run.txt
Compare-Object (Get-Content tests/tsc-batch3d-baseline.txt) (Get-Content tests/batch4c/tsc-batch4c-run.txt)

# 5. Git state (read-only)
git --no-pager status --short | Out-File tests/batch4c/git-status-after.txt
git rev-parse HEAD     # 20f1e2130d9ad904aa152e24f6a5950f3992028a

# 6. DB mutation check (read-only)
docker exec supabase_db_real-estate-management-system psql -U postgres -d postgres -tAc `
  "select count(*) from public.audit_logs where created_at > '2026-09-16T16:45:00Z'"
```

## Appendix B — root cause of the stop (and options for a future batch)

All ADMIN accounts on this instance were enrolled with TOTP by earlier batches, and the only copy of the
enrollment secret (`scripts/_mfa_secret.txt`, referenced by `tests/batch3d/STOP-REPORT.md:50`) is **not
present on this machine**. `proxy.ts:230-234` therefore routes every app path to `/auth/mfa-challenge` for
these accounts. Without that secret, the only remaining ways in are consuming a recovery code or
re-enrolling — both authentication-state mutations, both explicitly forbidden here. The correct outcome is
therefore the STOP + NOT AUDITED declaration in §0/§4, not an MFA bypass.

**Options for a future batch (each requires explicit authorization — none was applied):**

1. Supply the existing TOTP secret (or a current 6-digit code) to the auditor.
2. Grant a mutation waiver for consuming exactly one recovery code.
3. Authorize a dedicated, non-MFA-enrolled ADMIN test account for read-only QA.