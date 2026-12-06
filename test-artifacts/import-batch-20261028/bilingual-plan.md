# Bilingual plan — English + বাংলা interface language

**Status: APPROVED (decision k, 2026-10-28) — Phase 1 IMPLEMENTED and browser-verified.**
**Results: `i18n-test-report.md` (matrix §7 executed; 2 defects found and fixed). Build: `tsc --noEmit` clean, `next build` passes.**
**Residuals (recorded in the report §4): create/detail forms, `ActionError` wiring, Playwright spec — deferred, data-dependent checks re-run after import. No DB change, no stored data touched.**

## 1. Inspection result — there is no existing localization system

- `app/layout.tsx` hard-codes `<html lang="en">` and loads only Latin subsets (`Libre_Caslon_Text`, `IBM_Plex_Sans`, `IBM_Plex_Mono` via `next/font/google`).
- No i18n library (`next-intl`, `react-i18next`, …) in `package.json`; no `middleware.ts` locale routing.
- Navigation labels, page titles, buttons, table headers, empty states, and validation messages are hard-coded English strings across `components/layout/*`, `app/(app)/**`, and `components/**`.
- No Bengali font assets exist anywhere under `public/`, `app/`, or `components/`.
- `lib/server/errors.ts` already returns structured `ActionResult { code, message }`; messages are English strings produced server-side.
- A theme switcher already exists (`components/theme/*`, cookie/localStorage + inline script), which is the closest in-app pattern for a persisted preference.

Conclusion: the "existing localization architecture" does not exist, so a minimal first-party one is required. Nothing in the codebase is being replaced; the new layer is additive.

## 2. Design principles (per the corrected requirements)

1. **Two interface languages: English and বাংলা.** English is fully supported; Bangla is optional. A visible selector switches between them.
2. **The interface language never touches stored data.** Only labels/buttons/messages are translated. Customer names, addresses, remarks, and every other business value are rendered verbatim from the database in both languages.
3. **No transliteration, ever.** `মো: রমজান আলী` stays `মো: রমজান আলী` in English mode too. If a future source contains an English name, it is stored and displayed as English. If both scripts exist in a source, both are preserved (schema addition would be evaluated then — not needed for this PDF).
4. **Western digits for operational data in both languages.** `Installment 1` / `কিস্তি 1`; `BMR 105` / `BMR 105`; amounts, dates, references, and totals keep `formatTaka`/`formatDate` (Western digits). No Bengali numerals are introduced for operational fields.
5. **Not a full-app Bangla conversion.** Phase 1 covers a defined file list (below). Untranslated modules keep English strings until later phases.

## 3. Proposed architecture (small, first-party, no new dependency)

### 3.1 Locale resolution and persistence

- Cookie `rems_locale` (`en` | `bn`), `SameSite=Lax`, `Path=/`, 1-year max-age. Default when absent: `en`.
- Root layout reads the cookie via `cookies()` (server) and renders `<html lang={locale}>` plus the catalog for that locale, so the first paint is already correct (no flash).
- A server action `setLocale(locale)` validates the value, sets the cookie, and calls `revalidatePath("/", "layout")`. The selector calls it; no client-side persistence is needed. This mirrors the existing theme-preference pattern but is cookie-based because the locale must affect server rendering.

### 3.2 Typed catalog

- `lib/i18n/config.ts`: `LOCALES = ["en","bn"] as const`, `Locale` type, `defaultLocale = "en"`, `LOCALE_COOKIE`.
- `lib/i18n/catalog.ts`: a single `Messages` type inferred from the English catalog; `bn` must satisfy the same type (`satisfies Messages`), so a missing key is a compile error, not a runtime blank.
- `lib/i18n/server.ts`: `getLocale()` (cookie → locale) and `getMessages(locale)`.
- `components/i18n/locale-provider.tsx`: client context carrying `{ locale, messages }` for client components (dialogs, wizards). Server components call `t()` from the server module directly.

### 3.3 Bengali typography

- Add a Bengali-capable font so Bengali text renders correctly (the current fonts have no Bengali glyphs; the browser falls back to system fonts, which may be missing on some machines).
- Recommended: vendor `Noto Sans Bengali` (regular + semibold, `.woff2`) under `app/fonts/` and load with `next/font/local` + `font-display: swap`. This keeps builds deterministic/offline and avoids build-time Google Fonts downloads.
- Apply as `--font-bengali` with a `font-bengali` utility used automatically when `lang="bn"` (e.g. `[lang="bn"] body { font-family: var(--font-bengali), var(--font-ibm-plex-sans), … }`), so numbers and Latin text keep the existing look.
- Alternative (only if vendoring is declined): `next/font/google` `Noto_Sans_Bengali({ subsets: ["bengali"] })`; requires network at build time.

### 3.4 Language selector

- Visible control in the app shell header next to `ThemeSwitcher`: `English / বাংলা` (a compact toggle or two buttons with `aria-pressed`).
- Also reachable from the mobile drawer, since `AppShell` renders mobile/desktop variants.
- Keyboard accessible, focus-visible styles matching the existing controls; `aria-label="Switch language"`.

## 4. Phase 1 scope (exact files)

