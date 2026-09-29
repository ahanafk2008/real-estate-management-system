# DEV CHARGES — Forensic Mobile Audit REPORT

- HEAD: `434e0bd` (`434e0bdb478b9439ccaf09a835f0be5c59e645bd`)
- Branch: `master`
- Scope: Dev Charges module ONLY. Payments and Installments are CLOSED — not touched.
- Mode: **AUDIT ONLY. No production source modified. No fixes applied.**
- Rendering: real Chromium (Playwright) with mobile touch emulation
  (`isMobile: true, hasTouch: true`, Pixel-8 UA), real taps/clicks, screenshots.
  Headless Chromium was used as the execution environment; every verdict below
  rests on actual rendered UI + real interaction + screenshots, never on
  `scrollWidth`/source alone (headless affects compositing, not layout —
  geometry, overflow, containment and error-boundary verdicts are unaffected).

## 1. Actual Dev Charges routes found

There is exactly **one** Dev Charges route. No dedicated detail / new / edit
routes exist (verified from the app, not assumed).

| Surface | Route | Implementation |
|---|---|---|
| List (search, filters, pagination, details dialog) | `/financial/dev-charges` | `app/(app)/financial/dev-charges/page.tsx` + `components/dev-charge/dev-charges-table.tsx` + `components/dev-charge/dev-charge-details-dialog.tsx` |
| BMR-scoped charges tab (table, Add dialog, Edit dialog) | `/bmrs/[id]?tab=dev-charges` | `app/(app)/bmrs/[id]/page.tsx` → `DevChargesTab` (`components/bmr/tabs.tsx`) → `DevChargeAddButton`/`DevChargeEditButton` (`components/bmr/dev-charge-add.tsx`, `components/bmr/dev-charge-edit.tsx`, `components/bmr/dev-charge-button.tsx`) |
| Details dialog (no route; `CenteredDialog max-w-lg`) | opened from list row title / Details button | `dev-charge-details-dialog.tsx` → `getDevChargeDetailsAction` (`app/actions/dev-charge.ts`) |
| Add dialog (no route; `CenteredDialog max-w-md`, footer Cancel/Add Charge) | BMR tab only | `dev-charge-add.tsx` → `devChargeCreateAction` (never submitted in this audit) |
| Edit dialog (no route; `CenteredDialog max-w-md`, footer Cancel/Save Changes) | BMR tab, ACTIVE charges only | `dev-charge-edit.tsx` → `devChargeEditAction` (never submitted in this audit) |

List query params (all verified live): `q` (BMR number / customer name),
`status` (`ACTIVE`/`CANCELLED`), `paymentState` (`PAID`/`PARTIALLY_PAID`/`UNPAID`,
hidden while `status=CANCELLED`), `page` (PAGE_SIZE=30, 33 charges in dataset →
2 pages). No sorting UI exists on this route; no `sort` param is consumed
(no sort edge case manufactured). No customer/BMR selector, no receipt/
document actions belong to this module.

## 2. Surfaces audited

- List header/summary (`Development Charges`, `N charges` subtitle)
- Search (typing + Enter, hit, miss/empty state with Clear search)
- Status filter chips (All/Active/Cancelled), payment filter chips
  (All/Paid/Partially paid/Unpaid, incl. hidden-on-Cancelled behavior)
- Mobile card list (<lg) and desktop table (lg+) incl. lg breakpoint switching
- Pagination (page 2 tap + direct navigation)
- Details dialog: open (title-tap + Details-button-tap), internal scroll to
  bottom and back, swipe simulation, close (X), reopen, Escape, scroll-lock on/off
- BMR `?tab=dev-charges` table + Add dialog + Edit dialog (open, internal
  scroll, footer reachability, close, Escape, scroll-lock on/off)
- BMR tab strip (12 tabs, `overflow-x-auto` + scrollFade)
- Empty states (no-match search), invalid params, nonexistent/malformed BMR ids
- Console / pageerror / HTTP≥400 ledgers on every viewport

## 3. 28 mobile viewport results (ALL = 20 portrait + 8 landscape)

- `sweep-list-results.json`: 28/28 stored. **Zero geometry problems on any
  viewport** — no `docOverflow`, no `siteOverflow`, no `offscreenControls`, no
  `clippedControls`, no `h1-under-header`, desktop table correctly hidden,
  cards render (30 on page 1, 3 on page 2). Every viewport's only ledger entry
  is the DC-01 pageerror (see §6), triggered by the `page=999999` edge probe.
