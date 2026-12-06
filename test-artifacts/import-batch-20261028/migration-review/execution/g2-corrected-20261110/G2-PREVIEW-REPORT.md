# G2 corrected import preview - complete dry-run report

**Status: RE-STAGED AND DRY-RUN ONLY. NOT APPROVED. NOT APPLIED. No business record has been created or modified.**

- Batch: `import-batch-20261028`
- Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages)
- Source SHA-256: `e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2`
- Target: Ahanaf Kabir `9bcc66d6-997a-4672-8f7a-0d0f55630472` (ADMIN), company `bbb0618c-60f7-4f16-8d1d-66c7b1e0008c` (Shaheda Begum's Workspace)

## 1. Exact deterministic hash

```text
Batch ID:                         import-batch-20261028
Old staged SHA-256:               02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa
Corrected authoritative SHA-256:  fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a
Independent Python recomputation: fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a
Corrected offline candidate:      fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a
Canonical payload bytes (UTF-8):  369534
Old canonical file SHA-256:       e2cf804b350347a10807e439821d309f6e02f5bd5f01a92c285c76ade7e646a6
Corrected canonical file SHA-256: 4bbc2fb395a41d76f7f1724d2046255bd508437fafd2b7ab551ac84dd53d7f63
Hash contract:                    IMPORT-BATCH-V1|batch_id|jsonb_agg(records)::text
```

The authoritative value is returned by `import_batch_payload_hash`. The independent value is SHA-256 over the exact canonical text exported from `import_records`; the corrected offline candidate is SHA-256 over the byte-identical preview text. All three corrected values match.

The old staged payload hashed to `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`. Re-staging the corrected payload replaced only the five values described in section 7.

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
| `PDF-P01-BMR101` | মিসেস ইসমত আরা হাসনাত | `101` | `46/এ` | HELD | 20000 | 42 | 136000 | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. |
| `PDF-P03-BMR105` | মো: রমজান আলী | `105` | `329/এ` | ELIGIBLE | 15000 | 48 | 92400 | Eligible; project name still blocked |
| `PDF-P05-BMR107` | মো: মহসীন | `107` | `388/এ` | ELIGIBLE | 15000 | 4 | 55000 | Eligible; project name still blocked |
| `PDF-P06-BMR111` | আবুল হাশেম আজিজ | `111` | `এ/398`, `এ/399`, `এ/398/399/এ` | HELD | 30000 | 11 | 121800 | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. |
| `PDF-P07-BMR113` | মো: আনোয়ারুল আলম চৌধুরী | `113` | `এ/412` | ELIGIBLE | 15000 | 26 | 140300 | Eligible; project name still blocked |
| `PDF-P08-BMR114` | মিসেস ছেনোয়ারা বেগম | `114` | `এ/411` | ELIGIBLE | 15000 | 24 | 105400 | Eligible; project name still blocked |
| `PDF-P09-BMR115` | মো: খোরশেদ আলম | `115` | `এ/402`, `এ/403` | ELIGIBLE | 30000 | 14 | 166000 | Eligible; project name still blocked |
| `PDF-P10-BMR126` | আলহাজ্ব নুরুল হুদা | `126` | `এ/85` | ELIGIBLE | 20000 | 24 | 182800 | Eligible; project name still blocked |
| `PDF-P11-BMR127` | আব্দুল মালেক | `127` | `এ/384` | ELIGIBLE | 15000 | 13 | 52500 | Eligible; project name still blocked |
| `PDF-P12-BMR147` | কুলসুমা বেগম | `147` | `এ/178` | ELIGIBLE | 20000 | 18 | 66500 | Eligible; project name still blocked |
| `PDF-P13-BMR315-TMR1908` | আব্দুল মালেক | `315/1908` | `359/এ`, `360/এ` | HELD | 80000 | 3 | 108600 | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. |
| `PDF-P14-BMR155-TMR1912` | মোঃ আফজুর রহমান | `155/1912` | `213/এ` | HELD | 20000 | 4 | 31030 | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. |
| `PDF-P15-BMR1929` | মোহাম্মদ আবদুল করিম | `1929` | `82/বি` | HELD | 20000 | 12 | 38400 | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |

## 4. What is eligible, held, or blocked

### Eligible subset (33 business records)

These records are structurally valid under the approved mapping. They are **not applyable yet** because every one of them depends on the blocked project. No property or BMR header is created while the project name is unresolved.

| Account | Customer | Plots | Booking date | Booking term | Schedule rows (eligible) |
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
| `PDF-P01-BMR101` | `101` | 4 | 42 | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. |
| `PDF-P06-BMR111` | `111` | 6 | 11 | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. |
| `PDF-P13-BMR315-TMR1908` | `315/1908` | 5 | 3 | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | 4 | 4 | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. |
| `PDF-P15-BMR1929` | `1929` | 4 | 12 | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |

### Blocked project (1 record)

The synthetic project `IMPORT-PROJECT-01` has `name: null`. The dry run's specific error is **`project name is missing (decision a)`**.

## 5. Financial reconciliation

| Item | All 13 accounts | Eligible 8 accounts | Held 5 accounts |
|---|---:|---:|---:|
| Booking terms (BDT) | 315000 | 145000 | 170000 |
| Schedule rows | 243 | 171 | 72 |
| Schedule row amounts (BDT) | 1296730 | 860900 | 435830 |
| - written installment terms (BDT) | 1177300 | 766900 | 410400 |
| - outside-table cheque notes (BDT) | 94000 | 94000 | 0 |
| - forfeiture adjustment (BDT) | 2350 | 0 | 2350 |
| - refund (BDT) | 23080 | 0 | 23080 |

**Every schedule row is a written term, not a receipt.** No official payment, installment, allocation, refund, or receipt is created. `booking_money_received` is 0 on every booking. The 94,000 BDT of outside-table cheque notes are preserved as staged notes only. The 2,350 BDT forfeiture and 23,080 BDT refund are held inside the cancelled 155/1912 account and are not reconciled or posted. The five `11` readings are illegible amounts, not eleven-taka installments, so their staged `payload.amount` is null while `raw_payload.amount_raw_bdt` remains `11`.

## 6. Checks and dry-run result

- Offline checks: **48/48 passed**, 0 failed.
- Database checks: **41/41 passed**, 0 failed.
- Dry run: **300 records**, **204 VALIDATED**, **96 ERROR**; batch status **DRAFT**.
- Blocking errors: **1** specific project-name error and **95** held-record errors. The complete ref/error map is in `db-preview.json` and `db-checks.json`.

## 7. Corrected payload delta versus the old staged payload

The corrected canonical payload has **5 changed records** out of **300**. Every other record is identical.

| Import ref | Entity | Changed path | Old payload amount | Corrected payload amount | Raw reading |
|---|---|---|---|---|---|
| `PDF-P04-R23` | SCHEDULE_ROW | payload.amount | '11' | None | `11` |
| `PDF-P04-R24` | SCHEDULE_ROW | payload.amount | '11' | None | `11` |
| `PDF-P04-R25` | SCHEDULE_ROW | payload.amount | '11' | None | `11` |
| `PDF-P04-R26` | SCHEDULE_ROW | payload.amount | '11' | None | `11` |
| `PDF-P04-R27` | SCHEDULE_ROW | payload.amount | '11' | None | `11` |

The five source readings are `amount=11` on handwritten rows whose amount and date are illegible. The old payload treated the reading as a real amount; the corrected payload leaves `payload.amount` null and preserves the literal reading in `raw_payload.amount_raw_bdt`.

## 8. Business-integrity proof

The whole-database business baseline covers 22 tables: customers, phone numbers, projects, properties, BMR accounts/links/documents, payments, installments, allocations, refunds, adjustments, charges, ownership history, nominees, land registrations/plots, deleted records, and the cancellation marker.

- Whole-DB business baseline before vs after: **unchanged** (counts and row MD5s identical).
- Target tenant business counts: **all zero before and after**.
- `created_entity_id` non-null on staged records: **0**.
- Batch approval fields: **all null**; status **DRAFT**.
- Audit delta: **+300 stage rows** and **+1 dry run**; no approve, apply, or rollback action.

## 9. Identity-safe apply behavior and migration 00087

Migration `00087_import_identity_and_booking_safety.sql` is a new forward migration; `00086` was not edited. It adds identity normalization, `classify_import_customer` (`CREATE` / `REUSE` / `HOLD`), `entity_origin`, the `APPLY_CUSTOMERS_ONLY` run mode, and repairs multi-plot booking amount distribution and rollback.

The separate disposable-database test suite proves the apply behavior for reuse, conflicting identity, same-name/different-identity, missing phone, multiple candidates, and BMR 115. See `apply-tests/G2-APPLY-TESTS.md` and `apply-tests/g2-apply-tests-output.json`.

## 10. What was not done

- `approve_import_batch` was **not** called on `import-batch-20261028`.
- `apply_import_batch` was **not** called on `import-batch-20261028`.
- `apply_import_batch_customers_only` was **not** called on `import-batch-20261028`.
- No customer, project, property, BMR header, booking, payment, installment, or allocation was created or modified on the main database.
- No project name was invented; the project remains `name: null` under decision (a).
- No held account or held schedule row was promoted into the eligible subset.

## 11. Review and approval gate

The complete record-level preview is in:

- `g2-preview.json` - full preview object with all 300 records and canonical staging records.
- `g2-records.csv` - one row per record with source, normalized, financial, relationship, payload, and raw payload values.
- `G2-RECORD-PREVIEW.md` - human-readable record-level register.
- `db-preview.json` - the authoritative dry-run result and blocking-error map.
- `db-staged-records.json` - the exact staged rows exported from the database.
- `g2-checks.json`, `db-checks.json`, `g2-reconciliation.json` - machine-readable checks and reconciliation.
- `db-canonical-payload-before.json`, `db-canonical-payload.json`, `g2-canonical-diff.json` - exact before/after canonical payloads and the five-record delta.
- `db-baseline-before.txt`, `db-baseline-after.txt` - integrity proof.

**Actual import requires separate explicit approval of this complete payload and the matching SHA-256 `fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a`.** Until that approval is given, the batch stays in DRAFT and nothing is applied.
