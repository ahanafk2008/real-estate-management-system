# Field-mapping report — PDF import batch 2026-10-28

Status: **DRAFT — no records written.** Source: `CamScanner 10-27-2026 00.12.pdf`, 15 scanned pages.
Destination inspected at migration `00081`, application route `/bmrs/new`, `/customers/new`, `/settings`.

## 1. Source → REMS mapping

| Source field (Bengali heading) | Extracted value / type | REMS destination | Exists? | Required? | Transformation | Constraint / risk | Manual confirmation? |
|---|---|---|---|---|---|---|---|
| প্রতিষ্ঠানের নাম (company) | `মিস ফালাহ প্রপার্টিজ (প্রা.) লি:` | `companies` / `organizations` metadata (not a customer field) | Yes (company tables exist) | Company name required if creating a company | Keep Bengali name exactly; optional English name | The current signed-in workspace already belongs to a company; do not create a second company without approval | Yes |
| ঠিকানা (company address) | `প্রধান কার্যালয় ... চট্টগ্রাম। ফোন:- ৬১৪০৬৩` | Company address (if editable) | Partially | No | Preserve as text | Not needed to import customer accounts | No |
| গ্রাহিতার নাম (customer name) | Bengali text, e.g. `মিসেস ইসমত আরা হাসনাত` | `customers.full_name` | Yes | Yes | None; store NFC-normalized Unicode exactly | Do not transliterate; preserve script | No |
| স্বামী/পিতার নাম (spouse/father) | Bengali text; label covers both relations | `customers.father_name` only | Field exists, relation type does not | No | Store the name; record relation label in notes | For married women the name may be the husband's, not the father's. REMS cannot distinguish. | Yes |
| ঠিকানা (customer address) | Bengali text | `customers.address` | Yes | No | None | Preserve commas and Bengali text | No |
| ফোন | Digits with leading zero and separators, e.g. `01819626778`, `01818-017603` | `customers.phone` / `customer_phone_numbers.phone_number` | Yes | No (phone nullable since 00038) | Store as text; keep leading zero; optionally normalize to `+880...` in a second field | Some source phones are only 6 digits (`638638`, `৬৬০৯৫২`) and may be incomplete | Yes for short phones |
| বিএমআর / BMR/TMR | `101`, `105`, ..., `315/1908`, `155/1912`, `1929` | `bmr_accounts.bmr_number` | Field exists | Yes | **Cannot** be written as supplied: `bmr_number` is an auto-generated integer from `bmr_number_seq` | Unique per owner; immutable; no manual-number input in UI/RPC. Replacing 315/1908 with the next sequence would destroy the printed identifier. | **Yes — policy decision required** |
| TMR | `1908`, `1912` in the combined BMR/TMR accounts | No field | **No** | No | Would need `legacy_tmr_number` or a combined legacy reference | Cannot be represented today | **Yes** |
| ব্রিকিং তারিখ (booking date) | `DD/MM/YY` e.g. `01/12/04` | `bmr_properties.booking_date` (`date`) | Yes | Yes | Interpret as `2004-12-01`; two-digit years are ambiguous at century boundaries | Some pages write `২০০৫ইং` explicitly; do not guess where the year is incomplete | Yes for `??` years |
| ব্রিকিং মানি (booking amount) | `20,000`, `15,000`, `30,000`, `80,000` | `bmr_properties.booking_money_amount` | Yes | Yes | Decimal BDT | Must be `> 0`; `booking_money_received <= amount` | No |
| নগদ/পে-অ/চেক (booking method) | `নগদ`, blank, `চেক ২৭৯১০৩৫` | No booking-method field on `bmr_properties` | **No** | No | Could create a `BOOKING` payment + allocation | Requires a received date, method, and `recorded_by`; source often omits the booking payment date | **Yes** |
| প্লট/ব্রক (plot/block) | `46/এ`, `এ/৪১২`, `এ/৪০২,৪০৩`, `৩৫৯,৩৬০/এ`, `৮২/বি` | `properties.plot_number` (+ `project_id`) | Plot number exists; **block does not** | Yes (project + plot) | Encode block into `plot_number`, e.g. `এ/৪১২`; create one property row per plot | `properties` unique on `(project_id, plot_number)`; a plot can be linked to only one ACTIVE BMR | **Yes — block convention** |
| কাঠা পরিমাণ (katha) | `৩ (তিন)`, `০৪ (চার)`, `০৬ (ছয়)`, `০৮ (আট)`, and two contradictory `8 (চার)` | `properties.size` + `size_unit` | Yes | No | Decimal size, unit `কাঠা` | `size` is numeric; `size_unit` free text. The two `8 (চার)` fields are internally contradictory (8 vs four) | **Yes — 2 pages** |
| কিস্তির নম্বর (installment number/range) | `01`, `26-29`, `17-50`, `1-4.5`, `12-20` | `installments.installment_no` | Yes | Yes | One row per integer 1-50; grouped rows must be expanded or one payment allocated across several installments | `installment_no` integer 1-50; unique `(bmr_id, installment_no)`. Fractional ranges cannot be represented. | **Yes — grouped/fractional** |
| কিস্তির পরিমাণ (installment amount) | Variable: `2,100`, `2,800`, `4,200`, `6,000`, `27,000`, `25,600`, `82,000` | `bmr_accounts.installment_amount` + `installments.amount` | Fields exist; **single fixed amount per BMR** | Yes | Cannot be represented as written when amounts vary within one account | `bmr_accounts.installment_amount` is one value; 50 installment rows are generated from it. The source has variable and grouped amounts. | **Yes — business rule** |
| চেক/পি-ও/নগদ (method) | `নগদ`, `চেক`, blank | `payments.method` (`CASH`, `CHEQUE`, `BANK`, `MOBILE_BANKING`) | Yes | Yes | Map `নগদ` → `CASH`, `চেক` → `CHEQUE` | `CHEQUE` requires `cheque_number` and `bank_name`; rows with missing cheque numbers will fail | Yes for blanks |
| চেক নম্বর / রেফারেন্স | Numeric strings, e.g. `2080773`, `02828482` | `payments.cheque_number` / `transaction_reference` / `receipt_number` | Yes | Conditional | Keep as text, preserve leading zeros | No unique constraint on receipt/cheque, so duplicate references are allowed but must be investigated | No |
| ব্যাংকের নাম ও শাখা | `অগ্রণী ব্যাংক নিউ মার্কেট`, `ইসলামী ব্যাংক সি.এড`, `ইউ সি বি এল`, `জনতা ব্যাংক` | `payments.bank_name` | Yes | Conditional for CHEQUE | Preserve Bengali bank name | Free text; no branch field | No |
| তারিখ (payment date) | `DD/MM/YY` or `DD.MM.YY` | `payments.payment_date` (`date`) | Yes | Yes | Normalize unambiguous dates; leave `??` dates null and flag | Cannot write a null `payment_date`; uncertain dates must not be invented | **Yes — many handwritten rows** |
| আই এম আর (IMR) | Integers, sometimes duplicated | No dedicated field; candidate `payments.receipt_number` or `notes` | Field exists but semantics differ | No | Store in `receipt_number` with an import note, or add `legacy_imr` | IMR is not unique in the source (BMR 115 duplicates 43 and 1481; BMR 147 duplicates 982); do not enforce uniqueness | **Yes** |
| মোট / handwritten total | Only BMR 101: `২৮০,৮০০` | No source-total field | **No** | No | Keep in import manifest; do not post as a payment | Total does not equal extracted installments; do not use it as paid amount | **Yes** |
| বাতিল stamp / cancelled account | BMR/TMR 155/1912 stamped `বাতিল` | `bmr_accounts.status = CANCELLED` + `cancelled_at`/`cancelled_by` | Yes | No | Requires an authorized cancellation flow, not a direct insert | Cancellation has financial guards; refund 23,080 and forfeiture 2,350 do not reconcile | **Yes** |
| transferred account | BMR/TMR 315/1908, 1929 | `bmr_accounts.status` / ownership history | Partial | No | Ownership transfer must use the app's transfer workflow | Do not create an orphaned or duplicate active BMR; current owner not stated on page | **Yes** |

