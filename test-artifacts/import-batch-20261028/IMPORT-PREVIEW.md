# Import preview — approval gate

**Status: DRAFT / NOT APPROVED. Business records written so far: 0.**

Batch: `import-batch-20261028`  
Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages, scanned, SHA-256 `e39e6b159cb09712…`)  
Manifest: `extraction-manifest.json`; rows: `payment-rows.csv`; reconciliation: `reconciliation-report.md`

Artifact consistency: **28/28 checks passed** (`verify_artifacts.py`).

## Counts (from the actual extraction)

- **pages processed:** 15
- **distinct customers:** 13
- **distinct bmr accounts:** 13
- **standard first package accounts:** 10
- **transferred or cancelled accounts:** 3
- **property references:** 17
- **unambiguous plots:** 16
- **ambiguous plot references:** 1
- **bookings:** 13
- **payment table rows:** 243
- **installment rows excluding adjustments:** 236
- **uncertainty flags:** 226
- **uncertain rows:** 120
- **potential duplicate references:** 4

## Financial preview (BDT, sums of written amounts — not confirmed cash received)

- Booking amounts: **315000**
- Installment-table rows: **1177355**
- Cheque notes outside tables: **94000**
- Forfeiture entry (not a receipt): **2350**
- Refund entry (money out): **23080**
- All written amount rows combined: **1296785**

Only BMR 101 has a printed total (280,800), and it does not equal its 136,000 installment sum. No paid/outstanding balance can be proven for any account.

## Accounts in the preview

| Import ref | Pages | Customer (Bengali) | BMR/TMR | Booking | Plot(s) | Katha (raw) | Rows | Extracted BDT | Flags |
|---|---|---|---|---:|---|---|---:|---:|---:|
| PDF-P01-BMR101 | 1, 2 | মিসেস ইসমত আরা হাসনাত | 101 | 20000 | ৪৬/এ | 8 (চার) | 42 | 136000 | 17 |
| PDF-P03-BMR105 | 3, 4 | মো: রমজান আলী | 105 | 15000 | ৩২৯/এ | ৩ (তিন) | 48 | 92455 | 14 |
| PDF-P05-BMR107 | 5 | মো: মহসীন | 107 | 15000 | ৩৮৮/এ | ৩ (তিন) | 4 | 55000 | 3 |
| PDF-P06-BMR111 | 6 | আবুল হাশেম আজিজ | 111 | 30000 | এ/৩৯৮/৩৯৯/এ | ০৬ (ছয়) | 11 | 121800 | 6 |
| PDF-P07-BMR113 | 7 | মো: আনোয়ারুল আলম চৌধুরী | 113 | 15000 | এ/৪১২ | ০৩ (তিন) | 26 | 140300 | 15 |
| PDF-P08-BMR114 | 8 | মিসেস ছেনোয়ারা বেগম | 114 | 15000 | এ/৪১১ | ০৩ (তিন) | 24 | 105400 | 13 |
| PDF-P09-BMR115 | 9 | মো: খোরশেদ আলম | 115 | 30000 | এ/৪০২,৪০৩ | ০৬ (ছয়) | 14 | 166000 | 9 |
| PDF-P10-BMR126 | 10 | আলহাজ্ব নুরুল হুদা | 126 | 20000 | এ/৮৫ | ০৪ (চার) | 24 | 182800 | 21 |
| PDF-P11-BMR127 | 11 | আব্দুল মালেক | 127 | 15000 | এ/৩৮৪ | ০৩ (তিন) | 13 | 52500 | 8 |
| PDF-P12-BMR147 | 12 | কুলসুমা বেগম | 147 | 20000 | এ/১৭৮ | ০৪ (চার) | 18 | 66500 | 9 |
| PDF-P13-BMR315-TMR1908 | 13 | আব্দুল মালেক | 315/1908 | 80000 | ৩৫৯,৩৬০/এ | ০৮ (আট) | 3 | 108600 | 3 |
| PDF-P14-BMR155-TMR1912 | 14 | মোঃ আফজুর রহমান | 155/1912 | 20000 | ২১৩/এ | 8 (চার) | 4 | 31030 | 2 |
| PDF-P15-BMR1929 | 15 | মোহাম্মদ আবদুল করিম | 1929 | 20000 | ৮২/বি | ০৪ কাঠা | 12 | 38400 | 0 |

## Required decisions before any insert

1. **Legacy BMR policy.** Recommended: keep generated `bmr_number` internal and add `legacy_bmr_number` / `legacy_tmr_number` (plus batch/source refs) so 315/1908, 155/1912 and 1929 are preserved exactly. Alternative: allow manual `bmr_number` — not recommended; it conflicts with the sequence, immutability, and uniqueness design.
2. **Project.** The PDF does not name a REMS project. Approve one project name and the block-in-`plot_number` convention (e.g. `এ/৪১২`).
3. **Installment model.** Variable/grouped/fractional schedules cannot fit one fixed `installment_amount`. Approve either (a) header/booking/property import first with historical payments deferred, or (b) a reviewed legacy-schedule extension (schema/financial logic change).
4. **Cancelled/transferred accounts.** Approve the accounting treatment for BMR/TMR 155/1912 (forfeiture 2,350; refund 23,080) and the transfer history for 315/1908 and 1929.
5. **Bilingual scope.** Approve the cookie + catalog + provider architecture, Bengali font, and Phase 1 pages before any UI localization change.
6. **Import mechanism.** Approve an idempotent staging/import batch with source-row references, or a manual entry plan for the first account.

## Explicit approval requested

Reply with: (a) approve/reject the manifest, (b) choose the legacy-BMR option, (c) approve the project/plot convention, (d) choose installment option (a) or (b), and (e) approve/reject the bilingual plan. Until then, no business record will be written.
