import json
import os

base = r'test-artifacts/import-batch-20261028'
m = json.load(open(os.path.join(base, 'extraction-manifest.json'), encoding='utf-8'))
lines = []
lines.append('# Import preview — approval gate\n')
lines.append('**Status: DRAFT / NOT APPROVED. Business records written so far: 0.**\n')
lines.append('Batch: `import-batch-20261028`  ')
lines.append('Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages, scanned, SHA-256 `' + m['source']['sha256'][:16] + '…`)  ')
lines.append('Manifest: `extraction-manifest.json`; rows: `payment-rows.csv`; reconciliation: `reconciliation-report.md`\n')
lines.append('Artifact consistency: **28/28 checks passed** (`verify_artifacts.py`).\n')
lines.append('## Counts (from the actual extraction)\n')
c = m['counts']
for k in ['pages_processed', 'distinct_customers', 'distinct_bmr_accounts', 'standard_first_package_accounts', 'transferred_or_cancelled_accounts', 'property_references', 'unambiguous_plots', 'ambiguous_plot_references', 'bookings', 'payment_table_rows', 'installment_rows_excluding_adjustments', 'uncertainty_flags', 'uncertain_rows', 'potential_duplicate_references']:
    lines.append(f'- **{k.replace("_", " ")}:** {c[k]}')
lines.append('')
lines.append('## Financial preview (BDT, sums of written amounts — not confirmed cash received)\n')
f = m['financial_summary']
lines.append(f"- Booking amounts: **{f['booking_amount_total_bdt']}**")
lines.append(f"- Installment-table rows: **{f['installment_amount_total_bdt']}**")
lines.append(f"- Cheque notes outside tables: **{f['outside_table_cheque_notes_total_bdt']}**")
lines.append(f"- Forfeiture entry (not a receipt): **{f['forfeiture_total_bdt']}**")
lines.append(f"- Refund entry (money out): **{f['refund_total_bdt']}**")
lines.append(f"- All written amount rows combined: **{f['all_extracted_amount_rows_total_bdt']}**")
lines.append('')
lines.append('Only BMR 101 has a printed total (280,800), and it does not equal its 136,000 installment sum. No paid/outstanding balance can be proven for any account.\n')
lines.append('## Accounts in the preview\n')
lines.append('| Import ref | Pages | Customer (Bengali) | BMR/TMR | Booking | Plot(s) | Katha (raw) | Rows | Extracted BDT | Flags |')
lines.append('|---|---|---|---|---:|---|---|---:|---:|---:|')
for a in m['accounts']:
    bmr = a['bmr']['printed_bmr'] + (('/' + a['bmr']['printed_tmr']) if a['bmr']['printed_tmr'] else '')
    plots = '; '.join(p['plot_raw'] for p in a['properties'])
    lines.append(f"| {a['import_ref']} | {', '.join(map(str, a['source_pages']))} | {a['customer']['full_name_bn']} | {bmr} | {a['booking']['booking_amount_bdt']} | {plots} | {a['katha_raw']} | {a['payment_row_count']} | {a['extracted_amount_total_bdt']} | {a['uncertain_row_count']} |")
lines.append('')
lines.append('## Required decisions before any insert\n')
lines.append('1. **Legacy BMR policy.** Recommended: keep generated `bmr_number` internal and add `legacy_bmr_number` / `legacy_tmr_number` (plus batch/source refs) so 315/1908, 155/1912 and 1929 are preserved exactly. Alternative: allow manual `bmr_number` — not recommended; it conflicts with the sequence, immutability, and uniqueness design.')
lines.append('2. **Project.** The PDF does not name a REMS project. Approve one project name and the block-in-`plot_number` convention (e.g. `এ/৪১২`).')
lines.append('3. **Installment model.** Variable/grouped/fractional schedules cannot fit one fixed `installment_amount`. Approve either (a) header/booking/property import first with historical payments deferred, or (b) a reviewed legacy-schedule extension (schema/financial logic change).')
lines.append('4. **Cancelled/transferred accounts.** Approve the accounting treatment for BMR/TMR 155/1912 (forfeiture 2,350; refund 23,080) and the transfer history for 315/1908 and 1929.')
lines.append('5. **Bilingual scope.** Approve the cookie + catalog + provider architecture, Bengali font, and Phase 1 pages before any UI localization change.')
lines.append('6. **Import mechanism.** Approve an idempotent staging/import batch with source-row references, or a manual entry plan for the first account.')
lines.append('')
lines.append('## Explicit approval requested\n')
lines.append('Reply with: (a) approve/reject the manifest, (b) choose the legacy-BMR option, (c) approve the project/plot convention, (d) choose installment option (a) or (b), and (e) approve/reject the bilingual plan. Until then, no business record will be written.')
open(os.path.join(base, 'IMPORT-PREVIEW.md'), 'w', encoding='utf-8').write('\n'.join(lines) + '\n')
print('wrote preview')
