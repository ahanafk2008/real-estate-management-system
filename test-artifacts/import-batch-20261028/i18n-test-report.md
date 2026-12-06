# i18n Phase 1 test report — language selector + data integrity

**Date:** 2026-10-28
**Batch:** `import-batch-20261028`
**Account:** `ahanaf2204@gmail.com` (Ahanaf Kabir, ADMIN, local Supabase)
**Environment:** dev server on `localhost:3000` (Next.js 16.3.1), in-app Chromium at 443×761, tab `tab_44598a99-ed6c-4902-a11a-32a88fb63c7e`
**Method:** visible-UI verification via browser automation. Read-only navigation plus the language switch itself (a cookie write). No form submission, no destructive action, no business record created or modified.
**Workspace note:** the authenticated workspace is legitimately EMPTY (0 customers / 0 BMRs / 0 properties), so every data-dependent check is marked NOT TESTED rather than simulated. Build gates: `npx tsc --noEmit` clean; `npx next build` passes.

**Statuses used:** PASS / FAIL / BLOCKED / NEEDS MANUAL REVIEW / NOT TESTED.

## 1. Test matrix (bilingual-plan.md §7)

| # | Check | Status | Evidence / notes |
|---|---|---|---|
| 1 | Selector visible on mobile drawer | **PASS** | Drawer footer shows the `English / বাংলা` group with `aria-label="ভাষা পরিবর্তন"`; verified live at 443 px. |
| 1b | Compact header toggle at desktop width | **NEEDS MANUAL REVIEW** | The browser window is fixed at 443 px, so desktop width could not be rendered. DOM/code-verified instead: the toggle is mounted next to the theme toggle under the identical `hidden sm:block` wrapper (theme toggle behaviour is established). One glance at ≥640 px confirms. |
| 2 | Switch to বাংলা | **PASS** | `<html lang="bn">`; `rems_locale=bn` cookie set; sidebar sections/items, page titles, buttons, search placeholders all Bengali; body font resolves to the vendored `notoSansBengali` (computed `font-family` observed). |
| 3 | Switch back to English | **PASS** | `<html lang="en">`; `rems_locale=en`; English labels restored on the same view. |
| 4 | Bengali customer name in English mode | **NOT TESTED** | No customer records exist (empty workspace; import pending approval). Substituted check: stored profile name "Ahanaf Kabir" rendered byte-identical in both modes. Re-run after import. |
| 5 | Same name in Bangla mode | **NOT TESTED** | Same reason as #4; no transliteration path exists in code (catalog never touches stored fields). |
| 6 | BMR number identical in both modes (`105`, never `১০৫`) | **NOT TESTED** (visual) | No BMR records exist. Code-verified: no `Intl` numeral conversion or digit mapping exists anywhere; `BMR {r.bmr_number}` renders the stored string. |
| 7 | Plot identifier identical (`এ/412`) | **NOT TESTED** | No property records exist (import blocked on project name). |
| 8 | Installment rendering `Installment 1` / `কিস্তি 1` | **PASS** (code) / **NOT TESTED** (visual) | `installments-table.tsx` renders `#{n}` with Western `n` and a localized `aria-label` via `fmt(im.installmentNo, { n })` → `Installment {n}` / `কিস্তি {n}`. No installment rows exist to observe visually. |
| 9 | Amounts/dates identical values and digit glyphs | **PASS** (limited) | Dashboard hero/counters/ledger show `৳0` and `OCTOBER 2026` (en) vs `৳০→0`-free `অক্টোবর 2026` (bn); a DOM sweep found **zero** characters in `[০-৯]` on every Bangla page tested (dashboard + 5 list pages). |
| 10 | Search by Bengali name in both modes | **NOT TESTED** | No records to search. Search paths `ilike` the stored text (unchanged code), so no language dependency exists. |
| 11 | Switch language, then reload — persistence, no duplicates | **PASS** | After reload `lang="bn"` persisted (`rems_locale=bn`); switch-back persisted likewise. Read-only session; no record creation possible. |
| 12 | Validation message localized | **NOT TESTED** | Requires a form submit (not read-only) and the `ActionError` localization wiring, which is a recorded residual gap (see §4); the error catalog keys exist. |
| 13 | Database mutation check | **PASS** (by construction + observation) | `setLocale` writes only the `rems_locale` cookie and calls `revalidatePath`; stored data is never read or written. Profile name/`updated_at` unchanged across switches. |
| 14 | Console errors during switches | **PASS** | Zero console errors across all switches, reloads, and page sweeps (dashboard + customers + bmrs + properties + payments + installments, both languages). |

