# BMR REGISTRATION CHARGES — Mobile UI Remediation REPORT

- Date: 2026-09-30
- Scope: **BMR Registration Charges only** (`/bmrs/[id]?tab=registration-charges`).
  Refunds / Ownership / Land Registration / Documents / Activity / Installments
  were NOT touched. Prior verified work (BMR section nav dropdown, Dev Charges,
  Payments action cluster, Trash menu, Properties dropdown) untouched and
  re-verified where a shared surface was involved.
- Mode: live Chromium (Playwright) probes → minimal production fix → focused
  verification. No dependency added. No backend/RPC/service/repository/action/
  schema/RLS/financial-logic change.

## 1. Root causes actually found (live probes, pre-fix)

Measured with `probe.mjs` (11 widths: 320/360/375/390/393/402/428/430/440/768/1280)
and `probe-dialogs.mjs` (staff + admin/MFA at 320/390/440):

| # | Defect | Evidence |
|---|---|---|
| D1 | **Card action cluster touch targets 26px tall / 38–56px wide** (Details, History, Edit, Void) | Every mobile width; admin 4-button cluster at 320: `54×26, 56×26, 38×26, 40×26`. The buttons carried the exact pre-remediation classes (`rounded px-2 py-1 text-[12px]`) that the same-day Dev Charges fix upgraded to `min-h-[44px] min-w-[44px]` in `DevChargeEditButton`. |
| D2 | **Card title button 19px tall** (it opens the Details dialog) | Title button rect `105×19` at 320–768. |

Probed clean — **left unchanged by scope discipline**:

- Horizontal document overflow = **0** at all 11 widths (pre- and post-fix).
- Cards ↔ table switch correct: cards visible below `lg`, desktop table hidden
  below `lg`, table visible at 1280, cards hidden at 1280.
- All four dialogs (Add / Edit / Details / Void) fully contained at 320/390/440
  (`inH/inV = true`, panel overflowX = 0), footer actions in viewport, close
  button 44px, Escape closes, outside-click closes.
- Charge-type listbox popups viewport-contained; Escape closes the listbox
  first while the dialog stays open, second Escape closes the dialog.
- Section dropdown (`BMR section`) contained at every width; Escape closes it.
- Console errors = 0, page errors = 0 on every probe session.
- `Add charge` = 32px (`Button size="sm"`) — the identical shared pattern the
  completed Dev Charges remediation accepted; `Button`/`button-styles` are
  shared by unrelated surfaces → intentionally NOT changed.
- Dialog footer buttons = 36px (`Button md`) — shared primitive, contained and
  reachable → NOT changed.
- Void correctly disabled for staff and for charges with recorded payments
  (business rule, not a UI defect).

Probe methodology note: bare `[role="dialog"]` selectors match the AppShell's
permanently mounted mobile drawer (documented FP in prior audits); all dialog
probes were title-scoped (`:has(h3:text(...))`).

## 2. Exact files changed

| File | Change |
|---|---|
| `components/registration/registration-charges-table.tsx` | Production fix (only file): `RowAction` + card title button (below). |
| `tests/bmr-registration-charges-mobile.spec.ts` | New focused Playwright verification (13 tests). |
| `tests/mobile-reg-charges-audit/*` | Audit harness: `lib.mjs`, `probe.mjs`, `probe-dialogs.mjs`, `measure-desktop.mjs`, `_bmr.json`, `_void-bmr.json`, probe results, screenshots. |

No other production file touched. `tsc`, ESLint, `git diff --check` all clean.

## 3. Exact UI changes

1. `RowAction` (used by the mobile card action cluster **and** the desktop
   table cells): `rounded px-2 py-1 …` →
   `inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded
   px-2 py-1 … focus-visible:outline-…` — the exact Meridian pattern the Dev
   Charges remediation established (`DevChargeEditButton`). Actions now
   44×44+ at every width; tones/disabled/title behavior unchanged.
2. Mobile card title button: + `flex min-h-[44px] items-center` so the
   title → Details tap target is ≥44px (was 19px). Desktop title is a `<span>`
   → desktop unaffected by this change.


## 4. Verification results

`npx playwright test tests/bmr-registration-charges-mobile.spec.ts` →
**13 passed / 13 (38.3s)**, 0 flaky, run twice (before and after a
stash-based negative control).

- 9 mobile width tests: 320, 360, 375, 390, 393, 402, 428, 430, 440 — each
  asserts: cards visible (≥1 hard), desktop table hidden (`table:visible`
  = 0 hard), document overflow ≤1, Add/Details/History/Edit visible
  (`:visible`-scoped, no hidden-element `.first()` traps), every card action
  and the card title ≥44px, staff sees NO Void (permission guard), section
  trigger ≥44px + dropdown viewport-contained + Escape closes it, zero
  console/page errors. Screenshots at 320 and 390.
- 2 dialog tests (320, 390): Add/Edit/Details dialogs contained (panel box +
  internal overflow), footer Cancel/submit reachable (in-viewport asserts),
  charge-type listbox contained, Escape layering (listbox → dialog), outside
  click closes, zero errors.
- 1 admin test (320, MFA): 4-button cluster (incl. Void) all ≥44px, Void
  enabled on an UNPAID charge, Void dialog contained + footer reachable +
  Escape closes, zero errors.
- 1 combined test: tablet 768 (cards, table hidden, ≥44 Edit, overflow, no
  errors) + desktop 1280 (table visible, cards hidden, actions visible,
  Add dialog contained, no errors) + global `/financial/registration-charges`
  desktop regression (table visible, cards hidden, row actions visible,
  overflow 0, no errors).

**Negative control:** with the fix stashed, the 320px test fails at the first
touch assertion (`Received: 19`) — the spec detects the original defects and
cannot silently pass.

Quality gates: `npx tsc --noEmit` = 0 · ESLint on both touched files = 0 ·
`git diff --check` = 0.

## 5. Desktop regression

- **PASS.** 1280 tab: table visible, cards hidden, Details/History/Edit
  reachable, dialog contained, overflow 0, 0 errors.
- **PASS.** Global Registration Charges 1280 (shared component): unchanged
  layout behavior, 0 errors.
- Reference check: the accepted Dev Charges desktop table renders the same
  44px action buttons at 1280 (`rowH=65, Edit 44×44`), so the pattern is
  desktop-proven; registration desktop rows keep their height (driven by the
  two-line charge-type cell, not the action cell).
- Cross-module guard: `tests/bmr-dev-charges-mobile.spec.ts` re-run after the
  change → **10 passed / 10** (no regression to Dev Charges or Payments).

## 6. Remaining issues / deliberate non-changes

- `Add charge` header button remains 32px (`Button size="sm"`) — identical to
  the accepted Dev Charges Add button; raising it would require editing shared
  `button-styles.ts` (touches unrelated surfaces) or diverging twin tabs.
  Documented, not changed.
- Dialog footer buttons remain 36px (`Button md`) — shared primitive, proven
  contained and reachable at all widths.
- The BMR header 52px badge icon has a benign 9px internal glyph overflow that
  does NOT affect document overflow (tab-independent, shared header) — left
  alone per scope discipline.