- `sweep-dialog-results.json`: 28/28 stored. Dialog contained
  (`inViewportH`, no vertical escape, `overflowX: 0`), body lock `hidden` while
  open and released after X/Escape, close button reachable, reopen works,
  Escape dismisses on all 28. Six landscape viewports initially flagged
  `dialog:bg-scroll-behind` — forensically disproven (see §8 False positives).
- `sweep-interact-results.json`: 28/28 stored. Search typing lands
  (`?q=` + card hit), status chips navigate (`status=ACTIVE/CANCELLED`,
  pay-group correctly hidden on Cancelled), `paymentState=PARTIALLY_PAID` chip
  navigates, page-2 tap lands, title-tap opens dialog. One single-viewport
  `bmr:url` flag — forensically disproven (see §8).
- `sweep-bmrtab-results.json`: 28/28 stored (BMR `34cb76b8-…`, BMR 313).
  Add dialog opened 28/28, Edit dialog opened 28/28, both contained with footer
  buttons in-viewport and body lock correct. Only flag on all 28 is the
  intentional tab-strip scroller (see §8).
- Touch-reachability probes (`touch-verify.json`) at 320×568, 360×640,
  390×844, 430×932: search, all 7 chips, Details button, BMR link, pager links
  all visible + in-viewport + uncovered; real touchscreen tap opens dialog;
  dialog close button in-viewport — **4/4 PASS**.

## 4. Desktop results (1280×720, 1280×800, 1536×864, 1920×1080)

- Desktop table visible with all 8 columns on 4/4; mobile cards hidden 4/4.
- Row-button opens details dialog, contained, Escape works 4/4.
- Empty-search state correct 4/4. Invalid `status=BOGUS` degrades to full list 4/4.
- `page=999999` crashes the route on **4/4** (same DC-01 defect, `NO-MAIN` +
  `Requested range not satisfiable`).

## 5. Confirmed defects (1)

### DC-01 — Out-of-range `page` crashes the whole Dev Charges route (no pagination clamp)
- **Defect ID:** DC-01
- **Route:** `/financial/dev-charges` (any filter/search combination)
- **Viewport(s):** all 28 mobile + all 4 desktop (reproduced at 320×568,
  390×844, 430×932, 568×320, 1280×800 explicitly; ledger evidence on 28/28 + 4/4)
- **Reproduction steps:**
  1. Navigate to `/financial/dev-charges?page=999999` (or `?page=3` — one past
     the last real page with 33 rows / PAGE_SIZE 30 — or `?q=313&page=999999`,
     or `?status=ACTIVE&page=999999`).
  2. Observe the route error boundary instead of the list.
- **Observed behavior:** `pageerror: "Requested range not satisfiable"`,
  `<main>` absent (`NO-MAIN`), error boundary renders ("This page couldn't
  load / A server error occurred" + dev overlay frames
  `lib/server/errors.ts (120:16) @ mapError`).
- **Expected behavior:** clamp to the last available page (the established
  module convention — Installments D1, fixed in HEAD `434e0bd`; Payments,
  ledger, audit, land-registration repos all clamp), or at minimum render the
  list chrome with an empty state. Never a route-level crash from a URL param.
- **Root cause evidence:** `listDevCharges`
  (`lib/repositories/devCharge.repository.ts:39-56`) issues
  `.range(from, to)` directly from `pageRange(page, pageSize)` with no
  `clampPageToTotal` pre-count; `searchDevCharges` (same file, lines 62-95)
  delegates to it, so the search path is affected too. Every sibling
  repository (`installment`, `payment`, `ledger`, `audit`,
  `landRegistration`) performs a count first and applies
  `clampPageToTotal` (`lib/repositories/common.ts:27-37`, which documents the
  PostgREST "offset past row count → Range rejected" behavior). The page
  component (`app/(app)/financial/dev-charges/page.tsx:50`) passes `pageNum`
  straight through. `page=abc`/`status=BOGUS`/`paymentState=BOGUS` degrade
  gracefully — only a *numerically valid but out-of-range* page crashes.
- **Relevant file/component:**
  `lib/repositories/devCharge.repository.ts` (`listDevCharges`/`searchDevCharges`);
  trigger surface `app/(app)/financial/dev-charges/page.tsx`.
- **Screenshot/evidence:** `shots/edge-huge-error-320x568.png`,
  `edge-huge-error-390x844.png`, `edge-huge-error-430x932.png`,
  `edge-huge-error-568x320.png`, `edge-huge-error-1280x800.png`;
  `sweep-list-results.json` (28/28 `ledger:pageerror`),
  `sweep-desktop-results.json` (4/4), isolation probes (§10).
