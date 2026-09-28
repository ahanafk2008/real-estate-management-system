# Payments module — forensic findings (read-only audit)

Evidence: `sweep-*-results.json`, `shots/`, `logs/analyze-*.txt`; dialog panel geometry in REPORT §4.2, probes in §6.1.
Severity: **P1** blocks a core mobile task · **P2** real defect (degraded UX / robustness) · **P3** minor/cosmetic.
No application code was modified; no financial mutation was performed.

## P1

### F1 — Detail header action cluster overflows 20/28 mobile viewports
- Source: `components/ui/page-header.tsx:50` renders the actions cluster as
  `flex shrink-0 flex-wrap items-center gap-2`. `shrink-0` pins the row at max-content
  (~533px: Generate Receipt / Edit / Bounce cheque / Refund / Cancel payment), so the inner
  `flex-wrap` never engages.
- Document overflow at every viewport narrower than 549px — 320x568, 320x640, 360x640,
  360x720, 360x780, 360x800, 375x667, 375x812, 390x844, 393x852, 393x873, 400x800,
  412x869, 412x915, 414x896, 428x926, 430x932, 480x854, 480x960, 540x960
  (`active:doc-overflow` + `active:site-overflow`, `documentElement.scrollWidth = 549`,
  +229px @320w; cluster right edge x=549).
- Off-canvas controls @320x568: `Bounce cheque` x217–337, `Refund` x345–417,
  `Cancel payment` x425–549 — all outside the 320px viewport (`active:offscreen`).
- Consequence: Playwright could not tap **Cancel payment** at 19/28 viewports in both the
  detail and dialog sweeps (`*:tap-failed` 8s click timeout). Same header appears on the
  CANCELLED/CHEQUE/BOUNCED/REFUNDED/Finalized detail variants (`cancel-dialog`,
  `cheque`, `refunded`, `finalized` doc/site-overflow records).
- Evidence: `shots/detail-active-320x568.png` (h-scroll bar visible at bottom).

## P2

### F2 — Cancel/Bounce dialog panel exceeds the viewport at the smallest sizes
- `cancel-dialog:panel-outside-vp` at 7 viewports: 320x568, 320x640, 360x640, 360x720,
  360x780, 360x800, 375x667; `bounce-dialog:panel-outside-vp` at the same 8 (adds 375x812).
  Per-viewport panel rects: REPORT §4.2.
- Cause chain: the F1 document overflow widens the modal's containing box to the document
  width (549px), so the panel is centred in a 549px box and its right edge lands outside a
  ≤375px viewport; on short portrait screens the panel bottom also exceeds the viewport.
- Short landscape screens (568x320, 640x360): the reason `<textarea>` / required-reason
  control is out of the initial view (`cancel-dialog:reason-out-of-view`,
  `bounce-dialog:off-view` ×2 each) and the panel relies on an inner `overflow-y-auto`
  scroller (`cancel-dialog:inner-scrollers` at 8 landscape viewports, 320–430px tall).
- Not a data-loss issue (nothing submits), but the confirm/reason area is not fully
  visible without inner scrolling on the smallest screens.

### F2-B — Receipt Dialog (`PdfSheet` / `Generate Receipt`) Severely Overflows Mobile Viewports (NEW)
- Discovered & confirmed during the Second Visual Forensic Audit on `GeneratePaymentReceiptButton` (`components/pdf/generate-pdf-button.tsx:315`).
- When opened from `/financial/payments/[id]`, the `PdfSheet` (`CenteredDialog`) panel is centered within the 549px document width established by F1.
- At 320x568, the modal dialog panel has dimensions `width: 517px`, `left: 16px`, `right: 533px`.
- **213px of the modal hangs outside the 320px physical mobile viewport** (`shots/receipt-dialog-320x568.png`).
- Consequence: The close button in the header is outside the viewport, and primary action buttons in the dialog footer (`Share PDF`, `Generate (6)`) are pushed completely off-screen unless the user discovers accidental document horizontal panning.
- In short landscape (568x320, 640x360), the vertically-stacked modal buttons (`Cancel`, `Share PDF`, `Generate (6)`) extend down to `bottom: 291px` inside a 288px panel, requiring inner vertical scrolling to operate (`shots/receipt-dialog-568x320.png`).
- Priority: **P1** (completely broken modal layout & off-canvas action buttons).


### F3 — SSR hydration mismatch (record-payment form, 1 occurrence @480x854)
- Forms sweep @480x854: console error
  `A tree hydrated but some attributes of the server rendered HTML didn't match the
  client properties. This won't be patched up. …` (truncated by React).
