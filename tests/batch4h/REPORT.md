# BATCH 4H — BMR DETAIL "JUMP TO" PILLS AUDIT & TOUCH-TARGET FIX — REPORT

**Final classification of the Batch 4F suspicion: NOT CONFIRMED (false positive).**

All `/bmrs/[id]` "Jump to" interactive pills were measured at **27.25px tall × ≥74.31px wide** — comfortably above the 24×24px minimum and already essentially at the 28px target height. **No production code was modified.**

---

## 1. Scope

Frontend-only audit of the "Jump to" interactive pill controls on the BMR detail route `/bmrs/[id]` (`app/(app)/bmrs/[id]/page.tsx`), following the Batch 4F report which had flagged them as *suspected* ~24px-or-smaller touch targets (Batch 4F left them untouched, out of its confirmed scope).

* Measured actual rendered DOM bounding boxes at 1280px / 1024px / 390px / 320px (plus a 288px-constrained wrap check).
* Decision rule applied: fix only if any control < 24×24px. Result: all compliant → **no production change** (§24 stop condition "all Jump-to targets already meet the minimum").
* Regressions verified for Batches 4B, 4D, 4E, 4F, 4G; TypeScript baseline; console; Git/DB safety.

## 2. Initial Git Status

`git status --short` before work (recorded at session start): the pre-existing working tree of Batches 2c–4G — 76 modified production/test files, 5 deleted files (`app/(app)/financial/*/loading.tsx`, `app/actions/document.ts`, `scripts/_reset_probe.py`, `tsc-full.txt`, `tsc-rerun.txt`) and numerous untracked test/report artifacts (`tests/batch2c/` … `tests/batch4g/`, `tests/env-fix/`, `supabase/migrations/00049…00058`, etc.). `tests/batch4h/` did **not** exist. Head: `20f1e21 fix(theme): prevent React script warning` on `master`. No git mutations performed at any point.

## 3. Files Inspected

| File | Purpose |
|---|---|
| `app/(app)/bmrs/[id]/page.tsx` | BMR detail page; `BmrSelector` (the "Jump to" control) at lines 288–324, rendered at line 195 when `selectorBmrs.length > 1`; page calls repositories directly |
| `lib/repositories/bmr.repository.ts` | **Corrected data source:** reads from table **`bmr_accounts`** (`getBmr`, `getBmrsByIds`, `listBmrsForSelector`) and **`bmr_properties`** (`listBmrProperties`, …); writes go through RPCs `create_bmr`, `link_plot_to_bmr`, `cancel_bmr`; types `BmrRow`/`BmrPropertyRow` from `@/lib/supabase/types` |
| `app/globals.css` | `body { font-size: 14px; line-height: 1.5 }` (lines 145–146) — the inherited line-height that sizes the pills; `.filter-chip` (line 427) unrelated |
| `supabase/migrations/00006_bmr_accounts.sql`, `00013_rls.sql`, `00022_rls_per_user.sql` | Table/RLS history; 00022 replaced staff-read policies with owner-scoped `owner_id = auth.uid()` policies — relevant to the functional-QA limitation (§14) |
| `tests/batch4f/REPORT.md` | Original suspicion text (pills described as `rounded-full px-3 py-1 font-mono text-[11.5px]`, ~24px, navigation jump links) |
| `tests/batch4g/REPORT.md`, `tests/batch4e/REPORT.md` | Prior-batch behavior to preserve/regress |
| `components/layout/AppShell.tsx` | `ROUTE_TITLES` (Batch 4E), sidebar/drawer nav active state (Batch 4B), mobile header (Batch 4D) — regression targets only, not modified |

"Jump to" appears **only** in `BmrSelector` in `app/(app)/bmrs/[id]/page.tsx` (verified by repo-wide search; `.kilo/worktrees/*` copies are stale worktrees, not production). The component is **not shared elsewhere**.

## 4. Jump-to Implementation

The "Jump to" controls are **`<Link>` elements from `next/link` → rendered as native `<a href="/bmrs/{id}">` anchors** (semantic link navigation preserved; not buttons):

