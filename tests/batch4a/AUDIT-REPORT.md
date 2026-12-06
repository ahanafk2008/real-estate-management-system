# BATCH 4A — FRONTEND UI AUDIT REPORT

Meridian Real Estate OS · audit-only batch · date: 2026-09-16
All findings below are read-only observations. **Zero production files changed.**

---

## 1. Dev server

- **Status: running** — Next.js 16.3.1 (Turbopack) dev server, **port 3000**, PID 31960, started 2026-09-16 18:50.
- No startup was needed; an existing server from a previous session was already listening. `dev.log` confirms: "Another next dev server is already running … access the existing server at http://localhost:3000".
- No startup issues; no code/config changes were made.

## 2. Working tree

`git status --short` recorded before any audit action (20 modified production files + 1 deleted action + 14 deleted `loading.tsx` files + many untracked test artifacts/migrations). All pre-existing, intentional (Batches 1–3 + settlement work). Untouched. `git rev-parse HEAD` = `20f1e2130d9ad904aa152e24f6a5950f3992028a` (master).

## 3. TypeScript

- `npx tsc --noEmit` → **61 output lines / 28 error entries**.
- Compared byte-for-byte against `tests/tsc-batch3d-baseline.txt`:
  **PASS — byte-identical to Batch 3D baseline.**
- Nothing fixed (verification only).

## 4. Authentication / session

- The browser initially held a **stale partial (AAL1) admin session** that middleware forced to `/auth/mfa-challenge` on every route. Completing it requires the TOTP secret, which was persisted (by a previous batch) at `scripts/_mfa_secret.txt` and **no longer exists anywhere in the workspace**; no TOTP secret is seeded in `supabase/migrations/*` or `supabase/seed/*`. MFA was **not** bypassed.
- The app's own "Use a different account — sign out" control on the challenge page was used to release the unusable partial session (no account/credential/factor changes).
- Signed in with the repo-documented development account `staff@rems-dev.test` / `password123` (documented in `supabase/seed/seed.sql:37` and used by existing E2E tests, e.g. `scripts/e2e-mfa-auth-matrix.py:363` "demo STAFF email login reaches dashboard (no MFA)"). No credentials invented, no state changed.
- Admin-only routes were **not audited** (see §6 limitation table).

## 5. Dropdown migration

- Confirmed during this audit: **0 live production native `<select>` instances.** The only `<select>` rendered by production code lives inside the unused `Select` export of `components/ui/input.tsx` (lines 22–30), which is dead shared infrastructure — reported in §16, not modified.
- Stale worktree copies of pre-migration native `<select>` implementations still exist under `.kilo/worktrees/*` (e.g. `.kilo/worktrees/dapper-math/components/bmr/create-wizard.tsx`, `link-plot-form.tsx`, `settlement/form.tsx` etc.). They are outside the production tree. Reported only; **not pruned**.

## 6. Routes audited

Browser-verified with the live app (STAFF session), at 1280 and 320 minimum, most at all matrix sizes:

| Route | Result |
|---|---|
| /dashboard | audited |
| /customers | audited; /customers/new → admin-only redirect (NOT AUDITED for admin) |
| /bmrs | audited; /bmrs/new → admin-only redirect (NOT AUDITED) |
| /properties | audited; /properties/new → admin-only redirect (NOT AUDITED) |
| /projects | audited |
| /financial/payments | audited; /payments/new → admin-only redirect (NOT AUDITED) |
| /financial/installments, /dev-charges, /registration-charges, /refunds, /settlements | audited; their /new routes are admin-only per `requireAdmin()` pattern (NOT AUDITED) |
| /land-registration, /land-registration/new | admin-only (`requireAdmin()`) → redirect (NOT AUDITED) |
| /documents | audited |
| /audit-logs | admin-only → redirect (NOT AUDITED) |
| /trash | admin-only → redirect (NOT AUDITED) |
| /settings, /settings/notifications | audited |
| /account | audited (staff view) |
| /search?q=… | audited |
| /login, /auth/mfa-challenge | audited (login layout + challenge page structure) |
| /signup, /forgot-password, /reset-password | not individually inspected |
| /bmrs/[id], /properties/[id], /projects/[id] | **NOT AUDITED — no data exists** (empty database) |

