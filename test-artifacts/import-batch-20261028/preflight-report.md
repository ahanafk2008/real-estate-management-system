# Preflight report — 8 header-ready accounts

**Status: OFFLINE PREFLIGHT / NOT APPROVED. Business records written: 0. Schema changes: 0. Application changes: 0.**

Batch: `import-batch-20261028`  
Source: `CamScanner 10-27-2026 00.12.pdf` (pages 3–5, 7–12)  
Manifest: `extraction-manifest.json`  
Scope: only the 8 uncertainty-free BMR headers. BMR 101 and 111 remain on hold; the 3 cancelled/transferred accounts remain held.

## What this preflight would create

| Item | Count |
|---|---:|
| Customers | 8 |
| Projects | 1 (name pending) |
| Properties / plots | 9 |
| BMR headers | 8 |
| Booking links (terms, not receipts) | 8 |
| Official payments | 0 |
| Official installments | 0 |
| Staged payment-table rows | 171 |
| — certain rows | 79 |
| — uncertain rows | 92 |

**Booking terms total:** 145,000 BDT. This is a contractual booking amount, **not** confirmed cash received.

## Account detail

| BMR | Customer | Plot(s) | Katha | Booking date | Booking BDT | Rows (certain / uncertain) | Source pages |
|---|---|---|---:|---|---:|---:|---|
| 105 | মো: রমজান আলী | 329/এ | 3.0 | 2004-12-10 | 15,000 | 48 (34 / 14) | 3, 4 |
| 107 | মো: মহসীন | 388/এ | 3.0 | 2004-12-11 | 15,000 | 4 (1 / 3) | 5 |
| 113 | মো: আনোয়ারুল আলম চৌধুরী | এ/412 | 3.0 | 2004-12-14 | 15,000 | 26 (11 / 15) | 7 |
| 114 | মিসেস ছেনোয়ারা বেগম | এ/411 | 3.0 | 2004-12-14 | 15,000 | 24 (11 / 13) | 8 |
| 115 | মো: খোরশেদ আলম | এ/402, এ/403 | 6.0 | 2004-12-14 | 30,000 | 14 (5 / 9) | 9 |
| 126 | আলহাজ্ব নুরুল হুদা | এ/85 | 4.0 | 2004-12-25 | 20,000 | 24 (3 / 21) | 10 |
| 127 | আব্দুল মালেক | এ/384 | 3.0 | 2004-12-29 | 15,000 | 13 (5 / 8) | 11 |
| 147 | কুলসুমা বেগম | এ/178 | 4.0 | 2005-01-06 | 20,000 | 18 (9 / 9) | 12 |

## Blocking decisions before any write

1. **Project name** — the PDF prints only the company name and document titles; no project name. A single project is planned, with the printed block kept in each plot number (e.g. `এ/412`).
2. **Header-only legacy BMR mode** — the current schema requires a fixed 50-installment schedule. Creating a header without inventing amounts needs a `LEGACY_PENDING` schedule mode (nullable terms, no installment rows, ledger clearly marked incomplete), or the headers must stay in staging.
3. **BMR number storage** — the printed numbers must be entered manually and preserved exactly (`315/1908`, `155/1912`, `1929`, and the 8 numeric numbers). The recommended migration is a single text `bmr_number` column; see `legacy-bmr-plan.md`.
4. **Plot number convention (revised)** — plot numbers use Western digits (`এ/412`, `359/এ`), with the block letter preserved exactly as printed and never transliterated. The untouched raw string (e.g. `এ/৪১২`) is kept in staging for audit. Multi-plot fields become one property row per plot. An optional Latin block mapping (`এ→A`) would be a documented convention, not a silent change, and needs separate approval if wanted.
5. **Property price** — the source states no plot price. `properties.price` is currently `not null default 0`; writing 0 would be a financial value not present in the source. The plan proposes making it nullable, or leaving properties in staging until a price policy is approved.
6. **BMR 101 and 111 header holds** — katha and plot ambiguity must be resolved before they can join the batch.

## Conventions (revision 2, 2026-10-28)

- **Interface language:** REMS ships English + বাংলা with a visible selector. The PDF does not dictate UI language.
- **Stored business data:** customer names, relation names, addresses, and source remarks stay exactly as printed in Bengali; never transliterated or translated. English source values would be preserved as English.
- **Operational numbers:** Western digits for BMR numbers, customer IDs, plot numbers, installment numbers, amounts, dates, references, and totals in both languages (`Installment 1` / `কিস্তি 1`).
- **Scheduled vs received:** booking and installment amounts are terms. Nothing is presented as money received, and no balance is calculated from incomplete data.
- **Auditing:** every stored value keeps its raw source string and page reference in the import staging layer.

## Data quality notes

- All 171 staged rows remain outside official payments/installments. No scheduled amount is treated as received.
- No customer, BMR, property, booking, payment, or installment record has been written.

## Held / not in this preflight

- **BMR 101** — katha reads `8 (চার)`; phone box `৬৩৮৬৩৮` plus handwritten `০১৮১৯৭৩২৭৪১৭`; printed total 280,800 does not reconcile to 136,000 extracted rows.
- **BMR 111** — plot `এ/৩৯৮/৩৯৯/এ` has a trailing ambiguous `এ`; row `17-50` is 54,600 but only 13 × 4,200.
- **315/1908, 155/1912, 1929** — cancelled/transferred; see `held-accounts-report.md`. No active records will be created.

## Next gate

This report is not an approval. After the project name and the two schema decisions are approved, a final import preview will be generated from the same batch with exact target IDs, then submitted for explicit approval before any write.