- **Runtime/network evidence:** `pageerror "Requested range not satisfiable"`
  on every viewport session; no HTTP≥400 (throw happens server-side before a
  response). No console errors.
- **Severity:** Medium. The in-UI pager never links past the last page, so
  reachability is via deep link / stale bookmark / hand-edited URL — but any
  such URL hard-crashes the route (including `page=3`, one past the end),
  identically on mobile and desktop. Same defect class as Installments D1,
  which the codebase already treats as fix-worthy.

## 6. False positives (investigated, disproven — NOT defects)

- **FP-1 — `dialog:bg-scroll-behind` on 6 landscape viewports.**
  The sweep compared `window.scrollY` against 0 instead of the pre-open
  baseline. Forensic re-probe (`verify-swipe.mjs`) at 568×320 and 844×390:
  `scrollY` identical before-open (after scrollIntoView) → at-open →
  after-swipe (312→312→312; 22→22→22). The background document never moves;
  body lock (`overflow: hidden`) holds; the offset is the preserved reading
  position, not scroll-through. **FALSE POSITIVE.**
- **FP-2 — `bmr:url=…/financial/dev-charges` at 320×568 (interact).**
  Fixed 2200 ms wait raced a slow navigation. Re-probe
  (`verify-bmrlink.mjs`): tap lands on `/bmrs/34cb76b8-…` (BMR 313 header),
  Back returns to the list. 27/28 viewports passed in-sweep. **FALSE POSITIVE
  (timing flake).**
- **FP-3 — `bmrtab:offscreen` tab links (Installments/Payments/Dev Charges/…
  tabs) on 28/28.** All flagged nodes have `clippedByAncestor: true` inside
  the `Tabs` strip (`components/ui/page-header.tsx:441-446`), which is
  `overflow-x-auto` with edge-fade affordance by design (`scrollFade`, enabled
  for BMR Accounts precisely because the row overflows 320 px). Document has
  zero overflow; the strip swipes; every tab stays tappable. **INTENTIONAL
  BEHAVIOR.** Cosmetic note at most: a deep-linked active tab is not
  auto-scrolled into view on load (content still renders correctly).

## 7. Cosmetic issues

- **C-1 (cosmetic, harmless):** pagination links render as `?&page=2`
  (stray `&`: `withParams()` returns `/financial/dev-charges?` for empty
  params and the pager appends `&page=`). URLs work; bookmarking unaffected.
  Evidence: `interact-search`/`paginationTap` records (`/financial/dev-charges?&page=2`).
- Local-dev noise (not app issues, not recorded as findings): the dark "N"
  dev-indicator button overlaps card/dialog corners in screenshots; Next.js
  dev error overlay appears in `edge-huge-error-*` shots (production shows the
  error boundary instead); notification badge "78".

## 8. Clean surfaces (tested, no defect)

- List header + `N charges` subtitle, search box, both chip groups, chip
  active-states, `status=CANCELLED` pay-group hiding — 28/28 + 4/4.
- Card list geometry (all money fields, pills, BMR/customer/date rows,
  Details footer) — no overflow/clipping on any viewport, incl. 320×568
  (visually reviewed: `list-base-320x568.png`).
- Desktop table (8 columns, sortable-free by design) — 4/4.
- Empty states: no-match search (with Clear search), verified on mobile + desktop.
- Details dialog containment/scroll/close/reopen/Escape/scroll-lock — 28/28 + 4/4.
- Add + Edit dialogs (BMR tab) containment/footer/scroll/Escape/scroll-lock — 28/28.
- Search-hit navigation, filter-chip navigation, page-2 navigation,
  title-tap + button-tap dialog entry, BMR-link navigation + Back.
- Graceful params: `page=abc` → page 1; `status=BOGUS`/`paymentState=BOGUS` →
  ignored, full list; nonexistent BMR UUID → proper 404 (with and without
  `?tab=dev-charges`).
- Touch reachability of every important control at 320×568, 360×640, 390×844,
  430×932 — all PASS with real taps.

## 9. Touch/swipe results

- Details dialog: programmatic slow/medium/fast body scroll + jump-to-bottom +
  return-to-top on all 28 — panel rect stable (e.g. 320×568 stays l:16 r:304),
  no layout jump, no repositioning, no nested-scroll fighting, no overlay
  detachment, no width change. Real mouse-drag swipe verified at 568×320 /
  844×390 with document `scrollY` frozen (FP-1 disproof).
- Bottom-of-dialog links measured in-view; dialog has no footer by design
  (nothing unreachable). Close (X) + Escape + reopen verified 28/28.
