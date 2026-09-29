# Installments forensic mobile audit — findings (read-only)

HEAD: `876063debb42862af5b15fe2b9a496fa14e5044c` (`master`). Tracked tree clean.

## CONFIRMED DEFECTS (1)

### D1 — Extreme pagination `?page=999999` renders a blank page + `pageerror: Requested range not satisfiable`
- Route: `/financial/installments?page=999999` (all filter scopes; total 3460 / 116 pages).
- Viewports: 28/28 mobile + 4/4 desktop.
- User action: GET `/financial/installments?page=999999` (manual URL edit, stale bookmark, or crawler; also reachable after data shrink makes a previously valid page out of range).
- Observed: `h1:null`, `cards:0`, `emptyState:false`, `paginationText:null`, `scrollH` equals viewport height (e.g. 844 on 390x844); `pageerror: Requested range not satisfiable`; desktop `edgeHuge.h1:null`.
- Expected: clamp to last valid page (Payments pattern) or a proper empty state with pagination; never a blank error-boundary page.
- Why real: user loses the entire list surface with no recovery affordance (no Clear/Back/pagination rendered). Not cosmetic.
- Root cause evidence:
  - `lib/repositories/installment.repository.ts:72-103` — `listInstallments` uses `normalizePage` + `pageRange` directly; no `clampPageToTotal` step.
  - `lib/repositories/common.ts:37-40` — `clampPageToTotal` helper exists and is used by payment (`payment.repository.ts:157,442`), refund (`refund.repository.ts:41`), audit (`audit.repository.ts:84`), ledger (`ledger.repository.ts:51,83,130`), land-registration (`landRegistration.repository.ts:103`) — installments is the outlier.
  - `app/(app)/financial/installments/page.tsx:74` — `pageNum = Math.max(1, Number(page) || 1)` clamps only the low end.
  - Runtime: PostgREST Range past row count → PGRST103/416 → server throw → error boundary (matches `common.ts` comment).
- Source/components: above + `components/installment/installments-table.tsx`, `components/ui/pagination.tsx` (never reached).
- Screenshots: no list rendered (blank); contrast `list-base-*.png` (30 cards) and `page2-*.png` (page 2 of 116).
- Runtime/network: `ledger:pageerror:Requested range not satisfiable`, `pe:1`, `bad:[]` on every list run; dialog/interact ledgers clean.
- Severity: Medium (edge-case reachability, but total surface loss when hit).

## FALSE POSITIVES (do not fix)

### FP1 — v1 dialog flags (btn-out-of-view / body-scrolled-behind / record-unreachable)
- Cause: generic `querySelector('[role="dialog"] .overflow-y-auto')` selected one of the 2 baseline shell dialogs (`BASE_DIALOGS=2`), not the installment dialog (index 2). Scoped repro (`probe-scope.mjs`) proves:
  - Scoped scroll to bottom → `scrollTop:308`, Record button `t:503 b:535 vh:568 inView:true` (`probe-scoped-bottom-320x568.png` shows green Record Payment fully visible).
  - `docScrollY` constant during swipe (e.g. 378 preserved from list scrollIntoView, delta 0) → no chaining.
  - Title `h3Rect r:253` vs close `l:255` → 2px gap, no overlap.
- Status: harness bug, fixed in sweep v2; full 28-viewport dialog matrix is clean.

### FP2 — 7× `chip:unpaid-url=/financial/installments` (480x854, 480x960, 667x375, 812x375, 844x390, 852x393, 932x430)
- Direct GET `/financial/installments?paymentState=UNPAID` works (1292 results, 30 cards).
- Isolated repros succeed: evaluate click, `touchscreen.tap(356,336)` on 480x854, `touchscreen.tap(772,303)` on 844x390, and isolated Playwright clicks (e.g. 414x896 sequence) all land on `?paymentState=UNPAID&sortDir=asc`.
- `elementFromPoint` confirms Unpaid is topmost at its center on failing widths.
- Failure mode is no-navigation (URL stays at reset base), only under loaded sweep runs → Playwright mouse-click actionability flake, not a tappability defect. Real touch works.
- Status: harness artifact; not a confirmed defect.

