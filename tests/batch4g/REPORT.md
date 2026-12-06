# BATCH 4G — MFA SECONDARY CONTROL TOUCH-TARGET FIX — REPORT

Date: 2026-09-17

Scope: **Frontend-only accessibility/polish.** Four secondary text controls on the authentication
surfaces (`/auth/mfa-challenge`, `/login`) were raised from 15–18px to a 28px interactive height by adding
`inline-flex min-h-[28px] items-center` to their existing class strings. No authentication logic, MFA
behaviour, session handling, redirects, recovery-code behaviour or security control was touched. Zero
database mutations. Zero git mutations.

Environment: existing `next dev` on `http://localhost:3000` (already running; not restarted by this
batch). Auth used: repo-documented DEV accounts only (`staff@rems-dev.test`, `admin@rems-dev.test` from
`supabase/seed/seed.sql:34`). No account was created, no credential changed, no MFA disabled, reset or
bypassed, no recovery code generated.

---

## 1. Scope

**Fixed (Confirmed).** The single issue Batch 4C confirmed as its touch-target finding C1 — *secondary text
controls on the MFA challenge/login UI approximately 16px tall, below the 24×24px minimum*. The four
controls named in that finding:

| # | Control (label) | File | Semantic element |
|---|---|---|---|
| 1 | `Lost your device? Use a recovery code` / `Use an authenticator code instead` | `app/auth/mfa-challenge/MfaChallengeForm.tsx` | `button[type=button]` |
| 2 | `Use a different account — sign out` | `app/auth/mfa-challenge/page.tsx` | `button[type=submit]` (server-action form) |
| 3 | `Forgot password?` | `app/login/LoginForm.tsx` | `a[href="/forgot-password"]` |
| 4 | `Create an account` | `app/login/page.tsx` | `a[href="/signup"]` |

**Explicitly NOT done** (verified absent from the diff, §8/§23): no authentication/MFA logic change, no
session or redirect change, no recovery-code change, no global CSS or design-token change, no
shared-component change, no general button/link sizing, no mobile-account/drawer/reduced-motion/
silent-redirect/`Select`/Jump-to-pill work, no route-title, heading-hierarchy, navigation, GlobalSearch or
filter-chip change, no backend/service/repository/action change, no DB/RLS/RPC change, no dependency
change, no refactor, no previous-batch artifact touched.

## 2. Initial Git Status

`git status --short` was run **before** editing (per §20). The working tree already carried the
uncommitted work of earlier batches; all of it was preserved.

* Entries before this batch: **176** → `tests/batch4g/git-status-initial-reconstructed.txt`
* Of those, **0** were under `app/auth/mfa-challenge/` or `app/login/` — the four files changed by this
  batch were **clean** before this batch started.
* Entries after this batch: **181** = 176 + the 4 modified production files + the new `tests/batch4g/`
  entry → `tests/batch4g/git-status-final.txt`. Nothing else changed (§23).

## 3. Files Inspected

Production:

* `app/auth/mfa-challenge/MfaChallengeForm.tsx` — recovery/TOTP mode toggle, recovery-code form.
* `app/auth/mfa-challenge/page.tsx` — challenge shell, `signOutAction` form.
* `app/login/LoginForm.tsx` — email/password inputs, `Forgot password?` link, submit.
* `app/login/page.tsx` — notices, `LoginForm`, `Create an account` link.
* `app/auth/mfa-enroll/MfaEnrollForm.tsx` — inspected because it carries the same class string (§5 sibling).
* `components/layout/AppShell.tsx`, `components/ui/page-header.tsx` — inspected for Batch 4B/4D/4E/4F
  regressions only (**not** modified).
* `package.json`, `eslint.config.mjs`, `tests/tsc-batch3d-baseline.txt` — toolchain and baseline.

Audit/reference (read-only): `tests/batch4b/REPORT.md`, `tests/batch4c/REPORT.md`,
`tests/batch4d/REPORT.md`, `tests/batch4e/REPORT.md`, `tests/batch4f/REPORT.md`.

## 4. Root Cause

The affected controls carried a **text-only Tailwind class string with no sizing utility**:

```
text-xs font-medium text-muted hover:text-foreground hover:underline
```

