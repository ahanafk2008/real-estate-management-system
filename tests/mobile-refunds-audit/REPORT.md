# BMR REFUNDS — Mobile UI Remediation REPORT

- Date: 2026-09-30
- Scope: **BMR Refunds only** (`/bmrs/[id]?tab=refunds`) — the *Plan Registration
  Refund* flow: the refunds list, the ADMIN "New Refund" payment-selection
  dialog, and the refund wizard (form, dropdowns, footer, submit). Shared
  surfaces (Dev Charges, Registration Charges, global Refunds list, BMR header
  action cluster) were re-verified, not redesigned.
- Mode: live Chromium (Playwright) probes → minimal production fix → focused
  verification. No dependency added. No backend/RPC/service/repository/action/
  schema/RLS/financial-logic change. **No refund was ever submitted** — every
  admin probe ended by cancelling at the confirm step.

## 0. What "Plan Registration Refund" resolves to

No literal `Plan Registration` label exists anywhere in the codebase (grep over
`app/`, `components/`, `lib/`, `supabase/migrations/`, `docs/`, `tests/`). In
this domain the "plan" is the BMR account (`bmr_accounts`) and its registration
stage payments, so the referent is the BMR-level refund flow:

1. **Refunds tab card header → "New Refund"** (ADMIN **and** ACTIVE BMR) — the
   surface this audit targets.
2. **BMR header → "Refund"** (`BmrActions`, ADMIN + ACTIVE) — the same
   `BmrRefundButton`, verified as well since it shares the dialog.

Both open `components/bmr/refund-button.tsx` → *"Refund a payment"* dialog →
`/financial/refunds/new?payment=…` (refund wizard). Refundable = ACTIVE payments
holding ACTIVE allocations (`payment_allocations.status = ACTIVE`), which covers
BOOKING / INSTALLMENT / DEV_CHARGE / **REG_CHARGE** allocations — confirmed live
on BMR 213 (six refundable payments incl. a REG_CHARGE allocation).

## 1. Root cause actually found (live probes, pre-fix)

| # | Defect | Evidence |
|---|---|---|
| D1 | **The BMR Refunds tab rendered only the desktop `<table>` at every width, with no mobile card list — the Reason and Status columns sat behind a hidden horizontal scroll.** | 390px: table `634px` wide inside a `341px` `overflow-x-auto` wrapper → **293px unreachable**; cell right edges `Date 79 / Amount 158 / Method 228 / Reason 548 / Status 651` → Reason 158px and Status 261px past the 390px viewport. 320px: the same `634px` table in a `271px` wrapper → **363px unreachable**. `main ul.lg\:hidden` count = **0** (no card list). Document overflow was **0** in both cases, so a document-overflow-only check could never see it. |

Probed clean — **left unchanged by scope discipline**:

- Horizontal document overflow = **0** at every width on all refund surfaces
  (pre- and post-fix).
- *"Refund a payment"* dialog: panel contained at 320 (`288×387` @ 16,229) and
  390 (`358×192` @ 16,326); all six refundable payments listed, the list scrolls
  inside its own bounds (scrollH = clientH = 316, no row clipped); close button
  44×44; Escape and outside-click close.
- Refund dialog rows are **38px** — the exact `px-3 py-2.5 text-sm` row this
  module already ships in `components/refund/payment-picker.tsx` (38px),
  `components/payment/bmr-picker.tsx` (38px) and `refunds-table.tsx`'s mobile
  "Details" (36px), all verified in the closed Payments / Refunds
  remediations → **not changed** (touching only the BMR dialog would create a
  mixed tap standard inside one module).
- Wizard: overflow 0; no element wider than the viewport (portalled listboxes
  included); MeridianSelect triggers 44px; method listbox `301×186` @390 /
  `231×186` @320 and admin listbox `301×318` @390 / `231×318` @320 — all fully
  inside the viewport with internal scrolling; Mobile-Banking conditional fields
  stack full-width (231px @320); date input 231px; textarea 84px.