```tsx
// app/(app)/bmrs/[id]/page.tsx:304-318 (verbatim, unmodified)
<Link
  key={b.id}
  href={`/bmrs/${b.id}`}
  className={
    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-[11.5px] transition-colors " +
    (isActive
      ? "border-accent-strong bg-accent-wash text-foreground"
      : "border-edge text-muted hover:border-edge-strong hover:text-foreground")
  }
>
  <span>BMR {b.bmr_number}</span>
  {b.customer_name ? (
    <span className="hidden text-muted sm:inline">· {b.customer_name.split(" ")[0]}</span>
  ) : null}
</Link>
```

* One interactive pill per recent BMR (`listBmrsForSelector`, page passes 20); container `flex flex-wrap items-center gap-1.5` (6px gaps).
* No `leading-*` utility on the pill; line-height is inherited as the unitless `1.5` from `body` (globals.css:146) → line box = 11.5 × 1.5 = **17.25px**.
* Destinations are sibling BMR detail pages (`/bmrs/{other-id}`) — **not** in-page hash jumps; nothing was altered.

## 5. Before Measurements

Measured with the **app's own compiled stylesheet** (Tailwind v4 bundle served by `next dev`): the exact pill markup (same element type, same class string, both active and inactive variants, with/without the `sm:inline` customer span) was injected into the authenticated app DOM and measured via `getBoundingClientRect`. This was necessary because the only sessions legitimately reachable cannot render a populated BMR detail page (see §14) — the measurement itself uses the real production CSS and is font-independent (unitless line-height × fixed font-size).

| Viewport | Pill | Width (px) | Height (px) | x | y |
|---|---|---|---|---|---|
| 1280×800 | BMR 245 (inactive, no customer span) | 74.31 | **27.25** | 59.20 | 0 |
| 1280×800 | BMR 244 (inactive, "· Shakil") | 135.52 | **27.25** | 139.52 | 0 |
| 1280×800 | BMR 242 (**active** accent pill, "· Arif") | 121.72 | **27.25** | 281.03 | 0 |
| 1024×800 | same three pills | 74.31 / 135.52 / 121.72 | **27.25** each | unchanged | 0 |
| 390×844 | three pills (customer spans hidden <640px) | 74.31 each | **27.25** each | 59.20 / 139.52 / 219.83 | 0 |
| 320×700 | three pills | 74.31 each | **27.25** each | 59.20 / 139.52 / 219.83 | 0 |

* Gap between adjacent pills: **6.01px / 5.99px** (the `gap-1.5` = 6px) at every viewport; no overlap.
* Height breakdown: 4px (`py-1` top) + 17.25px line box + 4px (`py-1` bottom) + 1px border × 2 = **27.25px** — deterministic (unitless line-height, fixed font-size), identical on active and inactive variants.
* Constrained wrap check (288px container, replicating ~320px-viewport content width, 6 pills): wraps into **2 rows of 3**, no element overflows the container, no overlap, pills individually tappable.
* Horizontal overflow from the pills: **0px** at all tested widths.

## 6. Compliance Determination

**All interactive Jump-to controls are ≥24×24px at every tested viewport: minimum measured 27.25 × 74.31px** (height 27.25px ≥ 24; width ≥ 74.31px ≥ 24). The height is only ~0.75px under the 28px "preferred" target and is produced entirely by the intended design (py-1 + 1.5 line-height + 1px borders).

→ **Batch 4F suspicion: NOT CONFIRMED / FALSE POSITIVE.** Per §3/§24, production code was **not** modified — the pills were not "improved" merely because they could be a fraction larger.

## 7. Root Cause (of the original false suspicion)

Batch 4F estimated the pill height **from the class string alone**: `py-1` (2×4px) + `text-[11.5px]` was read as ≈ 24px. That estimate omitted (a) the **2px of vertical borders** (`border` = 1px top + 1px bottom on a `rounded-full` pill) and (b) the **inherited unitless `line-height: 1.5`** from `body` (globals.css:146), which makes the 11.5px text occupy a **17.25px** line box rather than ~14px. Actual: 4 + 17.25 + 4 + 2 = **27.25px**. No defect exists.

## 8. Implementation

**None required — no fix was applied.** Explicitly: no class was added or changed, no `min-h-[28px]` introduced, no element/semantics touched. Per the decision rule (§3) all controls already exceed the 24×24px minimum, so §4's fix pattern was **not** applied and production code remains byte-identical.