**Major audit limitation:** the local database currently contains **zero business data** (dashboard: 0 customers / 0 BMRs / 0 plots / ৳0; every list page empty). Therefore data-dependent UX — populated tables, row actions, pagination, dense columns, money formatting with real values, detail pages, dialogs/sheets with real payloads, wizard steps — could not be browser-verified. Those areas are listed as **SUSPECTED / not verifiable this batch**.

## 7. Browser matrix

Actually tested (interactive, read-only):

- **1280×800** — all staff-accessible routes (sweep + interaction probes).
- **1024×640** — GlobalSearch interaction; settings at 1024×500.
- **390×844** — drawer nav, bell popover, header, form gating, /account, screenshots.
- **320×690** — full 23-route sweep, zero horizontal overflow everywhere.
- **Constrained heights:** 1280×430 (dashboard, screenshot), 390×500 (bmrs, screenshot), 1024×500 (settings, screenshot).

## 8. Confirmed findings

### [P1] Payments nav item highlights on every /financial/* route (two active items at once)
- Route: /financial/installments, /financial/dev-charges, /financial/registration-charges, /financial/refunds, /financial/settlements
- File: `components/layout/AppShell.tsx` — `isItemActive`, line 33: `if (item.href === "/financial/payments" && active.startsWith("/financial/"))`
- Viewport: 1280 (browser-confirmed on every financial sub-route)
- Problem: the sidebar highlights **"Payments" in addition to** the route's own item (e.g. Installments + Payments both active). The generic rule predates the sub-items and now double-highlights.
- Evidence: browser probe of `bg-accent-wash` sidebar links per route → /financial/installments ⇒ `["Payments","Installments"]`; /financial/registration-charges ⇒ `["Payments","Registration Charges"]`.
- User impact: the active-location cue (accent bar) is misleading on 5 of the most-used pages.

### [P1] Global search is entirely absent on mobile (<768px)
- Route: all routes (mobile)
- File: `components/layout/AppShell.tsx:440` — `<div className="hidden max-w-[380px] flex-1 md:block"><GlobalSearch/></div>`
- Viewport: 390×844, 320×690 (browser-confirmed: 0 visible search inputs/affordances in the header; the drawer contains none either)
- Problem: the universal header search (combobox + Ctrl+K + /search) is the primary cross-entity search; on phones it does not render and there is no substitute trigger.
- Evidence: browser probe `header input, header [role=search]` → 0 visible at 390/320; source line above.
- User impact: mobile users cannot search across entities; they must visit each list page's local search. Inconsistent with the universal-search product direction.

### [P2] Header page-title falls back to "Real Estate OS" on two real routes
- Routes: /financial/registration-charges, /search
- File: `components/layout/AppShell.tsx:212-241` — `ROUTE_TITLES` has no entry for either path; `getRouteMeta` fallback `title: "Real Estate OS"`.
- Viewport: 1280 (browser-confirmed; banner H1 = "Real Estate OS"; screenshot `regcharges-banner-fallback-1280.png`)
- Problem: top-bar H1 shows the brand name instead of the page name, unlike every other route.
- User impact: location disorientation on a heavily used financial page.

### [P2] Two H1 elements per page (banner H1 + page-content H1)
- Routes: nearly every page (verified: /customers, /bmrs, /properties, /projects, all 6 financial lists, /documents, /settings, /account, /search; /dashboard correctly has only one)
- Files: `components/layout/AppShell.tsx:435` (banner `<h1>{meta.title}</h1>`) + `components/ui/page-header.tsx:45` (page `<h1>`)
- Viewport: all (structural; browser-verified via `document.querySelectorAll("h1")` → 2)
- Problem: duplicate H1s; on /financial/registration-charges and /search the two H1s even disagree ("Real Estate OS" vs "Registration Charges"/"Search").
- User impact: weakens the document outline for screen-reader users.