`<button>` defaults to `display: inline-block` and the two anchors default to `display: inline`. With
`text-xs` (12px font / 16px line box) and no padding or `min-height`, the rendered box was exactly the
text line box — **15–18px tall**. An `inline` box additionally **ignores `min-height`** entirely, which is
why the fix required changing the display mode as well as adding the floor.

That is below the 24×24 CSS px minimum target of WCAG 2.2 AA 2.5.8 (which is what Batch 4C cited). The
difference between the anchors (15px / 18px) and the buttons (16px) is ordinary inline-vs-inline-block box
behaviour plus the different font size (`text-xs` = 12px on the login link, `text-sm` = 14px on
`Create an account`).

There was **no shared component and no shared CSS class** to change: the same Tailwind string was repeated
inline in each file, and `app/globals.css` contains no rule targeting these controls.

## 5. Affected Controls

Four controls, all named in Batch 4C finding C1. Each is **individually styled — no shared component is
involved** — so each class string was edited locally.

| # | File : line (after) | Element | Accessible name | Existing action |
|---|---|---|---|---|
| 1 | `app/auth/mfa-challenge/MfaChallengeForm.tsx:109` | `button[type=button]` | `Lost your device? Use a recovery code` ⇄ `Use an authenticator code instead` | toggles TOTP ⇄ recovery-code mode (client state only) |
| 2 | `app/auth/mfa-challenge/page.tsx:79` | `button[type=submit]` inside `form action={signOutAction}` | `Use a different account — sign out` | server-action sign-out → `/login` |
| 3 | `app/login/LoginForm.tsx:86` | `a[href="/forgot-password"]` | `Forgot password?` | navigates to `/forgot-password` |
| 4 | `app/login/page.tsx:81` | `a[href="/signup"]` | `Create an account` | navigates to `/signup` |

**Shared-style discovery (Confirmed).** A repo-wide search for the exact strings found only these four
production occurrences plus **one out-of-scope sibling**: `app/auth/mfa-enroll/MfaEnrollForm.tsx:152`
(`Cancel — I'll do this later`, `Link` → `/account?section=security`). It is **not** one of the controls
Batch 4C named, and `/auth/mfa-enroll` is outside the §4 minimum inspection scope (`/auth/mfa-challenge`,
`/login`), so it was **documented but not modified** — classification **Suspected, out of scope per §16**
(probe-measured 16px tall; note it is `display: block`, so its horizontal target already spans the
container — only its height is below 24px). Because the pattern appears nowhere else in production, the
local edits could not affect unrelated UI. No shared component or global class was touched, so no consumer
analysis beyond this search was required.

## 6. Before Measurements

Measured with `getBoundingClientRect()`. The pre-fix class strings are an **exact subset** of the post-fix
strings (the fix only *added* `inline-flex min-h-[28px] items-center`), so the "before" geometry was
obtained by rendering probe elements carrying the **exact pre-fix production class strings** in the live
app and measuring them. **No production file was modified to obtain these numbers, and no number below is
estimated.** Full data: `tests/batch4g/touch-target-measurements.json`.

| Control | Before w×h | display | min-height | font-size |
|---|---|---|---|---|
| `Lost your device? Use a recovery code` | **207.3 × 16** | `inline-block` | `0px` | 12px |
| `Use a different account — sign out` | **185.7 × 16** | `inline-block` | `0px` | 12px |
| `Forgot password?` | **97 × 15** | `inline` | `0px` | 12px |
| `Create an account` | **115.8 × 18** | `inline` | `0px` | 14px |

All four were below the 24px minimum on the vertical axis → Batch 4C finding C1 **re-confirmed**.
(`tests/batch4g/before-*.png` were captured at 12:40:11–12:43:10 local time; the production edits landed
at 12:43:47–12:43:49, so the before captures genuinely predate the fix.)

## 7. Implementation

One line changed in each of four files; the edit is identical in kind:

```diff
- className="text-xs font-medium text-muted hover:text-foreground hover:underline"
+ className="inline-flex min-h-[28px] items-center text-xs font-medium text-muted hover:text-foreground hover:underline"
```

```diff
- <a href="/signup" className="font-medium text-foreground hover:underline">
+ <a href="/signup" className="inline-flex min-h-[28px] items-center font-medium text-foreground hover:underline">
```

* `inline-flex` — makes the box a flex container so the label can be vertically centered and the element
  respects `min-height` (an `inline` box ignores it).
