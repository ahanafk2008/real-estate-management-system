# Bilingual (English + Bangla) gap report

Status: **ASSESSMENT ONLY — no localization code has been changed.** This report responds to the correction that REMS must be genuinely bilingual, not Bangla-only, and that the PDF must not dictate the interface language.

## 1. What exists today

| Area | Current state | Evidence |
|---|---|---|
| i18n framework | **None.** No `next-intl`, `react-i18next`, `i18next`, locale route segment, message catalog, or translation helper. | `package.json`; no `messages/`, `locales/`, `i18n/` app directory; source search found no translation framework. |
| Document language | Hard-coded `<html lang="en">`. | `app/layout.tsx` |
| Interface strings | Hard-coded English JSX in pages/components; no key-based catalog. | Navigation, page titles, forms, empty states, validation text. |
| Language selector | **None.** Settings exposes only Appearance (Light/Dark/System). Account Settings exposes no interface language. | `/settings` screenshot; `/account`; no language control found in DOM. |
| Date preferences | Date format + timezone preference exists (`system`, ISO, EU, US). This is layout/formatting, not interface language. | `utils/account-preferences.ts`, `utils/user-format.ts` |
| Number/currency | `formatTaka` uses `Intl.NumberFormat("en-IN")` and Western digits; dates use `Intl.DateTimeFormat("en-BD")`. | `utils/format.ts` |
| Bengali font | Custom fonts are Latin-only (`Libre Caslon Text`, `IBM Plex Sans`, `IBM Plex Mono` with `subsets: ["latin"]`). Bengali currently relies on a system fallback. | `app/layout.tsx` |
| Server validation messages | English strings returned by actions/services and rendered directly; no error-code → localized-message layer. | `app/actions/*`, forms; customer form footer “Fields marked with * are required.” |
| Stored data | Customer names, addresses, remarks are plain text and can hold Bengali; the customer form accepted Bengali input correctly in the browser. | UI test, screenshot `customer-form-bengali-filled.png` |

**Conclusion:** bilingual support is a **new cross-cutting feature**, not a configuration toggle. It must be designed and approved before implementation.

## 2. Required behavior (from the correction)

1. English and Bangla are both supported; user can switch at any time.
2. Switching language changes interface labels, navigation, buttons, table headers, reports, validation messages, and supported system messages.
3. Switching language **must not** mutate, translate, transliterate, duplicate, or overwrite stored records.
4. Customer names, addresses, remarks retain their original script in both languages. If the source has an English name, keep English; if both scripts exist and the schema supports both, preserve both.
5. Operational identifiers and values stay in Western digits: BMR numbers, customer IDs, plot numbers, installment numbers, amounts, dates, references, totals. Example: `Installment 1` / `কিস্তি 1`, not `কিস্তি ১`.
6. Search must continue to work with Bengali names in both interface languages.
7. No language change may alter numbering or identifiers.

## 3. Proposed minimal architecture (for approval)

### 3.1 Locale state

- `type Locale = "en" | "bn"`.
- Persist in a cookie `rems_locale` so server components can render the correct language on first paint; mirror to the existing account-preferences blob for client continuity.
- Keep the existing date/timezone preferences separate. Locale is **not** a date format and must not alter stored dates.
- Set `<html lang="en">` or `<html lang="bn">` and `dir="ltr"` (Bangla is left-to-right).
- Add a visible selector (`English` / `বাংলা`) in the header account menu and in Settings → Appearance/Language.
- Default: English (safe fallback for existing users). Unknown/missing cookie → English.

### 3.2 Message catalog

- `messages/en.ts` and `messages/bn.ts` (typed nested objects or flat dot keys).
- `t("customers.title")`, `t("common.save")`, `t("validation.required", { field })`.
- No machine translation at runtime. No translation of database values.
- Fallback chain: `bn` missing key → `en` → key name (visible in development).
- Keep identifiers, codes, statuses, and API values in English internally; translate only display labels. Example: `status = "ACTIVE"` in DB, displayed as `Active` / `সক্রিয়`.

### 3.3 Server/client boundary

- Root layout is a server component: read the locale cookie with Next 16’s async `cookies()` and pass `initialLocale` into a client `LanguageProvider`.
- `LanguageProvider` exposes `locale`, `setLocale`, `t`, and updates the cookie + `<html lang>` on change.
- Server actions return stable error **codes** (not localized sentences); client forms map codes through the catalog. This avoids translating raw Postgres/RLS errors and keeps server logic language-neutral.
- Existing hard-coded English strings are migrated page by page; untranslated pages fall back to English rather than breaking.

### 3.4 Typography and formatting

- Add a Bengali-capable font (e.g. Noto Sans Bengali) via `next/font/google` with the Bengali subset, and a CSS fallback stack. Keep the existing serif/sans for Latin.
- Number formatting: keep `en-IN`/Latin digits (`numberingSystem: "latn"`) for all operational values, regardless of locale. Do not use `bn-BD` digit shaping for IDs, amounts, dates, or references.
- Dates: keep the user’s date-format preference; translate month names if month-name formats are used, but keep digits Western. Never store a localized date string.
- Currency: `৳` + Western grouping in both languages. The symbol itself is not a digit-system change.
- Search: backend search must remain script-agnostic; test Bengali queries in both locales. Do not transliterate queries.

### 3.5 Scope phasing

**Phase 1 (recommended first approval):** application shell and navigation, common actions, Dashboard, Customers list/form/detail, BMR list/create/detail, Properties, Payments/Installments tables, validation messages, empty states, and the language selector.

**Phase 2:** Projects, Development/Registration Charges, Refunds, Settlements, Land Registration, Documents, Activity/Audit Logs, Trash, Settings, reports/PDF/CSV labels.

**Phase 3:** any content-heavy help text and email/notification templates.

Full-app translation is large; a phased catalog avoids a risky rewrite. No business logic or schema change is required for language support.

## 4. What must not change when switching language

- `customers.full_name`, `father_name`, `address`, `profession`, `notes`.
- `bmr_accounts.bmr_number`, `projects.name`, `properties.plot_number`, `installments.installment_no`.
- `payments.amount`, `payment_date`, `cheque_number`, `receipt_number`, `transaction_reference`.
- Any stored status/code value.
- Any row identity, count, or relationship.

## 5. Tests required before calling bilingual support PASS

1. Switch English → Bangla on a record with a Bengali name; assert the name is byte-for-byte unchanged in the DOM and after reload.
2. Switch Bangla → English on a record with an English name; assert it is unchanged.
3. Assert BMR/plot/installment numbers and amounts are identical strings (Western digits) in both locales.
4. Search the Bengali name in both locales; assert the same record is returned.
5. Reload and re-login; assert locale persists and no duplicate/mutated rows are created.
6. Trigger required-field, invalid-phone, and server-side errors in both locales; assert messages are localized and no raw DB error leaks.
7. Verify tables, pagination, empty states, and confirmation dialogs in both locales.
8. Verify `<html lang>` changes and Bengali glyphs render without tofu.
9. Regression: run existing customer/BMR/payment tests in English; repeat key flows in Bangla.
10. Confirm the PDF source data is never translated by the language switch.

## 6. Approval needed

- Approve the locale architecture (cookie + provider + catalog) and the phasing.
- Approve adding a Bengali font.
- Approve that operational numbers/dates stay Western-digit in both locales.
- Approve the initial page scope for Phase 1.
- Confirm whether Bangla should be the default for this workspace or English (recommended: English default, user-selectable Bangla).

Until approval, no localization code or translation catalog has been added.