## 2. Schema facts that constrain the import

- `bmr_accounts.bmr_number` is `integer not null default nextval('public.bmr_number_seq')`, unique per owner, with no caller-supplied number in `create_bmr`.
- `bmr_accounts.installment_count` is 1-50 (default 50) and `installment_amount` is one positive numeric value. `create_bmr` generates the schedule from that single amount.
- `installments` has `unique (bmr_id, installment_no)` and `installment_no between 1 and 50`. Since `00077`, partial payments are supported, but the scheduled amount is still per installment.
- `bmr_properties` has `booking_date`, `booking_money_amount`, `booking_money_received`, no payment method / cheque / bank.
- `properties` has `project_id`, `plot_number`, `size`, `size_unit`, `price`, no block column; unique `(project_id, plot_number)`.
- `payments` requires `payment_date` and `method`; `CHEQUE` requires cheque number + bank. There is no `imr` column and no uniqueness on receipt/cheque.
- `payment_allocations` supports `BOOKING`, `INSTALLMENT`, `DEV_CHARGE`, etc.; an active allocation is unique per installment.
- No table has `source_page`, `import_batch_id`, or `legacy_reference` columns.

## 3. Smallest safe implementation proposal (not applied)

1. **Legacy identifier**: add nullable `legacy_bmr_number text`, `legacy_tmr_number text`, `import_batch_id text`, `source_pages int[]` to `bmr_accounts` (or a separate `import_references` table keyed by entity + UUID). Keep the generated `bmr_number` as the operational key; display the legacy number prominently and searchably. Do **not** change `bmr_number_seq` or overwrite `bmr_number`.
2. **Provenance**: add an `import_batch_id` / `source_ref` convention to customers, properties, bmr_accounts, bmr_properties, payments. Prefer a generic `import_records` staging table so business tables stay clean.
3. **Variable installments**: either (a) import only account headers/bookings/properties and leave historical payments out until a "legacy schedule" model exists, or (b) add a nullable `legacy_amount`/`source_amount` to `installments` and create the 50 rows from the source amounts, bypassing the single `installment_amount` default only through a reviewed service. Option (b) changes financial logic and needs approval.
4. **Grouped rows**: expand each source row into one payment + several allocations, with the exact source row reference. Do not create one payment per installment if the source shows one cheque for a range.
5. **IMR**: store in `payments.receipt_number` (or a new `legacy_imr`) and do not add a unique constraint; duplicate IMRs are a source fact.
6. **Cancelled/transferred accounts**: import only after the cancellation/transfer workflow and accounting treatment are agreed. BMR 155/1912’s refund/forfeiture arithmetic is not reliable enough to post.
7. **Project**: create one project (name to be approved) and one property per plot; encode block in `plot_number` with a documented separator.

