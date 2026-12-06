# LAND REGISTRATION — Mobile UI Remediation REPORT

- Date: 2026-09-30
- Scope: **Land Registration only** — `/land-registration` (mobile cards),
  `/land-registration/[id]`, `/land-registration/new`, and the BMR reverse tab
  `/bmrs/[id]?tab=land-registration`.
- Companion to the read-only forensic audit in `REPORT.md` (same folder). This
  file covers the mobile UI remediation only; the policy/permission findings
  there are unchanged.
- Mode: live Chromium probes (Playwright, staff + ADMIN/MFA) → minimal
  production fix → focused verification. No dependency added. No backend, RPC,
  service, repository, action, schema, RLS, permission or financial change.
- Git: **no commits, no stash left behind**; 3 production files edited (below).

## 1. Method & evidence

Harness (new, `tests/land-registration-audit/`):

| File | Purpose |
|---|---|
| `lib.mjs` | login (staff + ADMIN/MFA via `scripts/_mfa_secret.txt`), mobile/desktop contexts, required width matrix |
| `probe-mobile.mjs` | 44 surface probes (11 widths × list/detail/new/BMR-tab, ADMIN) + 4 staff spot-checks + special probes (unit listbox, More menu, attach dialog); JSON + screenshots |
| `probe-menu.mjs` | the More popover anchored to its trigger (the first `.popover` in the DOM is the notifications bell) |
| `probe-mobile-results-before.json` / `probe-mobile-results.json` | pre-fix and post-fix evidence |
| `probe-menu-results.json` | More-menu geometry at 320/390/440/1280 |
| `shots/` (post-fix) and `shots-before/` (pre-fix) | screenshots |

Widths: 320/360/375/390/393/402/428/430/440 (phones) + 768 (tablet) + 1280
(desktop). Fixtures: first list row (`D3D4-TEST-0003`, registration
`e2b6d5d0-…`) and its BMR (`aa7a1510-…`, COMPLETED → 4 registration rows).

## 2. Root causes found (live probes, pre-fix)

| # | Defect | Evidence (pre-fix, every phone width + 768) |
|---|---|---|
| D1 | **List mobile-card action cluster + card title below the 44px bar** | `Details` 91×36 (`h-9`); `View deed` 93×26 (`px-2 py-1 text-xs`); card title (deed number) 113–160×19 |
| D2 | **BMR Land Registration tab cards below the 44px bar** | `View Registration` 122×28 and `View Deed` 84×28 (`h-7`); card title 141–198×24 |
| D3 | **`/land-registration/new` primary-flow controls below its twin's bar** | `Find` 56×36 (`Button md`, class `mt-6` only), `Back` 59×36, `Save Registration` 132×36 — while the identical BMR create wizard (`create-wizard.tsx` 305/361/374) already carries `min-h-11 sm:min-h-0` on all three |

Both D1 and D2 are the exact class of defect the closed Dev Charges /
Registration Charges / Refunds remediations fixed with `min-h-[44px]`
(`DevChargeEditButton`, `RowAction`, the refunds card title link), and the
probes show the same pre-remediation geometry (26/28px tall, 36px `h-9`).

## 3. Exact files changed (production)

| File | Change |
|---|---|
| `app/(app)/land-registration/page.tsx` | Mobile card list only: title link + `View deed` + `Details` |
| `components/bmr/tabs.tsx` | `RegistrationsTab` only: title link + `View Registration` + `View Deed` |
| `components/land-registration/create-form.tsx` | `Find` + footer `Back`/`Save Registration` + post-create footer |

### 3.1 `app/(app)/land-registration/page.tsx` (card list, `ul.lg:hidden`)

1. Card title link: `min-w-0 break-words …` →
   `flex min-h-[44px] min-w-0 items-center break-words … focus-visible:outline-2 …`
   (the 44px card-title bar the Registration Charges title button and the
   Refunds card title link established); its row `items-start` → `items-center`
   and the date span's `mt-px` dropped.