- Add/Edit dialogs: body scroll-to-bottom + Escape verified 28/28; footer
  buttons (Cancel/Add Charge, Cancel/Save Changes) in-viewport on all 28;
  inputs (`label`, `amountDue`, `reason`) in-viewport. Forms never submitted
  (audit-only).
- No scroll-chaining, double-scroll, focus-jump, flashing, or wrong-control
  activation observed anywhere.

## 10. Runtime/network results

- Console errors: **0** on all 32 viewport sessions (after filtering React
  DevTools/HMR noise — none present anyway).
- Pageerrors: exactly one — `"Requested range not satisfiable"` (DC-01),
  present in all 28 mobile + 4 desktop ledgers, isolated to out-of-range
  `page` navigations (`page=999999`, `page=3`, `q=…&page=999999`,
  `status=…&page=999999`). All other navigations (filters, search hit/miss,
  page=2, `page=abc`, bogus filters) are pageerror-free.
- HTTP ≥400: none (the 416 surfaces as a server throw, not a client response).
  No failed JS/CSS/API/Supabase requests. No hydration errors.
- Out-of-scope observation (shared route, NOT a Dev Charges defect):
  `/bmrs/not-a-uuid…` hits the error boundary with
  `invalid input syntax for type uuid` — identical with and without
  `?tab=dev-charges`; it belongs to the shared `/bmrs/[id]` route, which this
  audit must not modify.

## 11. Exact implicated files/components

- Defect: `lib/repositories/devCharge.repository.ts` (`listDevCharges`,
  `searchDevCharges` via delegation); trigger
  `app/(app)/financial/dev-charges/page.tsx:50,64-65`. Convention reference:
  `lib/repositories/common.ts:27-37` (`clampPageToTotal`), sibling
  implementations in `installment/payment/ledger/audit/landRegistration`
  repositories; prior fix HEAD `434e0bd` (Installments D1).
- Healthy: `components/dev-charge/dev-charges-table.tsx`,
  `components/dev-charge/dev-charge-details-dialog.tsx`,
  `components/bmr/dev-charge-add.tsx`, `components/bmr/dev-charge-edit.tsx`,
  `components/bmr/dev-charge-button.tsx`, `components/bmr/tabs.tsx`
  (`DevChargesTab`), `components/ui/dialog.tsx` (`CenteredDialog`/`Sheet`),
  `components/ui/page-header.tsx` (`Tabs`, `SearchBar`, `PageHeader`),
  `components/ui/pagination.tsx`, `app/actions/dev-charge.ts`,
  `lib/devcharges/display.ts`.

## 12. Evidence filenames (`tests/mobile-dev-charges-audit/`)

- Result JSON: `sweep-list-results.json`, `sweep-dialog-results.json`,
  `sweep-interact-results.json`, `sweep-bmrtab-results.json`,
  `sweep-desktop-results.json`, `touch-verify.json`.
- Harnesses (audit-only, no writes): `lib.mjs`, `measure.mjs`, `probe.mjs`,
  `sweep-list.mjs`, `sweep-dialog.mjs`, `sweep-interact.mjs`,
  `sweep-bmrtab.mjs`, `sweep-desktop.mjs`, `verify-swipe.mjs`,
  `verify-bmrlink.mjs`, `verify-touch.mjs`; session cookies `_cookies.json`,
  resolved BMR `_bmr.json`.
- Screenshots (`shots/`, 300+): `list-base-*`, `filter-cancelled-*`,
  `search-hit-*`, `search-miss-*`, `page2-*`, `dialog-open-*`,
  `dialog-bottom-*`, `dialog-reopen-*`, `dialog-swipeverify-*`,
  `interact-search-*`, `interact-chip-partial-*`, `interact-page2-*`,
  `interact-titletap-*`, `bmrtab-base-*`, `bmrtab-add-*`, `bmrtab-edit-*`,
  `desktop-list-*`, `desktop-dialog-*`, `edge-huge-error-*` (DC-01),
  `touch-verify-*`.
- Session notes: `session/findings.md`, `session/progress.md`.

## 13. Final Git state

- `git status --short` → only untracked `tests/mobile-dev-charges-audit/`
  (plus pre-existing untracked audit evidence from prior sessions, untouched).
- `git diff --stat` / `git diff --name-only` / `git diff --check` → empty
  (no tracked modifications). HEAD remains `434e0bd`.

```
AUDIT ONLY
NO PRODUCTION FIXES
```

## 14. DC-01 remediation (post-audit fix pass) — STATUS: CLOSED

