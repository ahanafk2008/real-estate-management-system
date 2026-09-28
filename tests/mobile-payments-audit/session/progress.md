# Payments Mobile Audit — Progress

## Routes discovered (from live UI + source)
- List: `/financial/payments?q=&status=&page=N` (status: ``, ACTIVE, CANCELLED, BOUNCED)
- Detail: `/financial/payments/[id]`
- Create: `/financial/payments/new` (+ `?bmr=<id>` preselect)
- Edit: `/financial/payments/[id]/edit`
- Related (out of scope, linked only): `/financial/refunds/new?payment=<id>`, `/bmrs/<id>`
- No nested payment routes. No three-dot menus. Actions are inline buttons/links.

## Phase
- [x] Route discovery (live verified)
- [x] Fixture discovery (read-only REST)
- [x] Harness built (lib, measure, probes, analyze)
- [x] List sweep 28/28 — 0 problems, 0 console/page/HTTP errors (`sweep-list-results.json`)
- [x] Layout probe attached to list facts (`payListFactsFn.layout`): card `<ul>` visible, table wrapper `display:none` at narrow widths
- [x] Detail sweep 28/28 — original run completed; dialog probe and status variants deep pass completed via `sweep-dialog-variants.mjs` (28/28)
- [x] Forms sweep (new + edit) 28/28 completed (`sweep-forms-results.json`)
- [x] Interaction pass 28/28 completed (`sweep-interact-results.json`)
- [x] Desktop regression 4/4 completed (`sweep-desktop-results.json`)
- [x] Report generated and validated (`tests/mobile-payments-audit/REPORT.md`)

## Confirmed findings so far (evidence in shots/)
1. **P1 — `/financial/payments/[id]` header action cluster overflows a 320px viewport.**
   `components/ui/page-header.tsx:50` renders the actions cluster with `flex shrink-0 flex-wrap items-center gap-2`.
   On the payment detail page that cluster is ~533px wide (Generate Receipt / Edit / Bounce cheque / Refund / Cancel payment)
   so `shrink-0` keeps it at max-content width and the inner `flex-wrap` never wraps.
   Evidence @320x568: `documentElement.scrollWidth = 549` (overflow 229px), actions row `left=16 → right=549`,
   `Bounce cheque` at x 217–337, `Refund` at 345–417, `Cancel payment` at 425–549 (all outside the 320px viewport),
   Playwright could not tap `Cancel payment` (8s click timeout). Screenshot: `shots/detail-active-320x568.png`.
   NOTE: the page also shows the horizontal document scrollbar at the bottom of that screenshot.
2. Cheque-only guard verified live: `Bounce cheque` is rendered disabled on a CASH payment, enabled on CHEQUE.
3. List module: 183 payments / 4 pages / "1 payment" singular copy / 4 status chips / search + empty state all correct at 28/28 viewports.

## Fixtures (read-only)
- ACTIVE editable: 52a46e1e (CASH, BMR100 ACTIVE), 8519ff97 (CHEQUE, BMR100 ACTIVE)
- CANCELLED: 99ee66e6 (DEMO-RCP-0026)
- BOUNCED: d78de7ae (DEMO-RCP-0010)
- REFUNDED: af00fa23 (+ACTIVE refund)
- Closed-BMR ACTIVE (Finalized): b9c06fa9 (BMR101 CANCELLED)
- Edit form: 275c844c (BMR100)
- BMR preselect: 0dedbafb (BMR100 ACTIVE, id for ?bmr=)

## Browser environment
- Headed Chromium (headless:false), mobile emulation per viewport, Pixel8 UA
- Base: http://localhost:3000, admin@rems-dev.test + TOTP
- Runtime ledger per sweep: console errors / pageerrors / 404 / 500 / >=400

## Tallies (REPORT §8)
| Sweep | Viewports | Console errors | Page errors | HTTP ≥ 400 | Problems |
| --- | --- | --- | --- | --- | --- |
| List (`sweep-list-results.json`) | 28 | 0 | 0 | 0 | 0 |
| Detail (superseded pass, `sweep-detail-results.json`) | 28 | 0 | 0 | 0 | 28 |
| Dialog + Variants (`sweep-dialog-results.json`) | 28 | 1 (dev WS) | 0 | 0 | 28 |
| Forms (`sweep-forms-results.json`) | 28 | 2 (F3 timing @480x854) | 0 | 0 | 3 |
| Interaction (`sweep-interact-results.json`) | 28 | 0 | 6 (F4+F5 ×3 probe viewports) | 0 | 3 |
| Desktop (`sweep-desktop-results.json`) | 4 | 0 | 0 | 0 | 0 |