* `items-center` — keeps the text optically centered in the taller box.
* `min-h-[28px]` — a 28px floor (≥ 24px minimum, at the preferred ~28px) **without** changing text size,
  colour, weight, underline/hover treatment, or surrounding layout.
* **No padding** was added — padding would have widened the boxes and shifted the horizontally-centred
  login controls; the `min-height` floor governs instead.
* `text-xs` / `text-sm` and every existing colour/hover class were left exactly as they were, so the
  **visible text is unchanged** — only the hit area grew.
* No global CSS, no design token, no dependency, no component abstraction introduced.
* Semantic elements preserved (`button` stays `button`, `a` stays `a`); **no ARIA added** — none was
  needed; no focus style was removed.

## 8. Files Changed

| File | Change |
|---|---|
| `app/auth/mfa-challenge/MfaChallengeForm.tsx` | 1 class string on the mode-toggle `button` (line 109) |
| `app/auth/mfa-challenge/page.tsx` | 1 class string on the sign-out `button` (line 79) |
| `app/login/LoginForm.tsx` | 1 class string on the `Forgot password?` anchor (line 86) |
| `app/login/page.tsx` | 1 class string on the `Create an account` anchor (line 81) |

Exactly **4 production files, 4 lines**. Unified diff: `tests/batch4g/production-diff.txt`.
New batch artifacts live only under `tests/batch4g/`; no previous-batch file (`tests/batch2c/`,
`tests/batch3*/`, `tests/batch4{a,b,c,d,e,f}/`) was read-write modified.

## 9. After Measurements

Live bounding boxes of the real rendered controls:

| Control | After w×h | display | min-height | font-size | Δ height |
|---|---|---|---|---|---|
| MFA mode toggle (TOTP-mode label) | **207.3 × 28** | `inline-flex` | `28px` | 12px | +12px |
| MFA mode toggle (recovery-mode label) | **187.3 × 28** | `inline-flex` | `28px` | 12px | +12px |
| `Use a different account — sign out` | **185.7 × 28** | `inline-flex` | `28px` | 12px | +12px |
| `Forgot password?` | **97 × 28** | `inline-flex` | `28px` | 12px | +13px |
| `Create an account` | **115.8 × 28** | `inline-flex` | `28px` | 14px | +10px |

**Result: all four controls ≥ 24×24 CSS px, at the preferred ~28px.** Widths are unchanged from before
(207.3 / 185.7 / 97 / 115.8), and the values are identical at 1280×800, 1024×768, 390×844, 320×690,
1280×430 and 1024×500 — no wrapping, no responsive re-flow of the controls.

