# INSTALLMENTS — FORENSIC MOBILE AUDIT REPORT (AUDIT ONLY, NO FIXES)

Branch `master`, HEAD `876063debb42862af5b15fe2b9a496fa14e5044c`. Payments CLOSED and untouched.
Working tree has no tracked production modifications (verified before and after; see §12).
This session stopped after forensic findings. No remediation performed.

## 1. Routes / surfaces audited

Installments has one route (no `new`/`edit` subroutes — schedule is BMR-generated):
- `/financial/installments` — `app/(app)/financial/installments/page.tsx`
  - Summary strip (Total/Active/Cancelled counts), `SearchBar`, two filter-chip groups (lifecycle All/Active/Cancelled; payment All/Paid/Unpaid, hidden when CANCELLED), `InstallmentsTable`, `Pagination`, `EmptyState`.
- Details surface — `components/installment/installment-details-dialog.tsx` (`CenteredDialog max-w-lg`):
  - Status/payment pills, Amount/Paid/Outstanding, Context KvRows (BMR/Customer/Project/Position/Recorded/Schedule generated), payment history (empty or allocation list with payment links + MethodTag), Record Payment entry (ACTIVE+UNPAID only).
- Payment sheet — `components/bmr/record-payment-sheet.tsx` wrapping `components/payment/record-wizard.tsx` (`CenteredDialog max-w-3xl`), opened read-only from the dialog and dismissed with Escape. Never submitted.
- Related, out of scope: BMR-detail `InstallmentsTab` (`components/bmr/tabs.tsx`) — noted only; its `overflow-x-auto` table wrapper is intentional scrolling, not audited as an Installments route.

Create/add, edit, customer/BMR/property selectors, and allocation UI do not exist inside Installments by design. Coverage maps them to N/A with source references instead of manufacturing flows.

## 2. Full viewport coverage

Standard mobile matrix, all executed with emulated touch (`isMobile`, `hasTouch`):
- Portrait (20): 320×568, 320×640, 360×640, 360×720, 360×780, 360×800, 375×667, 375×812, 390×844, 393×852, 393×873, 400×800, 412×869, 412×915, 414×896, 428×926, 430×932, 480×854, 480×960, 540×960.
- Landscape (8): 568×320, 640×360, 667×375, 812×375, 844×390, 852×393, 915×412, 932×430.
- Desktop controls (4): 1280×720, 1280×800, 1536×864, 1920×1080.
- Per-viewport user flows: list load, ACTIVE/CANCELLED/PAID/UNPAID filters, search hit (`q=232` → 50 results) + miss (empty state), page 2, edge params (huge/alpha/BOGUS/sort), Details tap → dialog → swipe protocol → Record-reach → Escape → reopen, search typing, chip taps, pagination tap, BMR link + back, Record sheet open/close, sort URL. Screenshots per surface per viewport (295 files).

## 3. Confirmed defects (1)

### D1 — `?page=999999` blanks the list (`Requested range not satisfiable`)
- Repro: GET `/financial/installments?page=999999` on 28/28 mobile + 4/4 desktop.
- Observed: `h1:null`, 0 cards, `emptyState:false`, no pagination, viewport-height blank; `pageerror: Requested range not satisfiable`.
- Expected: clamp to last page (established Payments pattern) or a proper empty state — never a blank error boundary.
- Why real: total surface loss with no recovery affordance; reachable via stale bookmarks/crawlers/data shrink.
- Root cause: `lib/repositories/installment.repository.ts:72-103` issues `normalizePage` + `pageRange` with no `clampPageToTotal` (`lib/repositories/common.ts:37-40`), unlike payment/refund/audit/ledger/land-registration (`payment.repository.ts:157,442` et al). Page entry `app/(app)/financial/installments/page.tsx:74` clamps only `page>=1`.
- Severity: Medium.

## 4. False positives (explicitly not defects)

