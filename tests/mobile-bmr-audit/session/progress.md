# BMR Accounts mobile audit — session checkpoint (2026-09-27)

## Baseline
- HEAD `50a3aa9` (fix(customers): harden mobile responsive surfaces), branch `master`.
- Working tree already modified before this session (prior BMR mobile hardening,
  **untouched today**): 6 files, +130 −11 — `app/(app)/bmrs/[id]/page.tsx`,
  `components/bmr/actions.tsx`, `components/bmr/cancel-form.tsx`,
  `components/bmr/create-wizard.tsx`, `components/payment/record-wizard.tsx`,
  `components/ui/page-header.tsx`.
- **No source file was changed in this session** (a planned touch-target patch to
  six dialog/sheet files was aborted before writing; `git diff --name-only` confirms
  none of them are modified, and `min-h-11` is absent from all six).

## Regression harness re-run against the current tree
- `node tests/mobile-bmr-audit/fix-verify.mjs` → **`DONE pass=51 fail=0 skip=0`**
  (log: `session/fix-verify-rerun.log`; previous record preserved at
  `session/baseline-after-verify-results.json`).
- Covers the 4 previously fixed defects, 13 sweep viewports (320x568 … 1920x1080,
  0 document overflow) and desktop/tablet non-regression.

## Defect carried into this session: "dev-charges row Edit is off-screen" → DISPROVEN
No fix applied. Measurements (detail page `a445b298-…`, `?tab=dev-charges`):

| viewport | wrapper `overflow-x-auto` client / scroll | pan max | Edit rect after pan | operable |
|---|---|---|---|---|
| 375x812 | 313 / 487 | 161 = max | l293–r331, fully inside | hit-test true |
| 390x844 | 341 / 487 | 146 = max | l308–r346, fully inside | real click opened the sheet |
| 1280x720 | 625 / 625 | 0 (fits) | l852–r890, visible without pan | — |

- At 390x844 a **real mouse click** on the panned-in Edit button opened
  "Edit development charge"; `Escape` closed it.
- Pattern check: **all seven** BMR detail-tab tables use a plain `overflow-x-auto`
  wrapper (`components/bmr/tabs.tsx` lines 133/257/408/555/632/721/821) — the
  scrollable tab table is the established, consistent detail-tab pattern.
  The `hidden … lg:block` table + `lg:hidden` card-list pattern lives in the *global
  module* tables (`components/dev-charge/dev-charges-table.tsx` 48/112,
  `components/registration/registration-charges-table.tsx` 161/258); the comment
  "mirrors the Dev-charges/Refunds pattern" refers to those module pages, not the
  BMR detail tab. Restructuring the tab into a card list would be a speculative
  7-table redesign, so it was deliberately not done.

## Tab strip reachability at 1024 (was unverified)
- `sw 1140 / cw 676`, pans `0 → 464` (exactly max).
- Mask transitions as designed: start = `to right, black calc(100% - 20px), transparent`,
  end = `to left, …` (matches `components/ui/page-header.tsx` `Tabs` logic).
- After panning, the trailing tabs are fully inside the strip, and a real click on
  "Land Registration" (initially off-screen) navigates to `?tab=land-registration`.
- Console: no app errors today. The only error entry in the whole session was the 404
  from my own `fetch('/api/dev-placeholder')` probe in a previous step; every BMR
  navigation, pan, click and sheet open produced 0 errors.

## Open findings — NOT fixed, they need a scope decision
1. **Accessible-name pollution** — `components/ui/page-header.tsx:473`
   `<span className="sr-only">{pathname}</span>` sits inside every tab `Link`, so each of
   the 12 tabs announces `"<Label>/bmrs/<uuid>"` (the *current* path), e.g.
   "Refunds/bmrs/a445b298-…". Misleading and noisy for screen-reader users. Introduced by
   unrelated commit `4c1c0a8`, present at every viewport (not mobile-specific); no test
   selects tab links by exact name, so it can be revisited safely.
2. **Touch-target inconsistency** — `min-h-11 sm:min-h-0` (44px) is applied only to
   primary-flow controls: `record-wizard.tsx` 939/945/949, `create-wizard.tsx`
   305/361/367/374, `cancel-form.tsx` 76, `pdf/generate-pdf-button.tsx` 94/221/230/245.
   The secondary sheets (`edit-financials-sheet`, `dev-charge-add/-edit`,
   `link-property-dialog`, registration `add-sheet`/`edit-sheet`) still render 36px
   footers (base `Button` `h-9`), and the dev-charges inline row Edit is 38×26.
   A previous session treated sub-44px primary buttons as defects and fixed them;
   extending that rule to these sheets is a 6-file design change and was not made here.
3. Action bar wraps to 3 rows at 320–932 (Refund + More on row 3) — awkward hierarchy
   but no overflow, clipping or occlusion; not declared a defect.

## Evidence in `tests/mobile-bmr-audit/session/`
`fix-verify-rerun.log`, `fix-verify-rerun.err`, `baseline-after-verify-results.json`,
`dev-charges-375x812-table-panned-start.png` / `-end.png`,
`dev-charges-390x844-table-panned-start.png` / `-end.png` (element shots of the table
wrapper: the Edit column is off-view at scroll-start and fully visible at scroll-end),
`dev-charges-edit-sheet-opened-390x844.png` (sheet opened by the click after panning),
`dev-charges-1280x720-table-no-scroll-needed.png` (desktop: table fits, no pan needed),
`tabs-1024-start.png`, `tabs-1024-end.png`, `tabs-1024-panned-end-fullpage.png`.

## Next (if the audit continues)
- Decide on open findings 1 and 2 above.
- Measure the remaining BMR sheet footers with the same harness.
- Add a dev-charges row-action reachability assertion to `fix-verify.mjs` so the
  disproven "off-screen Edit" claim cannot silently regress.
