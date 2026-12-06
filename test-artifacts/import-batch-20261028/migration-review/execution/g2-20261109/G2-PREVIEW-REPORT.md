# G2 import preview — complete dry-run report

**Status: STAGED AND DRY-RUN ONLY. NOT APPROVED. NOT APPLIED. No business record has been created or modified.**

- Batch: `import-batch-20261028`
- Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages)
- Source SHA-256: `e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2`
- Target: Ahanaf Kabir `9bcc66d6-997a-4672-8f7a-0d0f55630472` (ADMIN), company `bbb0618c-60f7-4f16-8d1d-66c7b1e0008c` (Shaheda Begum's Workspace)

## 1. Exact deterministic hash

```text
Batch ID:                          import-batch-20261028
Authoritative SHA-256:             02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa
Independent Python recomputation:  02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa
Corrected offline candidate:       02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa
Canonical payload bytes (UTF-8):   369534
Hash contract:                     IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text
```

The authoritative value is returned by `import_batch_payload_hash`. The independent value is SHA-256 over the exact canonical text exported from `import_records`. The corrected offline candidate is SHA-256 over the byte-identical preview text. All three match.

The first staging run produced this same authoritative hash, but the initial offline candidate was `1c9f1a52adc5b2cf2a06ef2e59549ec9dcedef95629b3c1c640947b25e705f20` because it ordered the canonical `flags` array by Python codepoint while PostgreSQL uses the `en_US.UTF-8` database collation. The offline canonicalizer was corrected to the database's exact 76-flag order and rebuilt; the corrected canonical text is byte-identical to the DB export. The initial 24/26 checks are preserved in `db-checks-initial-offline-order.json`. No staged or business data was changed by this correction.

## 2. Record counts and eligibility

| Entity | Records | Eligible | Staged-only | Held | Blocked |
|---|---:|---:|---:|---:|---:|
| PROJECT | 1 | 0 | 0 | 0 | 1 |
| CUSTOMER | 13 | 8 | 0 | 5 | 0 |
| PROPERTY | 17 | 9 | 0 | 8 | 0 |
| BMR_HEADER | 13 | 8 | 0 | 5 | 0 |
| BOOKING | 13 | 8 | 0 | 5 | 0 |
| SCHEDULE_ROW | 243 | 0 | 171 | 72 | 0 |
| **Total** | **300** | **33** | **171** | **95** | **1** |

**33 eligible business records** = 8 customers + 9 properties + 8 BMR headers + 8 bookings. **23 held business records** + **72 held schedule rows** = **95 held records**. **171 schedule rows** are staged for review only. The single synthetic project is blocked. **0 source records were excluded or dropped.**

The 8 eligible accounts are BMR 105, 107, 113, 114, 115, 126, 127, and 147. The 5 held accounts are BMR 101, BMR 111, BMR/TMR 315/1908, BMR/TMR 155/1912, and BMR 1929.

## 3. Account-level preview

| Account | Customer | BMR | Plots | Disposition | Booking term (BDT) | Schedule rows | Row amount (BDT) | Hold / reason |
|---|---|---|---|---|---:|---:|---:|---|
| `PDF-P01-BMR101` | মিসেস ইসমত আরা হাসনাত | `101` | `46/এ` | HELD | 20000 | 42 | 136000 | Katha `8 (চার)` conflicts (8 vs 4); boxed `638638` and handwritten `০১৮১৯৭৩২৭৪১৭` remain unassigned. |
| `PDF-P03-BMR105` | মো: রমজান আলী | `105` | `329/এ` | ELIGIBLE | 15000 | 48 | 92455 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P05-BMR107` | মো: মহসীন | `107` | `388/এ` | ELIGIBLE | 15000 | 4 | 55000 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P06-BMR111` | আবুল হাশেম আজিজ | `111` | `এ/398`, `এ/399`, `এ/398/399/এ` | HELD | 30000 | 11 | 121800 | Plot `এ/৩৯৮/৩৯৯/এ` is ambiguous: two clear plots plus an unresolved trailing `এ`. |
| `PDF-P07-BMR113` | মো: আনোয়ারুল আলম চৌধুরী | `113` | `এ/412` | ELIGIBLE | 15000 | 26 | 140300 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P08-BMR114` | মিসেস ছেনোয়ারা বেগম | `114` | `এ/411` | ELIGIBLE | 15000 | 24 | 105400 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P09-BMR115` | মো: খোরশেদ আলম | `115` | `এ/402`, `এ/403` | ELIGIBLE | 30000 | 14 | 166000 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P10-BMR126` | আলহাজ্ব নুরুল হুদা | `126` | `এ/85` | ELIGIBLE | 20000 | 24 | 182800 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P11-BMR127` | আব্দুল মালেক | `127` | `এ/384` | ELIGIBLE | 15000 | 13 | 52500 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P12-BMR147` | কুলসুমা বেগম | `147` | `এ/178` | ELIGIBLE | 20000 | 18 | 66500 | Eligible under the approved mapping; project name remains blocked (decision a). |
| `PDF-P13-BMR315-TMR1908` | আব্দুল মালেক | `315/1908` | `359/এ`, `360/এ` | HELD | 80000 | 3 | 108600 | Transferred account with legacy `315/1908`; current owner, counterparty, and transfer date are not printed. |
| `PDF-P14-BMR155-TMR1912` | মোঃ আফজুর রহমান | `155/1912` | `213/এ` | HELD | 20000 | 4 | 31030 | Cancelled/transferred account with a `বাতিল` stamp; katha `8 (চার)` and forfeiture/refund arithmetic remain unresolved. |
| `PDF-P15-BMR1929` | মোহাম্মদ আবদুল করিম | `1929` | `82/বি` | HELD | 20000 | 12 | 38400 | Transferred account; current owner, counterparty, and transfer date are not printed. |

## 4. What is eligible, held, or blocked

### Eligible subset (33 business records)

These records validate structurally under the approved mapping. They are **not applyable yet** because every one of them depends on the blocked project. No property or BMR header is created while the project name is unresolved.

| Account | Customer | Plots | Booking date | Booking term (BDT) | Staged schedule rows |
|---|---|---|---|---:|---:|
| `PDF-P03-BMR105` | মো: রমজান আলী | `329/এ` | 2004-12-10 | 15000 | 48 |
| `PDF-P05-BMR107` | মো: মহসীন | `388/এ` | 2004-12-11 | 15000 | 4 |
| `PDF-P07-BMR113` | মো: আনোয়ারুল আলম চৌধুরী | `এ/412` | 2004-12-14 | 15000 | 26 |
| `PDF-P08-BMR114` | মিসেস ছেনোয়ারা বেগম | `এ/411` | 2004-12-14 | 15000 | 24 |
| `PDF-P09-BMR115` | মো: খোরশেদ আলম | `এ/402`, `এ/403` | 2004-12-14 | 30000 | 14 |
| `PDF-P10-BMR126` | আলহাজ্ব নুরুল হুদা | `এ/85` | 2004-12-25 | 20000 | 24 |
| `PDF-P11-BMR127` | আব্দুল মালেক | `এ/384` | 2004-12-29 | 15000 | 13 |
| `PDF-P12-BMR147` | কুলসুমা বেগম | `এ/178` | 2005-01-06 | 20000 | 18 |

### Held subset (23 business records + 72 schedule rows)

All held records are preserved in staging with full provenance and `HELD_*` flags. The dry run reports them as blocking, as intended. No held customer, property, header, booking, payment, or installment is created.

| Account | BMR | Held business records | Held schedule rows | Reason |
|---|---|---:|---:|---|
| `PDF-P01-BMR101` | `101` | 4 | 42 | Katha `8 (চার)` conflicts (8 vs 4); boxed `638638` and handwritten `০১৮১৯৭৩২৭৪১৭` remain unassigned. |
| `PDF-P06-BMR111` | `111` | 6 | 11 | Plot `এ/৩৯৮/৩৯৯/এ` is ambiguous: two clear plots plus an unresolved trailing `এ`. |
| `PDF-P13-BMR315-TMR1908` | `315/1908` | 5 | 3 | Transferred account with legacy `315/1908`; current owner, counterparty, and transfer date are not printed. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | 4 | 4 | Cancelled/transferred account with a `বাতিল` stamp; katha `8 (চার)` and forfeiture/refund arithmetic remain unresolved. |
| `PDF-P15-BMR1929` | `1929` | 4 | 12 | Transferred account; current owner, counterparty, and transfer date are not printed. |

### Specific review notes

- BMR 147's phone `011212167` is a 9-digit warning. It is non-blocking; the account remains eligible under the approved manifest.
- BMR 127 and BMR/TMR 315/1908 both print the customer name `আব্দুল মালেক`, but their father, address, phone, and plot differ. They remain two separate customers; the identifier-conflict check passed.
- BMR 111, 115, and 315 are multi-plot accounts. Each keeps one account-level BOOKING whose `property_refs` lists every plot and whose `property_ref` points to the primary plot. The current apply RPC links one property per booking, so the extra-plot relationship is flagged `MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY` and remains an apply-path gap; it is not silently split.
- BMR 101 preserves both phone readings (`638638`, `০১৮১৯৭৩২৭৪১৭`) and both katha readings (`8`, `4`) with phone and size null. BMR 155 preserves the same katha conflict. Both accounts remain held.
- All 243 schedule rows are written terms, not official payments, installments, allocations, or receipts. `booking_money_received` is 0 on every booking.

### Blocked project (1 record)

The synthetic project `IMPORT-PROJECT-01` has `name: null`. The dry run's specific error is **`project name is missing (decision a)`**. The project record deliberately carries no `HELD`/`BLOCKED` flag so the error identifies the exact unresolved decision rather than a generic hold.

## 5. Financial reconciliation

| Item | All 13 accounts | Eligible 8 accounts | Held 5 accounts |
|---|---:|---:|---:|
| Booking terms (BDT) | 315000 | 145000 | 170000 |
| Booking money received (BDT) | 0 | 0 | 0 |
| Schedule rows | 243 | 171 | 72 |
| Schedule row amounts (BDT) | 1296785 | 860955 | 435830 |
| — written installment terms (BDT) | 1177355 | 766955 | 410400 |
| — outside-table cheque notes (BDT) | 94000 | 94000 | 0 |
| — forfeiture adjustment (BDT) | 2350 | 0 | 2350 |
| — refund (BDT) | 23080 | 0 | 23080 |

**Every schedule row is a written term, not a receipt.** No official payment, installment, allocation, refund, or receipt is created. `booking_money_received` is 0 on every booking. The 94,000 BDT of outside-table cheque notes are preserved as staged notes only. The 2,350 BDT forfeiture and 23,080 BDT refund are held inside the cancelled 155/1912 account and are not reconciled or posted.

## 6. Checks and dry-run result

- Offline checks: **48/48 passed**, 0 failed.
- Reconciliation checks: **5/5 passed**, 0 failed.
- Database checks: **33/33 passed**, 0 failed.
- Dry run: **300 records**, **204 VALIDATED**, **96 ERROR**; batch status **DRAFT**.
- Blocking errors: **1** specific project-name error and **95** held-record errors. The complete ref/error map is in `db-preview.json` and `db-checks.json`.

### Per-entity status split

| Entity | VALIDATED | ERROR |
|---|---:|---:|
| PROJECT | 0 | 1 |
| CUSTOMER | 8 | 5 |
| PROPERTY | 9 | 8 |
| BMR_HEADER | 8 | 5 |
| BOOKING | 8 | 5 |
| SCHEDULE_ROW | 171 | 72 |

### Duplicate-reference groups (kept as separate rows)

| Account | Type | Value | Rows | Kept separate |
|---|---|---|---|---|
| `PDF-P09-BMR115` | IMR | `43` | 02, 03 | YES |
| `PDF-P09-BMR115` | IMR | `1481` | 08, 09 | YES |
| `PDF-P10-BMR126` | IMR | `906` | 45-50, CHEQUE-NOTE-1 | YES |
| `PDF-P12-BMR147` | IMR | `982` | 29-30, CHEQUE-NOTE | YES |

### Shared IMR values (kept account-scoped)

| IMR | Accounts | Staged rows per account | Kept separate |
|---|---|---|---|
| `1129` | PDF-P03-BMR105, PDF-P08-BMR114 | PDF-P03-BMR105=1, PDF-P08-BMR114=1 | YES |
| `1481` | PDF-P03-BMR105, PDF-P09-BMR115 | PDF-P03-BMR105=1, PDF-P09-BMR115=2 | YES |
| `2273` | PDF-P07-BMR113, PDF-P08-BMR114 | PDF-P07-BMR113=1, PDF-P08-BMR114=1 | YES |
| `2589` | PDF-P07-BMR113, PDF-P08-BMR114 | PDF-P07-BMR113=1, PDF-P08-BMR114=1 | YES |

## 7. Business-integrity proof

The whole-database business baseline covers 22 tables: customers, phone numbers, projects, properties, BMR accounts/links/documents, payments, installments, allocations, refunds, adjustments, charges, ownership history, nominees, land registrations/plots, deleted records, and the cancellation marker.

- Whole-DB business baseline before vs after: **unchanged** (counts and row MD5s identical).
- Target tenant business counts: **all zero before and after**.
- `created_entity_id` non-null on staged records: **0**.
- Batch approval fields: **all null**; status **DRAFT**.
- Only `import_batches`, `import_records`, `import_runs`, and `audit_logs` changed. Audit delta: 1 batch-create + 300 stage + 1 dry-run = **302 rows**.

## 8. What was not done

- `approve_import_batch` was **not** called.
- `apply_import_batch` was **not** called.
- No customer, project, property, BMR header, booking, payment, installment, or allocation was created or modified.
- No project name was invented; the project remains `name: null` under decision (a).
- No held account or held schedule row was promoted into the eligible subset.
- No localization change was mixed into the import payload. The Bengali `Schedule pending` label and property-detail localization remain separate Phase 1 gaps.

## 9. Review and approval gate

The complete record-level preview is in:

- `g2-preview.json` — full preview object with all 300 records and canonical staging records.
- `g2-records.csv` — one row per record with source, normalized, financial, relationship, payload, and raw payload values.
- `G2-RECORD-PREVIEW.md` — human-readable record-level register.
- `db-preview.json` — the authoritative dry-run result and blocking-error map.
- `db-staged-records.json` — the exact staged rows exported from the database.
- `g2-checks.json`, `db-checks.json`, `g2-reconciliation.json` — machine-readable checks and reconciliation.
- `db-baseline-before.txt`, `db-baseline-after.txt` — integrity proof.

**Actual import requires separate explicit approval of this complete payload and the matching SHA-256 `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`.** Until that approval is given, the batch stays in DRAFT and nothing is applied.