- FP1 — v1 dialog geometry flags from unscoped selectors hitting the 2 baseline shell dialogs instead of the installment dialog. Scoped repro proves panel fit, lock, and Record reachability. Fixed in harness; final dialog matrix 0 problems.
- FP2 — 7× Unpaid chip Playwright mouse-click no-navigations (480×854/960, 667×375, 812×375, 844×390, 852×393, 932×430). Direct GET, `touchscreen.tap`, evaluate click, isolated clicks, and `elementFromPoint` (Unpaid topmost) all succeed. Harness mouse-click flake under load; real touch works.
- FP3 — Probe artifacts: `summaryCards` table-text pollution; hidden thead `Paid` link (`0,0`) inflating chip counts.
- FP4 — Preserved `docScrollY` (e.g. 378 from pre-dialog scrollIntoView) misread as chaining; delta during swipe is 0.

## 5. Cosmetic issues (not promoted)

- C1: `SCHEDULE GENERATED` label wraps to two lines on 320px; readable, no overflow.
- C2: Filter chips `h28` below the 32px guideline (app-wide pattern; proven tappable).
- C3: Close-button focus ring on dialog open (correct focus-trap behavior).

## 6. Clean surfaces

- List, all filters, search hit/miss, page 2, sort URLs, invalid params (`page=abc`→1; BOGUS status/payment/sort ignored, 30 cards), dialog open/close/reopen, Record sheet open/close, BMR navigation, desktop table (8 cols/30 rows, cards hidden). Zero `docOverflow`/`siteOverflow`/`offscreen`/`clipped`/`h1-under-header` on list (28/28) and dialog (28/28).

## 7. Touch / swipe findings

Full protocol per dialog (slow/medium/fast up, bottom, down, top, close, reopen, repeat): scoped body scroll tracks 0→max→0, panel rect stable, document width unchanged, document-scroll delta 0, body lock `hidden` held and released on Escape, Record Payment reachable after scroll on every height (e.g. 320×568 → `t503/b535 inView:true`), no jumping/repositioning/chaining/double-scroll/detachment/focus-scroll/wrong-control observed.

## 8. Runtime / network findings

- Genuine: D1 `pageerror` on every list/desktop run (`pe:1`, `bad:[]`).
- Dev noise (not app): occasional `WebSocket 127.0.0.1:54999/realtime … ERR_NO_BUFFER_SPACE`.
- Otherwise clean: `ce:0` (dialog 28/28 `ce:0 pe:0`), no React/hydration/404/500/failed JS-CSS-API errors. HTTP≥400 only the D1 416.

## 9. Desktop findings

4/4: table visible, cards hidden, sort header navigates, dialog opens centered, empty state correct. Only D1 reproduces (`edgeHuge.h1:null` + same pageerror).

## 10. Exact files / components implicated

- D1: `lib/repositories/installment.repository.ts:72-103`; `app/(app)/financial/installments/page.tsx:74,86`. Reference pattern: `lib/repositories/common.ts:37-40`, `lib/repositories/payment.repository.ts:157,442`.
- Verified clean: `components/installment/installments-table.tsx`, `components/installment/installment-details-dialog.tsx`, `components/ui/dialog.tsx`, `components/ui/page-header.tsx`, `components/ui/pagination.tsx`, `components/bmr/record-payment-sheet.tsx`, `components/payment/record-wizard.tsx` (content only), `lib/installments/display.ts`, `app/actions/installment.ts`.

## 11. Screenshots / evidence

- `tests/mobile-installments-audit/sweep-list-results.json` (28), `sweep-dialog-results.json` (28, 0 problems), `sweep-interact-results.json` (28), `sweep-desktop-results.json` (4); 295 shots in `shots/`.
- Key: `shots/list-base-390x844.png`, `shots/dialog-open-390x844.png`, `shots/probe-scoped-bottom-320x568.png` (Record reachable), `shots/probe-landscape-844x390.png` (wide FilterBar clean), `shots/interact-sheet-390x844.png`, `shots/desktop-list-1280x720.png`, `shots/desktop-dialog-1280x720.png`.
- Method note: emulated Chromium mobile with touch + real taps/clicks/screenshots/measurements. No headed display was attached in this environment; nothing rests on source alone, and every flag was reproduced before classification.

