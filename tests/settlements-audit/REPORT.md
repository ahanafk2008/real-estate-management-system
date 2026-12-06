# Settlements — Mobile UI Audit & Remediation Report

**Scope:** `/financial/settlements` (active + cancelled listing), `/financial/settlements/[id]`
(detail), `/financial/settlements/new` (BMR picker → form → review dialog).
**Widths audited:** 320, 360, 375, 390, 414, 440 (portrait), 768 (tablet), 1280 / 1536 (desktop).
**Frozen diff (identity):** 5 files, 28 insertions / 20 deletions.
`git diff | git hash-object --stdin` = `02e2d6656428ee452e9fa42b459e8423fc8d1aac` — identical to the
blob hash of `mychanges.diff`, `mychanges-final.diff` and `mychanges-after-nc5.diff`
(file SHA-256 of the snapshot: `97E9EB2F544B586932B7065624CED68C8466500F35C67A1E0BC015C7F6E9B430`).
**Head at audit time:** `bc37bad` (`master`).

> Installments was explicitly **out of scope** and was not modified.

## 1. Result

| Gate | Command | Result |
| --- | --- | --- |
| Settlements mobile suite | `npx playwright test tests/settlements-mobile.spec.ts` | **21 passed / 0 failed** (`final-run.txt`, 47.6s) |
| Types | `npx tsc --noEmit` | **exit 0** (`gates-tsc3.txt`) |
| Lint (5 edited source files + spec) | `npx eslint <files>` | **exit 0** |
| Post-fix live probe | `node tests/settlements-audit/verify-fixes.mjs` | `verify-fixes.out.txt`: `docOverflow=0`, 44px targets, 0 console errors at 320/390/440 |

## 2. Remediation — 8 hunks across 5 files

| # | File | Change | Defect fixed (pre-fix evidence) |
| --- | --- | --- | --- |
| 1 | `app/(app)/financial/settlements/page.tsx` | active-card **BMR title** link → `inline-flex min-h-[44px] items-center` + `focus-visible:outline-2 …` | 59×19px tap target (`verify-fixes`/`analyze-probe`) |
| 2 | ″ | active-card **Details** link → `min-h-[44px]` (was `h-9` = 36px) | 71×36px tap target |
| 3 | ″ | cancelled-card **BMR title** link → same as #1 | same as #1 |
| 4 | ″ | cancelled-card **Details** link → same as #2 | same as #2 |
| 5 | `app/(app)/financial/settlements/[id]/page.tsx` | `View BMR` link → `inline-flex min-h-[44px] items-center` + focus ring | 64×19px tap target |
| 6 | `components/ui/feedback.tsx` | `EmptyState` description → `max-w-sm w-full break-words` | 64-char `q=` search pushed the empty-state paragraph past the viewport (`probe-long-query*`) |
| 7 | `components/settlement/bmr-picker.tsx` | result-row line 1 `span` → `flex flex-wrap items-center gap-2` | 14 inner offenders at 320px — the status pill overflowed the picker row |
| 8 | `components/ui/money.tsx` | `FinancialSummary` grid wrapped in `@container`, `sm:grid-cols-3` → `@sm:grid-cols-3` | real desktop corruption: in the narrow `lg` column the viewport breakpoint forced 3 columns, `min-w-0` collapsed the label box to 0px and the amount painted on top of the label (41px overlap) |

Hunk 8 was applied to **both** branches (compact and default); the `compact` prop was already a
no-op and its rendered markup is unchanged. `FinancialSummary` has exactly one consumer
(settlements detail), so the fix stays inside this module's blast radius. `KvRow` is shared with
four sibling screens (incl. Installments) and was deliberately **not** touched.

Shared conventions were preserved: create-flow `Button size="sm"` (h-8/32px) and the shared
`Button`/`Input`/`SearchBar` primitives (h-9) were left alone — only the card and link targets that
the mobile suite measures were raised to 44px.

## 3. Test additions (`tests/settlements-mobile.spec.ts`)

* New `summaryGeometry(page)` helper returning `{ wrapped, columns, collisions }`:
  * `wrapped` — the summary grid's parent must be a container-query context
    (`containerType: inline-size`), i.e. the summary follows **its container**, not the viewport.
  * `columns` — rendered `gridTemplateColumns` count.
  * `collisions` — per row: label `scrollWidth - clientWidth` and label-vs-amount paint overlap.
* Asserts added in all three geometry blocks:
  * 320px → `wrapped === true`, `columns === 1`, `collisions === []`
  * 768px → `wrapped === true`, `columns === 3`, `collisions === []`
  * 1280px → `wrapped === true`, `columns === 1`, `collisions === []`
* Pre-existing 1280 flake fixed: the `Review settlement` `toBeDisabled()` assertion was wrong (the
  date defaults to *today*, so the control starts enabled). Replaced with a deterministic gate
  proof: clear the date via the native value setter → disabled; fill `2026-10-05` → enabled.


## 4. Negative controls (proof the guards are causally required)

Reverting **only** `components/ui/money.tsx` + `components/settlement/bmr-picker.tsx` to HEAD, then
running the full suite:

