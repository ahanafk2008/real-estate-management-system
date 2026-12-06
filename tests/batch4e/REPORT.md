# BATCH 4E — ROUTE TITLES + DUPLICATE H1 FIX — REPORT

Date: 2026-09-17
Scope: Frontend-only, minimal. Missing route-title mappings for `/financial/registration-charges` and `/search`, plus the shared banner/PageHeader duplicate-`<h1>` hierarchy. No database mutations, no git mutations, no backend/service/repository/action changes.

---

## 1. Root cause of both title issues (Confirmed)

**File: `components/layout/AppShell.tsx` (pre-edit lines 212–244)**

1. `ROUTE_TITLES` enumerated every route by prefix (`/customers`, `/financial/payments`, `/financial/settlements`, …) but had **no entry matching** `/financial/registration-charges` or `/search`.
2. `getRouteMeta(pathname)` therefore fell through to the hardcoded fallback `{ eyebrow: "Meridian", title: "Real Estate OS", search: "Search…" }`, so the banner rendered the generic brand string **"Real Estate OS"** on exactly those two routes (matches Batch 4A P2 finding). Batch 4A's reported line numbers were verified against the current file, not assumed.
3. Duplicate `<h1>` root cause: the banner title was rendered as an `<h1>` (AppShell.tsx:466) **and** the shared `PageHeader` (`components/ui/page-header.tsx:45`) also renders `<h1>` → 2 `<h1>` elements on every `PageHeader` page (Batch 4A browser-confirmed; re-confirmed structurally here).

## 2. Files inspected

- `components/layout/AppShell.tsx` — `ROUTE_TITLES`, `getRouteMeta`, banner JSX, mobile drawer, mobile search (Batch 4D), `isItemActive` (Batch 4B)
- `components/ui/page-header.tsx` — `PageHeader` (`<h1>` at line 45), `SearchBar`, `GlobalSearch` (Batch 4D), `Tabs`
- `app/(app)/financial/registration-charges/page.tsx` — uses `PageHeader title="Registration Charges"`
- `app/(app)/search/page.tsx` — uses `PageHeader title="Search"`, grouped `<h2>` results, empty state
- `app/(app)/dashboard/page.tsx` + `components/dashboard/hero.tsx` — dashboard has **no** `PageHeader`; hero renders no heading at all
- Production `<h1>` census (grep, worktrees excluded): `app/(app)` pages, `components/bmr/bmr-header.tsx` (own h1 for `/bmrs/[id]`), `components/account/account-settings-workspace.tsx` (own h1 "Account Settings" for `/account`), `components/ui/card.tsx` (`CardHeader` = `<h2>`), `components/property/property-card.tsx` (`<h3>`), auth pages (outside AppShell), `lib/server/email.ts` (irrelevant)
- `components/layout/nav.ts` — section labels (eyebrow conventions)
- `app/globals.css` — **no** `h1`/heading selectors (banner tag swap cannot change styling)

Full per-route audit (39 routes under `app/(app)`; an initial PowerShell scan was invalidated by `[id]` wildcard paths and was redone with `-LiteralPath`):

| Routes | Own page-level `<h1>` source |
|---|---|
| 35 routes (all list/new/detail/settings/ownership/documents/trash/search/registration-charges…) | `PageHeader` |
| `/bmrs/[id]` | `BmrHeader` (`<h1>` BMR xxx) |
| `/account` | `AccountSettingsWorkspace` (`<h1>` "Account Settings") |
| `/dashboard` | **none** — banner `<h1>` was its only h1 |

**Consequence:** demoting the banner alone would have left `/dashboard` with **zero** `<h1>`s (a regression of its currently-correct single h1 noted in Batch 4A). This drove the dashboard change in §5.

## 3. Files changed

Production (2 — both were already `M` in the working tree before this batch from earlier batches; all edits additive):

1. `components/layout/AppShell.tsx`
2. `app/(app)/dashboard/page.tsx`