### [P2] Filter chips are ~24px tall — undersized touch targets
- Routes: /bmrs, /financial/payments (same chip pattern across financial list filters)
- Files: `app/(app)/bmrs/page.tsx` (chip class `rounded px-3 py-1 text-xs font-medium`) and financial list pages
- Viewport: 390×500 (browser-measured chip height = 24px; screenshot `bmrs-390x500.png`)
- Problem: All/Active/Cancelled(/Bounced) chips are 24px tall — well under the 44px touch guideline; easy to mis-tap.
- User impact: friction for every mobile filter change.

### [P3] No Account entry point in the mobile drawer; user menu hidden below lg
- File: `components/layout/AppShell.tsx:450-457` (user menu `hidden lg:block`); drawer (377–415) has links + Sign out but no Account link
- Viewport: 390×844 (browser-confirmed: drawer hrefs contain no `/account`)
- Problem: on mobile, Account requires drawer → Settings → "Open Account Settings" (3 taps through an unrelated page).
- User impact: deep, unexpected path to a common destination.

### [P3] Brand mark is a hidden reload button (plus a click-div without role)
- File: `components/layout/AppShell.tsx:16-28` (`BrandMark` button, visible text "RE", aria-label "Reload page") and line 339 (`<div onClick={() => window.location.reload()}>` wrapping brand + text)
- Viewport: 1280 (browser-confirmed)
- Problem: the logo-looking "RE" tile reloads the page; the wrapping `<div onClick>` is not keyboard/AT accessible and duplicates the action; visible text contradicts the accessible name.
- User impact: confusing affordance; minor accidental-reload risk.

### [P3] No prefers-reduced-motion guard for animations
- File: `app/globals.css` — `fade-in/out`, `slide-up/down`, `fade-up`, `slide-in-right/out-right`, `scale-in` keyframes + the `page-enter` wrapper (AppShell.tsx:462) with no `@media (prefers-reduced-motion: reduce)` override (grep-confirmed absent).
- Viewport: all
- Impact: mild comfort concern; animations are short/subtle.