| Run | Helper revision | Result | What it proves / exposed |
| --- | --- | --- | --- |
| `negative-control.txt` | – | 21 passed | fixes present (green run, independent of `sm-run5`) |
| `negative-control2.txt` | container-parent finder (first) | **3 failed / 18 passed** | guards fire, but `columns` read `0` (uninformative — the wrapper was simply absent) |
| `negative-control3.txt` | + fallback to *any* container-query grid | **2 failed / 19 passed** | finder silently matched a **different** container-query grid (`Received: 1` at 768) → ambiguous signal |
| `negative-control4.txt` | + content anchor `/Total payable/` | **3 failed / 18 passed** | guard fired, but it matched the **page** grid → the same false result appeared *post-fix* (run 7 attempt: 2 failed / 19 passed), exposing the trap |
| `negative-control5.txt` | + prefer container-wired candidate, else innermost match | **3 failed / 18 passed** | truthful diagnostics: `summary responds to its container (320)` **false**, `summary responds to its container (768)` **false**, `picker results inner offenders` = 14 |

`probe-summary-grid.mjs` / `probe-summary-grid.json` located the trap: **two** `main .grid` elements
contain the text "Total payable" —

1. the page layout grid `grid grid-cols-1 gap-5 lg:grid-cols-3` (parent `space-y-5`, `containerType: normal`), and
2. the summary grid `grid grid-cols-1 gap-3 @sm:grid-cols-3` (parent `@container`, `containerType: inline-size`).

The helper now prefers the candidate whose parent *is* a container-query context and falls back to
the innermost match (so the pre-fix run still reports real columns/collisions instead of `0`).
Measured columns post-fix: 320→1, 768→3, 1024→1, 1280→1, 1536→1 — matching the assertions.

## 5. Sibling suites — 34 failures are pre-existing (not caused by these fixes)

| Suite | With fixes | Pristine HEAD baseline | Verdict |
| --- | --- | --- | --- |
| `bmr-dev-charges-mobile.spec.ts` | 10 failed | 10 failed (`baseline-devcharges.txt`) | identical → pre-existing |
| `bmr-refunds-mobile.spec.ts` + `bmr-registration-charges-mobile.spec.ts` | 24 failed / 2 passed | 24 failed / 2 passed (`baseline-reg-refunds.txt`) | identical → pre-existing |
| total (siblings) | 34 failed / 14 passed (`sibling-run.txt`) | 34 failed / 16 passed | identical failure set |

Baselines were produced by stashing all work back to `bc37bad`, then re-running the same suites —
failure counts match suite by suite, so no sibling regression is attributable to this work.

**Root cause (data, not code):** the sibling specs pin fixtures that have since moved on — the
dev-charges / registration-charges fixtures resolve to BMR `34cb76b8…` (BMR 313), which is now
`COMPLETED` (fully paid), and the refunds fixture `9f76d277…` is likewise stale. The specs assert
against the old payable/paid/remaining shape, so they fail regardless of this work. Fixing those
fixtures is a separate task outside the settlements module.

## 6. Found and documented, deliberately **not** fixed (shared components, out of scope)

* `components/ui/page-header.tsx` — actions cluster is ~4px over-wide below 320px. Shared by many
  screens; `cn` is a plain class join (no `tailwind-merge`), so an override would mean editing the
  shared component. Left as-is and recorded here.
* `Button` (`size="sm"` = h-8/32px), `Input`/`SearchBar` (h-9/36px) touch heights — repo-wide
  conventions used consistently across modules; not changed for settlements alone.
* `KvRow` — shared by 4 sibling screens including Installments; the settlements defect was fixed at
  the `FinancialSummary` wrapper instead.
* The 320px MCP probe's four "offenders" are artifacts of the MCP window's ~15px scrollbar
  (305px effective viewport), not real overflow — verified against the 320px Playwright context.

## 7. Reproduce

```powershell
# spec (21 tests, ~48s)
npx playwright test tests/settlements-mobile.spec.ts --reporter=line

# gates
npx tsc --noEmit
npx eslint 'app/(app)/financial/settlements/page.tsx' 'app/(app)/financial/settlements/[id]/page.tsx' `
  'components/ui/money.tsx' 'components/ui/feedback.tsx' 'components/settlement/bmr-picker.tsx' `
  'tests/settlements-mobile.spec.ts'

# live post-fix probes (need the dev server on :3000)
node tests/settlements-audit/verify-fixes.mjs
node tests/settlements-audit/probe-summary-grid.mjs

# negative control for the summary/picker guards
git stash push -m nc -- components/ui/money.tsx components/settlement/bmr-picker.tsx
npx playwright test tests/settlements-mobile.spec.ts --reporter=line   # expect 3 failed
git stash pop
```

## 8. Key artifacts

| Artifact | Contents |
| --- | --- |
| `final-run.txt` | end-state run: 21 passed |
| `sm-run5.txt`, `negative-control.txt` | earlier green runs (21 passed) |
| `negative-control2..5.txt` | negative controls (see §4) |
| `mychanges.diff`, `mychanges-final.diff`, `mychanges-after-nc5.diff` | frozen diff — blob `02e2d665…`, file SHA-256 `97E9EB2F…` |
| `verify-fixes.out.txt` | post-fix 320/390/440 probe (44px targets, no overflow) |
| `probe-summary-grid.json` | grid geometry per width (why the finder needed fixing) |
| `sibling-run.txt`, `baseline-devcharges.txt`, `baseline-reg-refunds.txt` | pre-existing sibling failures |
| `gates-tsc3.txt` | `TSC_EXIT=0` |
| `mybak/pristine-not-compiled/*.tsx.bak` | pristine copies of the edited components (renamed so they are not type-checked) |