Test artifacts (new): `tests/batch4e/` (this report, screenshots, tsc capture). Nothing else.

## 4. Exact route-title changes

Added two entries to `ROUTE_TITLES` (existing naming conventions; dev-charges/search-page phrasing reused, no new terminology):

```diff
   { test: (p) => p.startsWith("/financial/dev-charges"), eyebrow: "Financial", title: "Development Charges", search: "Search development charges…" },
   { test: (p) => p.startsWith("/financial/refunds"), eyebrow: "Financial", title: "Refunds", search: "Search refunds…" },
+  { test: (p) => p.startsWith("/financial/registration-charges"), eyebrow: "Financial", title: "Registration Charges", search: "Search registration charges…" },
   { test: (p) => p.startsWith("/financial/settlements"), eyebrow: "Financial", title: "Settlements", search: "Search settlements…" },
   ...
   { test: (p) => p.startsWith("/settings"), eyebrow: "System", title: "Settings", search: "Search settings…" },
   { test: (p) => p.startsWith("/account"), eyebrow: "System", title: "Account", search: "Search account…" },
+  { test: (p) => p === "/search", eyebrow: "Workspace", title: "Search", search: "Search customers, BMRs, plots…" },
 ];
```

- Titles match each page's own `PageHeader` title ("Registration Charges", "Search").
- Eyebrows reuse existing labels ("Financial", "Workspace").
- `meta.search` (header GlobalSearch placeholder) reuses existing strings ("Search registration charges…" mirrors "Search development charges…"; "Search customers, BMRs, plots…" is the existing dashboard placeholder).
- All 24 pre-existing entries byte-identical; entries only appended, no pre-existing `test` can shadow or be shadowed by the new ones (no generic `/financial/` rule exists — Batch 4B removed it).

## 5. Exact H1/semantic change

**Preferred structure confirmed against the actual component tree**: banner = chrome (non-heading), `PageHeader` = primary page `<h1>`. Feasible for 38/39 routes; `/dashboard` was the sole route whose only h1 was the banner, so it received its own page heading.

1. **`components/layout/AppShell.tsx`** (banner, one element):

```diff
-            <h1 className="truncate font-serif text-[15.5px] leading-tight text-foreground min-[400px]:text-[17.5px] sm:text-[19px]">
+            <p className="truncate font-serif text-[15.5px] leading-tight text-foreground min-[400px]:text-[17.5px] sm:text-[19px]">
               {meta.title}
-            </h1>
+            </p>
```

Identical classes; Tailwind preflight zeroes heading/paragraph margins, and no CSS targets `h1` → pixel-identical rendering. Banner text stays fully visible (never removed). The banner is contextual route chrome; the page's own `PageHeader`/record heading remains the single primary `<h1>`.

2. **`app/(app)/dashboard/page.tsx`** (required so `/dashboard` keeps exactly one `<h1>`):

```diff
+      {/* Page heading (single h1 for the document outline) */}
+      <PageHeader title="Dashboard" />
+
       {/* Hero */}
       <HeroPanel>
```

`PageHeader` itself is unchanged (its `<h1>` untouched) and behaves identically for all callers. No ARIA hacks (no `sr-only`/`role="heading"` shims), no heading system added.

## 6. `/financial/registration-charges` result — Confirmed

- Banner: `FINANCIAL` eyebrow + **"Registration Charges"** (was "Real Estate OS"). Header GlobalSearch placeholder now "Search registration charges…".
- `<h1>` count: **1** — text: **"Registration Charges"** (PageHeader).
- Page content unchanged (search bar, All/Active/Voided chips, "0 charges", empty state).
- Sidebar: "Registration Charges" correctly highlighted.

## 7. `/search` result — Confirmed

- Banner: `WORKSPACE` eyebrow + **"Search"** (was "Real Estate OS").
- `<h1>` count: **1** — text: **"Search"**; subtitle/empty state intact; result groups are `<h2>` (h1 → h2 hierarchy preserved).
- `/search?q=BMR` (read-only GET): 1 h1, subtitle "Results for …", clean no-results state, banner "Search".

