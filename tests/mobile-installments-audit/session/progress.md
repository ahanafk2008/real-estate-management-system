# Installments forensic mobile audit — progress

Scope: READ-ONLY forensic audit. No production fixes. Payments CLOSED, not touched.

## 1. Git verification (start)
- `git rev-parse HEAD` → `876063debb42862af5b15fe2b9a496fa14e5044c`
- `git branch --show-current` → `master`
- `git diff --stat` → empty
- `git diff --cached --stat` → empty
- Tracked tree clean. Untracked pre-existing audit evidence left untouched (no clean/reset/stash/add).

## 2. Source inspection (surfaces)
- Route: `app/(app)/financial/installments/page.tsx` (only installments route; no `new`/`edit` subroutes — schedule is BMR-generated, so create/edit flows are N/A by design).
- `components/installment/installments-table.tsx` (desktop table `hidden lg:block` + mobile card list `lg:hidden`).
- `components/installment/installment-details-dialog.tsx` (CenteredDialog `max-w-lg`, Record Payment entry).
- `app/actions/installment.ts` (`getInstallmentDetailsAction`, NotFound → ErrorState).
- `lib/repositories/installment.repository.ts` (`listInstallments`/`searchInstallments`, no `clampPageToTotal`).
- Shared: `components/ui/dialog.tsx` (Sheet/CenteredDialog, body lock), `components/ui/page-header.tsx` (SearchBar/FilterBar), `components/ui/pagination.tsx`, `components/bmr/record-payment-sheet.tsx` + `components/payment/record-wizard.tsx` (sheet content), `lib/installments/display.ts`.
- Related (out of scope, noted): `components/bmr/tabs.tsx` `InstallmentsTab` (BMR detail schedule, intentional `overflow-x-auto` table wrapper).

## 3. Browser harness
- Dev server live at `http://localhost:3000` (login 200).
- Playwright 1.63.0, Chromium, emulated mobile (`isMobile:true`, `hasTouch:true`, Pixel-8 UA) + desktop contexts.
- Cookies via MFA login reused from `tests/mobile-installments-audit/_cookies.json`.
- Probes: `probe.mjs` (`instListFactsFn`/`instDialogFactsFn`/`instSheetFactsFn`), `measure.mjs` (same semantics as Payments audit).
- Note on evidence hierarchy: no attached headed/visible display in this session; evidence is actual rendered Chromium UI + real clicks/taps (`locator.click`, `touchscreen.tap`, Escape, scroll) + screenshots + DOM/CSS measurements + source. No findings rest on source alone.

## 4. Sweeps executed
- [x] `sweep-list.mjs` 0–28 (all 28 mobile): base + ACTIVE/CANCELLED/PAID/UNPAID + search hit (derived BMR 232) + empty miss + page2 + edge huge/alpha/BOGUS/sort. 28 stored.
- [x] `sweep-dialog.mjs` 0–28 (all 28 mobile, v2 scoped): Details tap → dialog facts → swipe protocol (slow/medium/fast/bottom/down/top) → scoped Record-reach → Escape → reopen. 28 stored, 0 problems.
- [x] `sweep-interact.mjs` 0–28 (all 28 mobile): search typing + chip taps + pagination tap + BMR link/back + Record sheet open/close + sort URL. 28 stored.
- [x] `sweep-desktop.mjs` (4 desktop): list + sort header + table-row dialog + empty + edge huge. 4 stored.
- [x] Targeted repros: `probe-scope` (dialog scoping), `probe-dialog-320`/`probe-parent` (Record parent chain), `probe-chip*` (Unpaid tap), `probe-landscape*` (844x390), `probe-chip9` (touchscreen.tap).
- Screenshots: 295 files in `shots/` (list-base, search-hit/miss, page2, dialog-open/bottom/reopen, interact-search/page2/sheet, desktop-list/dialog, probes).

## 5. Key corrections during audit
- v1 dialog sweep used generic `querySelector('[role="dialog"] ...')` and hit the 2 baseline shell dialogs instead of the installment dialog (BASE_DIALOGS=2, installment is index 2). Caused false btn-unreachable + body-scroll flags. Fixed with title-scoped queries; re-ran full matrix → 0 problems.
- `docScrollY` initially flagged as body-scroll-behind; corrected to delta analysis (preserved pre-dialog offset, e.g. 378, is constant during swipe → no chaining).
- Unpaid chip Playwright mouse-click misses investigated via touchscreen.tap + evaluate click + direct GET (all succeed) → harness artifact, not app defect.

## 6. Docs
- [x] `session/findings.md`
- [x] `REPORT.md`
- [ ] Final `git status/diff` verification (next).

## 7. Remediation D1 (2026-09-29)
- [x] Fix: `lib/repositories/installment.repository.ts` (`clampPageToTotal` + shared `buildQuery(head)` + `effectivePage`, same convention as `payment.repository.ts:157,442` / `refund.repository.ts:41` / `audit.repository.ts:84` / `ledger.repository.ts:51,83,130`) + `app/(app)/financial/installments/page.tsx` (`pagination.page: pageNum` → `result.page`).
- [x] `npx tsc --noEmit` clean; `git diff --check` clean.
- [x] Pagination probes (live): base / `page=1` / `page=2` / `page=999999` → 116/116 / `page=abc` on 320×568, 390×844, 568×320 + 4 desktops; filtered huge (ACTIVE 74/74, UNPAID 44/44, q=232 2/2).
- [x] Mobile regression: required trio + full 28-viewport huge-page matrix 28/28 (0 overflow/siteOverflow/offscreen/clipped/h1-under-header, 0 pageerrors).
- [x] Dialog regression: open/scroll/Record-reach/close/reopen on required trio.
- [x] Runtime/network: 0 pageerrors, 0 React/hydration, no 404/500, no HTTP≥400, no PGRST103/416.
- [x] Desktop regression: 1280×720 / 1280×800 / 1536×864 / 1920×1080 table intact.
- [x] Docs updated: `REPORT.md` §13, `session/findings.md` remediation note, this progress log.