- Indicates a server/client branch mismatch in the wizard form tree (React hydration is
  abandoned for that subtree). The ledger records `ce=2` at that viewport, but the
  harness preserves only the first message (200/220-char cap) — the second is presumed
  to be React's follow-up for the same mismatch and cannot be verified.
- **Not reproduced** on two faithful re-walks of the full forms flow at 480x854
  (`diag4.mjs`: picker-only page, Find server action, wizard step 1/2, method dropdown,
  edit + locked edit → 0 console errors both runs) → non-deterministic (timing/HMR-
  dependent in the dev server). Real logged error, but no visible layout break recorded.

### F4 — Malformed payment UUID → error boundary + uncaught pageerror (not a clean 404)
- Probe `bad-uuid-detail` (`/financial/payments/not-a-uuid`) at all 3 probe viewports
  (390x844, 568x320, 844x390): HTTP **200**, body
  `This page couldn't load — A server error occurred. Reload to try again. Reload
  ERROR 4189960066`, plus an uncaught pageerror
  `invalid input syntax for type uuid: "not-a-uuid"` (raw Postgres text reaches the client).
- The nil-UUID probe correctly renders the app 404 page, so the gap is specifically
  missing UUID-format validation before the param hits PostgREST
  (`lib/repositories/payment.repository.ts` `getPayment()`).
- Effect: instead of 404, the user sees a generic "server error" retry screen, and DB
  error text leaks into the console/pageerror ledger (also raises an error-boundary
  incident id on screen).

### F5 — `?page=999` triggers PostgREST 416 (PGRST103), page is not clamped
- Probe `page-999` at all 3 probe viewports: error boundary
  `A server error occurred … ERROR 2894803733` + uncaught pageerror
  `Requested range not satisfiable`.
- Source: `listPayments` / `searchPayments` (`lib/repositories/payment.repository.ts:137,360`)
  use `normalizePage` + `pageRange` directly — there is **no** `clampPageToTotal` step,
  unlike `audit.repository.ts:79-86` (and ledger/refund/landRegistration) which
  first-count-then-clamp precisely to avoid PGRST103.
- `page=abc`, `page=0`, `page=-1` all fall back to page 1 correctly — only the
  beyond-the-end page hits the unclamped Range.
- Effect: any user (or crawler/link) hitting `?page=999` gets a full-page "server error"
  instead of the last page.

## P3

### F6 — Wizard step label truncation @320w (forms, 2 viewports)
- `w1:clipped-text` @320x568 and 320x640: step-nav `SPAN.min-w-0.flex-1.truncate`
  ("Payment information") `scrollW=135 > clientW=125` → ellipsis on step 1 of 4 label.
  Cosmetic; the full label remains in the `aria-label` ("Step 1 of 4: Payment information…").

## Verified OK — not defects (classified)
- **`cancelled:no-final-copy` ×28 (dialog sweep)** — harness capture gap: source-verified
  `components/payment/actions.tsx` renders `{unavailableReason()}` → "This payment is final"
  in a `<span>` outside the probe's capture selector. Copy exists in the UI.
- **Landscape method-dropdown "listbox overflow"** — false positive (`diag3.mjs`):
  the overflow exists only in document coordinates; visually the listbox is inside the
  viewport at all landscape sizes.
- **`finalized:clipped-text` (3×)** — `TD.truncate` ellipsis is intentional column design.
- **Superseded: sweep-detail `dialog:*` + `error-detail:TypeError` records** — the old
  detail sweep's probe measured the app-shell drawer instead of the modal and its cheque
  step crashed on `rec.m` undefined; replaced by `sweep-dialog-results.json`
  (authoritative dialog pass). Kept only as history.
- **Dev-environment WebSocket console error ×1** (Supabase realtime, direct-IP URL) —
  environment noise, not module code.
- **Injection/edge searches**: `q=' OR 1=1--` → empty state, no crash; `q=%` → 182
  results (literal match); 200-char `q` → empty state. All safe.
- **`status=BOGUS` and lowercase `status=active`** are silently ignored → unfiltered list
- **False Positive Reconciliations from First Audit (`progress.md` vs `REPORT.md`)**:
  - `progress.md` claimed "F4: `/financial/payments/new` crashes with Unhandled Runtime Error when visited without `?bmr=` query". **FALSE POSITIVE / NOT REPRODUCED**. Tested live: returns HTTP 200, renders BMR picker cleanly with 0 console errors. The true F4 is malformed UUID syntax error leaking DB internals.
  - `progress.md` claimed "F5: Pager next button disabled on page 1". **FALSE POSITIVE / NOT REPRODUCED**. Tested live: Page 1 renders active link `Next` pointing to page 2; page 2 renders active links `Previous` and `Next`. The true F5 is PostgREST 416 on `?page=999`.
