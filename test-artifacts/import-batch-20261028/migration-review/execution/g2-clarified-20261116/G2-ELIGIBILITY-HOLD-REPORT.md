# G2 clarified eligibility and hold report

**Status: OFFLINE PREVIEW ONLY ? NOT APPROVED, NOT APPLIED.**

- Batch: `import-batch-20261028-clarified-20261116`
- Clarification: `CLIENT-CLARIFICATION-20261116` (2026-11-16)
- Project: `Mis Falah Properties Pvt. Ltd` (exact client-supplied name)
- Operational property model: **one property per BMR**; `plot_number` is the BMR number
- Eligible accounts: **9** (105, 107, 111, 113, 114, 115, 126, 127, 147)
- Held accounts: **4** (101, 315/1908, 155/1912, 1929)

## Account disposition

| Account | BMR | Customer | Property id | Katha | Booking scope | Booking term | Business | Schedule rows | Reason |
|---|---|---|---|---:|---|---:|---|---:|---|
| `PDF-P01-BMR101` | `101` | মিসেস ইসমত আরা হাসনাত | `101` | ? | PLOT | 20000 | HELD | 42 | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. |
| `PDF-P03-BMR105` | `105` | মো: রমজান আলী | `105` | 3 | PLOT | 15000 | ELIGIBLE | 48 | Resolved |
| `PDF-P05-BMR107` | `107` | মো: মহসীন | `107` | 3 | PLOT | 15000 | ELIGIBLE | 4 | Resolved |
| `PDF-P06-BMR111` | `111` | আবুল হাশেম আজিজ | `111` | 6 | ACCOUNT | 30000 | ELIGIBLE | 11 | Resolved |
| `PDF-P07-BMR113` | `113` | মো: আনোয়ারুল আলম চৌধুরী | `113` | 3 | PLOT | 15000 | ELIGIBLE | 26 | Resolved |
| `PDF-P08-BMR114` | `114` | মিসেস ছেনোয়ারা বেগম | `114` | 3 | PLOT | 15000 | ELIGIBLE | 24 | Resolved |
| `PDF-P09-BMR115` | `115` | মো: খোরশেদ আলম | `115` | 6 | ACCOUNT | 30000 | ELIGIBLE | 14 | Resolved |
| `PDF-P10-BMR126` | `126` | আলহাজ্ব নুরুল হুদা | `126` | 4 | PLOT | 20000 | ELIGIBLE | 24 | Resolved |
| `PDF-P11-BMR127` | `127` | আব্দুল মালেক | `127` | 3 | PLOT | 15000 | ELIGIBLE | 13 | Resolved |
| `PDF-P12-BMR147` | `147` | কুলসুমা বেগম | `147` | 4 | PLOT | 20000 | ELIGIBLE | 18 | Resolved |
| `PDF-P13-BMR315-TMR1908` | `315/1908` | আব্দুল মালেক | `315/1908` | 8 | ACCOUNT | 80000 | HELD | 3 | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | মোঃ আফজুর রহমান | `155/1912` | ? | PLOT | 20000 | HELD | 4 | The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. |
| `PDF-P15-BMR1929` | `1929` | মোহাম্মদ আবদুল করিম | `1929` | 4 | PLOT | 20000 | HELD | 12 | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |

## BMR 111 release

BMR 111 was previously held only because the printed plot field `এ/৩৯৮/৩৯৯/এ` could be read as two plots, one combined plot, or a stray trailing block letter. The client clarified that the BMR number itself is the operational identifier. The account is therefore released: one operational property `111` is staged, the source plot text remains in `raw_payload`, and the 11 schedule rows remain staging-only warnings. No ownership, plot split, or payment is invented.

## Remaining holds

| Account | Hold | Exact unresolved fact |
|---|---|---|
| `PDF-P01-BMR101` | `101` | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. |
| `PDF-P01-BMR101` | `101` | Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. |
| `PDF-P13-BMR315-TMR1908` | `315/1908` | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. |
| `PDF-P13-BMR315-TMR1908` | `315/1908` | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. |
| `PDF-P14-BMR155-TMR1912` | `155/1912` | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. |
| `PDF-P15-BMR1929` | `1929` | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. |

## What is never created

- No payment, installment, allocation, refund, forfeiture, settlement, transfer, or ownership record.
- No separate operational property for each printed source plot reference.
- No hold is silently promoted; BMR 101, 315/1908, 155/1912 and 1929 remain held.
