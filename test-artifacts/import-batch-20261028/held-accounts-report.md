# Held accounts report — 315/1908, 155/1912, 1929

**Status: HELD — no active customer, BMR, property, booking, payment, or installment records have been or will be created for these accounts.**
**Source pages:** 13, 14, 15 of `CamScanner 10-27-2026 00.12.pdf`. Extraction refs: `PDF-P13-BMR315-TMR1908`, `PDF-P14-BMR155-TMR1912`, `PDF-P15-BMR1929`.

These three accounts are documented as **transferred or cancelled** in the PDF itself. They are preserved in the staging layer with full provenance, and they are **not** part of the 8-account import. This report separates what the PDF establishes from what remains uncertain.

## 1. Shared findings

- All three carry legacy BMR/TMR references (`315/1908`, `155/1912`, `1929`) that require the text BMR-number storage approved in `legacy-bmr-plan.md`.
- Their document titles differ from the first-package statements: `টোলফার কৃত প্লটের হিসাব দাখিলা` (13), `প্রথম প্যাকেজের হিসাব দাখিলা` with a `বাতিল` stamp (14), `ট্রান্সফারকৃত প্লটের হিসাব দাখিলা` (15).
- None states the **current owner** after transfer, the counterparty, or the transfer date.
- None provides a printed total except via the rows themselves.
- The same person name `আব্দুল মালেক` appears for BMR 127 (page 11) and BMR/TMR 315/1908 (page 13) with **different** father, address, phone, plot, and katha. They must remain two separate customers; merging them would corrupt two independent records.

## 2. BMR/TMR 315/1908 — transferred account (page 13)

### What the PDF establishes

| Field | Value (as printed) |
|---|---|
| BMR/TMR | `315/1908` |
| Customer | `আব্দুল মালেক` |
| Father (স্বামী/পিতা) | `মৃত আতার মিঞা` |
| Address | `ফটিকছড়ি` |
| Phone | `01819394708` |
| Plot | `৩৫৯,৩৬০/এ` (two plots) |
| Katha | `০৮ (আট)` = 8 |
| Booking date / amount | `28/08/05` → 2005-08-28; 80,000 BDT |

Payment-table rows (all 3 uncertain, all preserved in staging):

| Row | Range | Amount | Method | Reference | Bank | Date | IMR | Flags |
|---|---|---:|---|---|---|---|---|---|
| 1 | `01-04.5` | 25,200 | CHEQUE | `1561533` | `ইউ সি বি এল ব্যাংক লিমিটেড` | 18/08/06 | 695 | fractional, grouped |
| 2 | `05-06.5` | 33,400 | CASH | — | — | — | 2369 | fractional, grouped, missing date |
| 3 | `12-20` | 50,000 | CASH | — | — | — | 3952 | grouped, missing range 7–11, "400 short" note |

Sum of printed rows: **108,600 BDT** (terms, not receipts).

### What remains uncertain

- **Fractional ranges** (`01-04.5`, `05-06.5`) cannot be represented in the current 50-slot integer schedule and must not be split.
- **Gaps:** installments 7–11 are absent with no explanation; 8–20+ coverage is unclear.
- **The table's own note** says row `12-20` is 400 short; the exact obligation is not stated.
- **Ownership after transfer:** the title says the plot was transferred ("টোলফার কৃত"), but the transferee, transfer date, and whether 1908 is a TMR issued to a new owner are not stated.
- Row 2 has no date; whether cash was received cannot be established from the page.

### Recommendation

Keep entirely in staging. When reviewed: preserve `315/1908` exactly; decide the transfer/cancellation accounting model first (Option B/C in `legacy-schedule-plan.md` §5); never merge with BMR 127's customer.

## 3. BMR/TMR 155/1912 — cancelled account (page 14)

### What the PDF establishes

| Field | Value (as printed) |
|---|---|
| BMR/TMR | `155/1912` |
| Customer | `মোঃ আফজুর রহমান` |
| Father (স্বামী/পিতা) | `মৃত মতিউর রহমান` |
| Address | `রাঙ্গুনিয়া` |
| Phone | `01817-852869` |
| Plot | `২১৩/এ` with a `বাতিল` (cancelled) stamp |
| Katha | `8 (চার)` — same Western/Bengali conflict as BMR 101 |
| Booking date / amount | `10/08/05` → 2005-08-10; 20,000 BDT |