- Wizard footer submit "Review refund" **36px** (`Button` md) and the confirm
  dialog's Cancel / "Issue refund" **36px** — shared `Button` primitive,
  contained and reachable → not changed (same call the Dev / Registration
  Charges remediations documented).
- Confirm step: *"Issue this refund?"* panel `288×438` @320 at (16,141)-(304,579)
  — contained; both actions inside the viewport; Escape / outside-click safe.
- Allocation checkbox row 40px @390 / 60px @320 — matches the accepted payments
  wizard allocation rows (`components/payment/record-wizard.tsx`, `px-3 py-2.5`)
  → not changed.
- BMR header action cluster (Record Payment / Settlement / Refund / More) wraps
  cleanly at 320 (< viewport, no overflow).
- Console errors = 0, page errors = 0 in every probe session.


## 2. Exact files changed

| File | Change |
|---|---|
| `components/bmr/tabs.tsx` | Production fix (**only** file) — one hunk inside `RefundsTab` |
| `tests/bmr-refunds-mobile.spec.ts` | New focused Playwright verification (13 tests) |
| `tests/mobile-refunds-audit/_bmr.json` | Scan fixture: ACTIVE BMR with 3 refund records (list probe) |
| `tests/mobile-refunds-audit/_entry-bmr.json` | Scan fixture: ACTIVE BMR with 6 refundable payments (dialog + wizard probe) |
| `tests/mobile-refunds-audit/_control-bmr.json` | Scan fixture: BMR with dev + registration charges (shared-module control) |
| `tests/mobile-refunds-audit/shots/*` | Verification screenshots (390 cards, 390 entry dialog, 390 confirm, 768, 1280, global refunds) |
| `tests/mobile-refunds-audit/REPORT.md` | This report |

`git diff --check` clean · `npx tsc --noEmit` clean · ESLint clean on both
touched files.

## 3. Exact UI changes (all inside `RefundsTab`)

1. Desktop table wrapper: `overflow-x-auto` → **`hidden overflow-x-auto lg:block`**
   — the table is now lg+ only, exactly like the Dev Charges and Registration
   Charges tabs.
2. **New mobile card list** (below `lg`):
   `<ul className="divide-y divide-edge-soft lg:hidden">` with
   `li className="px-4 py-3 sm:px-5"`:
   - the refund **date is the card's title and its tap target** —
     `inline-flex min-h-[44px] min-w-0 items-center font-mono text-[12.5px]
     font-semibold …` (the Meridian 44px bar that `DevChargeEditButton` and the
     registration `RowAction` established), with an `aria-label` mirroring
     `refunds-table.tsx`'s "View details for refund of …" and the **same**
     `/financial/refunds/{id}` target the desktop date cell links to;
   - status pill on the same row (`StatusPill`, unchanged component);
   - reason paragraph (`break-words`, so long reasons wrap instead of clipping);
   - a 2-column `dl` with **Amount** (`<Money tone="brick">`, identical to the
     table cell) and **Method** (`MethodTag`).
3. Nothing else: no data, financial, permission or semantics change. The desktop
   table markup is byte-identical apart from its re-indentation inside the new
   `lg:block` wrapper, so lg+ rendering is unchanged.

Every desktop column (Date, Amount, Method, Reason, Status) is represented on
the card — the mobile view now shows **more** information than the pre-fix
mobile view, never less.

## 4. Verification results

- `npx playwright test tests/bmr-refunds-mobile.spec.ts` → **13 passed / 13 (43.6s)**,
  re-run back-to-back (≈3×) with no flakes after the cross-surface control was
  hardened against a pre-existing dev-mode hydration warning (see §6).
- `npx playwright test tests/bmr-refunds-mobile.spec.ts tests/bmr-dev-charges-mobile.spec.ts tests/bmr-registration-charges-mobile.spec.ts`
  → **36 passed / 36 (1.9m)** — the two previously verified mobile specs still
  pass untouched (no regression from the shared `tabs.tsx` change).

Coverage of the new spec:

- **9 mobile width tests** (320, 360, 375, 390, 393, 402, 428, 430, 440; staff):
  card count **equals** the `N refund records` count the server rendered (no
  record may hide), `main table:visible` = 0, document overflow ≤ 1, the card
  carries the hidden table's Amount and Reason plus Method and Status text,
  card tap target **≥ 44px**, staff sees **no** "New Refund" (Class B guard), and
  the card navigates to the refund record (`h1` "Refund of …").
- **admin 320px and 390px (MFA)**: ADMIN "New Refund" → dialog contained with
  every payment row inside the viewport → Escape closes without navigating →
  wizard `h1` "Issue Refund", nothing wider than the viewport, allocation
  selects, method listbox contained + Mobile-Banking fields appear, admin
  listbox contained → submit enables → confirm dialog contained with both
  actions reachable → **cancelled (never submitted)**.
- **768** cards / table hidden; **1280** table with all five headers, cards
  hidden, ADMIN entry still opens the contained dialog.
- **390 negative control**: Dev Charges cards, Registration Charges cards and the
  global Refunds cards all still render with their tables hidden and overflow ≤ 1.


## 5. Negative control (proves the spec detects D1)

1. Backup: `Copy-Item components\bmr\tabs.tsx $env:TEMP\tabs.tsx.fixed`
2. `git stash push -- components/bmr/tabs.tsx` (file reverts to its HEAD state)
3. `npx playwright test tests/bmr-refunds-mobile.spec.ts` → **11 failed / 2 passed**;
   every width test failed on exactly the new defect assertion:

   ```
   Error: one card per refund record
   Expected: 3
   Received: 0        (tests/bmr-refunds-mobile.spec.ts:156 @ 390px)
   ```

4. `git stash pop` → fix restored, verified **byte-identical** to the backup, and
   the suite is green again (13 passed / 13).

Note on this working tree: the Dev Charges and Registration Charges mobile card
lists are themselves *uncommitted* here, so the stash also reverted those two
tabs — that is why 11 (not 9) tests failed. The width-test failure message above
isolates the refunds defect on its own.

## 6. Out-of-scope observations (measured, reported, **not** changed)

- Refund dialog payment rows **38px** and the global refunds card "Details"
  **36px** — the refunds/payments module's own picker convention (§1); changing
  only the BMR dialog would create a mixed standard inside one module.
- Wizard form controls **36–40px** — shared `Button` / `Input` primitives;
  contained and reachable.
- **Pre-existing, intermittent React dev-mode hydration console error**
  (`"A tree hydrated but some attributes of the server rendered HTML didn't
  match…"`) surfaces on the *unaudited* cross-surface pages (global Refunds /
  charge tabs), never on the refunds surfaces during any of the ~6 verification
  runs. The audit's own surfaces still assert **zero** console errors; only that
  one message is filtered in the cross-surface control test, so the control
  cannot flake on unrelated app-wide noise.
- The working tree already carried unrelated uncommitted changes from earlier
  audits (18 files: land registration, settlements, `dev-charge-edit`,
  `registration-charges-table`, a findings doc). They were **not** touched; the
  `components/bmr/tabs.tsx` diff therefore contains three pre-existing hunks
  besides this audit's, whose hunk header is exactly:

  ```
  @@ -821,31 +879,76 @@ export function RefundsTab({
  ```

## 7. Reproduce

```powershell
# the app must already be running on :3000
npx playwright test tests/bmr-refunds-mobile.spec.ts
npx playwright test tests/bmr-refunds-mobile.spec.ts tests/bmr-dev-charges-mobile.spec.ts tests/bmr-registration-charges-mobile.spec.ts
npx tsc --noEmit
npx eslint components/bmr/tabs.tsx tests/bmr-refunds-mobile.spec.ts
```

Fixtures: `tests/mobile-refunds-audit/_bmr.json` (BMR 240 — 3 refund records),
`_entry-bmr.json` (BMR 213 — 6 refundable payments), `_control-bmr.json`
(BMR 313 — dev + registration charge). Admin MFA uses
`scripts/_mfa_secret.txt` with RFC-6238 TOTP (base32, SHA-1, 6 digits) — the same
helper the Registration Charges spec uses.