| Surface | Files | Notes |
|---|---|---|
| Shell/nav | `components/layout/nav.ts`, `components/layout/AppShell.tsx` | Section labels + item labels become keys; `ROUTE_TITLES` eyebrow/title/search placeholders localized. |
| Root | `app/layout.tsx` | `<html lang>`, Bengali font, catalog/provider mount. |
| Dashboard | `app/(app)/dashboard/page.tsx` (+ its cards) | Titles, KPI labels, empty states. |
| Customers | `app/(app)/customers/page.tsx`, `[id]/page.tsx`, `new/page.tsx`, `components/customer/*` | Labels, table headers, empty states, form labels. |
| BMR | `app/(app)/bmrs/page.tsx`, `new/page.tsx`, `[id]/page.tsx`, `components/bmr/*` | List header, filters, wizard labels, tab labels, header labels ("Opened", "installments", "Legacy schedule pending"). |
| Properties | `app/(app)/properties/page.tsx`, `[id]/page.tsx`, `components/property/*` | Labels, empty states. |
| Payments | `app/(app)/financial/payments/page.tsx`, `components/payment/*` | List labels, wizard labels, method tags. |
| Installments | `app/(app)/financial/installments/page.tsx`, `components/installment/*` | Table headers, `Installment {n}` / `কিস্তি {n}` rendering (number stays Western). |
| Validation/empty | `components/ui/feedback.tsx`, `components/ui/input.tsx` (`ActionError`), form components above | See §5. |

Out of Phase 1: refunds, settlements, dev/reg charges detail dialogs, land registration, documents, trash, audit logs, settings, account, MFA, emails/notifications, PDF documents. They remain English and are listed in the gap report for later phases.

## 5. Validation messages and error mapping

- Keep the server as the source of truth for `code` + `message` (English fallback).
- Add a client mapping in the catalog: `errors.VALIDATION`, `errors.CONFLICT`, `errors.AUTH`, `errors.MFA_REQUIRED`, `errors.NOT_FOUND`, `errors.UNKNOWN`, plus the specific messages the Phase 1 forms produce (required field, invalid amount, duplicate BMR number, plot unavailable, customer not selected).
- `ActionError` keeps its API; forms pass a localized string. Where the server message must be shown verbatim (e.g. a database conflict detail), it is appended as detail, not translated.
- Phase 2 (optional, later): add a stable `messageKey` to `ActionResult` so the server can emit keys directly.

## 6. What must never change

- Database values: no translation column, no locale-scoped rows, no rewriting of `customers.full_name`/`address` or any stored text when the locale changes.
- Identifiers: BMR numbers, plot numbers, customer IDs, installment numbers, IMRs, cheque references — never localized, never renumbered.
- Financial figures: computed by the existing ledger views; identical in both languages.
- Search: queries the stored values, so Bengali names are searchable in both languages (the search paths already do `ilike` on the stored text).

## 7. Test plan (language selector + data integrity)

New spec `tests/i18n-mobile.spec.ts` (chromium, same config), plus manual verification steps. All read-only against the authenticated session; no destructive actions.

| # | Check | Expected |
|---|---|---|
| 1 | Selector visible on desktop and mobile drawer | `English / বাংলা` control present |
| 2 | Switch to বাংলা | `<html lang="bn">`; sidebar, page titles, buttons render Bengali; cookie set |
| 3 | Switch back to English | `<html lang="en">`; English labels restored |
| 4 | Bengali customer name in English mode | `মো: রমজান আলী` unchanged, byte-identical |
| 5 | Same name in Bangla mode | unchanged; no transliteration |
| 6 | BMR number in both modes | `105` identical; never `১০৫` |
| 7 | Plot identifiers in both modes | `এ/412` identical |
| 8 | Installment rendering | English `Installment 1`, Bangla `কিস্তি 1` (number Western) |
| 9 | Amounts/dates | identical values and digit glyphs in both modes |
| 10 | Search by Bengali name | works in both modes; same result set |
| 11 | Switch language, then reload | locale persists via cookie; no duplicate records created |
| 12 | Validation message | e.g. BMR create with empty customer shows the localized message; `code` unchanged |
| 13 | Database mutation check | row `updated_at`/content for the viewed customer unchanged after switching (verified by comparing before/after fetch) |
| 14 | Console | no uncaught errors during switches |

Regression: the existing 20 `tests/*-mobile.spec.ts` specs keep passing because the default locale (no cookie) is English and selectors target English strings.

## 8. Rollout order

1. `lib/i18n/*` + provider + font + selector + `<html lang>` (no visible label changes yet).
2. Shell/nav + dashboard (first visible change).
3. Customers + BMR + Properties (list/detail/create).
4. Payments + Installments.
5. Validation/empty-state catalog keys.
6. `tests/i18n-mobile.spec.ts` + screenshot artifacts.

Each step is independently shippable; a step can stop without breaking the previous ones (missing keys fall back to English).

## 9. Rollback

- Remove the selector and revert `app/layout.tsx` to `lang="en"`; the catalog and provider are inert without callers.
- No database change exists to roll back; the cookie is ignored if unknown.

## 10. Approval outcome (2026-10-28)

Approved as proposed (decision record `DECISIONS-20261028.md`, row k): cookie + typed catalog + provider + visible selector + `lang` attribute, Phase 1 scope per §4, **vendored** Noto Sans Bengali under `app/fonts/` (OFL), Western digits for all operational fields in both languages (`Installment 1` / `কিস্তি 1`), client-side validation-message localization from `code` (wiring deferred — see report §4).