2. `View deed` (ADMIN card action): + `min-h-[44px]` and the same
   `focus-visible` ring its sibling `Details` link already had.
3. `Details`: `h-9` → `min-h-[44px]`.

Desktop table markup (`hidden … lg:block`, incl. its `View deed` link) is
untouched — it is a mouse surface and matches the accepted sibling audits.

### 3.2 `components/bmr/tabs.tsx` — `RegistrationsTab`

1. Card title link (deed number): `inline-flex min-h-[44px] min-w-0 items-center font-serif …`
   + focus-visible ring; row `items-baseline` → `items-center`.
2. `View Registration` and `View Deed`: `h-7` → `min-h-[44px]` + focus-visible
   ring (the `RowAction` pattern, at every width).
3. `Deed on file` (STAFF neutral label, non-interactive) intentionally keeps
   its compact `h-7` chip height.

### 3.3 `components/land-registration/create-form.tsx`

1. `Find`: `mt-6` → `mt-6 min-h-11 sm:min-h-0` — byte-for-byte the class its
   twin `components/bmr/create-wizard.tsx:305` uses.
2. Footer `Back` / `Save Registration`: + `min-h-11 sm:min-h-0`
   (twin: `create-wizard.tsx:361/374`).
3. Post-create footer (`Retry upload`, `Open registration`): same
   `min-h-11 sm:min-h-0` — same footer slot, consistency-only (not
   probe-reachable without a write) so the bar never mixes 36 and 44px.
4. `sm:min-h-0` means **desktop is pixel-identical**: the bump exists below
   the `sm` breakpoint only (the established wizard precedent).

## 4. Verification results

**Focused Playwright spec:** `tests/land-registration-mobile.spec.ts` →
**12 passed / 12 (48.4s)**, 0 flaky (log: `spec-run2.log`).

- **9 mobile-width tests** (320–440, STAFF): list cards (≥1 card; desktop table
  hidden; for **every** card the title link and `Details` ≥ 44px; STAFF neutral
  "Deed on file" state and **no** "View deed" link) · create form (`Save
  Registration`/`Back`/`Find` ≥ 44px; unit trigger ≥ 44px; at 320/390 the unit
  listbox opens contained + Escape closes) · BMR tab (`View Registration` and
  the deed-number card title ≥ 44px; `Deed on file` visible; `View Deed`
  absent for STAFF) · document overflow ≤ 1 and zero console/page errors on all
  three surfaces.
- **More menu test** (320/390): after the entrance settles the popover is
  fully inside the viewport, both links visible (rows keep the accepted 36px
  band), outside click returns it to the inert closed state.
- **ADMIN test** (320/390, MFA): `View deed` (list card) and `View Deed` (tab)
  ≥ 44px; the detail page's attach/replace dialog is fully contained, its close
  control is 44px, Escape closes it.
- **Tablet/desktop test** (768 + 1280): cards↔table switch unchanged, tab
  actions ≥ 44px, `Save Registration` back to the desktop band (≤ 40px) above
  `sm`, overflow ≤ 1, zero errors.

**Live re-probe (post-fix, `probe-mobile-results.json` + `probe-menu-results.json`):**
0 console/page errors and doc-overflow 0 across all 44 surface probes, the 4
staff spot-checks and every special probe (before AND after).

| Element | Before | After |
|---|---|---|
| List card title link | 113–160 × **19** | 113–160 × **44** |
| List card `View deed` (ADMIN) | 93 × **26** | 93 × **44** |
| List card `Details` | 91 × **36** | 91 × **44** |
| BMR-tab card title link | 141–198 × **24** | 141–198 × **44** |
| BMR-tab `View Registration` | 122 × **28** | 122 × **44** |
| BMR-tab `View Deed` | 84 × **28** | 84 × **44** |
| `/new` `Find` / `Back` / `Save Registration` | 56/59/132 × **36** | × **44** on phones |
| `/new` same controls at ≥ 768/1280 | 36 | 36 (unchanged, `sm:min-h-0`) |