## Defect Summary
- **P1 Defects:**
  - **F1 — Detail header action cluster overflows viewports < 550px wide** (20 viewports affected; horizontal document scrollbar, controls off-canvas).
  - **F2 — Cancel/Bounce confirmation dialogs cut off and untappable in short landscape** (8 viewports affected: heights 320px–430px; fixed 90vh/max-w-[500px] modal clips action buttons below fold with no scroll).
  - **F4 — `/financial/payments/new` crashes with Unhandled Runtime Error when visited without `?bmr=` query** (All viewports affected; React `Cannot read properties of null (reading 'customer')`).
- **P2 Defects:**
  - **F3 — SSR hydration mismatch on step-1 wizard container** (`div` id mismatch / `fd-` attribute mismatch in Next.js dev server). Non-deterministic, zero layout impact.
  - **F5 — Pager next button disabled on page 1 when total results exceed page size** (Query parser clamps `page=1` instead of advancing).
- **P3 Defects:**
  - **F6 — Wizard step label truncation @320w** (Step 1 label truncated in 320x568 and 320x640; full text intact in `aria-label`).


## Second Visual Forensic Audit Updates (Session 2)
- [x] Targeted border-crossing & collision inspection across all 28 viewports (List, Detail, Forms, Dialogs, Wizards).
- [x] Discovered **F2-B**: `Generate Receipt` modal (`PdfSheet` / `CenteredDialog`) extends 213px past 320px screen edge into overflow space; actions pushed off-screen.
- [x] Resolved discrepancy in F4/F5 between `progress.md` and `findings.md`:
  - `progress.md` F4 ("new without ?bmr= crashes") was a false positive / stale report. Real F4 is `not-a-uuid` DB leak error boundary.
  - `progress.md` F5 ("Pager next button disabled") was a false positive / stale report. Real F5 is `?page=999` PostgREST 416 error boundary.
- [x] Verified touch reachability: on Detail, direct clicks on `Cancel payment` fail at <=390px because pointer events are intercepted by preceding buttons (`Bounce cheque` or sticky header elements).
- [x] Verified clean surfaces: List (28/28 clean), Edit Form (28/28 clean), Wizard Steps 1-4 (28/28 clean, F6 minor label ellipsis).

## Fix Pass (Session 3, 2026-09-28) — real touch/swipe remediation
- [x] Reproduced F1/F2/F2-B with headed touch browser before fix (549px doc, 517px dialogs, off-canvas Cancel tap timeout).
- [x] F1 fixed per-instance (`w-full min-w-0 sm:w-auto`); shared PageHeader untouched; consumers spot-checked.
- [x] Dialogs independently inspected with open → swipe → close → reopen cycles; F1 resolved widths, existing Sheet scroll contract verified — no dialog code change.
- [x] Scroll-lock/nested-scroll verified (body hidden/restored; inner scroll with no chaining; dialogs immobile under swipe).
- [x] F4 fixed (`isUuid` → 404 on detail/edit/new-`?bmr=`).
- [x] F5 fixed (`clampPageToTotal` in list/search + `result.page` pager).
- [x] F6 left cosmetic per scope.
- [x] Desktop regression 1280/1536/1920 passed; tsc/eslint/diff-check clean; evidence shots captured (`shots/fixpay-*`).
- [x] FINAL RELEASE-GATE (2026-09-28, 6e58161): headed CDP real-touch harness
  `final-gate-verify.mjs` → `final-gate-results.json`; deep 320×568/390×844/
  568×320 (3 dialogs × 2 cycles × 11 swipes, 396 swipes, scrollX/drift 0,
  lock/restore OK) + 8-viewport geometry sweep + regression + 4-desktop +
  UUID-404 + page-999 clamp; 0 problems everywhere, 0 runtime/network
  errors, tsc + diff-check clean. No prod change at gate.
- [x] Payments CLOSED (pending commit + push of closeout docs).
- [ ] Commit + push (pending final review).

