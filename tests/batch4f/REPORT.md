# Batch 4F — Filter Chip Touch-Target Fix — REPORT

Date: 2026-09-17
Scope: frontend-only, minimal accessibility fix for interactive filter chips (`/bmrs` + financial list pages).
Server: existing `next dev` at `http://localhost:3000` (pre-running, not restarted).
Session: pre-authenticated DEV STAFF session (`staff@rems-dev.test`, repo-documented dev account, no MFA challenge for staff). No accounts created, no MFA bypassed, **zero database mutations**.

---

## 1. Original filter-chip implementation

The filter chips are **not a shared component**. They are individually-styled `next/link` anchors repeated inline in each page, all sharing the exact class string:

```
"rounded px-3 py-1 text-xs font-medium filter-chip " + (selected ? "bg-accent text-accent-foreground" : "text-muted hover:bg-surface-muted hover:text-foreground")
```

The `filter-chip` CSS class (in `app/globals.css`) contributes **only a background/border/color transition** — no sizing. Each chip sits inside a `flex gap-1 rounded-md border border-edge p-0.5` group next to the page `SearchBar`.

## 2. Root cause of undersized target

`text-xs` (12px font, ~16px line box) + `py-1` (4px top + 4px bottom) = **exactly 24px rendered height**, with `px-3` horizontal padding and no `min-height`/`inline-flex` alignment. 24px is the bare interactive minimum, not a comfortable touch target; the anchor had no height floor, so its size was entirely derived from the text line box.

## 3. Production usages discovered (source search, worktrees excluded)

Exact pattern `rounded px-3 py-1 text-xs font-medium filter-chip` — **8 chip groups across 6 files**:

| File | Chip groups | Labels |
|---|---|---|
| `app/(app)/bmrs/page.tsx` (line 79) | 1 (status) | All / Active / Cancelled |
| `app/(app)/financial/payments/page.tsx` (line 74) | 1 (status) | All / Active / Cancelled / Bounced |
| `app/(app)/financial/installments/page.tsx` (lines 217, 237) | 2 (status + payment state) | All/Active/Cancelled + All/Paid/Unpaid |
| `app/(app)/financial/dev-charges/page.tsx` (lines 135, 158) | 2 (status + payment state) | All/Active/Cancelled + All/Paid/Partially paid/Unpaid |
| `app/(app)/financial/refunds/page.tsx` (line 105) | 1 (status) | All / Active / Cancelled |
| `app/(app)/financial/registration-charges/page.tsx` (line 107) | 1 (status) | All / Active / Voided |

**Same `.filter-chip` class but NOT part of the confirmed issue (not modified):**
- `app/(app)/properties/page.tsx` status chips: `px-3.5 py-1.5 text-[12.3px]` — already ≈30px tall. Rendered fine; not the confirmed /bmrs+financial pattern.
- `app/(app)/properties/page.tsx` Grid/List toggle: `inline-flex h-7` — explicit 28px. Fine.

**No chips at all:** `/financial/settlements` uses a custom dropdown (`SettlementStatusFilter`, trigger `h-11`/`sm:h-[42px]`) — already comfortably sized. Route still regression-tested.

**Suspected (documented, NOT fixed — outside confirmed scope):** `app/(app)/bmrs/[id]/page.tsx` "Jump to" BMR pills (`rounded-full px-3 py-1 font-mono text-[11.5px]`) are interactive links of similar height (~24px) on the BMR **detail** page, but they are navigation jump links, not the confirmed list-page filter chips. Left untouched per strict scope.

## 4. Files changed

Only the 6 files above (8 chip class strings total):

```diff
-  "rounded px-3 py-1 text-xs font-medium filter-chip " +
+  "inline-flex min-h-7 items-center rounded px-3 py-1 text-xs font-medium filter-chip " +
```

## 5. Exact sizing change

- Added `inline-flex` + `items-center` → the chip is a flex box with the label vertically centered.
- Added `min-h-7` = **28px minimum height** (comfortably above the 24px minimum; `py-1` kept so the height floor governs).
- Text size, `px-3`, colors, borders, `rounded`, selected/hover states, transition, hrefs/URL behavior: **all unchanged**.
- No global CSS changed; `.filter-chip` transition class untouched.

## 6. Before dimensions (DOM bounding boxes, `/bmrs`)

Identical at 1280 / 390 / 320 px viewports:

| Chip | Width | Height |
|---|---|---|
| All | 38.7px | **24px** |
| Active | 58.3px | **24px** |
| Cancelled | 78.4px | **24px** |
| Chip group container | 189.4px | 30px |