- **Root cause (as audited):** `listDevCharges`
  (`lib/repositories/devCharge.repository.ts:39-56`) issued PostgREST
  `.range(from, to)` straight from `pageRange(page, pageSize)` with no
  `clampPageToTotal` pre-count, so any numerically valid but out-of-range page
  produced PGRST103 / HTTP 416 and the route error boundary.
- **Exact fix (2 files, established convention only, no new architecture):**
  1. `lib/repositories/devCharge.repository.ts` — `listDevCharges` now uses the
     shared `buildQuery(head)` filter chain plus the
     `count → clampPageToTotal(page, total, pageSize) → pageRange(effectivePage)
     → return effectivePage` pattern (head-only pre-count when `page > 1`;
     page 1 keeps its single-query path), mirroring `listInstallments`
     (`lib/repositories/installment.repository.ts:81-99,119`) and
     `listPayments` (`lib/repositories/payment.repository.ts:143-162`).
     `searchDevCharges` delegates to `listDevCharges`, so the search path is
     covered by the same clamp. Added `clampPageToTotal` to the existing
     `./common` import; no other import/component changes.
  2. `app/(app)/financial/dev-charges/page.tsx` — pagination indicator now uses
     the repository's effective page (`page: result.page`, as Installments does
     at `app/(app)/financial/installments/page.tsx:264`) instead of the raw
     `pageNum`, so the displayed page matches the clamped data.
- **Before → after:** `?page=999999` / `?page=3` (one past last) rendered the
  error boundary (`pageerror: Requested range not satisfiable`, `<main>` gone)
  on 28/28 mobile + 4/4 desktop. After the fix both resolve to the last valid
  page: `33 results · page 2 of 2` with the same 3 rows as `?page=2`.
- **Pagination probes (real Chromium, post-fix):**
  `/financial/dev-charges`, `?page=1` (30 rows, page 1 of 2), `?page=2`
  (3 rows, page 2 of 2), `?page=3` → page 2 of 2, `?page=999999` → page 2 of 2,
  `?page=abc` → page 1 of 2 — all with `<main>` intact, indicator matching
  data, no blank/error boundary, 0 PGRST103/416. Filtered huge-page cases:
  `?status=ACTIVE&page=999999` (30 rows), `?status=CANCELLED&page=999999`
  (3 rows), `?paymentState=PAID&page=999999` (10 rows), `?q=313&page=999999`
  (1 row, identical to `?q=313`) — all render their result sets, no crash.
  Verified on 320×568, 390×844, 568×320 (mobile) + 1280×720 (desktop).
- **Mobile regression:** `sweep-list.mjs` full 28-viewport matrix re-run
  post-fix → 28/28 stored, **0 problems** (0 overflow, controls intact,
  pagination + edge probes clean, ledgers clean).
- **Touch/swipe regression:** `sweep-interact.mjs` → 28/28, 0 problems;
  `verify-touch.mjs` → real taps open/close, all controls visible + uncovered;
  `verify-swipe.mjs` → scrollY frozen at-open/after-swipe (312→312→312,
  22→22→22), body lock holds, no chaining/fighting/jumping.
- **Dialog/BMR regression:** `sweep-dialog.mjs` → 28/28 with only the 6
  pre-existing FP-1 `bg-scroll-behind` flags (documented false positive, §6 —
  unchanged by this fix, no dialog code touched); `sweep-bmrtab.mjs` → 28/28
  with only the pre-existing FP-3 intentional tab-strip flags (§6). Details,
  Add, Edit dialogs: open/scroll/close/reopen/Escape all stable.
- **Runtime/network:** 0 console errors, 0 pageerrors, 0 HTTP ≥400 on every
  post-fix session (list 28/28, desktop 4/4, focused probes 4 viewports);
  specifically 0 PGRST103 / HTTP 416. No errors suppressed.
- **Desktop regression:** `sweep-desktop.mjs` → 4/4 (1280×720, 1280×800,
  1536×864, 1920×1080), 0 problems: 8-column table intact, cards hidden,
  dialog contained + Escape, empty state, `?page=999999` renders the list,
  ledgers clean. (One transient first-run failure traced to a dev-server
  recompile race during the sweep; immediate re-run green and stable, stale
  entries pruned from the results file so it matches the stored base records.)
- **Typecheck/lint:** `npx tsc --noEmit` clean; `npx eslint` on both changed
  files clean.
- **Healthy components untouched:** no changes to `dev-charges-table.tsx`,
  `dev-charge-details-dialog.tsx`, `dev-charge-add/edit/button.tsx`, `tabs.tsx`,
  `dialog.tsx`, `page-header.tsx`, `pagination.tsx`, actions, or display
  helpers — the fix required none.