Rows:

| Row | Range | Amount | Method | Reference | Date | IMR | Flags |
|---|---|---:|---|---|---|---|---|
| 1 | `01` | 2,800 | CASH | — | 02/05/06 | 2321 | — |
| 2 | `02` | 2,800 | CASH | — | 07/06/06 | 2549 | — |
| 3 | FORFEITURE | 2,350 | ADJUSTMENT | — | `29/3/??` | — | not a receipt, handwritten, "20% forfeiture" |
| 4 | REFUND | 23,080 | REFUND | `7272608` | `29/3/??` | — | not a receipt, handwritten, voucher/cheque |

Printed sums: installments **5,600**; forfeiture **2,350**; refund **23,080**; all amount rows **31,030**.

### What remains uncertain

- **Cancellation date is incomplete** (`29/3/??`): the year is not printed.
- **The arithmetic does not reconcile.** Inflows = booking 20,000 + installments 5,600 = 25,600. A 20% forfeiture would be 5,120, not 2,350. The refund 23,080 does not match 25,600 − 2,350 (= 23,250) or any other single obvious base. One of the printed figures may be misread or reflect a different rule (e.g. forfeiture of a different base, or a deduction of expenses).
- **Whether the 5,600 was received** is printed as cash rows, but the stamp + refund sequence suggests the account was never completed; the refund voucher reference exists but its bank/status does not.

### Recommendation

Keep entirely in staging. This account needs the cancellation/refund accounting decision (forfeiture base, refund amount, dates) from the business before any active record, refund, or forfeiture entry is created. Do not import a refund or forfeiture into `payments`/`refunds` based on these figures.

## 4. BMR 1929 — transferred account (page 15)

### What the PDF establishes

| Field | Value (as printed) |
|---|---|
| BMR | `1929` (no TMR printed) |
| Customer | `মোহাম্মদ আবদুল করিম` |
| Father (স্বামী/পিতা) | `মোহাম্মদ জয়নাল আবেদীন` |
| Address | `আল আমিন বাড়ীয়া মাদ্রাসা, থানা-চাঁদগাঁও, চট্টগ্রাম` |
| Phone | none printed |
| Plot | `৮২/বি` |
| Katha | `০৪ কাঠা` = 4 |
| Booking date / amount | `25/07/2005` → 2005-07-25; 20,000 BDT |

Rows: 12 cheque rows of 3,200 each (`01`–`12`), dates 19/07/2005 → 28/06/2006, all `জনতা ব্যাংক`, references `8161036`, `0265451`, `0265458`, `0265459`, `9055312`, `9055315`, `9055319`, `2842322`, `2842326`, `2842330`, `8683343`, `8683346`; IMRs `495` → `2630`. Sum: **38,400 BDT**.

### What remains uncertain

- **No booking-money row and no total** are printed, so whether the 20,000 booking amount was received is not established.
- **Transfer details** (new owner, date, TMR if any) are absent; only the document title indicates transfer.
- Installments 13–50 are absent; whether the account ended at 12 (transfer) or rows are missing is not stated.

### Recommendation

Keep entirely in staging. The rows themselves are consistent and certain, but the account's ownership and completion state are not, so no active BMR/property record should be created.

## 5. What "held" means operationally

1. All rows remain in the staging layer with page/row provenance and flags; they are never lost.
2. No `bmr_accounts`, `properties`, `bmr_properties`, `payments`, `installments`, `refunds`, or ownership records are created for these three accounts.
3. When the legacy BMR-number migration is approved, these numbers can be entered manually later without any constraint from this batch.
4. The pending decisions that unblock them are: cancellation/refund/transfer accounting model, transfer ownership facts from the business, and (for 155/1912) the forfeiture/refund arithmetic.
5. Until then, they appear only in reports and the staged review surface (ADMIN), never in the operational BMR/customer lists.