No horizontal overflow; adjacent chips did not overlap (4px gap inside group).

## 7. After dimensions (DOM bounding boxes, `/bmrs`)

Identical at 1280 / 1024 / 390 / 320 / 1280×430 / 1024×500:

| Chip | Width | Height |
|---|---|---|
| All | 38.7px | **28px** |
| Active | 58.3px | **28px** |
| Cancelled | 78.4px | **28px** |
| Chip group container | 189.4px | 34px |

- All financial routes: every chip measured **h = 28px, min width 38.7px** (see §8–§12).
- Label centering verified numerically: chip midline 186.9px vs text midline 186.4px (~0.5px line-box offset, visually centered).
- Widths are identical to before (flex alignment did not change intrinsic width).


## 8. `/bmrs` result — CONFIRMED PASS

3 chips, 28px tall at all tested sizes, no overlap, no horizontal overflow, group renders correctly at 320px (screenshots). Selected state obvious (accent background `rgb(76, 139, 106)`).

## 9. Financial-route results — CONFIRMED PASS

All routes fresh-loaded at every tested size: `payments` (4 chips), `installments` (6), `dev-charges` (7), `registration-charges` (3), `refunds` (3) — every chip 28px tall, min width 38.7px, zero overlap, zero horizontal overflow, both filter groups on installments/dev-charges fit and wrap cleanly at 320px. `settlements`: 0 chips (dropdown filter, 42–44px trigger, untouched).

## 10. 390px result — CONFIRMED PASS

All 7 routes: chips ≥28px, no overlap, `scrollWidth === 390` (no horizontal overflow), mobile header = Notifications → Search, no avatar (see §20).

## 11. 320px result — CONFIRMED PASS

All 7 routes: chips ≥28px, no overlap, `scrollWidth === 320` (no horizontal overflow), no clipping; dev-charges' two chip groups wrap to two rows naturally; screenshots: `after-bmrs-320.png`, `after-devcharges-320.png`.

## 12. Desktop result — CONFIRMED PASS

1280×844 and 1024×768: chips 28px, layout unchanged, no overflow/wrap/clipping; tables and filter rows unaffected.

## 13. Constrained-height result — CONFIRMED PASS

1280×430 and 1024×500: no horizontal overflow on any route, filter row usable, nothing clipped, chips do not overlap, page scrolls naturally.

## 14. Keyboard / accessibility result — CONFIRMED PASS

- Chips remain semantic `<a>` links — focusable, keyboard-operable (verified live: Tab/`.focus()` → `document.activeElement` is the chip; `:focus-visible` matches; Enter on "Cancelled" navigated to `/bmrs?q=&status=CANCELLED`).
- Visible focus ring preserved (browser default 1px auto outline — unchanged by this batch; chips never had a custom focus-visible class).
- Selected state communicated via accent background (existing pattern); `aria-current="true"` on installments chips preserved untouched.
- Accessible names = chip labels; no click-only containers introduced; no ARIA changes made.

## 15. Functional filter result

- Click "Active" on `/bmrs` → URL `/bmrs?q=&status=ACTIVE`, "Active" chip selected (accent bg), others unselected — CONFIRMED.
- Click "All" → URL `/bmrs?q=&status=`, chip returns to unselected — CONFIRMED.
- Keyboard Enter on "Cancelled" → URL `/bmrs?q=&status=CANCELLED`, chip selected — CONFIRMED.
- **Filtered row data: NOT VERIFIABLE — database contains no records** (empty states shown: "No BMR accounts found", "No payments found", etc.). URL/query behavior, selection state, and UI state transitions fully verified; no fake records created, no database mutations.

## 16. Console result — CONFIRMED CLEAN

Whole QA session (fresh loads of all 7 routes × 6 sizes + interactions): **0 console errors, 0 console warnings**. Only framework informational messages (`[HMR] connected`, React DevTools suggestion) — not application errors.

## 17. ESLint result — CONFIRMED CLEAN

`npx eslint` on all 6 modified files: **exit 0, 0 errors, 0 warnings** (artifact: `tests/batch4f/eslint-batch4f.txt`, empty output = no problems).

## 18. TypeScript comparison — CONFIRMED IDENTICAL

`npx tsc --noEmit` → **61 lines**, byte-for-byte identical to `tests/tsc-batch3d-baseline.txt` (61 lines / 28 error entries). `Compare-Object` produced no differences. Artifact: `tests/batch4f/tsc-batch4f-after.txt`.