### [P3] Admin-only routes redirect STAFF silently to /dashboard
- Routes: /customers/new, /bmrs/new, /properties/new, /financial/*/new, /land-registration*, /audit-logs, /trash
- File: `lib/server/auth.ts` `requireAdmin()` (redirect) used by those pages
- Viewport: 1280 & 390 (browser-observed URL flip with no message)
- Impact: small confusion; acceptable as a security redirect; listed for completeness.

## 9. Suspected findings (NOT verified this batch)

1. **Populated-table UX** (density, truncation, sticky header, row actions, pagination) — unverifiable with an empty database. Source shows consistent `<th>` alignment; nothing confirmable in browser.
2. **Money readability/status pills on financial tables** (`StatusPill`, `MethodTag`, `formatTaka`) — no real rows to inspect.
3. **Dialogs/sheets** (record-payment sheet, installment-details dialog, registration edit sheet, Meridian dropdown listboxes) — cannot be opened without data; Batches 2A–3D each had dedicated browser verification, so risk is low.
4. **Empty-state CTA symmetry** — list empty states show text + local search; the primary CTA lives in the header actions area (admin-only). Judgement call, not a defect.
5. Documents ADMIN flows (upload/download reliability) — staff view only.

## 10. Accessibility findings

Good (browser-verified):
- Mobile drawer: `role="dialog"`, `aria-modal`, `inert` when closed, Escape closes, **focus returns to the trigger**.
- GlobalSearch: `role=combobox`, `aria-expanded`, `aria-controls`, `aria-autocomplete=list`, `aria-activedescendant`, `role=listbox` + `role=option`, loading spinner, distinct error and empty states, Escape closes (focus stays in input), Enter routes to /search.
- Notification bell popover: `visibility:hidden` when closed; Escape closes; fits the 390px viewport (351px wide).
- Keyboard focus shows a visible outline; `Button` uses `focus-visible:outline-2`.
- `Field` labels are real `<label>`s wired to inputs.

Issues: duplicate H1s (P2), wrong banner H1 on two routes (P2), BrandMark div-with-onClick + name mismatch (P3), no reduced-motion support (P3). Not a full WCAG certification.

## 11. Responsive/mobile findings

- **Zero horizontal overflow at 320/390 on every staff-accessible route** (measured `scrollWidth - clientWidth = 0` across the full sweep).
- Constrained heights (1280×430, 1024×500, 390×500): no clipped header elements, no horizontal scroll.
- Confirmed mobile problems: no global search (P1), 24px filter chips (P2), Account path depth (P3), theme switcher hidden in header <sm (mitigated: /settings → Appearance).
- Drawer nav is genuinely usable: 13 links, sectioned, active state, Escape + backdrop close, focus return.

## 12. Financial UX findings

Structurally sound at list level: consistent FilterBar + status chips + local SearchBar + result counts + sensible empty states ("No payments found", "0 active settlements · completed BMRs", "No BMR accounts found / Try a different search or filter."). Loading handled by `app/(app)/financial/loading.tsx` (per-page `loading.tsx` files intentionally consolidated in the working tree).

Not verifiable this batch (empty DB): money formatting in context, status-pill colors with real states, pagination, row actions, details dialogs, wizard flows. Confirmed navigation issues on financial routes: P1 double-highlight (§8) and P2 banner fallback on /financial/registration-charges.

## 13. Account/Settings findings

- /settings (staff): Personal/Account, Appearance (Light/Dark/System), Security, Notification delivery, Data & Records, System — coherent; the only mobile path to both theme and Account.
- /account loads at 390 ("Account Settings"); /settings/notifications reachable; settings deep-links into `/account?section=security|activity`.
- Note: /settings is a static hub while /account is a URL-driven section workspace — visually different "System" areas, not harmful.

## 14. Search findings

- Header GlobalSearch (desktop ≥768px): debounced (250ms) server-action search with stale-request protection; grouped results with totals; "See all results for …" → `/search?q=`; ArrowUp/Down + aria-activedescendant; Enter opens the highlighted row; Escape closes; Ctrl+K and "/" focus the input from any route; error state distinct from empty state. Well-built.
- `/search?q=` renders grouped results with "No results for …" empty state (verified with "test" and "asif").
- Gaps (confirmed): no mobile entry point (P1); banner H1 fallback on /search (P2).
- List pages keep their own local SearchBar (GET form, hidden fields preserve filters) — consistent across customers/bmrs/financial lists.

## 15. Consistency findings

- Payments double-highlight (P1) — the one real navigation inconsistency.
- Route-title fallback (P2) — page-header inconsistency.
- Filter chips identical style across /bmrs and financial lists (good); status-filter options differ per route by design.
- Empty-state wording varies ("No customers found" vs "0 charges" vs "No installments") — count-first vs No-first phrasing; cosmetic only, do not abstract (P3).
- Buttons/inputs consistent (h-8/h-9 buttons, h-9 13px inputs); page headers consistent (26px serif H1).
- /dashboard is the only page whose title is not repeated inside main — the correct odd one out.

## 16. Dead/unused UI candidates

- **`components/ui/input.tsx` `Select` export (lines 22–30) — Candidate cleanup, separate task.** Grep confirms **no production file imports `Select` from `@/components/ui/input`**; it is the only remaining `<select>` renderer in the tree. NOT modified.
- **`.kilo/worktrees/*` stale pre-migration native `<select>` implementations** (dapper-math, helix-freeze, royal-swoop, sumptuous-calliandra copies of the BMR wizard, settlement form, registration sheets, etc.) — repository-cleanup task, NOT pruned.
- No other dead UI found in the production tree during this audit.

## 17. Console findings

Fresh loads of /dashboard, /customers, /financial/payments, /financial/settlements, /financial/registration-charges, /settings, /account, /search?q=test, /login at 1280: **zero console errors, warnings, or page errors** (listener capture). No hydration warnings. No reproducible pre-existing issues observed.

## 18. Recommended next batches (not implemented)

**Candidate A — "Payments-only financial highlight fix"**
- Problem: [P1] "Payments" is highlighted on every /financial/* sub-route (AppShell `isItemActive`).
- Route: all /financial/* except /financial/payments
- Files: `components/layout/AppShell.tsx` only (line 33).
- Why it matters: the sidebar is the primary location cue; double-highlight misleads on 5 of the most-used pages.
- Scope: delete/replace one line in `isItemActive` (generic `/financial/` rule → exact payments match; the payments route keeps highlighting through the specific rules).
- Must NOT touch: nav.ts, ROUTE_TITLES, dropdown components, any financial page.
- Browser QA: 1280 + 390: visit all 6 financial routes; assert exactly one `bg-accent-wash` sidebar link each; /financial/payments still highlights; mobile drawer same.

**Candidate B — "Mobile global search entry point"**
- Problem: [P1] no search affordance on phones; product direction is universal header search.
- Route: all (mobile <768px)
- Files: `components/layout/AppShell.tsx` (header block ~line 440); optionally `components/ui/page-header.tsx` (GlobalSearch already takes `className`).
- Why it matters: makes the universal-search direction real on mobile; single tightly-scoped component change.
- Scope: smallest version — a `md:hidden` search icon button that opens the same search experience or routes to `/search` with focus; no redesign.
- Must NOT touch: GlobalSearch internals (combobox/listbox/shortcuts), /search page, server actions.
- Browser QA: 390 + 320: button visible, opens/routes to search, Escape/back behaves, no overflow at 320.

**Candidate C — "Route-title fallback + H1 duplication fix"**
- Problem: [P2] "Real Estate OS" banner H1 on /financial/registration-charges and /search; [P2] duplicate H1 on almost every page.
- Routes: /financial/registration-charges, /search (fallback); all list pages (H1).
- Files: `components/layout/AppShell.tsx` (add 2 ROUTE_TITLES entries; demote/remove the banner H1 — e.g. `<p>` or `role="heading" aria-level=2`).
- Why it matters: correct document outline for AT users; correct location text on a core financial page.
- Scope: ROUTE_TITLES additions are trivial and isolated; banner H1 change is one element in AppShell.
- Must NOT touch: page components, PageHeader API, search internals.
- Browser QA: 1280 + 390: h1-count = 1 per page; banner text correct on /financial/registration-charges and /search; /dashboard unchanged; /search keyboard flow unaffected.

(No ranking implied; each is independently testable.)

## 19. Database / data mutations

**Zero.** No form submitted, no record created/edited/deleted/restored, no settings changed, no MFA/auth changes, no SQL executed. Read-only browsing only.

## 20. Git mutations

**Zero.** No add/commit/push/reset/revert/stash/clean/checkout/restore/switch performed.

## 21. Production files changed

**Zero.** Only the artifacts below were created.

## 22. Artifacts

- `tests/batch4a/AUDIT-REPORT.md` (this file)
- `tests/batch4a/baseline-tsc.txt` (61-line tsc output, verification)
- `tests/batch4a/regcharges-banner-fallback-1280.png`
- `tests/batch4a/customers-empty-390.png`
- `tests/batch4a/bmrs-390x500.png`
- `tests/batch4a/dashboard-1280x430.png`