## 4. What cannot be imported as-is

- Exact printed BMR/TMR numbers (315/1908, 155/1912, 1929) without a legacy-reference field.
- Variable/grouped/fractional installment schedules.
- Booking method/bank/cheque details.
- IMR as a first-class unique reference.
- Cancelled/transferred status history and refund/forfeiture accounting.
- Source page/row provenance.

These are **feature gaps**, not reasons to alter the source data.

---

## 5. Revision-2 addendum (2026-10-28) — supersedes parts of §1/§3

Per the corrected requirements ("REMS is a bilingual business application; the PDF supplies business data, not UI conventions"):

### 5.1 What this addendum supersedes

| Topic | §1/§3 draft position | Revision-2 position |
|---|---|---|
| Interface language | Bilingual readiness assessed only | English + বাংলা via a proper selector is a requirement; the PDF does not dictate UI language (`bilingual-plan.md`) |
| Plot/block | Encode block in `plot_number` "e.g. `এ/৪১২`" (Bengali digits displayed) | Block still in `plot_number`, but **Western digits** for the numeric part: `এ/412`, `329/এ`, `82/বি`; block letter preserved exactly as printed; raw string `এ/৪১২` kept in staging |
| Legacy BMR numbers | Nullable `legacy_bmr_number`/`legacy_tmr_number` side fields, keep generated integer | **Single text `bmr_number`** migration recommended (`legacy-bmr-plan.md` §2): printed values (`105`, `315/1908`) are the operational identifier; sequence becomes the default only when no number is supplied. The side-field option remains documented as the alternative. |
| Operational numbers | Not stated | Western digits (0–9) for BMR numbers, customer IDs, plot numbers, installment numbers, amounts, dates, references, totals in **both** languages: `Installment 1` / `কিস্তি 1`. Identifiers never renumbered or translated on language switch. |
| Stored business data | "Store NFC-normalized exactly" | Unchanged and reaffirmed: names, relation names, addresses, remarks stored and displayed verbatim in both interface languages; never transliterated/translated. English source values would be preserved as English. |
| Import mechanism | §3.2 sketch | Full staging design (`staging-import-plan.md`): `import_batches`/`import_records`/`import_runs`, state machine, idempotent apply, dry-run rules, final-preview approval gate with hash. |
| Historical installments | §3.3 options | `LEGACY_PENDING` header mode recommended (`legacy-schedule-plan.md`): nullable terms, no installment rows, schedule staged for review; staged rows are never applied to `installments`/`payments`. |

### 5.2 Revised plot-number mapping

| Source (`plot_raw`) | `properties.plot_number` | Staging raw |
|---|---|---|
| `এ/৪১২` | `এ/412` | `এ/৪১২` |
| `৩২৯/এ` | `329/এ` | `৩২৯/এ` |
| `এ/৪০২,৪০৩` | `এ/402`, `এ/403` (two rows) | `এ/৪০২,৪০৩` |
| `৩৫৯,৩৬০/এ` | `359/এ`, `360/এ` (two rows) | `৩৫৯,৩৬০/এ` |
| `৪৬/এ` | `46/এ` | `৪৬/এ` |
| `৮২/বি` | `82/বি` | `৮২/বি` |

A Latin block mapping (`এ→A`) would be a documented convention requiring separate approval; it would never replace the stored raw value.

### 5.3 Customer summary rules (new requirement, applies post-import)

- Booking amounts and installment-table rows are **terms**; nothing is presented as money received.
- Outstanding balance is shown **only** when the official schedule exists in `installments` and received amounts come from `payments`/`payment_allocations`. For a `LEGACY_PENDING` account no balance is displayed — the schedule is incomplete.
- Scheduled and received are always separate figures; staged/uncertain rows never feed a displayed total.

### 5.4 Status

This report is a mapping analysis only. The authoritative extraction record is `extraction-manifest.json`; the authoritative import design is `staging-import-plan.md`. Nothing has been written.