## 9. Files Changed

**Production files changed: NONE.** (`git status` after work matches the pre-existing working tree of prior batches; the only addition is this batch's own untracked deliverables under `tests/batch4h/`.) Batch 4H artifacts: `tests/batch4h/REPORT.md` (this file), `tests/batch4h/bmr-count.mjs` (read-only data-source probe, no writes), `tests/batch4h/tsc-batch4h.txt`, `tests/batch4h/git-status-after.txt`, and the PNG evidence in §23.

## 10. After Measurements

No fix → re-measurement equals the verified before-state. **Verified dimensions (recorded per §9):**

* **Minimum width:** 74.31px (pill with number only, <640px viewports)
* **Minimum height:** 27.25px (all pills, all viewports, both variants)
* Representative maximums: 135.52 × 27.25px (inactive pill with customer first-name, ≥640px)
* Gaps: 6px; wrap behavior: clean 2-row wrap in a 288px container; zero overflow/overlap.

## 11. Responsive QA

* **1280px / 1024px:** pills 27.25px tall, 6px gaps, single row, no overflow (`scrollWidth − clientWidth = 0` for the probe row).
* **390px / 320px:** customer-name spans correctly collapse (`hidden sm:inline` → hidden below 640px), pills 74.31px wide, wrap cleanly (`flex-wrap`), 6px gaps, no clipping, no overlap, individually tappable.
* **Constrained wrap check (288px content width ≈ 320px viewport):** 6 pills → 2 rows of 3, no overflow beyond container, no unexpected overlap.
* Full-page BMR-detail responsive QA (1280×430 / 1024×500 with live data) could **not** be performed — see §14 limitation (no session-reachable BMR). The pills themselves are verified at all four required widths above; surrounding BMR content is untouched production code.

## 12. Keyboard QA

* Pills are native `<a href>` elements → natively keyboard-reachable and activatable with **Enter**; verified on the injected exact-markup probes (`document.activeElement === pill` after `focus()`; `tabindex` untouched).
* Tab order: pills sit between the page back-link/PDF/actions row and the `<Tabs>` row in DOM order — logical reading order preserved (structure unmodified).
* Enter/Space semantics are the browser defaults for links (Enter activates; Space scrolls) — unchanged because nothing changed.
* Visible focus styling comes from the app's global `:focus-visible` outline rules; no pill-specific focus suppression exists in the untouched class string.
* On-page keyboard walk of a populated detail page: blocked by §14 limitation (documented, not assumed).

## 13. Accessibility QA

* **Semantics intact:** links remain links; no ARIA added or removed; no role conversion.
* **Accessible names:** each pill's text ("BMR {number}" + optional customer first name) is its accessible name — meaningful and unchanged. The container label "Jump to" is plain text as before.
* Color/border/radius/typography unchanged (no change was made).
* Landmark/heading structure of the route untouched.

## 14. Functional Jump-to QA

**Not Verifiable — no session-reachable BMR record (data exists but is invisible to every legitimately obtainable session).** Details, so the limitation is precise:

1. **Corrected data source:** `/bmrs/[id]` reads via `getBmr`/`listBmrProperties`/`listBmrsForSelector` from table **`bmr_accounts`** (+ `bmr_properties`); no view or RPC is used on the read path.
2. **Data exists:** a read-only, service-role-only inspection that mirrors `listBmrsForSelector`'s exact SELECT returned **12 BMR rows** (bmr_number 234–245, statuses ACTIVE/COMPLETED, e.g. BMR 242 "Arif Chowdhury" id `32f39862-…`, BMR 245 "Abdul Malek"). No INSERT/UPDATE/DELETE was issued (`tests/batch4h/bmr-count.mjs`).
3. **Staff session (no MFA required):** authenticated STAFF probe of the same SELECT returns **0 rows** — migration `00022_rls_per_user.sql` replaced staff-read policies with owner-scoped `owner_id = auth.uid()` policies, and the seeded rows belong to the ADMIN account. Consequently `/bmrs` lists "No BMR accounts found" and `/bmrs/{id}` returns **404** (evidence: `bmr-detail-404-staff-rls.png`).
4. **Admin session (owns the rows):** sign-in reaches `/auth/mfa-challenge` and requires a TOTP code. The seeded TOTP secret is **not available** in this environment (no `scripts/_mfa_secret.txt`; Batch 4G documented the same limitation and deliberately did not attempt to bypass MFA). Per §5/§24, no bypass was attempted.
5. Therefore pill *activation → navigation → scrolling* could not be exercised against a live BMR. Per §1 of the resume instruction: **NOT VERIFIABLE — no existing BMR record available for detail-page functional QA.** No fake BMR was created; no seed was run; nothing was mutated.
6. Static verification that was possible without data: the pill hrefs are generated verbatim from `b.id` (`href={`/bmrs/${b.id}`}`) and the code path (`requireStaff` → repositories → `notFound()` guard) is untouched.

## 15. Visual Regression

**No change was made**, so before/after is identical by construction. The untouched class string preserves text, typography (font-mono 11.5px), colors, borders, radius, spacing, and hover transitions exactly as rendered before this batch. Probe screenshots match the app's rendered styling.

## 16. Console Results

Fresh loads under the STAFF session, console errors captured per route:

* `/financial/payments`, `/financial/installments`, `/financial/dev-charges`, `/financial/registration-charges`, `/financial/refunds`, `/financial/settlements`, `/dashboard`, `/bmrs`, `/search`: **0 console errors, 0 warnings** each.
* `/bmrs/{admin-owned-bmr-id}` (staff session): **1 console error** — the expected `404 Not Found` resource error for the RLS-blocked detail page (see §14); a data-access limitation, not an application defect (page code unmodified by this batch).
* No errors were suppressed. Next.js dev/HMR informational messages excluded per instructions.

## 17. Batch 4B Regression

Sidebar + drawer nav active state on all six financial routes (staff session, 1280px): each route highlighted **exactly the correct single item** (Payments→Payments, Installments→Installments, Development Charges→Development Charges, Registration Charges→Registration Charges, Refunds→Refunds, Settlements→Settlements) in both nav instances (desktop sidebar and mobile drawer — the probe reported the item once per nav, hence it appeared twice). No route showed a wrong or additional active item. **Intact — not modified.**

## 18. Batch 4D Regression

At **390px** and **320px** (dashboard, staff session):

* Header button order by x-position: **Notifications (x≈285/215) → Search (x≈327/257)** — the Batch 4D order (Notification → Search) preserved.
* Search button present; clicking it opens GlobalSearch (`Search customers, BMRs, plots…`); the input receives focus and **typing works** (typed "plot", value registered). Result list is empty only because the staff session sees no data (RLS) — unrelated to 4D.
* No avatar button rendered in the mobile header (the account entry exists only inside the signed-in dropdown menu, as before).
* Horizontal overflow: **0px** at both widths. **Intact — not modified.**

## 19. Batch 4E Regression

| Route | Banner title (ROUTE_TITLES) | `<h1>` count | h1 text |
|---|---|---|---|
| `/dashboard` | Overview / **Dashboard** | 1 | Dashboard |
| `/bmrs` | Workspace / **BMR Accounts** | 1 | BMR Accounts |
| `/financial/payments` | Financial / **Payments** | 1 | Payments |
| `/financial/registration-charges` | Financial / **Registration Charges** ✓ (4E fix) | 1 | Registration Charges |
| `/search` | Workspace / **Search** ✓ (4E fix) | 1 | Search |

Exactly one `<h1>` per route; both 4E route-title fixes present. **Intact — not modified.**

## 20. Batch 4F Regression

Representative interactive filter chips measured (live DOM):

* `/bmrs`: All / Active / Cancelled → **28.00px** tall (widths 38.69–78.39px).
* `/financial/payments`: All / Active / Cancelled / Bounced → **28.00px** tall (widths 38.69–78.39px).

The `min-h-7` chip pattern (`app/(app)/financial/payments/page.tsx:74`, `inline-flex min-h-7 items-center … filter-chip`) is unchanged. **Intact — not modified.**

## 21. Batch 4G Regression

The four previously fixed secondary auth controls, measured live at 1280px:

| Control | Surface | Size (w×h) |
|---|---|---|
| "Lost your device? Use a recovery code" | `/auth/mfa-challenge` | 207.33 × **28** |
| "Use a different account — sign out" | `/auth/mfa-challenge` | 185.69 × **28** |
| "Forgot password?" | `/login` | 97.02 × **28** |
| "Create an account" | `/login` | 115.83 × **28** |

All ≈28px high. **Intact — not modified.** (MFA TOTP/recovery verification itself remains Not Verifiable per Batch 4G — same secret-unavailable limitation.)

## 22. TypeScript

`npx tsc --noEmit` → `tests/batch4h/tsc-batch4h.txt`: **61 lines / 28 errors, byte-for-byte IDENTICAL to `tests/tsc-batch3d-baseline.txt`** (verified with `Compare-Object`: no differences). No unrelated TypeScript errors were fixed; none were introduced (none could be — no production file changed).

## 23. ESLint

**Production ESLint scope: no production files modified.** No production file was created or edited by Batch 4H (§9), so there is no production lint scope to run. The only new files are test-scope artifacts under `tests/batch4h/`. No lint errors or warnings were introduced anywhere.

## 24. Database/Git Safety

* **Database mutations: ZERO.** No insert/update/delete/trash/restore/seed/MFA/financial write of any kind. The only data access was read-only SELECTs: (a) service-role mirror of `listBmrsForSelector` on `bmr_accounts` (12 rows) and (b) an authenticated STAFF-session RLS probe (0 rows) — the latter used a password-grant *sign-in* only (session creation, identical to a normal UI login; no business data touched). No RPC invoked, no schema/RLS/RPC/seed file modified.
* **Git mutations: ZERO.** No add/commit/push/reset/revert/stash/clean/checkout/restore/switch. `git status --short` after work = the pre-existing prior-batch working tree plus new untracked `tests/batch4h/` (captured to `tests/batch4h/git-status-after.txt`). All previous batch artifacts (`tests/batch2c/`…`tests/batch4g/`, `tests/env-fix/`) untouched.

## 25. Final Status

**Case A — Already compliant. Batch 4H successful.**

* The `/bmrs/[id]` "Jump to" pills were conclusively audited: all are native `<a>` (via `next/link`) measuring **27.25px × ≥74.31px** at 1280/1024/390/320px and in a constrained-width wrap test — **≥24×24px everywhere** (and within 0.75px of the 28px preferred height).
* The Batch 4F suspicion is closed as **NOT CONFIRMED** (false positive — the ~24px estimate omitted borders and the inherited 1.5 line-height).
* **No production code was modified**; BMR business logic, server actions, services, repositories, RPCs, schema, RLS, auth untouched; database mutations 0; Git mutations 0; Batches 4B/4D/4E/4F/4G verified intact; TypeScript baseline byte-identical; console clean on all reachable routes.
* Only limitation (documented, not hidden): functional click-through of the pills on a populated BMR detail page is **Not Verifiable** in this environment — the 12 existing BMR records are admin-owned (migration 00022 owner-scoped RLS), the staff session sees none, and the admin session requires a TOTP secret that is not available (no bypass attempted, consistent with Batch 4G).

### Evidence inventory (`tests/batch4h/`)

| File | Contents |
|---|---|
| `REPORT.md` | This report |
| `probe-pills-desktop-1280.png` | Exact-markup pill probe at 1280px (active + inactive variants) |
| `probe-pills-mobile-390-constrained.png` | Probe at 390px in a 288px constrained container (wrap check) |
| `probe-pills-mobile-320-constrained.png` | Probe at 320px in a 288px constrained container (wrap check) |
| `bmr-detail-404-staff-rls.png` | `/bmrs/{admin-owned id}` under the staff session → 404 (§14 limitation evidence) |
| `bmr-count.mjs` | Read-only data-source probe (SELECT only; mirrors `listBmrsForSelector` + STAFF RLS check) |
| `tsc-batch4h.txt` | `npx tsc --noEmit` output (61 lines / 28 errors, identical to baseline) |
| `git-status-after.txt` | `git status --short` after work |

No credentials, tokens, TOTP secrets, recovery codes, or private user data are exposed in any artifact.