### FP3 — Probe artifacts
- `summaryCards` captured table text; chips list includes hidden thead `Paid` link (`rect 0,0`); `CANCELLED CHIPS All,Active,Cancelled,Paid` includes that hidden node. App renders correctly (6 visible chips: All/Active/Cancelled + All/Paid/Unpaid).

## COSMETIC ISSUES (do not promote)

- C1: `SCHEDULE GENERATED` KvRow label wraps to two lines on 320px with date alongside (`probe-scoped-bottom-320x568.png`). Readable, `docOverflow:0`. Cosmetic.
- C2: Filter chips `h:28` appear in `smallTargets` (<32px guideline). Same app-wide pattern; proven tappable via real touch. Note only.
- C3: Dialog close-button focus ring prominent in screenshots (initial focus trap). Expected a11y behavior.

## CLEAN SURFACES (with evidence)

- List base (28/28): H1 Installments, Total 3460 / Active 2200 / Cancelled 1260, search box, 6 chips, 30 cards, desktop table `display:none`/`visible:false`, `docOverflow:0`, no siteOverflow/offscreen/clipped/h1-under-header.
- Filters: ACTIVE/CANCELLED/PAID (`1292` UNPAID scope verified)/UNPAID via direct GET; invalid `status=BOGUS`/`paymentState=BOGUS`/`sort=bogus_col&sortDir=sideways` gracefully ignored (30 cards); `page=abc` → page 1.
- Search: hit `q=232` → 50 results/pagination `50 results · page 1 of 2`; miss `q=zzz-…` → empty state true.
- Pagination: page 2 → `3460 results · page 2 of 116`; tap navigation works; `interact-page2-*.png`.
- Dialog (28/28): opens on Details tap, title `Installment Details#N · BMR M`, pills Active/Unpaid, Amount/Paid/Outstanding, Context KvRows (BMR/Customer/Project/Position/Recorded/Schedule), payment history empty (`No payments allocated…`) or items, `inViewportH:true`, `panelOutsideV:false`, `overflowX:0`, `bodyOverflow:hidden`, `tabCount:5`, Escape unmounts (`installmentMounted:0`, lock released), doc width stable, reopen works.
- Record Payment sheet (28/28): opens from dialog, `Step 1 of 4: Payment information…`, `inViewportH:true`, Escape closes, lock released. No submit performed (audit-only).
- BMR link → `/bmrs/:uuid` + back to list works.
- Desktop (4/4): table visible (8 cols, 30 rows), cards hidden, sort header navigates (`?sort=`), dialog opens, empty state works. Only D1 fails.

## TOUCH/SWIPE

- Protocol per dialog: slow/medium/fast up, bottom, down, top, close, reopen.
- Scoped body scroll functions (scrollTop 0→max→0 tracked); panel rect stable (no repositioning); doc width unchanged (`w0===wEnd`, e.g. 320/390); doc scroll delta 0 (no chaining/lock failure); Record reachable after scroll on all heights including 320x568 and 568x320-class short landscapes.
- No layout jumping, header shifting, double scroll, overlay detachment, focus-induced scroll, or wrong-control triggering observed.

## RUNTIME/NETWORK

- List: `ce:0`, `pe:1` (`Requested range not satisfiable` from D1 probe) on every viewport; occasional `WebSocket … 127.0.0.1:54999/realtime … ERR_NO_BUFFER_SPACE` console error = local Supabase dev noise, not app.
- Dialog: `ce:0 pe:0 bad:[]` (28/28). Interact: clean except FP2 (no HTTP≥400). Desktop: same D1 `pageerror`, else clean.
- No React errors, hydration errors, 404/500, failed JS/CSS observed.

## FILES/COMPONENTS