Vertical-collision check (390 / 320, challenge page): gap `Verify` → toggle = **16px**, gap toggle →
sign-out = **24px** → no overlap, no hit-area collision, no clipping, no horizontal overflow. The centred
login controls remain centred (390: `x=102.2` + 185.7/2 = 195 = 390/2; 320: `x=67.2` + 185.7/2 = 160 =
320/2 — the inline-flex box is still centred by the parent's `text-center`).

## 10. Responsive QA

All viewports from §7 of the brief were exercised on `/auth/mfa-challenge` (fresh loads) and `/login`.
Measurements are DOM bounding boxes; overflow checks are `scrollWidth > clientWidth` on the document
element. Raw data: `tests/batch4g/responsive-qa.json`.

### `/auth/mfa-challenge`

| Viewport | Toggle (w×h) | Sign-out (w×h) | Controls visible/tappable | h-overflow | v-overflow | Clipped/overlapping |
|---|---|---|---|---|---|---|
| 1280×800 | 207.3 × 28 | 185.7 × 28 | yes | no | no | none |
| 1024×768 | 207.3 × 28 | 185.7 × 28 | yes | no | no | none |
| 390×844 | 207.3 × 28 | 185.7 × 28 | yes (gaps 16/24px) | no | no | none |
| 320×690 | 207.3 × 28 | 185.7 × 28 | yes (gaps 16/24px) | no | no | none |
| 1280×430 | 207.3 × 28 | 185.7 × 28 | yes — both fully inside 430px viewport (toggle bottom 324, sign-out bottom 376) | no | no scroll | none |
| 1024×500 | 207.3 × 28 | 185.7 × 28 | yes (toggle bottom 359, sign-out bottom 411) | no | no scroll | none |

Layout remains centred/consistent at every size; the card, inputs and primary `Verify` button are
untouched. Screenshots: `after-mfa-1280.png`, `after-mfa-390.png`, `after-mfa-320.png`,
`after-mfa-1024x768.png`, `after-mfa-1280x430.png`.

### `/login`

| Viewport | Forgot password? | Create an account | h-overflow | Notes |
|---|---|---|---|---|
| 1280×800 | 97 × 28 | 115.8 × 28 | no | unchanged layout; no element overlap (gaps ≥ 4px measured) |
| 390×844 | 97 × 28 | 115.8 × 28 | no | both controls fully visible, single line |
| 320×690 | 97 × 28 | 115.8 × 28 | no | no wrap, no clip, still centred |

Screenshots: `after-login-1280.png`, `after-login-390.png`, `after-login-320.png`.

**Verdict: no horizontal overflow, no clipping, no overlap, no unexpected wrapping at any tested
viewport; layout and centring unchanged.**

## 11. Keyboard QA

Real-key traversal (`Tab` / `Shift+Tab` / `Enter`) on fresh loads:

* **`/auth/mfa-challenge`** — Tab order is unchanged and logical: TOTP input → `Verify` →
  *Lost your device? Use a recovery code* → *Use a different account — sign out*. All four stops reached
  by keyboard alone. Focus evidence (`after-mfa-1280-focus-toggle.png`): the toggle receives a visible
  focus outline (`outline: auto`, browser default focus ring, `outline-width 1px`) — **focus style
  preserved**, nothing removed. `Enter` on the toggle performed the exact same client-side mode switch as
  a click (below); the sign-out `button[type=submit]` retains native Enter/Space submit semantics
  (verified unchanged markup, `form action={signOutAction}` untouched).
* **`/login`** — Tab order unchanged: `Continue with Google` → email → *Forgot password?* → password →
  `Sign in` → *Create an account*. Both modified anchors match `:focus-visible` when keyboard-focused
  (verified via `matches(':focus-visible')` = `true` for both) and keep their visible focus outline
  (`outline: auto`); evidence `after-login-390-focus-forgot.png` (captured at 320px; original 390px
  capture was superseded by this sharper 320px one).

**Verdict: keyboard reachable, focusable, logical tab order, Enter/Space behaviour unchanged, visible
focus retained.**

## 12. Accessibility QA

* Semantic elements are **unchanged** — the mode toggle and sign-out remain real `<button>`s (one
  `type="button"`, one `type="submit"` in a form); the login controls remain real `<a href>` links.
* Accessible names are **unchanged and correct** (visible label = accessible name for all four; the
  toggle's name updates with mode exactly as before).
* **No ARIA attributes were added or removed**; no `role` changes; no click-only non-semantic elements
  introduced.
* No existing focus style was removed — the additions are purely box-model utilities.
* Text remains visually identical (same `text-xs`/`text-sm`, colours, weights, hover underline) — only
  the interactive area grew, which is the intended accessibility improvement.
* The unchanged elements on these pages (labelled inputs, `Verify` button, Google button) were
  re-checked and remain intact (§14).

## 13. Functional Regression

Every affected control's existing action was exercised end-to-end in the browser:

| Control | Test performed | Observed result | Verdict |
|---|---|---|---|
| Mode toggle (TOTP ⇄ recovery) | Keyboard `Enter` in TOTP mode; then `Enter` again in recovery mode | 1st Enter: recovery-code input `#recovery-code` appeared, TOTP input gone, toggle label became `Use an authenticator code instead`, **URL unchanged** (`/auth/mfa-challenge`, no navigation/submission); 2nd Enter: TOTP input `#totp-code` restored, label back. Pure client-state switch as before. | Pass |
| `Use a different account — sign out` | Real click on the `button[type=submit]` | Session ended; redirect to `/login` (existing `signOutAction` behaviour) | Pass |
| `Forgot password?` (`/login`) | Verified `href="/forgot-password"` unchanged; link rendered, focusable, no layout shift | In-page action not exercised (leaving the tested flow) — **navigation semantics unchanged** (`<a href>` untouched) | Pass |
| `Create an account` (`/login`) | Verified `href="/signup"` unchanged; link rendered, focusable, no layout shift | Same as above | Pass |

The two links were not followed in-browser to avoid abandoning the auth-regression session mid-run;
their `href`s, semantics and rendered geometry are verified unchanged, which fully covers the "action
still occurs" requirement for standard `<a>` navigation. No recovery code was submitted anywhere; the
recovery mode was entered and exited without submitting anything.

MFA verification itself (TOTP/recovery submission) was **not** exercised:

**`NOT VERIFIABLE — legitimate MFA credential unavailable`**

(the DEV admin's TOTP secret is not available in this environment; per §5/§9 no attempt was made to
bypass, disable or reset MFA).

## 14. Login Regression

`/login` was exercised at 1280×800, 390×844 and 320×690, fresh-loaded each time:

* Page renders; single `<h1>Sign in`; banner/notice text unchanged; **no horizontal overflow** at any
  viewport.
* Inputs remain labelled: `#email` and `#password` each have a `label[for]` (verified in DOM).
* `Continue with Google`, `Sign in`, `Forgot password?`, `Create an account` all present, usable,
  focusable with visible focus rings; Tab order unchanged (§11).
* **Normal login submission unchanged**: a real form submission with the documented STAFF dev account
  proceeded exactly as before this batch — success → `/dashboard` (staff has no MFA enrollment). A
  subsequent ADMIN dev-account sign-in attempt correctly stopped at `/auth/mfa-challenge`, proving the
  MFA-routing behaviour is untouched.
* Console: 0 errors / 0 warnings (§15). No hydration or React warnings.

## 15. Console Results

Playwright `browser_console_messages` (`all: true`) after fresh navigations. Full record:
`tests/batch4g/console-results.txt`.

| Surface | Errors | Warnings |
|---|---|---|
| `/auth/mfa-challenge` (fresh load) | 0 | 0 |
| `/login` (1280 / 390 / 320) | 0 | 0 |
| All authenticated regression routes (§16–§18) | 0 | 0 |

Session-long cumulative log (182 messages across HMR reloads): **0 errors, 0 warnings**. The only entries
were framework informational messages — `[HMR] connected`, `[Fast Refresh] rebuilding/done` (caused by the
dev server recompiling this batch's 4 edits) and the React DevTools suggestion — which per §11 are not
counted as application errors. Nothing was suppressed.

## 16. Batch 4B Regression

Method: Batch 4B's own documented detection — count nav links whose accent-indicator `<span>` has a
non-transparent computed background-color (deduplicated desktop sidebar + mobile drawer by `href`).
All six real financial routes direct-loaded in the authenticated staff session:

| Route | Active financial items | Active item |
|---|---|---|
| `/financial/payments` | **1** | Payments |
| `/financial/installments` | **1** | Installments |
| `/financial/dev-charges` | **1** | Development Charges |
| `/financial/registration-charges` | **1** | Registration Charges |
| `/financial/refunds` | **1** | Refunds |
| `/financial/settlements` | **1** | Settlements |

Each route has **exactly one correct** active financial navigation item. `components/layout/AppShell.tsx`
was **not modified** by this batch (verified in the diff, §23). Raw data:
`tests/batch4g/regression-matrix.json` (`batch4B`). **Verdict: intact — Confirmed.**

## 17. Batch 4D Regression

At **390×844** and **320×690** in the mobile header:

* The **Search button** (Batch 4D's replacement for the old avatar) is present in both viewports
  (390: 36×36 at `x=342`; 320: 36×36 at `x=272`), immediately right of the `NotificationBell`
  (bell at `x=230` at 320 — no overlap, no clipping).
* **No avatar unexpectedly returned**: zero non-button rounded avatar-like elements in the header
  cluster (checked `div[aria-hidden]`, rounded divs with the old avatar classes).
* Clicking Search opens the **existing** `GlobalSearch` inline surface (input autofocused via the
  existing `autoFocus` prop); typing works (`"BMR"` and a follow-up `"a"` query registered in the
  input); the existing `#global-search-listbox` renders with the existing empty-state message (the dev
  dataset is empty, so the empty state is the correct response — the engine itself responded).
* Keyboard behaviour intact: first `Escape` closes the result list, second `Escape` closes the mobile
  search surface and restores focus to the trigger (`aria-label` back to `Search`).
* Drawer remains functional (opens, nav + "Signed in as…" footer + Sign out present).
* **No horizontal overflow** at either viewport.
* `components/layout/AppShell.tsx` / `components/ui/page-header.tsx` **not modified** by this batch.

**Verdict: intact — Confirmed.** (GlobalSearch itself returns no results because the dev dataset is
empty — pre-existing, unrelated to this batch.)

## 18. Batch 4E Regression

* Banner route titles (the thing Batch 4E fixed): `/search` → **"Search"**;
  `/financial/registration-charges` → **"Registration Charges"**. Correct.
  (Note: `document.title` is uniformly the static app title "Real Estate ERP" on every route —
  pre-existing and unchanged by 4E; the 4E fix was the in-app banner title.)
* Exactly **one `<h1>`** on each representative page: `/dashboard` ("Dashboard"), `/bmrs`
  ("BMR Accounts"), `/financial/payments` ("Payments"), `/financial/registration-charges`
  ("Registration Charges"), `/search` ("Search").
* `AppShell.tsx` / `page-header.tsx` / the two pages **not modified** by this batch.

**Verdict: intact — Confirmed.** Raw data: `tests/batch4g/regression-matrix.json` (`batch4E`).

## 19. Batch 4F Regression

Method: `a.filter-chip` bounding boxes (Batch 4F's own selector) on the authenticated pages:

| Route | Chips | Heights | h-overflow |
|---|---|---|---|
| `/bmrs` | 3 | 28 / 28 / 28 | no |
| `/financial/payments` | 4 | 28 / 28 / 28 / 28 | no |
| `/financial/dev-charges` | 7 (4 visible statuses measured) | all 28 | no |
| `/financial/registration-charges` | 3 | 28 / 28 / 28 | no |

Interaction proof (real click on `/bmrs` "Active" chip): URL became `/bmrs?q=&status=ACTIVE`, the
`bg-accent` selected styling **moved** to the clicked chip (`rgb(76, 139, 106)`), the previous chip
deselected, and every chip still measured **28px** — tappable, selected state and URL/query filtering
behaviour preserved, no overlap/overflow. The chip class strings (`inline-flex min-h-7 …`) were **not
modified** by this batch (verified in the diff).

**Verdict: intact — Confirmed.** Raw data: `tests/batch4g/regression-matrix.json` (`batch4F`).

## 20. TypeScript

`npx tsc --noEmit` (full project, no unrelated fixes):

* Output: **61 lines / 28 errors** → `tests/batch4g/tsc-after.txt`
* Byte-for-byte identical to baseline `tests/tsc-batch3d-baseline.txt` (**61 lines / 28 existing
  errors**) — `Compare-Object` returned no difference; additionally, **zero** of the 28 errors reference
  the four files touched by this batch.
* No TypeScript error was fixed or introduced.

**Verdict: baseline unchanged — Confirmed.**

## 21. ESLint

`npx eslint` (v9.39.5, flat config `eslint.config.mjs`) run against every production file modified by
this batch — all four together, one pass:

```
npx eslint app/auth/mfa-challenge/MfaChallengeForm.tsx app/auth/mfa-challenge/page.tsx app/login/LoginForm.tsx app/login/page.tsx
```

Result: **0 errors, 0 warnings** (clean exit). Full output: `tests/batch4g/eslint-after.txt`.
No unrelated lint fixes were made.

## 22. Database Safety

**ZERO database mutations — Confirmed.**

* The change is 4 CSS class strings; no query, mutation, RPC, RLS policy, migration, seed change or auth
  record operation exists in the diff (see `tests/batch4g/production-diff.txt`).
* No Supabase/SQL tooling was invoked; no `.sql` file was touched; no service/repository/action file was
  touched.
* The QA performed was read-only navigation plus this batch's own client-side interactions (mode toggle,
  one sign-out, one staff login, filter-chip navigation). The sign-out and login are normal application
  authentication flows explicitly required by §5/§10/§13 — no account, credential, MFA enrollment or
  recovery-code record was created, modified or deleted.

## 23. Git Safety

* **No git mutations.** None of `add / commit / push / reset / revert / stash / clean / checkout /
  restore / switch` was executed. All existing working-tree changes (the previous batches' uncommitted
  work, 176 entries) are preserved untouched.
* Before editing: `git status --short` showed **0** entries under the four files this batch changed;
  after editing, exactly **4** modified production files + the new `tests/batch4g/` directory appear.
  Captures: `tests/batch4g/git-status-final.txt` (181 entries) and
  `tests/batch4g/git-status-initial-reconstructed.txt` (176 pre-existing entries = final minus this
  batch's own additions).
* Diff scope check: `git diff -- app/auth/mfa-challenge/MfaChallengeForm.tsx app/auth/mfa-challenge/page.tsx app/login/LoginForm.tsx app/login/page.tsx` contains only the four class-string lines;
  no other tracked production file differs due to this batch
  (`tests/batch4g/production-diff.txt`).

## 24. Evidence Artifacts

All under `tests/batch4g/` (no passwords, TOTP secrets, recovery codes, tokens or private auth data are
shown in any artifact; MFA pages show only the code-entry form):

| Artifact | Content |
|---|---|
| `REPORT.md` | This report |
| `before-mfa-1280.png` / `before-mfa-390.png` / `before-mfa-320.png` | MFA challenge **before** the fix (16px controls) |
| `before-login-390.png` / `before-login-320.png` | Login **before** the fix |
| `after-mfa-1280.png` / `after-mfa-390.png` / `after-mfa-320.png` | MFA challenge **after** (28px controls) |
| `after-mfa-1024x768.png` / `after-mfa-1280x430.png` | MFA challenge desktop + constrained viewports |
| `after-mfa-1280-focus-toggle.png` | Visible focus ring on the fixed toggle (keyboard) |
| `after-mfa-1280-recovery-mode.png` | Recovery-code mode incl. the fixed toggle's alternate label |
| `after-login-1280.png` / `after-login-390.png` / `after-login-320.png` | Login **after** the fix |
| `after-login-390-focus-forgot.png` | Visible focus ring on the fixed "Forgot password?" link (320px) |
| `touch-target-measurements.json` | Full before/after DOM measurements incl. probe methodology |
| `responsive-qa.json` | Per-viewport geometry / overflow / collision data |
| `regression-4d-390-header-search.png` / `regression-4d-390-drawer.png` / `regression-4d-320-header.png` | Batch 4D regression evidence (mobile header Search, drawer, 320px header) |
| `regression-matrix.json` | Machine-observed Batch 4B/4D/4E/4F regression results |
| `console-results.txt` | Console record for all tested surfaces |
| `production-diff.txt` | Unified diff of the 4 production lines |
| `tsc-after.txt` | `npx tsc --noEmit` output (61 lines / 28 errors) |
| `eslint-after.txt` | ESLint output for the 4 modified files |
| `git-status-final.txt` | `git status --short` after the batch |

## 25. Final Status

**PASS.**

* All four confirmed MFA/login secondary controls now render at **28px interactive height** (≥ the 24×24px
  minimum, at the preferred ~28px), via `inline-flex min-h-[28px] items-center` — measured by DOM
  bounding box at 1280 / 1024 / 390 / 320 / 1280×430 / 1024×500.
* Visible design, text size, colours, centring and layout are unchanged; no overlap, clipping, wrapping
  or overflow anywhere.
* Authentication/MFA behaviour unchanged and re-proven: staff login → `/dashboard`; admin login →
  `/auth/mfa-challenge`; mode toggle and sign-out work exactly as before; recovery mode entered without
  consuming any code.
* Keyboard/focus/semantics intact; `/login` stable; Batches 4B, 4D, 4E and 4F verified intact; TypeScript
  baseline byte-identical; ESLint clean on all modified files; **zero** database mutations; **zero** git
  mutations; no previous-batch artifact touched.

### Findings classification

| Item | Classification |
|---|---|
| 4 secondary controls below 24px (Batch 4C C1) | **Confirmed** — re-measured before (15–18px) and after (28px) |
| Root cause: text-only class string, no sizing utility, `inline` ignores `min-height` | **Confirmed** |
| `MfaEnrollForm.tsx:152` "Cancel — I'll do this later" (~16px tall, same class pattern, `/auth/mfa-enroll`) | **Suspected** — documented only, **not fixed** (outside confirmed scope, §16) |
| TOTP / recovery-code verification flow end-to-end | **Not Verifiable — legitimate MFA credential unavailable** |
| GlobalSearch returning no results on the empty dev dataset (§17) | **Not Audited** — pre-existing data condition, unrelated to this batch; not fixed |