## 2. Bangla page sweep (list pages)

All five Phase 1 list pages rendered in বাংলা with `<h1>` localized, `lang="bn"`, **zero** Bengali digits, zero console errors:

| Page | `<h1>` observed |
|---|---|
| `/customers` | গ্রাহকসমূহ |
| `/bmrs` | বিএমআর হিসাব |
| `/properties` | প্রপার্টিসমূহ |
| `/financial/payments` | পেমেন্টসমূহ |
| `/financial/installments` | কিস্তিসমূহ |

Customers empty state observed live: `মোট 0 জন গ্রাহক` · `নতুন গ্রাহক` · `নাম, ফোন বা এনআইডি খুঁজুন…` · `কোনো গ্রাহক পাওয়া যায়নি`.

## 3. Defects found during testing (both fixed and re-verified)

| # | Defect | Fix | Re-verification |
|---|---|---|---|
| D1 | Dashboard period label rendered Bengali numerals in বাংলা mode (`অক্টোবর ২০২৬` from `toLocaleString("bn-BD")`) — violated the Western-digits rule. | `periodLabel()` now uses locale `"bn-u-nu-latn"` (Bengali month names, Latin digits). | Bangla dashboard shows `অক্টোবর 2026`; DOM sweep `[০-৯]` = 0 matches. |
| D2 | `DistributionStrip` hard-coded `Inventory composition` / `{n} plots total` inside the component. | Component now takes localized `heading` / `totalLabel` props (server-component safe); dashboard passes catalog keys. | Bangla dashboard shows `ইনভেন্টরি গঠন` / `মোট 0টি প্লট`. |

Testing-artifact note: two early বাংলা screenshots caught the route-refresh dim (content at reduced brightness while the `setLocale` revalidation settled). Not an app defect — settled DOM shows `main opacity: 1` and no overlay element; re-captured cleanly.

## 4. Residual gaps (recorded, not regressions)

1. **Create/detail surfaces** are not yet localized (Phase 1 scope was list pages + shell + dashboard): `customers/new`, `bmrs/new` wizard + `[id]` detail, `properties/new` + `[id]`, payment wizard, ownership/records pages.
2. **`ActionError` field messages** — the error catalog exists (`errors.*` keys), but form components do not yet resolve `code` → localized message. Check #12 stays untestable until wired.
3. **`LoadingState` default label** and any remaining dashboard sub-components.
4. **`tests/i18n-mobile.spec.ts`** (Playwright spec from plan §7) is meaningful only once data-dependent checks (#4–#7, #10) can run — i.e. after the import batch is approved and applied.
5. Stored-name byte-identity (#4/#5) should be re-verified against real customer rows post-import.

## 5. Screenshot evidence (`screenshots/`)

| File | Shows |
|---|---|
| `i18n-dashboard-en-before.jpeg` | English dashboard baseline (pre-fix). |
| `i18n-dashboard-bn-defect-bengali-digits.jpeg` | Defect D1 evidence: `অক্টোবর ২০২৬` + English composition strip (pre-fix). |
| `i18n-dashboard-en-after.jpeg` | English dashboard, post-fix, clean. |
| `i18n-dashboard-bn-after.jpeg` | বাংলা dashboard, post-fix: `অক্টোবর 2026` (Western digits), `ইনভেন্টরি গঠন`, `মোট 0টি প্লট`, Noto Sans Bengali active. |
| `i18n-customers-bn-empty.jpeg` | বাংলা customers list with localized empty state. |

## 6. Guardrails observed

- Read-only verification; the only mutation was the UI-locale cookie (approved Phase 1 behaviour).
- No business record created, modified, or deleted; no schema change; no migration applied.
- English restored as the active locale after testing (`lang="en"`, `rems_locale=en`).
- No password/OTP requested or stored.