**Sibling BMR specs re-run** (the shared `components/bmr/tabs.tsx` was edited):
`tests/bmr-dev-charges-mobile.spec.ts` + `tests/bmr-refunds-mobile.spec.ts` +
`tests/bmr-registration-charges-mobile.spec.ts` → **36 passed / 36**
(log: `siblings-run.log`) — the closed Dev Charges / Refunds / Registration
Charges remediations are not regressed.

**Quality gates:** `npx tsc --noEmit` clean · ESLint on the 3 changed files +
the new spec clean · `git diff --check` clean.

## 5. Desktop / tablet non-regression

- 1280 (probe + spec): list renders the desktop table, cards hidden, overflow
  0; BMR tab cards keep the ≥ 44px actions (the `RowAction` precedent applies
  at every width); the `/new` footer is pixel-identical (`sm:min-h-0`).
- 768 (probe + spec): list and tab stay in card mode (`lg` boundary at 1024),
  tab actions ≥ 44px, overflow 0; `/new` footer returns to the 36px desktop
  band as designed.
- The only desktop-visible change in the module is the BMR-tab card title row
  growing to 44px (its actions were already queued for the same bar by the
  closing audits); the list card and `/new` changes are `lg:hidden` / `sm:`
  scoped respectively.

## 6. Probed clean / deliberate non-changes

Left unchanged, each with the accepted precedent it matches:

- `New Registration` (list header), `Generate PDF` + `More` (BMR header),
  the detail header `View deed` (h-8) and the attach `Replace deed` button —
  all `Button size="sm"` / module header 32px controls: the identical shared
  band the Registration Charges remediation explicitly accepted
  (`mobile-reg-charges-audit/REPORT.md` §6) and the twin `Add charge` button
  keeps. Raising them means editing shared `button-styles.ts`.
- Dialog footer `Cancel`/`Replace` (36px) and the unit-select trigger at ≥ sm
  (42px): same accepted bands (contained, reachable — verified).
- `PageHeader` back links (`Back 47×19` / `BMR Accounts 101×19`) and inline
  text links (BMR / project / plot / activity rows): shared primitives and
  text links, not action clusters — unchanged in every prior mobile audit.
- BMR "Jump to" selector chips and the `min-h-7` chip pattern (74–156×27):
  the same chip band `tests/batch4h/REPORT.md` recorded as **intact — not
  modified**.
- More-menu rows (222×36) and the notification bell popover: the BMR header
  menu was hardened and committed in `eb83c56`; rows keep the accepted 36px
  band; containment is what this audit locks (spec test 10).
- The BMR header's 52×52 badge keeps its benign 9px internal glyph overflow
  (tab-independent, shared header — documented in `mobile-reg-charges-audit`
  §6); document overflow stays 0.
- The sr-only `{pathname}` text inside BMR tab links (accessible-name
  pollution) is the pre-existing, app-wide a11y artifact the BMR mobile audit
  already logged; out of this mobile-UI scope.
- The 1280 tab strip's trailing links ("Documents"/"Activity" at x > 1280) are
  inside the designed horizontally scrollable, masked rail
  (`components/bmr/section-nav.tsx` → `Tabs … scrollFade`), reachable by pan
  and already locked by `tests/bmr-mobile-nav/verify.mjs`.

## 7. Disproven candidates (recorded so they are not re-argued)