## 8. Representative route results — all Confirmed

| Route | Banner | `<h1>` count | `<h1>` text |
|---|---|---|---|
| `/dashboard` | Dashboard | 1 | Dashboard (new PageHeader) |
| `/customers` | Customers | 1 | Customers |
| `/bmrs` | BMR Accounts | 1 | BMR Accounts |
| `/properties` | Properties | 1 | Properties |
| `/financial/payments` | Payments | 1 | Payments |
| `/financial/installments` | Installments | 1 | Installments |
| `/financial/dev-charges` | Development Charges | 1 | Development Charges |
| `/financial/registration-charges` | Registration Charges | 1 | Registration Charges |
| `/financial/refunds` | Refunds | 1 | Refunds |
| `/financial/settlements` | Settlements | 1 | Settlements |
| `/search` | Search | 1 | Search |
| `/search?q=BMR` | Search | 1 | Search |

**Structural coverage (all 39 `(app)` routes):** 35 use `PageHeader` (single h1), `/bmrs/[id]` uses `BmrHeader`'s own h1, `/account` uses `AccountSettingsWorkspace`'s own h1, `/dashboard` now has its PageHeader h1 → every route has exactly one h1. Browser-verified subset: the 12 routes above; detail routes verified structurally.

## 9–10. H1 verification summary

Every browser-tested route: **exactly 1 rendered `<h1>`** (counts and texts in §8). No empty headings; no hidden templates counted; heading hierarchy logical (h1 page title → h2 `CardHeader`/search-result groups → h3 property cards).

## 11. Desktop results (1280, 1024) — Confirmed

At 1280 and 1024, for `/financial/registration-charges`, `/search`, `/dashboard`, `/financial/payments`: h1 count = 1, banner correct, **no horizontal overflow** (scrollWidth ≤ clientWidth), banner title readable, PageHeader/hero visually correct (see `*-1280.png`).

## 12. Mobile results (390, 320) — Confirmed

- 390 and 320 for the same 4 routes: h1 count = 1, banner correct, **no horizontal overflow**, no clipping/unexpected wrapping, title readable (`search-mobile-390.png`, `reg-charges-mobile-320.png`).
- Mobile drawer regression: opens at 390 with 13 nav links, Escape closes, no overflow — unaffected.

## 13. Constrained-height results (1280×430, 1024×500) — Confirmed

All 4 routes at both constrained sizes: h1 = 1, correct titles, no horizontal overflow; page scrolls vertically as designed; banner and PageHeader remain correct (`dashboard-constrained-1280x430.png`).

## 14. Accessibility results

- Exactly one `<h1>` per tested page; banner title is now non-heading chrome.
- Heading hierarchy logical on every checked page (h1 → h2 cards/groups; `/search` groups are `<h2>`).
- Focus visibility intact: `SearchBar` input shows visible focus ring (accent border + ring) — unchanged styles.
- PageHeader controls/actions untouched; Batch 4D focus management verified (mobile search trigger regains focus after Escape).
- No ARIA hacks introduced; the banner is honest non-heading text and `meta.eyebrow` remains a `<p>`.
- Screen-reader page-title structure: page h1 = actual page title (not the duplicated 19px chrome string).

## 15. Console results

Full session across all fresh loads of every tested route/viewport: **0 errors, 0 warnings**. Only 2 informational framework messages (React DevTools suggestion; `[HMR] connected`) — not application errors. Nothing suppressed.

## 16. ESLint results

`npx eslint components/layout/AppShell.tsx 'app/(app)/dashboard/page.tsx'` → **0 errors, 0 warnings**. No unrelated lint fixes made.

## 17. TypeScript comparison

`npx tsc --noEmit` → `tests/batch4e/tsc-after.txt`: **61 lines / 28 `error TS` entries — byte-identical to `tests/tsc-batch3d-baseline.txt`** (Compare-Object: no differences). All baseline errors unchanged; no new errors.