## 19. Batch 4B regression — CONFIRMED INTACT

Active sidebar item detected via accent-indicator span (Batch 4B method). Every route at every size had **exactly one** active financial nav item, always the correct one: `/bmrs`→BMR Accounts, `/financial/payments`→Payments, `/financial/installments`→Installments, `/financial/dev-charges`→Development Charges, `/financial/registration-charges`→Registration Charges, `/financial/refunds`→Refunds, `/financial/settlements`→Settlements. Payments did NOT activate on any other financial route. `components/layout/AppShell.tsx` not modified by this batch.

## 20. Batch 4D regression — CONFIRMED INTACT

At 390px and 320px, on all 7 routes: mobile header buttons = **Notifications → Search** (order preserved), Search button visible and opens the existing GlobalSearch (combobox visible, auto-focused), typing works ("test" entered), Escape closes; **no avatar/account control** visible at mobile widths (`headerAvatarVisible: false`); no horizontal overflow. `AppShell` mobile-search code untouched.

## 21. Batch 4E regression — CONFIRMED INTACT

- `/search?q=test`: exactly one `<h1>` = "Search"; banner is not an `<h1>`.
- `/financial/registration-charges`: exactly one `<h1>` = "Registration Charges"; banner is not an `<h1>`.
- `/dashboard`: exactly one `<h1>` = "Dashboard".
- `/bmrs`, `/financial/payments` (+ all other financial routes): exactly one `<h1>` each with the correct page title.
No heading/title code modified.

## 22. Database limitation/result — ZERO MUTATIONS

Database is empty. No records created/updated/deleted; no settings, financial, trash, or RLS changes. Filter row-data results classified **NOT VERIFIABLE — database contains no records**; URL/query and UI-state behavior verified instead (§15).

## 23. Git status before/after

- Before editing: 173 working-tree entries — the pre-existing modifications/untracked files from earlier batches (bmrs/page, payments/page, installments/page, dev-charges/page were **already `M`** before this batch).
- After editing: 176 entries. Delta = exactly 3 new entries attributable to Batch 4F:
  - `M app/(app)/financial/refunds/page.tsx` (newly modified)
  - `M app/(app)/financial/registration-charges/page.tsx` (newly modified)
  - `?? tests/batch4f/` (this batch's artifacts)
- No git mutations performed (no add/commit/push/reset/revert/stash/clean/checkout/restore/switch). All previous batch artifacts (`tests/batch2c/`, `tests/batch3*/`, `tests/batch4a–4e/`) preserved; no previous reports modified.

## 24. Screenshots / artifacts (`tests/batch4f/`)

- `after-bmrs-390.png` — /bmrs filter row at 390px (28px chips)
- `after-bmrs-320.png` — /bmrs at 320px
- `after-bmrs-390-selected.png` — /bmrs with `?status=ACTIVE` selected state at 390px
- `after-payments-390.png` — /financial/payments at 390px
- `after-devcharges-320.png` — /financial/dev-charges both chip groups at 320px
- `tsc-batch4f-after.txt` — tsc output (61 lines, identical to baseline)
- `eslint-batch4f.txt` — ESLint output (empty = clean)

## 25. Scope confirmation

Implemented **only**: the 8 filter-chip class strings on /bmrs + 5 financial list pages (min touch target 24→28px via `inline-flex min-h-7 items-center`).

NOT done (verified): no properties-page or BMR-detail pill changes, no settlements dropdown changes, no global CSS changes, no `.filter-chip` transition change, no general button sizing, no mobile GlobalSearch / sidebar active-state / route-title / `<h1>` / MFA / account UI / reduced-motion / `Select` / `.kilo/worktrees/*` changes, no backend/services/repositories/actions, no database/RLS/RPC, no dependency installs, no refactoring.

### Classification summary

| Item | Classification |
|---|---|
| /bmrs + financial filter chips undersized (24px) | Confirmed → Fixed (28px) |
| Settlements filter (dropdown, 42–44px) | Confirmed — already compliant, untouched |
| Properties chips (≈30px) + view toggle (28px) | Confirmed — already compliant, untouched |
| BMR detail "Jump to" pills (~24px) | Suspected (similar size, different control) — **reported, not fixed** (out of confirmed scope) |
| Filtered row-data results | Not Verifiable — database contains no records |
| Console / ESLint / tsc / 4B / 4D / 4E | Confirmed clean/intact |