- **Edit Form Target Allocation Rows (`max-h-[60vh]`)**: Verified OK across all 28 viewports. Inputs (`w-32`) and text rows fit within card boundaries with no horizontal overflow.
- **Wizard Allocation Step 3**: Auto-distribute button wraps (`w-full sm:w-auto`); inputs (`w-32`) fit inside allocation list item width (input right: 206px vs container right: 282px @ 320px screen).

  (graceful fallback; note: filter parsing is case-sensitive — `active` does not equal `ACTIVE`).
- **`/financial/payments/new?bmr=<unknown>`** renders the app 404 page (defensible guard).
- **List sweep 28/28 and desktop sweep 4/4**: 0 problems, 0 console/page/HTTP errors.

## Ledger totals (REPORT §8)
| Sweep | Console errors | Page errors | HTTP ≥ 400 | Problems |
| --- | --- | --- | --- | --- |
| list | 0 | 0 | 0 | 0 |
| detail (superseded pass) | 0 | 0 | 0 | 28 (see Classified) |
| dialog | 1 (dev WS) | 0 | 0 | 28 |
| forms | 2 (both @480x854 — F3, 2nd msg uncaptured) | 0 | 0 | 3 |
| interact | 0 | 6 (F4+F5 ×3 probe viewports) | 0 | 3 |
| desktop | 0 | 0 | 0 | 0 |

## Fix pass (2026-09-28) — status per finding
- **F1 FIXED** — `app/(app)/financial/payments/[id]/page.tsx`:
  `actionsClassName="w-full min-w-0 sm:w-auto"` (per-instance; shared
  PageHeader untouched). Overflow 0 at 320/360/390/430/480 widths; all five
  detail actions in-viewport and tap-reachable; Cancel tap OK (was 8s
  timeout). Variants + neighbors verified.
- **F2 / F2-B FIXED via F1, no dialog code change** — Cancel/Bounce/Receipt
  panels fit after the document overflow was removed (288px @320, was
  517px); short-landscape inner scroll + reachable footers verified by real
  swipe testing (dialog rect immobile across all gestures; body lock/restore
  correct; nested scroll with no chaining).
- **F4 FIXED** — `isUuid` → `notFound()` in payment detail, payment edit,
  and record-payment `?bmr=`; malformed ids now 404 with 0 pageerrors.
- **F5 FIXED** — `listPayments`/`searchPayments` use
  count → `clampPageToTotal` → valid range (audit/ledger/refund pattern);
  list page renders `result.page`; `?page=999` shows page 4 of 4, no 416.
- **F6 unchanged** — cosmetic ellipsis only; wizard untouched.
- Manual swipe QA gate passed (see REPORT.md fix-pass section for the
  per-viewport touch/scroll record); desktop regression passed; tsc/eslint/
  diff-check clean.

## FINAL RELEASE-GATE (2026-09-28, commit 6e58161) — CLOSED
- Harness: `final-gate-verify.mjs` (headed, CDP real touch) →
  `final-gate-results.json`. Deep touch on 320×568, 390×844, 568×320
  (Cancel/Bounce/Receipt × open → 11 swipes → close → reopen ×2 cycles =
  132 swipe-records/viewport, 396 total); geometry sweep on 8 more
  (360×640, 375×667, 412×915, 844×390, 360×720, 393×852, 430×932,
  640×360). Result: 0 problems on 11/11 viewports.
- Detail: all 5 actions in-view-H, hit-test uncovered, scrollX 0,
  docOverflow 0 (@320: 3 wrapped rows, Cancel 16–140; @568: single row,
  Cancel 425–549). Dialogs: Cancel/Bounce 288px @320 / 358 @390 / 536
  @568, Receipt 288px @320 with close-X + 3 footers reachable; every
  swipe scrollX 0, drift 0, bg scrollY 0, 0 new errors; close restores
  body scroll, reopen identical. None of the user's original complaint
  symptoms observed on any swipe.
- Regression (list/record/wizard/edit/locked): 0 problems at all 3 deep
  viewports. Desktop 1280×720/1280×800/1536×864/1920×1080: 0 problems.
- UUID `/not-a-uuid` → app 404, 0 pageerrors, no PG leak. `?page=999` →
  "page 4 of 4", no 416/boundary, 0 pageerrors.
- Runtime/network: 0 console/page/HTTP≥400 across all gate contexts,
  including per-swipe deltas. tsc clean, diff-check clean.
- Visual authority: `shots/gate-detail-*`, `shots/gate-open-cancel-*`,
  `shots/gate-open-receipt-*`, `shots/gate-desktop-*`.
- No production change at gate. Payments is CLOSED.
