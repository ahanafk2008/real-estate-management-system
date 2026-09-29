# Dev Charges audit — session findings (live log)

## Baseline (start of session)
- `git status --short`: no tracked modifications (only pre-existing untracked
  audit evidence from payments/installments sessions — left untouched).
- `git rev-parse HEAD` → `434e0bdb478b9439ccaf09a835f0be5c59e645bd` (`434e0bd`).
- `git diff --stat` / `--name-only` / `--cached --stat`: empty.

## Surface discovery
- Single route `/financial/dev-charges` (`app/(app)/financial/dev-charges/page.tsx`).
- No detail/new/edit routes — verified, not assumed. Details = `DevChargeDetailsDialog`
  (title/Details-button tap); Add/Edit = `CenteredDialog`s on `/bmrs/[id]?tab=dev-charges`
  (`DevChargesTab` → `DevChargeAddButton` / `DevChargeEditButton`).
- Params: `q`, `status` (ACTIVE/CANCELLED), `paymentState` (PAID/PARTIALLY_PAID/UNPAID,
  hidden on CANCELLED), `page` (PAGE_SIZE 30; dataset = 33 charges → 2 pages).
- No sort UI/param on this route → no sort edge cases manufactured.

## Sweep execution (real Chromium, mobile touch emulation, real taps)
- `sweep-list.mjs` 0-4 → 4/4 problems (all = pageerror only) — investigated next.
- Isolation probe: `page=999999` is the sole trigger → `Requested range not
  satisfiable` + error boundary (`This page couldn't load / ERROR 3002170010`);
  ACTIVE/CANCELLED/PAID/miss/page=2/page=abc/BOGUS filters all clean.
- `sweep-list.mjs` 4-12, 12-20, 20-28 → 28/28 stored; problem histogram = only
  `ledger:pageerror` ×28. Zero geometry flags anywhere.
- Error-boundary screenshots captured (320×568, 390×844, 430×932, 568×320, 1280×800).
- `sweep-dialog.mjs` 0-10, 10-20 → 0 problems; 20-28 → 6 landscape
  `dialog:bg-scroll-behind` flags → `verify-swipe.mjs` disproves (scrollY
  frozen 312→312→312, 22→22→22; preserved position, lock holds). FALSE POSITIVE.
- `sweep-interact.mjs` 0-14, 14-28 → 1 flag (`bmr:url` @320×568) →
  `verify-bmrlink.mjs` disproves (lands on BMR 313, Back works). Timing flake.
  Noted cosmetic `?&page=2` URL wart (harmless).
- `sweep-bmrtab.mjs` 0-14, 14-28 → 28/28; only flag = tab-strip `offscreen`
  links, all `clippedByAncestor:true` in intentional `overflow-x-auto`+scrollFade
  strip (`components/ui/page-header.tsx:441`). INTENTIONAL. Add dialog 28/28
  open, Edit dialog 28/28 open, containment/lock/footers clean.
- `sweep-desktop.mjs` → 4/4; table+dialog+empty clean; `page=999999` crashes 4/4 (DC-01).
- `verify-touch.mjs`: reachability PASS 4/4 required viewports (search, 7 chips,
  Details, BMR link, pager, dialog close; real tap opens dialog). Invalid BMR
  UUID → proper 404; malformed UUID → shared-route error boundary (out of scope,
  identical without `?tab=`).
- Scope probes: `page=3` (one past last), `q=313&page=999999`,
  `status=ACTIVE&page=999999` → all crash (`NO-MAIN` + same pageerror).
- Source corroboration (read-only): `listDevCharges`
  (`lib/repositories/devCharge.repository.ts:39-56`) has no `clampPageToTotal`
  pre-count, unlike every sibling repo; `common.ts:27-37` documents the
  PostgREST range-rejection behavior. `searchDevCharges` delegates → same flaw.
- Visual review: `list-base-320x568.png` (clean), `dialog-open-320x568.png`
  (contained, close focused), `desktop-list-1280x800.png` (full 8-col table),
  `bmrtab-base-320x568.png` (header clean). Dark "N" overlay = dev-only noise.

## Classification
- CONFIRMED DEFECT ×1: DC-01 (out-of-range page → route crash, no clamp).
- FALSE POSITIVE ×2 (FP-1 bg-scroll, FP-2 BMR-link timing) + INTENTIONAL ×1
  (FP-3 tab strip). COSMETIC ×1 (C-1 `?&page=`).
- Everything else: CLEAN (see REPORT §8).

## Remediation — DC-01 CLOSED
- Fix (2 files, convention-only): `lib/repositories/devCharge.repository.ts`
  (`listDevCharges` → shared `buildQuery(head)` + `count → clampPageToTotal →
  pageRange(effectivePage) → return effectivePage`, head pre-count when
  `page > 1`; `searchDevCharges` covered via delegation) and
  `app/(app)/financial/dev-charges/page.tsx` (pagination uses `result.page`).
- `tsc --noEmit` clean; `eslint` on both files clean.
- Focused probes (390×844, 320×568, 568×320, 1280×720): base/page1 (30 rows),
  page2 (3 rows), page3 → page 2 of 2, page999999 → page 2 of 2, page=abc →
  page 1; ACTIVE+huge (30), CANCELLED+huge (3), PAID+huge (10), q=313+huge (1 =
  q=313). All with h1 intact, indicator matching data, 0 console/page/HTTP
  errors, 0 PGRST103/416.
- Full re-runs post-fix: sweep-list 28/28 0 problems; sweep-interact 28/28 0
  problems; sweep-dialog 28/28 (only 6 pre-existing FP-1 flags); sweep-bmrtab
  28/28 (only pre-existing FP-3 flags); sweep-desktop 4/4 0 problems after
  re-run (first run raced a dev-server recompile; stale entries pruned);
  verify-touch real taps PASS; verify-swipe locks hold (312/22 frozen).
- No healthy component touched. No other module touched.

## End of session
- No production files modified. Docs + evidence only under
  `tests/mobile-dev-charges-audit/`.
- Final gate (to run): `git status --short`, `git diff --stat`,
  `git diff --name-only`, `git diff --check`.