## 18. Batch 4B regression — Confirmed intact (not modified)

`isItemActive` untouched. Sidebar active link (`bg-accent-wash`) per route:

| Route | Active sidebar link(s) |
|---|---|
| `/financial/payments` | `/financial/payments` only ✔ |
| `/financial/installments` | `/financial/installments` only ✔ |
| `/financial/dev-charges` | `/financial/dev-charges` only ✔ |
| `/financial/registration-charges` | `/financial/registration-charges` only ✔ |
| `/financial/refunds` | `/financial/refunds` only ✔ |
| `/financial/settlements` | `/financial/settlements` only ✔ |

Payments never becomes active on unrelated financial routes.

## 19. Batch 4D regression — Confirmed intact (not modified)

At 390 and 320, visible header controls (left→right): **Open menu → Notifications → Search**; user menu/avatar control **not** visible on mobile. Tapping Search opens the existing `GlobalSearch` (input focused on open, close button present), typing works, double-Escape dismisses and returns focus to the search trigger. No horizontal overflow. Mobile search from Batch 4D fully functional.

## 20. Database limitation / result

- **Database mutations: ZERO** (no inserts/updates/deletes/trash/restore/settings/financial mutations; QA was read-only navigation + DOM inspection).
- The database contains no records: `/customers` reports "0 customers" (empty state), `/financial/registration-charges` reports "0 charges" (empty state), and `/search?q=BMR` returns the clean no-results state.
- **Populated search results: NOT VERIFIABLE — database contains no records.** No fake records created; empty state verified correct instead.

## 21. Git status before/after

- `git status --short` **before** (session start): 172 entries — including pre-existing `M components/layout/AppShell.tsx` and `M app/(app)/dashboard/page.tsx` from earlier batches (preserved exactly).
- **After**: 173 entries — the only delta introduced by this batch is `?? tests/batch4e/` (artifacts). No file was added to or removed from git tracking; no git subcommands run (no add/commit/push/reset/revert/stash/clean/checkout/restore/switch).

## 22. Screenshots / artifacts (`tests/batch4e/`)

- `reg-charges-1280.png` — banner "FINANCIAL / Registration Charges" + new header placeholder
- `search-1280.png`, `search-query-noresults-1280.png` — banner "WORKSPACE / Search"; no-results state
- `dashboard-1280.png` — new single-h1 Dashboard page heading above intact hero
- `search-mobile-390.png` — 390px: Notification → Search header, banner "Search"
- `reg-charges-mobile-320.png` — 320px: no overflow/clipping
- `dashboard-constrained-1280x430.png` — constrained height
- `tsc-after.txt` (= `tsc-stdout.txt`; `tsc-stderr.txt` empty) — 61-line baseline-identical output

## 23. Scope confirmation

Implemented **only**: 2 `ROUTE_TITLES` entries + banner `<h1>`→`<p>` in `AppShell.tsx`, and a `PageHeader` heading on `/dashboard` (required so it retains exactly one `<h1>` after the banner demotion). NOT done (verified): no mobile-search changes, no sidebar active-state logic changes, no filter-chip sizing, no MFA/auth/authorization/account-UI changes, no `Select` changes, no `.kilo/worktrees/*` changes, no other Batch 4A findings, no global CSS changes, no backend/services/repositories/actions, no database/RLS/RPC, no routing architecture changes, no dependency installs. Batch 4B (Payments active state) and Batch 4D (mobile Search) behavior preserved exactly — regression-tested above.

### Classification summary

- **Confirmed** (browser-verified): both title fixes; 1 h1 on all 12 tested routes; desktop/mobile/constrained layouts; console clean; Batch 4B; Batch 4D; tsc baseline identical; ESLint clean; database empty.
- **Suspected / structurally verified but not individually browser-tested**: single-h1 state of the 27 non-matrix routes (verified by code audit: 25 × PageHeader + `BmrHeader` + `AccountSettingsWorkspace`).
- **Not Verifiable**: populated `/search` results — database contains no records.