## 12. Git state

- Start: `876063d`, `master`, `git diff --stat` empty, `git diff --cached --stat` empty.
- End: same HEAD/branch, both diffs empty (see verification commands below). Only new untracked audit files under `tests/mobile-installments-audit/`; pre-existing untracked audit evidence untouched; Payments untouched; forbidden commands never run.

```text
AUDIT ONLY
NO PRODUCTION FIXES
```

Do not move to remediation until these findings are reviewed. The single remediation candidate is adding the established `clampPageToTotal` step to the installments list path (D1).

## 13. Remediation — D1 closed (2026-09-29, live-verified)

- Root cause: `lib/repositories/installment.repository.ts:72-103` issued `normalizePage` + `pageRange` with no `clampPageToTotal` (`lib/repositories/common.ts:37-40`); out-of-range Range → PGRST103 / HTTP 416 → error boundary. Page entry `app/(app)/financial/installments/page.tsx:74` clamped only `page>=1`.
- Exact fix (established Payments/Refunds/Audit/Ledger pattern, no new pagination system):
  - `lib/repositories/installment.repository.ts`: import `clampPageToTotal`; shared `buildQuery(head)` filter chain (status/paymentState/bmrId/bmrIds); `page>1` head-only count + `clampPageToTotal` → `effectivePage`; `pageRange(effectivePage)`; existing sort chain preserved; return `page: effectivePage`. `searchInstallments` inherits via delegation to `listInstallments`.
  - `app/(app)/financial/installments/page.tsx`: `InstallmentsTable pagination.page`: `pageNum` → `result.page` (mirrors Payments `result.page`) so the indicator matches the clamped data.
- Files changed: `lib/repositories/installment.repository.ts`, `app/(app)/financial/installments/page.tsx`. Nothing else in production. Payments untouched. Forbidden components untouched (`installments-table.tsx`, `installment-details-dialog.tsx`, `ui/dialog.tsx`, `ui/page-header.tsx`, `ui/pagination.tsx`, `record-payment-sheet.tsx`, `record-wizard.tsx`, `installments/display.ts`, `actions/installment.ts`).
- Before: `/financial/installments?page=999999` → `h1:null`, 0 cards, no empty state, no pagination, `pageerror: Requested range not satisfiable`, HTTP 416 (28/28 mobile + 4/4 desktop).
- After (live Chromium vs dev server + local Supabase, real taps/clicks/measurements):
  - Pagination probes: base 30 cards page 1/116; `page=1` 30 cards 1/116; `page=2` 30 cards 2/116; `page=999999` 10 cards `3460 results · page 116 of 116`; `page=abc` 30 cards 1/116. Filtered huge: ACTIVE→74/74, UNPAID→44/44, `q=232`→2/2. Displayed indicator and data coherent everywhere.
  - Mobile regression: required 320×568 / 390×844 / 568×320 all pass (0 horizontal overflow, no clipped pagination, cards intact); full 28-viewport huge-page matrix 28/28 pass with 0 docOverflow/siteOverflow/offscreen/clipped/h1-under-header.
  - Dialog regression: open → scroll → Record Payment reachable after scroll → Escape close (open dialogs 0) → reopen, on all three required viewports. No behavior change.
  - Runtime/network: 0 pageerrors on normal routes; 0 React/hydration errors; no unexpected 404/500; no HTTP ≥400 on valid flows; specifically no PGRST103/416 from `page=999999`. Only known local Supabase realtime `ERR_NO_BUFFER_SPACE` noise may appear; unchanged by this fix.
  - Desktop regression: 1280×720 / 1280×800 / 1536×864 / 1920×1080 — table visible (30 rows normal, 10 on clamped last page), cards hidden, sort intact, `pe:0 bad:0`.
- Verification: `npx tsc --noEmit` clean; `git diff --check` clean. Evidence from executed browser runs (not source inspection alone); pre-existing audit evidence under `tests/mobile-installments-audit/` preserved.
