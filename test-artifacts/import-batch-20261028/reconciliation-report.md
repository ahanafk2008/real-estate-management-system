# Reconciliation report — import batch 2026-10-28

Status: DRAFT, pending user approval. No business record has been written.

All amounts below are sums of amounts written on the source pages. They are not confirmed cash receipts. Grouped rows, illegible handwritten amounts, forfeiture and refund entries are treated as described in the manifest.

## Per-account arithmetic

| Import ref | Pages | Printed BMR/TMR | Rows | Installments covered | Extracted amount (BDT) | Printed total (BDT) | Uncertain rows |
|---|---|---|---:|---:|---:|---:|---:|
| PDF-P01-BMR101 | 1, 2 | 101 | 42 | 50 | 136000 | 280800 | 17 |
| PDF-P03-BMR105 | 3, 4 | 105 | 48 | 49 | 92455 | — | 14 |
| PDF-P05-BMR107 | 5 | 107 | 4 | 26 | 55000 | — | 3 |
| PDF-P06-BMR111 | 6 | 111 | 11 | 50 | 121800 | — | 6 |
| PDF-P07-BMR113 | 7 | 113 | 26 | 42 | 140300 | — | 15 |
| PDF-P08-BMR114 | 8 | 114 | 24 | 45 | 105400 | — | 13 |
| PDF-P09-BMR115 | 9 | 115 | 14 | 30 | 166000 | — | 9 |
| PDF-P10-BMR126 | 10 | 126 | 24 | 50 | 182800 | — | 21 |
| PDF-P11-BMR127 | 11 | 127 | 13 | 25 | 52500 | — | 8 |
| PDF-P12-BMR147 | 12 | 147 | 18 | 23 | 66500 | — | 9 |
| PDF-P13-BMR315-TMR1908 | 13 | 315/1908 | 3 | 15.0 | 108600 | — | 3 |
| PDF-P14-BMR155-TMR1912 | 14 | 155/1912 | 4 | 2 | 31030 | — | 2 |
| PDF-P15-BMR1929 | 15 | 1929 | 12 | 12 | 38400 | — | 0 |

## Source totals and reconciliation

- Booking amounts: **315000 BDT** across 13 accounts.
- Installment-table rows (including uncertain and grouped rows): **1177355 BDT**.
- Cheque notes written outside the table: **94000 BDT** (BMR 113: 50,000; BMR 126: 40,000; BMR 147: 4,000).
- Forfeiture entry: **2350 BDT** (not a receipt). Refund entry: **23080 BDT** (money out).
- Only BMR 101 has a printed/handwritten total: **280,800 BDT**. It is not equal to the 136,000 BDT sum of its 50 listed installment amounts. It appears to be a contract value (8 x 35,100) rather than collected money, but this is not proven by the page.
- No other account has a printed total. Therefore no account-level paid/outstanding balance can be independently verified from the document.

## Material discrepancies

1. **BMR 101**: 42 source rows cover 50 installments. Rows 41-50 are handwritten in Bengali digits; five are 2,600 and four are grouped as 4,200, so the schedule sum is 136,000, not 50 x 2,800 = 140,000. Katha field says Western 8 but Bengali চার (four).
2. **BMR 105**: rows 1-49 present, installment 50 missing. Rows 45-49 show amount `১১` (11) with dates/IMRs that do not follow the printed sequence; they may be ditto marks for 2,100, but this is unverified. Two different booking amounts were seen in working notes (12,000 vs 15,000); the header clearly reads 15,000.
3. **BMR 107**: only installments 1-26 are present. Amounts are variable (6,000 / 3,000 / 27,000 / 19,000), incompatible with REMS's single fixed installment amount.
4. **BMR 111**: row `17-50` is 34 installments but 54,600 equals 13 x 4,200. The range is inconsistent; the true end installment must be confirmed from the image.
5. **BMR 113**: two 25,000 UCBL cheques are written below the table and are not linked to installment rows; table rows stop at 42. Whether those cheques are payments, adjustments, or a separate settlement is not stated.
6. **BMR 114**: rows stop at 45; `35-36` is written with 8,400 (should be 4,200 for two installments), so the range may be 35-38. Rows 37-45 total 25,600, not a multiple of 2,100.
7. **BMR 115**: IMR 43 is used for rows 02 and 03; IMR 1481 is used for rows 08 and 09. Row 03 has the same date and no cheque number. IMR is therefore not a unique key in the source. Rows 21-30 total 82,000, not a multiple of 4,200.
8. **BMR 126**: dense handwritten rows 21-50. Installment 35 appears twice (printed 2,800 cash and later handwritten 2,800). Two 20,000 cheque notes share IMR 906 with row 45-50. Dates are frequently ambiguous.
9. **BMR 127**: rows 1-25 only. Range 22-25 has four installments but 6,300 equals three.
10. **BMR 147**: installments 19-25 are absent. The 3,600 row and the 4,000 cheque note both use IMR 982. Rows 26-28 total 8,500, not a multiple of 2,800.
11. **BMR/TMR 315/1908**: fractional ranges 1-4.5 and 5-6.5 cannot map to integer installments. Range 12-20 is annotated as 400 short. Range 7-11 is absent.
12. **BMR/TMR 155/1912**: account stamped বাতিল (cancelled). 20% forfeiture is written as 2,350 and refund as 23,080; neither reconciles cleanly to the 5,600 installments plus 20,000 booking. The cancellation date is incomplete (`29/3/??`).
13. **BMR/TMR 1929**: only 12 x 3,200 rows; no booking row or total. Account is marked transferred; the current owner/history is not stated on the page.

## Duplicate references found

- PDF-P09-BMR115: IMR `43` repeated on rows 02, 03.
- PDF-P09-BMR115: IMR `1481` repeated on rows 08, 09.
- PDF-P10-BMR126: IMR `906` repeated on rows 45-50, CHEQUE-NOTE-1.
- PDF-P12-BMR147: IMR `982` repeated on rows 29-30, CHEQUE-NOTE.

Shared IMR values across different accounts (possible global receipt sequence, not automatically duplicates): {"1129": ["PDF-P03-BMR105", "PDF-P08-BMR114"], "1481": ["PDF-P03-BMR105", "PDF-P09-BMR115"], "2273": ["PDF-P07-BMR113", "PDF-P08-BMR114"], "2589": ["PDF-P07-BMR113", "PDF-P08-BMR114"]}.

## Same-name, different-person check

- `আব্দুল মালেক` appears as BMR 127 (father: মরহুম হাজী সোলতান আহমদ; রাজানগর, ধামাইরহাট, রাঙ্গুনিয়া; 3 katha; plot এ/384) and as BMR/TMR 315/1908 (father: মৃত আতার মিঞা; ফটিকছড়ি; 8 katha; plots 359,360/এ; phone 01819394708). These are **not merged**.