- Implicated (D1): `lib/repositories/installment.repository.ts:72-103`; `app/(app)/financial/installments/page.tsx:74,86`. Reference: `lib/repositories/common.ts:37-40`; `lib/repositories/payment.repository.ts:157,442`.
- Verified clean: `components/installment/installments-table.tsx`; `components/installment/installment-details-dialog.tsx`; `components/ui/dialog.tsx`; `components/ui/page-header.tsx`; `components/ui/pagination.tsx`; `components/bmr/record-payment-sheet.tsx`; `components/payment/record-wizard.tsx` (sheet content only); `lib/installments/display.ts`; `app/actions/installment.ts`.

## EVIDENCE

- JSON: `sweep-list-results.json` (28), `sweep-dialog-results.json` (28, 0 problems), `sweep-interact-results.json` (28, 7 FP2), `sweep-desktop-results.json` (4).
- Shots (295): `list-base-<vp>.png`, `search-hit/miss-<vp>.png`, `page2-<vp>.png`, `dialog-open/bottom/reopen-<vp>.png`, `interact-search/page2/sheet-<vp>.png`, `desktop-list/dialog-<vp>.png`, `probe-scoped-bottom-320x568.png`, `probe-landscape-844x390.png`.
- Key: `shots/list-base-390x844.png`, `shots/dialog-open-390x844.png`, `shots/probe-scoped-bottom-320x568.png`, `shots/interact-sheet-390x844.png`, `shots/desktop-list-1280x720.png`, `shots/desktop-dialog-1280x720.png`.

## AUDIT DISCIPLINE

- No production files modified; no Payments touched; no fixers/formatters/config/deps; no `clean/reset/revert/stash/add .`.
- No create/edit installment flows exist (by design; BMR-generated schedule). No allocation/payment UI inside Installments beyond read-only history + Record-Payment entry (Payments-owned wizard, opened read-only, never submitted).
- Malformed installment IDs have no URL surface (dialog-only via server action returning NotFound → ErrorState per `app/actions/installment.ts:26-28`); not probed via UI to avoid inventing a route.

## REMEDIATION — D1 CLOSED (2026-09-29, live-verified)

- Root cause: `listInstallments` issued `pageRange(page)` with no `clampPageToTotal`; out-of-range Range → PGRST103/416 → error boundary. Page entry clamped only `page>=1`.
- Fix (established pattern only, no new pagination system):
  - `lib/repositories/installment.repository.ts`: import `clampPageToTotal`; shared `buildQuery(head)` filter chain (status/paymentState/bmrId/bmrIds); `page>1` head-count + `clampPageToTotal` → `effectivePage`; range/order on effective page; return `page: effectivePage`. `searchInstallments` inherits via delegation.
  - `app/(app)/financial/installments/page.tsx`: pagination prop `page: pageNum` → `page: result.page` so the indicator matches the clamped data (mirrors Payments page `result.page`).
- Before: `?page=999999` → `h1:null`, 0 cards, no empty state, no pagination, `pageerror: Requested range not satisfiable`, HTTP 416 (28/28 mobile + 4/4 desktop).
- After (live Chromium, dev server + local Supabase): `?page=999999` → `h1:Installments`, 10 cards, `3460 results · page 116 of 116`, `pe:0`, HTTP≥400:0. Filtered huge pages also clamp: `status=ACTIVE&page=999999` → 74/74; `paymentState=UNPAID&page=999999` → 44/44; `q=232&page=999999` → 2/2.
- Regression (live): base/page1/page2/page=abc unchanged (30/30/30/30 cards); filters ACTIVE 2200/CANCELLED 1260/PAID 908/UNPAID 1292; BOGUS/sort-bogus ignored; search hit 50 results page 1 of 2 / miss empty true; dialog open→scroll→Record reachable→Escape→reopen on 320×568/390×844/568×320; desktop table 30 rows (10 on last page) on 1280×720/1280×800/1536×864/1920×1080; full 28-viewport huge-page pass 28/28 with 0 docOverflow/siteOverflow/offscreen/clipped/h1-under-header and 0 pageerrors.
- Untouched: `installments-table.tsx`, `installment-details-dialog.tsx`, `ui/dialog.tsx`, `ui/page-header.tsx`, `ui/pagination.tsx`, `record-payment-sheet.tsx`, `record-wizard.tsx`, `installments/display.ts`, `actions/installment.ts`, all of Payments.
