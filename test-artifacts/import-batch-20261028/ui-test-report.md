# UI test report — authenticated workspace

Account: `ahanaf2204@gmail.com` (Ahanaf Kabir, ADMIN)
Environment: `http://localhost:3000`, Next 16.3.1, local Supabase; dashboard workspace empty.
Test date: 2026-10-28. All tests below were read-only or client-side form entry; **no customer, BMR, property, payment, or project was saved.**

## Status summary

| ID | Test | Status | Severity | Evidence |
|---|---|---|---|---|
| T-01 | Dashboard belongs to `ahanaf2204@gmail.com` | **PASS** | — | `/settings` shows Email `ahanaf2204@gmail.com`, Name `Ahanaf Kabir`, Role `ADMIN`; `screenshots/settings-account-language-gap.png` |
| T-02 | Module navigation and permissions visible | **PASS** | — | Full sidebar: Dashboard, Customers, BMR Accounts, Properties, Projects, Payments, Installments, Development Charges, Registration Charges, Refunds, Settlements, Land Registration, Documents, Activity, Audit Logs, Trash, Settings |
| T-03 | Language selector / bilingual interface | **FAIL (missing feature)** | High | No language control in header, Settings, or Account; `<html lang="en">`; all labels English. `settings-account-language-gap.png` |
| T-04 | Bengali input accepted and preserved in customer form | **PASS (client-side only)** | — | Typed `মিসেস ইসমত আরা হাসনাত`, `আবু হাসনাত শহীদ`, `ফিরিঙ্গী বাজার, চট্টগ্রাম`; values rendered correctly; form cancelled, not saved. `customer-form-bengali-filled.png` |
| T-05 | Bengali search input | **PASS (input only)** | — | Bengali query accepted in Customers search with no console error; no result because workspace has 0 customers. Data search **NOT TESTED**. `customers-search-bengali.png` |
| T-06 | BMR number is auto-generated; no manual field | **PASS (matches schema)** | — | `/bmrs/new` step 1 has no BMR-number field; `create_bmr` does not accept a caller number. `bmr-wizard-step1.png` |
| T-07 | BMR wizard guard when no customer selected | **PASS (guard) / minor UX gap** | Low | Continue is `disabled` until a customer is chosen (`components/bmr/create-wizard.tsx:369`); the button gives no inline explanation of why it is unavailable. `bmr-wizard-continue-empty.png` |
| T-08 | Western digits for operational values | **PASS** | — | Dashboard `0 customers`, `৳0`, dates `Oct 28, 2026`; date input `mm/dd/yyyy`; amounts use `en-IN` Latin digits (`utils/format.ts`). |
| T-09 | Customer model supports all source fields | **NEEDS MANUAL REVIEW** | Medium | Form has Full name, NID, Father's name, Mother's name, DOB, Profession, Email, Address, phones. It has no spouse name/relation field, although the PDF's label is স্বামী/পিতা. |
| T-10 | Built-in CSV/Excel/PDF import | **BLOCKED (feature absent)** | High for import | No import route, action, or UI; source search found no import feature. Import requires a new staging/import mechanism. |
| T-11 | Validation/system messages localized | **FAIL (missing feature)** | Medium | Required-field footer and action errors are hard-coded English; no error-code → message catalog. |
| T-12 | Language switch preserves names, IDs, amounts | **BLOCKED** | High | Cannot execute because no language selector exists and no records have been imported. |
| T-13 | Reload persistence and duplicate-prevention after switch/import | **NOT TESTED** | — | Depends on T-12 and approved import. |
| T-14 | Bengali name search over stored records | **NOT TESTED** | — | Workspace empty by design; no PDF records imported. |

## Reproducible observations

### O-01 — No language selector (T-03)
1. Sign in and open `/settings`.
2. Inspect Appearance and the account menu.
3. **Observed:** only Light/Dark/System; no English/Bangla selector; `<html lang="en">`.
4. **Root cause:** no i18n architecture; strings are hard-coded in JSX. See `bilingual-gap-report.md`.
5. **Impact:** the required bilingual workflow cannot be used or tested.

### O-02 — Bengali input works but is not persisted in this test (T-04)
1. Open `/customers/new`.
2. Type a Bengali name, father name, and address; type `01819626778` in PHONE 1.
3. **Observed:** all values display correctly; no encoding corruption.
4. Cancel the form; **no row is created**.
5. **Remaining risk:** database round-trip and search over stored Bengali text are untested until an approved test fixture or import exists.

### O-03 — BMR wizard has no manual BMR field (T-06)
1. Open `/bmrs/new`.
2. **Observed:** step 1 is customer search only; steps 2-3 are project, installment amount, review.
3. No BMR-number input exists. This confirms the legacy-number conflict described in `field-mapping.md`.

### O-04 — Continue guard is silent (T-07)
1. Open `/bmrs/new` with no customer selected.
2. Click Continue.
3. **Observed:** nothing happens; no error message.
4. **Root cause:** the button is disabled by `disabled={(step === 0 && !customer) ...}`. The guard is correct; the missing explanation is a low-severity UX issue, not a data-integrity bug.

## Console / errors
- No uncaught console errors were observed on `/customers`, `/customers/new`, `/bmrs/new`, `/settings`, or `/account`.
- `/bmr/new` returns a 404; the canonical route is `/bmrs/new`. This was a test-navigation mistake, not an application defect.

## What was deliberately not done
- No PDF records imported.
- No customer/BMR/project/property/payment saved.
- No language switch attempted (feature absent).
- No destructive or negative financial tests.
- No changes to existing accounts or data.