- **"BMR toolbar `View properties` / `View payments` extend past the left edge
  (x≈-5)"** — the rect belongs to the **closed** More popover: a ghost rect.
  At 320 it sits at x=-6 but is `visibility:hidden`, `opacity:0`,
  `pointer-events:none` — fully inert (nothing visible or tappable). With the
  menu **open** the committed clamp (`eb83c56`) keeps the 224px popover inside
  with an 8px gutter: settled rect l=8 → r=232 @320, l=150 @390, l=200 @440,
  natural `right-0` fit at 1280 — `inH/inV = true`, both links visible at
  every width (`probe-menu-results.json`, `probe-menu.mjs`).
  One nuance found while locking this: during the 150ms entrance animation a
  *pre-clamp frame* protrudes the same ~6px before the anchoring effect
  commits — the first spec attempt failed on exactly that transient frame
  (-5.8px), which is why the test now asserts settled geometry (`expect.poll`).
- **"BMR tab has wide tables"** — the `?tab=land-registration` surface renders
  **no table at any width** (probe: `tables: []`); it is the card list, with
  the four mobile columns laid out in a 1→3 column `dl`.
- **"52×52 icon wrapper inner overflow"** — the shared BMR header badge's
  internal glyph box (sw 59 / cw 50), tab-independent; document overflow stays
  0. Already documented as benign in `mobile-reg-charges-audit/REPORT.md` §6.
- **"`BmrSelector` chips are undersized"** — the selector link/chip pattern
  accepts 27px (`min-h-7`) and is recorded as intact-not-modified in
  `tests/batch4h/REPORT.md`; it is the intentional compact nav band.

## 8. Negative control (the spec fails without the fixes)

To prove a green run is attributable to the fixes and not to vacuous
assertions, the three production files were temporarily reverted:

1. `git stash push -m "mbl-mobile-fix-tmp" -- <the 3 files>` → working tree
   back to HEAD (defective) state.
2. `npx playwright test tests/land-registration-mobile.spec.ts -g "mobile 320"`
   → **FAILED exactly on the defect**: `Expected: >= 44 / Received: 19` at
   spec line 124 (the list card title) — the pre-fix measurement, unchanged
   (`negative-control.log`, exit code 1).
3. `git stash pop` → restored with no conflict; the stash list is back to the
   pre-existing unrelated stash only.
4. Full spec re-run on the restored tree → **12 passed (49.6s)**
   (`spec-run3.log`).

## 9. Artifacts & how to re-run

In `tests/land-registration-audit/`:

| Artifact | What it is |
|---|---|
| `REPORT-MOBILE.md` | this report (companion to `REPORT.md`) |
| `lib.mjs` | shared harness: staff + ADMIN/MFA login (TOTP from `scripts/_mfa_secret.txt`), contexts, width matrix; `BASE = http://localhost:3000` |
| `probe-mobile.mjs` | 44 surface probes + staff/special probes → writes `_ids.json`, `probe-mobile-results*.json`, `shots*/` |
| `probe-menu.mjs` | More popover open/closed geometry at 320/390/440/1280 → `probe-menu-results.json` |
| `probe-mobile-results-before.json`, `shots-before/` | pre-fix evidence (negative state) |
| `probe-mobile-results.json`, `shots/` | post-fix evidence |
| `spec-run2.log`, `spec-run3.log` | full spec runs: **12/12** (pre- and post-negative-control restore) |
| `negative-control.log` | expected failure on reverted code (`Received: 19`) |
| `siblings-run.log` | sibling BMR specs: **36/36** (no regression in the shared `tabs.tsx`) |
| `spec-run*-pid.txt`, `siblings-pid.txt` | runtime PIDs (disposable) |

Spec: `tests/land-registration-mobile.spec.ts` (12 tests, self-contained —
needs only the dev server on :3000).

Re-run:

```bash
npx playwright test tests/land-registration-mobile.spec.ts          # 12/12
node tests/land-registration-audit/probe-mobile.mjs                 # re-measure
node tests/land-registration-audit/probe-menu.mjs                   # menu geometry
```

Quality gates at hand-off: `npx tsc --noEmit` **0**, ESLint on the 3 changed
files + spec **0**, `git diff --check` clean, no commits, no stash left
behind by this work, no dependency added, no backend/schema/permission/RPC
change.



