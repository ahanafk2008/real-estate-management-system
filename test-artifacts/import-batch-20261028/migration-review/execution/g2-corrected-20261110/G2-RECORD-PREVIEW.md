# G2 record-level preview — import-batch-20261028

**Status: STAGED PREVIEW ONLY — NOT APPROVED, NOT APPLIED.**

- Batch: `import-batch-20261028`
- Source: `CamScanner 10-27-2026 00.12.pdf` (15 pages, SHA-256 `e39e6b159cb09712ef2a34471cd38adee38dde1d239779de74b73da4fc7b8fd2`)
- Records: **300**
- Dispositions: BLOCKED 1, ELIGIBLE 33, HELD 95, STAGED_ONLY 171
- Offline canonical payload SHA-256 candidate: `fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a`
- The authoritative hash is recomputed by `import_batch_payload_hash` after staging.

Every schedule row is a written payment-table term. It is never an official payment, installment, allocation, or confirmed receipt. Held rows preserve full provenance and are not part of the eligible subset.

## 1. Summary

| Entity | Records | Eligible | Staged-only | Held | Blocked |
|---|---:|---:|---:|---:|---:|
| PROJECT | 1 | 0 | 0 | 0 | 1 |
| CUSTOMER | 13 | 8 | 0 | 5 | 0 |
| PROPERTY | 17 | 9 | 0 | 8 | 0 |
| BMR_HEADER | 13 | 8 | 0 | 5 | 0 |
| BOOKING | 13 | 8 | 0 | 5 | 0 |
| SCHEDULE_ROW | 243 | 0 | 171 | 72 | 0 |

## 2. Business records by account

### `PDF-P01-BMR101` — HELD

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P01-BMR101-CUST` | CUSTOMER | {"full_name_bn":"মিসেস ইসমত আরা হাসনাত","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"আবু হাসনাত শহীদ","address_bn":"ফিরিঙ্গী বাজার, চট্টগ্রাম","phone_raw":"638638"} | {"full_name":"মিসেস ইসমত আরা হাসনাত","father_name":"আবু হাসনাত শহীদ","address":"ফিরিঙ্গী বাজার, চট্টগ্রাম","phone":null,"alternate_phone":null} | {} | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. \| Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. | HELD_BMR101_KATHA_CONFLICT, HELD_BMR101_PHONE_CONFIRMATION, WARN_PHONE_SHORT_6_DIGITS |
| `PDF-P01-BMR101-PLOT-1` | PROPERTY | {"plot_raw":"৪৬/এ","plot_number":"46","block_raw":"এ","status_raw":null,"katha_raw":"8 (চার)"} | {"plot_number":"46/এ","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. \| Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. | HELD_BMR101_KATHA_CONFLICT, HELD_BMR101_PHONE_CONFIRMATION, KATHA_CONFLICT_SIZE_NULL, WARN_KATHA_CONFLICT |
| `PDF-P01-BMR101` | BMR_HEADER | {"printed_bmr":"101","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"01/12/04","katha_raw":"8 (চার)","source_printed_total_bdt":"280800","covered_installments_raw":"50","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"101","bmr_date_iso":"2004-12-01","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P01-BMR101-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":"280800"} | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. \| Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. | HELD_BMR101_KATHA_CONFLICT, HELD_BMR101_PHONE_CONFIRMATION, LEGACY_PENDING_SCHEDULE, WARN_KATHA_CONFLICT, WARN_PHONE_SHORT_6_DIGITS, WARN_SOURCE_PRINTED_TOTAL_MISMATCH |
| `PDF-P01-BMR101-BOOKING` | BOOKING | {"booking_date_raw":"01/12/04","booking_amount_bdt":"20000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-01","booking_amount":"20000","booking_money_received":"0","property_ref":"PDF-P01-BMR101-PLOT-1","property_refs":["PDF-P01-BMR101-PLOT-1"]} | {"booking_term_bdt":"20000","booking_money_received_bdt":"0"} | Decision (b): the printed Western numeral 8 conflicts with the Bengali word চার (four); katha remains unresolved and size is null. \| Decision (c): boxed 638638 and handwritten ০১৮১৯৭৩২৭৪১৭ are both preserved; no primary/alternate phone assignment is made and the header is held. | BOOKING_TERM_NOT_RECEIPT, HELD_BMR101_KATHA_CONFLICT, HELD_BMR101_PHONE_CONFIRMATION |

### `PDF-P03-BMR105` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P03-BMR105-CUST` | CUSTOMER | {"full_name_bn":"মো: রমজান আলী","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"হাজী সোলতান আহমদ","address_bn":"ও আর নিজাম রোড, চট্টগ্রাম","phone_raw":"01819626778"} | {"full_name":"মো: রমজান আলী","father_name":"হাজী সোলতান আহমদ","address":"ও আর নিজাম রোড, চট্টগ্রাম","phone":"01819626778","alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P03-BMR105-PLOT-1` | PROPERTY | {"plot_raw":"৩২৯/এ","plot_number":"329","block_raw":"এ","status_raw":null,"katha_raw":"৩ (তিন)"} | {"plot_number":"329/এ","size":"3","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P03-BMR105` | BMR_HEADER | {"printed_bmr":"105","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"১০/১২/০৪","katha_raw":"৩ (তিন)","source_printed_total_bdt":null,"covered_installments_raw":"49","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"105","bmr_date_iso":"2004-12-10","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P03-BMR105-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_BOOKING_AMOUNT_CORRECTED, WARN_MISSING_INSTALLMENTS_50 |
| `PDF-P03-BMR105-BOOKING` | BOOKING | {"booking_date_raw":"১০/১২/০৪","booking_amount_bdt":"15000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-10","booking_amount":"15000","booking_money_received":"0","property_ref":"PDF-P03-BMR105-PLOT-1","property_refs":["PDF-P03-BMR105-PLOT-1"]} | {"booking_term_bdt":"15000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT, WARN_BOOKING_AMOUNT_CORRECTED |

### `PDF-P05-BMR107` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P05-BMR107-CUST` | CUSTOMER | {"full_name_bn":"মো: মহসীন","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"ওয়াকিল আহমদ","address_bn":"দ: রাজানগর, দামাইর হাট","phone_raw":null} | {"full_name":"মো: মহসীন","father_name":"ওয়াকিল আহমদ","address":"দ: রাজানগর, দামাইর হাট","phone":null,"alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P05-BMR107-PLOT-1` | PROPERTY | {"plot_raw":"৩৮৮/এ","plot_number":"388","block_raw":"এ","status_raw":null,"katha_raw":"৩ (তিন)"} | {"plot_number":"388/এ","size":"3","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P05-BMR107` | BMR_HEADER | {"printed_bmr":"107","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"11/12/04","katha_raw":"৩ (তিন)","source_printed_total_bdt":null,"covered_installments_raw":"26","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"107","bmr_date_iso":"2004-12-11","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P05-BMR107-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_27_50, WARN_VARIABLE_INSTALLMENT_AMOUNTS |
| `PDF-P05-BMR107-BOOKING` | BOOKING | {"booking_date_raw":"11/12/04","booking_amount_bdt":"15000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-11","booking_amount":"15000","booking_money_received":"0","property_ref":"PDF-P05-BMR107-PLOT-1","property_refs":["PDF-P05-BMR107-PLOT-1"]} | {"booking_term_bdt":"15000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P06-BMR111` — HELD

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P06-BMR111-CUST` | CUSTOMER | {"full_name_bn":"আবুল হাশেম আজিজ","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মো: আদ্দুর রহমান","address_bn":"রাঙ্গুনিয়া, কদমতলী, চট্টগ্রাম","phone_raw":"৬৬০৯৫২"} | {"full_name":"আবুল হাশেম আজিজ","father_name":"মো: আদ্দুর রহমান","address":"রাঙ্গুনিয়া, কদমতলী, চট্টগ্রাম","phone":"660952","alternate_phone":null} | {} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | HELD_BMR111_PLOT_AMBIGUITY, WARN_PHONE_SHORT_6_DIGITS |
| `PDF-P06-BMR111-PLOT-1` | PROPERTY | {"plot_raw":"এ/৩৯৮/৩৯৯/এ","plot_number":"398, 399 (third 'এ' ambiguous)","block_raw":"এ","status_raw":null,"katha_raw":"০৬ (ছয়)"} | {"plot_number":"এ/398","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | HELD_BMR111_PLOT_AMBIGUITY, MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P06-BMR111-PLOT-2` | PROPERTY | {"plot_raw":"এ/৩৯৮/৩৯৯/এ","plot_number":"398, 399 (third 'এ' ambiguous)","block_raw":"এ","status_raw":null,"katha_raw":"০৬ (ছয়)"} | {"plot_number":"এ/399","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | HELD_BMR111_PLOT_AMBIGUITY, MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P06-BMR111-PLOT-3` | PROPERTY | {"plot_raw":"এ/৩৯৮/৩৯৯/এ","plot_number":"398, 399 (third 'এ' ambiguous)","block_raw":"এ","status_raw":null,"katha_raw":"০৬ (ছয়)"} | {"plot_number":"এ/398/399/এ","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | HELD_BMR111_PLOT_AMBIGUITY, MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, PLOT_INTERPRETATION_UNRESOLVED, PLOT_NUMBER_IS_REVIEW_PLACEHOLDER, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P06-BMR111` | BMR_HEADER | {"printed_bmr":"111","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"13/12/04","katha_raw":"০৬ (ছয়)","source_printed_total_bdt":null,"covered_installments_raw":"50","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"111","bmr_date_iso":"2004-12-13","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P06-BMR111-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | HELD_BMR111_PLOT_AMBIGUITY, LEGACY_PENDING_SCHEDULE, MULTI_PLOT_ACCOUNT, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT, WARN_PHONE_SHORT_6_DIGITS |
| `PDF-P06-BMR111-BOOKING` | BOOKING | {"booking_date_raw":"13/12/04","booking_amount_bdt":"30000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-13","booking_amount":"30000","booking_money_received":"0","property_ref":"PDF-P06-BMR111-PLOT-1","property_refs":["PDF-P06-BMR111-PLOT-1","PDF-P06-BMR111-PLOT-2","PDF-P06-BMR111-PLOT-3"]} | {"booking_term_bdt":"30000","booking_money_received_bdt":"0"} | Decision (d): plot field এ/৩৯৮/৩৯৯/এ contains two clear plots (398, 399) plus an unresolved trailing এ; the whole account is held. | BOOKING_TERM_NOT_RECEIPT, HELD_BMR111_PLOT_AMBIGUITY, MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY |

### `PDF-P07-BMR113` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P07-BMR113-CUST` | CUSTOMER | {"full_name_bn":"মো: আনোয়ারুল আলম চৌধুরী","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মৃত শাহআলম চৌধুরী","address_bn":"রাজানগর, দামাইরহাট, রাঙ্গুনিয়া","phone_raw":"01818-017603"} | {"full_name":"মো: আনোয়ারুল আলম চৌধুরী","father_name":"মৃত শাহআলম চৌধুরী","address":"রাজানগর, দামাইরহাট, রাঙ্গুনিয়া","phone":"01818-017603","alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P07-BMR113-PLOT-1` | PROPERTY | {"plot_raw":"এ/৪১২","plot_number":"412","block_raw":"এ","status_raw":null,"katha_raw":"০৩ (তিন)"} | {"plot_number":"এ/412","size":"3","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P07-BMR113` | BMR_HEADER | {"printed_bmr":"113","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"14/12/04","katha_raw":"০৩ (তিন)","source_printed_total_bdt":null,"covered_installments_raw":"42","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"113","bmr_date_iso":"2004-12-14","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P07-BMR113-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_43_50, WARN_OUTSIDE_TABLE_CHEQUE_NOTES |
| `PDF-P07-BMR113-BOOKING` | BOOKING | {"booking_date_raw":"14/12/04","booking_amount_bdt":"15000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-14","booking_amount":"15000","booking_money_received":"0","property_ref":"PDF-P07-BMR113-PLOT-1","property_refs":["PDF-P07-BMR113-PLOT-1"]} | {"booking_term_bdt":"15000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P08-BMR114` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P08-BMR114-CUST` | CUSTOMER | {"full_name_bn":"মিসেস ছেনোয়ারা বেগম","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"আলহাজ্ব জাহাঙ্গীর আলম","address_bn":"হালিমপুর, ঠাকুরছড়া, রাঙ্গুনিয়া","phone_raw":"01819-646547"} | {"full_name":"মিসেস ছেনোয়ারা বেগম","father_name":"আলহাজ্ব জাহাঙ্গীর আলম","address":"হালিমপুর, ঠাকুরছড়া, রাঙ্গুনিয়া","phone":"01819-646547","alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P08-BMR114-PLOT-1` | PROPERTY | {"plot_raw":"এ/৪১১","plot_number":"411","block_raw":"এ","status_raw":null,"katha_raw":"০৩ (তিন)"} | {"plot_number":"এ/411","size":"3","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P08-BMR114` | BMR_HEADER | {"printed_bmr":"114","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"14/12/04","katha_raw":"০৩ (তিন)","source_printed_total_bdt":null,"covered_installments_raw":"45","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"114","bmr_date_iso":"2004-12-14","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P08-BMR114-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_46_50, WARN_RANGE_AMOUNT_INCONSISTENT |
| `PDF-P08-BMR114-BOOKING` | BOOKING | {"booking_date_raw":"14/12/04","booking_amount_bdt":"15000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-14","booking_amount":"15000","booking_money_received":"0","property_ref":"PDF-P08-BMR114-PLOT-1","property_refs":["PDF-P08-BMR114-PLOT-1"]} | {"booking_term_bdt":"15000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P09-BMR115` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P09-BMR115-CUST` | CUSTOMER | {"full_name_bn":"মো: খোরশেদ আলম","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মাষ্টার নবীর হোসেন","address_bn":"রাজানগর, রাঙ্গুনিয়া, দামাইরহাট","phone_raw":"01819-336142"} | {"full_name":"মো: খোরশেদ আলম","father_name":"মাষ্টার নবীর হোসেন","address":"রাজানগর, রাঙ্গুনিয়া, দামাইরহাট","phone":"01819-336142","alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P09-BMR115-PLOT-1` | PROPERTY | {"plot_raw":"এ/৪০২,৪০৩","plot_number":"402, 403","block_raw":"এ","status_raw":null,"katha_raw":"০৬ (ছয়)"} | {"plot_number":"এ/402","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P09-BMR115-PLOT-2` | PROPERTY | {"plot_raw":"এ/৪০২,৪০৩","plot_number":"402, 403","block_raw":"এ","status_raw":null,"katha_raw":"০৬ (ছয়)"} | {"plot_number":"এ/403","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P09-BMR115` | BMR_HEADER | {"printed_bmr":"115","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"14/12/04","katha_raw":"০৬ (ছয়)","source_printed_total_bdt":null,"covered_installments_raw":"30","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"115","bmr_date_iso":"2004-12-14","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P09-BMR115-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, MULTI_PLOT_ACCOUNT, WARN_DUPLICATE_IMR, WARN_KATHA_ACCOUNT_LEVEL, WARN_MISSING_CHEQUE_REFERENCES, WARN_MISSING_INSTALLMENTS_31_50, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P09-BMR115-BOOKING` | BOOKING | {"booking_date_raw":"14/12/04","booking_amount_bdt":"30000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-14","booking_amount":"30000","booking_money_received":"0","property_ref":"PDF-P09-BMR115-PLOT-1","property_refs":["PDF-P09-BMR115-PLOT-1","PDF-P09-BMR115-PLOT-2"]} | {"booking_term_bdt":"30000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT, MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY |

### `PDF-P10-BMR126` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P10-BMR126-CUST` | CUSTOMER | {"full_name_bn":"আলহাজ্ব নুরুল হুদা","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মরহুম কোরবান আহমদ","address_bn":"উত্তর সত্তা, রাউজান","phone_raw":null} | {"full_name":"আলহাজ্ব নুরুল হুদা","father_name":"মরহুম কোরবান আহমদ","address":"উত্তর সত্তা, রাউজান","phone":null,"alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P10-BMR126-PLOT-1` | PROPERTY | {"plot_raw":"এ/৮৫","plot_number":"85","block_raw":"এ","status_raw":null,"katha_raw":"০৪ (চার)"} | {"plot_number":"এ/85","size":"4","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P10-BMR126` | BMR_HEADER | {"printed_bmr":"126","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"25/12/04","katha_raw":"০৪ (চার)","source_printed_total_bdt":null,"covered_installments_raw":"50","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"126","bmr_date_iso":"2004-12-25","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P10-BMR126-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_DUPLICATE_INSTALLMENT_LABEL, WARN_OUTSIDE_TABLE_CHEQUE_NOTES |
| `PDF-P10-BMR126-BOOKING` | BOOKING | {"booking_date_raw":"25/12/04","booking_amount_bdt":"20000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-25","booking_amount":"20000","booking_money_received":"0","property_ref":"PDF-P10-BMR126-PLOT-1","property_refs":["PDF-P10-BMR126-PLOT-1"]} | {"booking_term_bdt":"20000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P11-BMR127` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P11-BMR127-CUST` | CUSTOMER | {"full_name_bn":"আব্দুল মালেক","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মরহুম হাজী সোলতান আহমদ","address_bn":"রাজানগর, ধামাইরহাট, রাঙ্গুনিয়া","phone_raw":null} | {"full_name":"আব্দুল মালেক","father_name":"মরহুম হাজী সোলতান আহমদ","address":"রাজানগর, ধামাইরহাট, রাঙ্গুনিয়া","phone":null,"alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P11-BMR127-PLOT-1` | PROPERTY | {"plot_raw":"এ/৩৮৪","plot_number":"384","block_raw":"এ","status_raw":null,"katha_raw":"০৩ (তিন)"} | {"plot_number":"এ/384","size":"3","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P11-BMR127` | BMR_HEADER | {"printed_bmr":"127","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"29/12/04","katha_raw":"০৩ (তিন)","source_printed_total_bdt":null,"covered_installments_raw":"25","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"127","bmr_date_iso":"2004-12-29","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P11-BMR127-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_26_50, WARN_RANGE_AMOUNT_INCONSISTENT |
| `PDF-P11-BMR127-BOOKING` | BOOKING | {"booking_date_raw":"29/12/04","booking_amount_bdt":"15000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2004-12-29","booking_amount":"15000","booking_money_received":"0","property_ref":"PDF-P11-BMR127-PLOT-1","property_refs":["PDF-P11-BMR127-PLOT-1"]} | {"booking_term_bdt":"15000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P12-BMR147` — ELIGIBLE

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P12-BMR147-CUST` | CUSTOMER | {"full_name_bn":"কুলসুমা বেগম","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মোশতাক","address_bn":"বাড়ি-৫৬৫ রোড-০৪, ব্লক-বি, চাঁদগাঁও আ/এ","phone_raw":"011212167"} | {"full_name":"কুলসুমা বেগম","father_name":"মোশতাক","address":"বাড়ি-৫৬৫ রোড-০৪, ব্লক-বি, চাঁদগাঁও আ/এ","phone":"011212167","alternate_phone":null} | {} | Eligible under the approved mapping; project creation remains blocked (decision a). | WARN_PHONE_9_DIGITS |
| `PDF-P12-BMR147-PLOT-1` | PROPERTY | {"plot_raw":"এ/১৭৮","plot_number":"178","block_raw":"এ","status_raw":null,"katha_raw":"০৪ (চার)"} | {"plot_number":"এ/178","size":"4","size_unit":"কাঠা","price":null} | {"price":null} | Eligible under the approved mapping; project creation remains blocked (decision a). |  |
| `PDF-P12-BMR147` | BMR_HEADER | {"printed_bmr":"147","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"06/01/05","katha_raw":"০৪ (চার)","source_printed_total_bdt":null,"covered_installments_raw":"23","document_type":"FIRST_PACKAGE_STATEMENT"} | {"bmr_number":"147","bmr_date_iso":"2005-01-06","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P12-BMR147-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Eligible under the approved mapping; project creation remains blocked (decision a). | LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_19_25, WARN_OUTSIDE_TABLE_CHEQUE_NOTE, WARN_PHONE_9_DIGITS |
| `PDF-P12-BMR147-BOOKING` | BOOKING | {"booking_date_raw":"06/01/05","booking_amount_bdt":"20000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2005-01-06","booking_amount":"20000","booking_money_received":"0","property_ref":"PDF-P12-BMR147-PLOT-1","property_refs":["PDF-P12-BMR147-PLOT-1"]} | {"booking_term_bdt":"20000","booking_money_received_bdt":"0"} | Eligible under the approved mapping; project creation remains blocked (decision a). | BOOKING_TERM_NOT_RECEIPT |

### `PDF-P13-BMR315-TMR1908` — HELD

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P13-BMR315-TMR1908-CUST` | CUSTOMER | {"full_name_bn":"আব্দুল মালেক","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মৃত আতার মিঞা","address_bn":"ফটিকছড়ি","phone_raw":"01819394708"} | {"full_name":"আব্দুল মালেক","father_name":"মৃত আতার মিঞা","address":"ফটিকছড়ি","phone":"01819394708","alternate_phone":null} | {} | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. \| Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_LEGACY_BMR_TMR_REFERENCE, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, WARN_SAME_NAME_DIFFERENT_IDENTITY |
| `PDF-P13-BMR315-TMR1908-PLOT-1` | PROPERTY | {"plot_raw":"৩৫৯,৩৬০/এ","plot_number":"359, 360","block_raw":"এ","status_raw":null,"katha_raw":"০৮ (আট)"} | {"plot_number":"359/এ","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. \| Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_LEGACY_BMR_TMR_REFERENCE, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P13-BMR315-TMR1908-PLOT-2` | PROPERTY | {"plot_raw":"৩৫৯,৩৬০/এ","plot_number":"359, 360","block_raw":"এ","status_raw":null,"katha_raw":"০৮ (আট)"} | {"plot_number":"360/এ","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. \| Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_LEGACY_BMR_TMR_REFERENCE, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, MULTI_PLOT_ACCOUNT_KATHA_ACCOUNT_LEVEL, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT |
| `PDF-P13-BMR315-TMR1908` | BMR_HEADER | {"printed_bmr":"315","printed_tmr":"1908","printed_combined_raw":"315/1908","booking_date_raw":"28/08/05","katha_raw":"০৮ (আট)","source_printed_total_bdt":null,"covered_installments_raw":"15.0","document_type":"TRANSFERRED_ACCOUNT_STATEMENT"} | {"bmr_number":"315/1908","bmr_date_iso":"2005-08-28","schedule_source":"LEGACY_PENDING","legacy_tmr_number":"1908","customer_ref":"PDF-P13-BMR315-TMR1908-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. \| Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_LEGACY_BMR_TMR_REFERENCE, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, LEGACY_PENDING_SCHEDULE, MULTI_PLOT_ACCOUNT, WARN_FRACTIONAL_INSTALLMENT_RANGES, WARN_KATHA_ACCOUNT_LEVEL, WARN_MULTI_PLOT_ACCOUNT, WARN_SAME_NAME_DIFFERENT_IDENTITY |
| `PDF-P13-BMR315-TMR1908-BOOKING` | BOOKING | {"booking_date_raw":"28/08/05","booking_amount_bdt":"80000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2005-08-28","booking_amount":"80000","booking_money_received":"0","property_ref":"PDF-P13-BMR315-TMR1908-PLOT-1","property_refs":["PDF-P13-BMR315-TMR1908-PLOT-1","PDF-P13-BMR315-TMR1908-PLOT-2"]} | {"booking_term_bdt":"80000","booking_money_received_bdt":"0"} | The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. \| Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | BOOKING_TERM_NOT_RECEIPT, HELD_LEGACY_BMR_TMR_REFERENCE, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, MULTI_PLOT_BOOKING_APPLY_SINGLE_PROPERTY |

### `PDF-P14-BMR155-TMR1912` — HELD

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P14-BMR155-TMR1912-CUST` | CUSTOMER | {"full_name_bn":"মোঃ আফজুর রহমান","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মৃত মতিউর রহমান","address_bn":"রাঙ্গুনিয়া","phone_raw":"01817-852869"} | {"full_name":"মোঃ আফজুর রহমান","father_name":"মৃত মতিউর রহমান","address":"রাঙ্গুনিয়া","phone":"01817-852869","alternate_phone":null} | {} | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. \| The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. \| The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. \| The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. | HELD_BMR155_KATHA_CONFLICT, HELD_CANCELLATION_ARITHMETIC_UNRESOLVED, HELD_CANCELLED_ACCOUNT, HELD_LEGACY_BMR_TMR_REFERENCE |
| `PDF-P14-BMR155-TMR1912-PLOT-1` | PROPERTY | {"plot_raw":"২১৩/এ","plot_number":"213","block_raw":"এ","status_raw":"CANCELLED (বাতিল stamp)","katha_raw":"8 (চার)"} | {"plot_number":"213/এ","size":null,"size_unit":"কাঠা","price":null} | {"price":null} | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. \| The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. \| The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. \| The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. | HELD_BMR155_KATHA_CONFLICT, HELD_CANCELLATION_ARITHMETIC_UNRESOLVED, HELD_CANCELLED_ACCOUNT, HELD_LEGACY_BMR_TMR_REFERENCE, KATHA_CONFLICT_SIZE_NULL, WARN_KATHA_CONFLICT |
| `PDF-P14-BMR155-TMR1912` | BMR_HEADER | {"printed_bmr":"155","printed_tmr":"1912","printed_combined_raw":"155/1912","booking_date_raw":"10/08/05","katha_raw":"8 (চার)","source_printed_total_bdt":null,"covered_installments_raw":"2","document_type":"CANCELLED_TRANSFERRED_STATEMENT"} | {"bmr_number":"155/1912","bmr_date_iso":"2005-08-10","schedule_source":"LEGACY_PENDING","legacy_tmr_number":"1912","customer_ref":"PDF-P14-BMR155-TMR1912-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. \| The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. \| The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. \| The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. | HELD_BMR155_KATHA_CONFLICT, HELD_CANCELLATION_ARITHMETIC_UNRESOLVED, HELD_CANCELLED_ACCOUNT, HELD_LEGACY_BMR_TMR_REFERENCE, LEGACY_PENDING_SCHEDULE, WARN_CANCELLED_STAMP, WARN_KATHA_CONFLICT, WARN_SOURCE_ARITHMETIC_MISMATCH |
| `PDF-P14-BMR155-TMR1912-BOOKING` | BOOKING | {"booking_date_raw":"10/08/05","booking_amount_bdt":"20000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2005-08-10","booking_amount":"20000","booking_money_received":"0","property_ref":"PDF-P14-BMR155-TMR1912-PLOT-1","property_refs":["PDF-P14-BMR155-TMR1912-PLOT-1"]} | {"booking_term_bdt":"20000","booking_money_received_bdt":"0"} | The printed Western 8 conflicts with the Bengali চার (four), the same ambiguity as BMR 101; size remains null. \| The handwritten forfeiture 2,350 and refund 23,080 do not reconcile with the extracted inflows; cancellation/refund accounting needs manual review. \| The page carries a বাতিল (cancelled) stamp; cancellation cannot be applied through this import payload. \| The printed combined BMR/TMR reference must be preserved exactly; it is staged for the approved legacy-identifier path and is not applied here. | BOOKING_TERM_NOT_RECEIPT, HELD_BMR155_KATHA_CONFLICT, HELD_CANCELLATION_ARITHMETIC_UNRESOLVED, HELD_CANCELLED_ACCOUNT, HELD_LEGACY_BMR_TMR_REFERENCE, WARN_SOURCE_ARITHMETIC_MISMATCH |

### `PDF-P15-BMR1929` — HELD

| Ref | Entity | Source values | Normalized values | Financial | Disposition / reason | Flags |
|---|---|---|---|---|---|---|
| `PDF-P15-BMR1929-CUST` | CUSTOMER | {"full_name_bn":"মোহাম্মদ আবদুল করিম","relation_label_raw":"স্বামী/পিতা","relation_name_bn":"মোহাম্মদ জয়নাল আবেদীন","address_bn":"আল আমিন বাড়ীয়া মাদ্রাসা, থানা-চাঁদগাঁও, চট্টগ্রাম","phone_raw":null} | {"full_name":"মোহাম্মদ আবদুল করিম","father_name":"মোহাম্মদ জয়নাল আবেদীন","address":"আল আমিন বাড়ীয়া মাদ্রাসা, থানা-চাঁদগাঁও, চট্টগ্রাম","phone":null,"alternate_phone":null} | {} | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED |
| `PDF-P15-BMR1929-PLOT-1` | PROPERTY | {"plot_raw":"৮২/বি","plot_number":"82","block_raw":"বি","status_raw":null,"katha_raw":"০৪ কাঠা"} | {"plot_number":"82/বি","size":"4","size_unit":"কাঠা","price":null} | {"price":null} | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED |
| `PDF-P15-BMR1929` | BMR_HEADER | {"printed_bmr":"1929","printed_tmr":null,"printed_combined_raw":null,"booking_date_raw":"25/07/2005","katha_raw":"০৪ কাঠা","source_printed_total_bdt":null,"covered_installments_raw":"12","document_type":"TRANSFERRED_ACCOUNT_STATEMENT"} | {"bmr_number":"1929","bmr_date_iso":"2005-07-25","schedule_source":"LEGACY_PENDING","legacy_tmr_number":null,"customer_ref":"PDF-P15-BMR1929-CUST","project_ref":"IMPORT-PROJECT-01"} | {"source_printed_total_bdt":null} | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, LEGACY_PENDING_SCHEDULE, WARN_MISSING_INSTALLMENTS_13_50, WARN_NO_BOOKING_RECEIPT_ROW, WARN_TRANSFERRED_ACCOUNT |
| `PDF-P15-BMR1929-BOOKING` | BOOKING | {"booking_date_raw":"25/07/2005","booking_amount_bdt":"20000","payment_method_raw":null,"bank_raw":null,"cheque_raw":null} | {"booking_date_iso":"2005-07-25","booking_amount":"20000","booking_money_received":"0","property_ref":"PDF-P15-BMR1929-PLOT-1","property_refs":["PDF-P15-BMR1929-PLOT-1"]} | {"booking_term_bdt":"20000","booking_money_received_bdt":"0"} | Transferred account: the current owner, counterparty, transfer date, and any new TMR are not printed; ownership cannot be resolved from the source. | BOOKING_TERM_NOT_RECEIPT, HELD_TRANSFERRED_OWNERSHIP_UNRESOLVED, WARN_NO_BOOKING_RECEIPT_ROW |

## 3. Schedule rows (staging only)

| Ref | Account | Page | Range | Amount (BDT) | Method | Reference | Bank | Date | IMR | Class | Disposition | Source flags |
|---|---|---:|---|---:|---|---|---|---|---|---|---|---|
| `PDF-P01-R01` | `PDF-P01-BMR101` | 1 | 01 | 2800 | CHEQUE | 2080773 | Agrani Bank New Market | 01/01/05 | 01 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R02` | `PDF-P01-BMR101` | 1 | 02 | 2800 | CHEQUE | 2080873 | Agrani Bank New Market | 01/02/05 | 12 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R03` | `PDF-P01-BMR101` | 1 | 03 | 2800 | CHEQUE | 2080979 | Agrani Bank New Market | 02/03/05 | 50 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R04` | `PDF-P01-BMR101` | 1 | 04 | 2800 | CHEQUE | 2281409 | Agrani Bank New Market | 23/08/05 | 88 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R05` | `PDF-P01-BMR101` | 1 | 05 | 2800 | CHEQUE | 2281508 | Agrani Bank New Market | 05/09/05 | 165 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R06` | `PDF-P01-BMR101` | 1 | 06 | 2800 | CHEQUE | 2281675 | Agrani Bank New Market | 08/06/05 | 299 | WRITTEN_INSTALLMENT_TERM | HELD | date_out_of_order |
| `PDF-P01-R07` | `PDF-P01-BMR101` | 1 | 07 | 2800 | CHEQUE | 2281762 | Agrani Bank New Market | 08/07/05 | 420 | WRITTEN_INSTALLMENT_TERM | HELD | date_out_of_order |
| `PDF-P01-R08` | `PDF-P01-BMR101` | 1 | 08 | 2800 | CHEQUE | 2408865 | Agrani Bank New Market | 28/03/05 | 487 | WRITTEN_INSTALLMENT_TERM | HELD | date_out_of_order |
| `PDF-P01-R09` | `PDF-P01-BMR101` | 1 | 09 | 2800 | CHEQUE | 0240849 | Agrani Bank New Market | 05/09/05 | 628 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R10` | `PDF-P01-BMR101` | 1 | 10 | 2800 | CHEQUE | 02403070 | Agrani Bank New Market | 08/10/05 | 1016 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R11` | `PDF-P01-BMR101` | 1 | 11 | 2800 | CHEQUE | 2403149 | Agrani Bank New Market | 02/11/05 | 1199 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R12` | `PDF-P01-BMR101` | 1 | 12 | 2800 | CHEQUE | 2403238 | Agrani Bank New Market | 05/12/05 | 1409 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R13` | `PDF-P01-BMR101` | 1 | 13 | 2800 | CHEQUE | 2403334 | Agrani Bank New Market | 02/01/06 | 1602 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R14` | `PDF-P01-BMR101` | 1 | 14 | 2800 | CHEQUE | — | Agrani Bank New Market | 06/02/06 | 1795 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R15` | `PDF-P01-BMR101` | 1 | 15 | 2800 | CHEQUE | 2490118 | Agrani Bank New Market | 08/03/06 | 1963 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R16` | `PDF-P01-BMR101` | 1 | 16 | 2800 | CHEQUE | 2492215 | Agrani Bank New Market | 02/08/06 | 2158 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R17` | `PDF-P01-BMR101` | 1 | 17 | 2800 | CHEQUE | 2492340 | Agrani Bank New Market | 30/08/06 | 2326 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R18` | `PDF-P01-BMR101` | 1 | 18 | 2800 | CHEQUE | 2610019 | Agrani Bank New Market | 06/06/06 | 2526 | WRITTEN_INSTALLMENT_TERM | HELD | date_out_of_order |
| `PDF-P01-R19` | `PDF-P01-BMR101` | 1 | 19 | 2800 | CHEQUE | 2610140 | Agrani Bank New Market | 05/07/06 | 2668 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R20` | `PDF-P01-BMR101` | 1 | 20 | 2800 | CHEQUE | 2610169 | Agrani Bank New Market | 07/08/06 | 2872 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R21` | `PDF-P01-BMR101` | 1 | 21 | 2800 | CHEQUE | 2781305 | Agrani Bank New Market | 02/09/06 | 2956 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P01-R22` | `PDF-P01-BMR101` | 1 | 22 | 2800 | CHEQUE | 2781397 | Agrani Bank New Market | 03/10/06 | 3112 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R01` | `PDF-P01-BMR101` | 2 | 23 | 2800 | CHEQUE | 3711706 | Agrani Bank New Market | 05/11/06 | 3281 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R02` | `PDF-P01-BMR101` | 2 | 24 | 2800 | CHEQUE | — | Agrani Bank New Market | 02/12/06 | 3376 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R03` | `PDF-P01-BMR101` | 2 | 25 | 2800 | CHEQUE | — | Agrani Bank New Market | — | 3405 | WRITTEN_INSTALLMENT_TERM | HELD | missing_date |
| `PDF-P02-R04` | `PDF-P01-BMR101` | 2 | 26-29 | 11200 | CHEQUE | 2942649 | Agrani Bank New Market | — | 3622 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range, missing_date |
| `PDF-P02-R05` | `PDF-P01-BMR101` | 2 | 30-31 | 5600 | CASH | — | Agrani Bank New Market | 16/06/07 | 4108 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range |
| `PDF-P02-R06` | `PDF-P01-BMR101` | 2 | 32-34 | 8400 | CASH | — | Agrani Bank New Market | 1/08/07 | 4231 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range |
| `PDF-P02-R07` | `PDF-P01-BMR101` | 2 | 35 | 2800 | CASH | — | Agrani Bank New Market | 03/11/07 | 4318 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R08` | `PDF-P01-BMR101` | 2 | 36 | 2800 | CASH | — | Agrani Bank New Market | 24/01/08 | 4458 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R09` | `PDF-P01-BMR101` | 2 | 37 | 2800 | CASH | — | Agrani Bank New Market | 23/02/08 | 4486 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R10` | `PDF-P01-BMR101` | 2 | 38 | 2800 | CASH | — | Agrani Bank New Market | 03/05/08 | 4576 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R11` | `PDF-P01-BMR101` | 2 | 39 | 2800 | CASH | — | Agrani Bank New Market | 05/07/08 | 4575 | WRITTEN_INSTALLMENT_TERM | HELD | imr_not_monotonic |
| `PDF-P02-R12` | `PDF-P01-BMR101` | 2 | 40 | 2800 | CASH | — | Agrani Bank New Market | 30/08/08 | 4725 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P02-R13` | `PDF-P01-BMR101` | 2 | 41 | 2600 | UNSPECIFIED | — | — | — | 5120 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P02-R14` | `PDF-P01-BMR101` | 2 | 42 | 2600 | UNSPECIFIED | — | — | — | 6444 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P02-R15` | `PDF-P01-BMR101` | 2 | 43 | 2600 | UNSPECIFIED | — | — | — | 6486 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P02-R16` | `PDF-P01-BMR101` | 2 | 44 | 2600 | UNSPECIFIED | — | — | — | 7082 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P02-R17` | `PDF-P01-BMR101` | 2 | 45 | 2600 | UNSPECIFIED | — | — | — | 7186 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P02-R18` | `PDF-P01-BMR101` | 2 | 46-47 | 4200 | UNSPECIFIED | — | — | — | 7296 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, grouped_range |
| `PDF-P02-R19` | `PDF-P01-BMR101` | 2 | 48-49 | 4200 | UNSPECIFIED | — | — | — | 7480 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, grouped_range |
| `PDF-P02-R20` | `PDF-P01-BMR101` | 2 | 50 | 2600 | UNSPECIFIED | — | — | — | 7609 | WRITTEN_INSTALLMENT_TERM | HELD | handwritten, bengali_digits, amount_differs_from_2800 |
| `PDF-P03-R01` | `PDF-P03-BMR105` | 3 | 01 | 2100 | CASH | — | — | 10/12/08 | 06 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R02` | `PDF-P03-BMR105` | 3 | 02 | 2100 | CASH | — | — | 12/02/09 | 19 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R03` | `PDF-P03-BMR105` | 3 | 03 | 2100 | CASH | — | — | 18/03/09 | 49 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R04` | `PDF-P03-BMR105` | 3 | 04 | 2100 | CASH | — | — | 19/08/09 | 111 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R05` | `PDF-P03-BMR105` | 3 | 05 | 2100 | CASH | — | — | 19/09/09 | 205 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R06` | `PDF-P03-BMR105` | 3 | 06 | 2100 | CASH | — | — | 19/05/09 | 304 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P03-R07` | `PDF-P03-BMR105` | 3 | 07 | 2100 | CASH | — | — | 29/06/09 | 424 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R08` | `PDF-P03-BMR105` | 3 | 08 | 2100 | CASH | — | — | 23/08/09 | 724 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P03-R09` | `PDF-P03-BMR105` | 3 | 09 | 2100 | CASH | — | — | 28/09/09 | 938 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R10` | `PDF-P03-BMR105` | 3 | 10 | 2100 | CASH | — | — | 29/10/09 | 1129 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R11` | `PDF-P03-BMR105` | 3 | 11 | 2100 | CASH | — | — | 27/11/09 | 1306 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R12` | `PDF-P03-BMR105` | 3 | 12 | 2100 | CASH | — | — | 29/12/09 | 1481 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R13` | `PDF-P03-BMR105` | 3 | 13 | 2100 | CASH | — | — | 31/01/10 | 1650 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R14` | `PDF-P03-BMR105` | 3 | 14 | 2100 | CASH | — | — | 28/02/10 | 1809 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R15` | `PDF-P03-BMR105` | 3 | 15 | 2100 | CASH | — | — | 29/03/10 | 2102 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R16` | `PDF-P03-BMR105` | 3 | 16 | 2100 | CASH | — | — | 28/08/10 | 2268 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P03-R17` | `PDF-P03-BMR105` | 3 | 17 | 2100 | CASH | — | — | 28/09/10 | 2471 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R18` | `PDF-P03-BMR105` | 3 | 18 | 2100 | CASH | — | — | 28/05/10 | 2685 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P03-R19` | `PDF-P03-BMR105` | 3 | 19 | 2100 | CASH | — | — | 27/07/10 | 2815 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R20` | `PDF-P03-BMR105` | 3 | 20 | 2100 | CASH | — | — | 31/08/10 | 2945 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P03-R21` | `PDF-P03-BMR105` | 3 | 21 | 2100 | CASH | — | — | 28/09/10 | 3079 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R01` | `PDF-P03-BMR105` | 4 | 22 | 2100 | CASH | — | — | 31/10/07 | 3219 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R02` | `PDF-P03-BMR105` | 4 | 23 | 2100 | CASH | — | — | 28/11/07 | 3367 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R03` | `PDF-P03-BMR105` | 4 | 24 | 2100 | CASH | — | — | 30/12/07 | 3499 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R04` | `PDF-P03-BMR105` | 4 | 25 | 2100 | CASH | — | — | 28/01/08 | 3617 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R05` | `PDF-P03-BMR105` | 4 | 26 | 2100 | CASH | — | — | 26/02/08 | 3713 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R06` | `PDF-P03-BMR105` | 4 | 27 | 2100 | CASH | — | — | 27/03/08 | 3835 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R07` | `PDF-P03-BMR105` | 4 | 28 | 2100 | CASH | — | — | 28/04/08 | 3935 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R08` | `PDF-P03-BMR105` | 4 | 29 | 2100 | CASH | — | — | 31/05/08 | 4004 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R09` | `PDF-P03-BMR105` | 4 | 30 | 2100 | CASH | — | — | 30/06/08 | 4147 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R10` | `PDF-P03-BMR105` | 4 | 31 | 2100 | CASH | — | — | 30/07/08 | 4198 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R11` | `PDF-P03-BMR105` | 4 | 32 | 2100 | CASH | — | — | 01/09/08 | 4233 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P04-R12` | `PDF-P03-BMR105` | 4 | 33 | 2100 | CASH | — | — | 06/10/08 | 4280 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P04-R13` | `PDF-P03-BMR105` | 4 | 34 | 2100 | CASH | — | — | 12/11/08 | 4337 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P04-R14` | `PDF-P03-BMR105` | 4 | 35-36 | 4200 | CASH | — | — | 02/03/08 | 4419 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, date_out_of_order |
| `PDF-P04-R15` | `PDF-P03-BMR105` | 4 | 37 | 2100 | CASH | — | — | 08/02/08 | 4451 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P04-R16` | `PDF-P03-BMR105` | 4 | 38 | 2100 | CASH | — | — | 1/03/08 | 4517 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R17` | `PDF-P03-BMR105` | 4 | 39 | 2100 | CASH | — | — | 28/08/08 | 4572 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R18` | `PDF-P03-BMR105` | 4 | 40 | 2100 | CASH | — | — | 19/04/08 | 4599 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R19` | `PDF-P03-BMR105` | 4 | 41 | 2100 | CASH | — | — | 02/04/08 | 4615 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R20` | `PDF-P03-BMR105` | 4 | 42 | 2100 | CASH | — | — | 08/07/08 | 4670 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R21` | `PDF-P03-BMR105` | 4 | 43 | 2100 | CASH | — | — | 08/04/08 | 4690 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R22` | `PDF-P03-BMR105` | 4 | 44 | 2100 | CASH | — | — | 11/10/08 | 4791 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P04-R23` | `PDF-P03-BMR105` | 4 | 45 | 11 | UNSPECIFIED | — | — | 29.??.?? | 5017 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, amount_illegible, date_illegible |
| `PDF-P04-R24` | `PDF-P03-BMR105` | 4 | 46 | 11 | UNSPECIFIED | — | — | 20.2.?? | 2444 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, amount_illegible, date_illegible, imr_not_monotonic |
| `PDF-P04-R25` | `PDF-P03-BMR105` | 4 | 47 | 11 | UNSPECIFIED | — | — | ??.6.?? | 622 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, amount_illegible, date_illegible, imr_not_monotonic |
| `PDF-P04-R26` | `PDF-P03-BMR105` | 4 | 48 | 11 | UNSPECIFIED | — | — | 28.4.?? | 1720 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, amount_illegible, date_illegible, imr_not_monotonic |
| `PDF-P04-R27` | `PDF-P03-BMR105` | 4 | 49 | 11 | UNSPECIFIED | — | — | 4.10.?? | 2035 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, amount_illegible, date_illegible, imr_not_monotonic |
| `PDF-P05-R01` | `PDF-P05-BMR107` | 5 | 01-03 | 6000 | CHEQUE | 3509300 | Agrani Bank New Market | 07/02/05 | 16 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P05-R02` | `PDF-P05-BMR107` | 5 | 04 | 3000 | CASH | — | — | 02/03/05 | 52 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P05-R03` | `PDF-P05-BMR107` | 5 | 05-17 | 27000 | CASH | — | — | 01/08/05 | 595 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, amount_not_divisible_by_2100 |
| `PDF-P05-R04` | `PDF-P05-BMR107` | 5 | 18-26 | 19000 | CASH | — | — | 02/07/07 | 4151 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, amount_not_divisible_by_2100 |
| `PDF-P06-R01` | `PDF-P06-BMR111` | 6 | 01 | 4200 | CHEQUE | 1644962 | ইসলামী ব্যাংক সি.এড | 12/01/05 | 05 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P06-R02` | `PDF-P06-BMR111` | 6 | 02 | 4200 | CHEQUE | 1694963 | ইসলামী ব্যাংক সি.এড | 28/02/05 | 45 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P06-R03` | `PDF-P06-BMR111` | 6 | 03 | 4200 | CASH | — | ইসলামী ব্যাংক সি.এড | 06/08/05 | 95 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P06-R04` | `PDF-P06-BMR111` | 6 | 04 | 4200 | CASH | — | ইসলামী ব্যাংক সি.এড | 16/05/05 | 200 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P06-R05` | `PDF-P06-BMR111` | 6 | 05 | 4200 | CASH | — | ইসলামী ব্যাংক সি.এড | 09/08/05 | 533 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P06-R06` | `PDF-P06-BMR111` | 6 | 06 | 4200 | CASH | — | ইসলামী ব্যাংক সি.এড | — | — | WRITTEN_INSTALLMENT_TERM | HELD | missing_date, missing_imr |
| `PDF-P06-R07` | `PDF-P06-BMR111` | 6 | 07 | 4200 | CASH | — | ইসলামী ব্যাংক সি.এড | — | — | WRITTEN_INSTALLMENT_TERM | HELD | missing_date, missing_imr |
| `PDF-P06-R08` | `PDF-P06-BMR111` | 6 | 08-10 | 12600 | CASH | — | ইসলামী ব্যাংক সি.এড | 20/11/05 | 1276 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range |
| `PDF-P06-R09` | `PDF-P06-BMR111` | 6 | 11-13 | 12600 | CASH | — | ইসলামী ব্যাংক সি.এড | 12/03/06 | 2082 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range |
| `PDF-P06-R10` | `PDF-P06-BMR111` | 6 | 14-16 | 12600 | CASH | — | ইসলামী ব্যাংক সি.এড | 27/06/06 | 2699/2708 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range, imr_ambiguous |
| `PDF-P06-R11` | `PDF-P06-BMR111` | 6 | 17-50 | 54600 | UNSPECIFIED | — | ইসলামী ব্যাংক সি.এড | 07/12/10 | 3095 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range, range_amount_inconsistent, amount_not_divisible_by_4200 |
| `PDF-P07-R01` | `PDF-P07-BMR113` | 7 | 01 | 2100 | CASH | — | — | 27/01/05 | 09 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R02` | `PDF-P07-BMR113` | 7 | 02 | 2100 | CASH | — | — | 28/02/05 | 36 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R03` | `PDF-P07-BMR113` | 7 | 03 | 2100 | CASH | — | — | 30/03/05 | 83 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R04` | `PDF-P07-BMR113` | 7 | 04 | 2100 | CASH | — | — | 27/04/05 | 133 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R05` | `PDF-P07-BMR113` | 7 | 05 | 2100 | CASH | — | — | 30/05/05 | 261 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R06` | `PDF-P07-BMR113` | 7 | 06 | 2100 | CASH | — | — | 28/07/05 | 516 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R07` | `PDF-P07-BMR113` | 7 | 07 | 2100 | CASH | — | — | 28/07/05 | 517 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_date |
| `PDF-P07-R08` | `PDF-P07-BMR113` | 7 | 08 | 2100 | CASH | — | — | 22/08/05 | 712 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R09` | `PDF-P07-BMR113` | 7 | 09 | 2100 | CASH | — | — | 28/09/05 | 923 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R10` | `PDF-P07-BMR113` | 7 | 10 | 2100 | CASH | — | — | 29/10/05 | 1126 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R11` | `PDF-P07-BMR113` | 7 | 11-12 | 4200 | CASH | — | — | 02/01/06 | 1296 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R12` | `PDF-P07-BMR113` | 7 | 13-15 | 6300 | CASH | — | — | 28/03/06 | 2112 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R13` | `PDF-P07-BMR113` | 7 | 16-18 | 8400 | CASH | — | — | 26/08/06 | 2273 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, range_amount_inconsistent |
| `PDF-P07-R14` | `PDF-P07-BMR113` | 7 | 19 | 2100 | CASH | — | — | 12/08/06 | 2589 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P07-R15` | `PDF-P07-BMR113` | 7 | 20 | 2100 | CASH | — | — | 19/09/06 | 5052 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | imr_jump |
| `PDF-P07-R16` | `PDF-P07-BMR113` | 7 | 21 | 2100 | CASH | — | — | 10/10/06 | 5133 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R17` | `PDF-P07-BMR113` | 7 | 22 | 2100 | CASH | — | — | 31/12/06 | 5310 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P07-R18` | `PDF-P07-BMR113` | 7 | 23-24 | 4200 | CASH | — | — | 25/01/07 | 5610 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R19` | `PDF-P07-BMR113` | 7 | 25-26 | 4200 | CASH | — | — | 26/02/07 | 6922 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R20` | `PDF-P07-BMR113` | 7 | 27-29 | 6300 | CASH | — | — | 18/06/07 | 8226 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R21` | `PDF-P07-BMR113` | 7 | 30-31 | 4200 | CASH | — | — | 02/02/08 | 8886 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P07-R22` | `PDF-P07-BMR113` | 7 | 32-34 | 6300 | CASH | — | — | 28/06/08 | 8540 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, imr_not_monotonic |
| `PDF-P07-R23` | `PDF-P07-BMR113` | 7 | 35-38 | 8400 | UNSPECIFIED | — | — | 25/12/?? | 9679 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_illegible |
| `PDF-P07-R24` | `PDF-P07-BMR113` | 7 | 39-42 | 8400 | UNSPECIFIED | — | — | 29/12/?? | 9084 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_illegible, imr_not_monotonic |
| `PDF-P07-R25` | `PDF-P07-BMR113` | 7 | CHEQUE-NOTE-1 | 25000 | CHEQUE | 9226483 | UCBL | 25/12/?? | — | OUTSIDE_TABLE_CHEQUE_NOTE | STAGED_ONLY | outside_table, handwritten, date_illegible |
| `PDF-P07-R26` | `PDF-P07-BMR113` | 7 | CHEQUE-NOTE-2 | 25000 | CHEQUE | 02828482 | UCBL | 02/02/08 | — | OUTSIDE_TABLE_CHEQUE_NOTE | STAGED_ONLY | outside_table, handwritten |
| `PDF-P08-R01` | `PDF-P08-BMR114` | 8 | 01 | 2100 | CASH | — | — | 27/01/05 | 10 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R02` | `PDF-P08-BMR114` | 8 | 02 | 2100 | CASH | — | — | 28/02/05 | 37 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R03` | `PDF-P08-BMR114` | 8 | 03 | 2100 | CASH | — | — | 30/03/05 | 84 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R04` | `PDF-P08-BMR114` | 8 | 04 | 2100 | CASH | — | — | 27/04/05 | 135 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R05` | `PDF-P08-BMR114` | 8 | 05 | 2100 | CASH | — | — | 30/05/05 | 262 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R06` | `PDF-P08-BMR114` | 8 | 06 | 2100 | CASH | — | — | 28/07/05 | 518 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R07` | `PDF-P08-BMR114` | 8 | 07 | 2100 | CASH | — | — | 28/07/05 | 519 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_date |
| `PDF-P08-R08` | `PDF-P08-BMR114` | 8 | 08 | 2100 | CASH | — | — | 22/08/05 | 716 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R09` | `PDF-P08-BMR114` | 8 | 09 | 2100 | CASH | — | — | 28/09/05 | 960 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R10` | `PDF-P08-BMR114` | 8 | 10 | 2100 | CASH | — | — | 29/10/05 | 1129 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R11` | `PDF-P08-BMR114` | 8 | 11-12 | 4200 | CASH | — | — | 02/01/06 | 1297 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P08-R12` | `PDF-P08-BMR114` | 8 | 13-15 | 6300 | CASH | — | — | 28/03/06 | 2113 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P08-R13` | `PDF-P08-BMR114` | 8 | 16-18 | 6300 | CASH | — | — | 26/08/06 | 2273 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P08-R14` | `PDF-P08-BMR114` | 8 | 19 | 2100 | CASH | — | — | 09/05/06 | 2589 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order, imr_shared_with_BMR113 |
| `PDF-P08-R15` | `PDF-P08-BMR114` | 8 | 20 | 2100 | CASH | — | — | 12/08/06 | 2688 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R16` | `PDF-P08-BMR114` | 8 | 21 | 2100 | CASH | — | — | 19/09/06 | 6053 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | imr_jump |
| `PDF-P08-R17` | `PDF-P08-BMR114` | 8 | 22 | 2100 | CASH | — | — | 10/10/06 | 6138 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P08-R18` | `PDF-P08-BMR114` | 8 | 23-24 | 4200 | CASH | — | — | 25/01/07 | 6611 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P08-R19` | `PDF-P08-BMR114` | 8 | 25-26 | 4200 | CASH | — | — | 26/02/07 | 4123 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, imr_not_monotonic |
| `PDF-P08-R20` | `PDF-P08-BMR114` | 8 | 27-29 | 6300 | CASH | — | — | 18/06/07 | 4117 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, imr_not_monotonic |
| `PDF-P08-R21` | `PDF-P08-BMR114` | 8 | 30-31 | 4200 | CASH | — | — | 02/02/08 | 4851 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P08-R22` | `PDF-P08-BMR114` | 8 | 32-34 | 6300 | CASH | — | — | 28/06/08 | 4561 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, imr_not_monotonic |
| `PDF-P08-R23` | `PDF-P08-BMR114` | 8 | 35-36 | 8400 | UNSPECIFIED | — | — | 25/12/?? | 290 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, range_amount_inconsistent, date_illegible |
| `PDF-P08-R24` | `PDF-P08-BMR114` | 8 | 37-45 | 25600 | UNSPECIFIED | — | — | 26/06/10 | 2278 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, amount_not_divisible_by_2100 |
| `PDF-P09-R01` | `PDF-P09-BMR115` | 9 | 01 | 4200 | CHEQUE | 026339 | বাংলাদেশ কৃষি ব্যাংক | 12/01/05 | 04 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P09-R02` | `PDF-P09-BMR115` | 9 | 02 | 4200 | CHEQUE | 2851861 | বাংলাদেশ কৃষি ব্যাংক | 28/02/05 | 43 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P09-R03` | `PDF-P09-BMR115` | 9 | 03 | 4200 | CHEQUE | — | বাংলাদেশ কৃষি ব্যাংক | 28/02/05 | 43 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_imr, duplicate_date, missing_cheque |
| `PDF-P09-R04` | `PDF-P09-BMR115` | 9 | 04 | 4200 | CHEQUE | — | বাংলাদেশ কৃষি ব্যাংক | 11/05/05 | 171 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | missing_cheque |
| `PDF-P09-R05` | `PDF-P09-BMR115` | 9 | 05 | 4200 | CHEQUE | 2851863 | বাংলাদেশ কৃষি ব্যাংক | 12/06/05 | 321 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P09-R06` | `PDF-P09-BMR115` | 9 | 06 | 4200 | CHEQUE | 7899402 | বাংলাদেশ কৃষি ব্যাংক | 10/07/05 | 456 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P09-R07` | `PDF-P09-BMR115` | 9 | 07 | 4200 | CHEQUE | — | সোনালী ব্যাংক | 11/10/05 | 1060 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | missing_cheque |
| `PDF-P09-R08` | `PDF-P09-BMR115` | 9 | 08 | 4200 | CASH | — | — | 14/12/05 | 1481 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P09-R09` | `PDF-P09-BMR115` | 9 | 09 | 4200 | CASH | — | — | 18/12/05 | 1481 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_imr |
| `PDF-P09-R10` | `PDF-P09-BMR115` | 9 | 10-11 | 8400 | CASH | — | — | 03/05/06 | 2324 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P09-R11` | `PDF-P09-BMR115` | 9 | 12-15 | 16800 | CASH | — | — | 03/09/07 | 4234 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P09-R12` | `PDF-P09-BMR115` | 9 | 16-17 | 8400 | CASH | — | — | 10/09/08 | 4549 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P09-R13` | `PDF-P09-BMR115` | 9 | 18-20 | 12600 | UNSPECIFIED | — | — | 8.10.10 | 3636 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_ambiguous |
| `PDF-P09-R14` | `PDF-P09-BMR115` | 9 | 21-30 | 82000 | UNSPECIFIED | — | — | 28.10.10 | 3682 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, amount_not_divisible_by_4200 |
| `PDF-P10-R01` | `PDF-P10-BMR126` | 10 | 01 | 2800 | CASH | — | — | 17/02/05 | 25 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P10-R02` | `PDF-P10-BMR126` | 10 | 02 | 2800 | CASH | — | — | 22/04/05 | 721 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P10-R03` | `PDF-P10-BMR126` | 10 | 03 | 2800 | CASH | — | — | 12/03/06 | 2080 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P10-R04` | `PDF-P10-BMR126` | 10 | 04-05 | 5600 | CASH | — | — | 29/06/06 | 2680 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P10-R05` | `PDF-P10-BMR126` | 10 | 06-08 | 8400 | CASH | — | — | 27/08/06 | 2938 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P10-R06` | `PDF-P10-BMR126` | 10 | 09-11 | 8400 | CASH | — | — | 22/01/07 | 3602 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P10-R07` | `PDF-P10-BMR126` | 10 | 12-14 | 8400 | CASH | — | — | 19/02/09 | 3691 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P10-R08` | `PDF-P10-BMR126` | 10 | 15-17 | 8400 | CASH | — | — | 26/05/09 | 4009 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P10-R09` | `PDF-P10-BMR126` | 10 | 18-20 | 8400 | CASH | — | — | 19/08/08 | 4546 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, date_out_of_order |
| `PDF-P10-R10` | `PDF-P10-BMR126` | 10 | 21-22 | 5600 | UNSPECIFIED | — | — | 1.5.10 | 7176 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_ambiguous |
| `PDF-P10-R11` | `PDF-P10-BMR126` | 10 | 23 | 2800 | UNSPECIFIED | — | — | 20.2.10 | 8224 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_ambiguous |
| `PDF-P10-R12` | `PDF-P10-BMR126` | 10 | 24-27 | 11200 | UNSPECIFIED | — | — | 8.2.10 | 8248 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_ambiguous |
| `PDF-P10-R13` | `PDF-P10-BMR126` | 10 | 28-30 | 8400 | UNSPECIFIED | — | — | 2.6.20 | 8006 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_ambiguous |
| `PDF-P10-R14` | `PDF-P10-BMR126` | 10 | 31 | 2800 | UNSPECIFIED | — | — | 12.10.20 | 8762 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_ambiguous |
| `PDF-P10-R15` | `PDF-P10-BMR126` | 10 | 32 | 2800 | UNSPECIFIED | — | — | ??.2.?? | 8902 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_illegible |
| `PDF-P10-R16` | `PDF-P10-BMR126` | 10 | 33 | 2800 | UNSPECIFIED | — | — | ??.8.?? | 8940 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_illegible |
| `PDF-P10-R17` | `PDF-P10-BMR126` | 10 | 34 | 2800 | UNSPECIFIED | — | — | ??.10.?? | 8468 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_illegible, imr_not_monotonic |
| `PDF-P10-R18` | `PDF-P10-BMR126` | 10 | 35 | 2800 | UNSPECIFIED | — | — | ??.10.?? | 8462 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | handwritten, date_illegible, imr_not_monotonic |
| `PDF-P10-R19` | `PDF-P10-BMR126` | 10 | 36-40 | 14000 | UNSPECIFIED | — | — | 10.12.10 | 948 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_ambiguous |
| `PDF-P10-R20` | `PDF-P10-BMR126` | 10 | 41-44 | 11200 | UNSPECIFIED | — | — | ??.??.?? | 940 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, date_illegible |
| `PDF-P10-R21` | `PDF-P10-BMR126` | 10 | 45-50 | 16800 | UNSPECIFIED | — | — | 8.9.10 | 906 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten |
| `PDF-P10-R22` | `PDF-P10-BMR126` | 10 | CHEQUE-NOTE-1 | 20000 | CHEQUE | 2680202 | — | 8.9.?? | 906 | OUTSIDE_TABLE_CHEQUE_NOTE | STAGED_ONLY | outside_table, handwritten, imr_shared_with_row_45_50 |
| `PDF-P10-R23` | `PDF-P10-BMR126` | 10 | CHEQUE-NOTE-2 | 20000 | CHEQUE | 2680203 | — | 9.10.?? | 957 | OUTSIDE_TABLE_CHEQUE_NOTE | STAGED_ONLY | outside_table, handwritten |
| `PDF-P10-R24` | `PDF-P10-BMR126` | 10 | 35-DUPLICATE | 2800 | CASH | — | — | 12.9.?? | 8190 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_installment_label, handwritten |
| `PDF-P11-R01` | `PDF-P11-BMR127` | 11 | 01 | 2100 | CASH | — | — | 27/02/05 | 41 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P11-R02` | `PDF-P11-BMR127` | 11 | 02 | 2100 | CASH | — | — | 05/04/05 | 94 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P11-R03` | `PDF-P11-BMR127` | 11 | 03 | 2100 | CASH | — | — | 14/05/05 | 192 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P11-R04` | `PDF-P11-BMR127` | 11 | 04-05 | 4200 | CASH | — | — | 27/07/05 | 542 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R05` | `PDF-P11-BMR127` | 11 | 06-07 | 4200 | CASH | — | — | 12/09/05 | 860 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R06` | `PDF-P11-BMR127` | 11 | 08-09 | 4200 | CASH | — | — | 24/12/05 | 1523 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R07` | `PDF-P11-BMR127` | 11 | 10 | 2100 | CASH | — | — | 08/02/06 | 1805 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P11-R08` | `PDF-P11-BMR127` | 11 | 11-12 | 4200 | CASH | — | — | 10/04/06 | 2105 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R09` | `PDF-P11-BMR127` | 11 | 13-14 | 4200 | CASH | — | — | 06/06/06 | 2543 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R10` | `PDF-P11-BMR127` | 11 | 15-17 | 6300 | CASH | — | — | 10/09/06 | 3001 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R11` | `PDF-P11-BMR127` | 11 | 18 | 2100 | CASH | — | — | 17/10/06 | 3197 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P11-R12` | `PDF-P11-BMR127` | 11 | 19-21 | 8400 | CASH | — | — | 06/03/07 | 3736 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P11-R13` | `PDF-P11-BMR127` | 11 | 22-25 | 6300 | CASH | — | — | 13/06/07 | 4102 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, range_amount_inconsistent |
| `PDF-P12-R01` | `PDF-P12-BMR147` | 12 | 01 | 2800 | CHEQUE | 3382905 | ইসলামী ব্যাংক - সি টি এ | 24/02/05 | 55 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R02` | `PDF-P12-BMR147` | 12 | 02 | 2800 | CHEQUE | 3382907 | ইসলামী ব্যাংক - সি টি এ | 22/03/05 | 81 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R03` | `PDF-P12-BMR147` | 12 | 03 | 2800 | CHEQUE | 5543523 | ইসলামী ব্যাংক - সি টি এ | 12/05/05 | — | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | missing_imr |
| `PDF-P12-R04` | `PDF-P12-BMR147` | 12 | 04 | 2800 | CASH | — | — | 04/07/05 | 181 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R05` | `PDF-P12-BMR147` | 12 | 05-06 | 5600 | CHEQUE | 5543527 | ইসলামী ব্যাংক - সি টি এ | 02/08/05 | 430 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P12-R06` | `PDF-P12-BMR147` | 12 | 07 | 2800 | CHEQUE | 5543528 | ইসলামী ব্যাংক - সি টি এ | 18/09/05 | 601 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R07` | `PDF-P12-BMR147` | 12 | 08 | 2800 | CHEQUE | 6131961 | ইসলামী ব্যাংক - সি টি এ | 09/10/05 | 884 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R08` | `PDF-P12-BMR147` | 12 | 09 | 2800 | CASH | — | — | 05/12/05 | 1053 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R09` | `PDF-P12-BMR147` | 12 | 10 | 2800 | CASH | — | — | 08/01/06 | 1360 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R10` | `PDF-P12-BMR147` | 12 | 11 | 2800 | CASH | — | — | 15/03/06 | 1634 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R11` | `PDF-P12-BMR147` | 12 | 12-13 | 5600 | CHEQUE | 9623797 | ইসলামী ব্যাংক - সি টি এ | 13/08/06 | 2096 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range |
| `PDF-P12-R12` | `PDF-P12-BMR147` | 12 | 14-15 | 5600 | CHEQUE | 0902171 | ইসলামী ব্যাংক - সি টি এ | 31/05/06 | 2219 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, date_out_of_order |
| `PDF-P12-R13` | `PDF-P12-BMR147` | 12 | 16 | 2800 | CHEQUE | 0902174 | ইসলামী ব্যাংক - সি টি এ | 08/07/06 | 2497 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY |  |
| `PDF-P12-R14` | `PDF-P12-BMR147` | 12 | 17 | 2800 | CASH | — | — | 08/07/06 | 2687 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | duplicate_date |
| `PDF-P12-R15` | `PDF-P12-BMR147` | 12 | 18 | 2800 | CASH | — | — | 11/02/09 | 3633 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | date_out_of_order |
| `PDF-P12-R16` | `PDF-P12-BMR147` | 12 | 26-28 | 8500 | UNSPECIFIED | — | — | 28.10.10 | 8687 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, amount_not_divisible_by_2800, missing_range_19_25 |
| `PDF-P12-R17` | `PDF-P12-BMR147` | 12 | 29-30 | 3600 | UNSPECIFIED | — | — | 28.10.10 | 982 | WRITTEN_INSTALLMENT_TERM | STAGED_ONLY | grouped_range, handwritten, amount_not_divisible_by_2800 |
| `PDF-P12-R18` | `PDF-P12-BMR147` | 12 | CHEQUE-NOTE | 4000 | CHEQUE | — | — | 28.10.10 | 982 | OUTSIDE_TABLE_CHEQUE_NOTE | STAGED_ONLY | outside_table, handwritten, duplicate_imr |
| `PDF-P13-R01` | `PDF-P13-BMR315-TMR1908` | 13 | 01-04.5 | 25200 | CHEQUE | 1561533 | ইউ সি বি এল ব্যাংক লিমিটেড | 18/08/06 | 695 | WRITTEN_INSTALLMENT_TERM | HELD | fractional_installment, grouped_range |
| `PDF-P13-R02` | `PDF-P13-BMR315-TMR1908` | 13 | 05-06.5 | 33400 | CASH | — | — | — | 2369 | WRITTEN_INSTALLMENT_TERM | HELD | fractional_installment, grouped_range, missing_date |
| `PDF-P13-R03` | `PDF-P13-BMR315-TMR1908` | 13 | 12-20 | 50000 | CASH | — | — | — | 3952 | WRITTEN_INSTALLMENT_TERM | HELD | grouped_range, missing_range_7_11, source_note_400_short |
| `PDF-P14-R01` | `PDF-P14-BMR155-TMR1912` | 14 | 01 | 2800 | CASH | — | — | 02/05/06 | 2321 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P14-R02` | `PDF-P14-BMR155-TMR1912` | 14 | 02 | 2800 | CASH | — | — | 07/06/06 | 2549 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P14-R03` | `PDF-P14-BMR155-TMR1912` | 14 | FORFEITURE | 2350 | ADJUSTMENT | — | — | 29/3/?? | — | FORFEITURE_ADJUSTMENT | HELD | not_a_receipt, handwritten, 20_percent_forfeiture |
| `PDF-P14-R04` | `PDF-P14-BMR155-TMR1912` | 14 | REFUND | 23080 | REFUND | 7272608 | — | 29/3/?? | — | REFUND | HELD | not_a_receipt, handwritten, voucher_or_cheque |
| `PDF-P15-R01` | `PDF-P15-BMR1929` | 15 | 01 | 3200 | CHEQUE | 8161036 | জনতা ব্যাংক | 19/07/2005 | 495 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R02` | `PDF-P15-BMR1929` | 15 | 02 | 3200 | CHEQUE | 0265451 | জনতা ব্যাংক | 25/08/2005 | 739 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R03` | `PDF-P15-BMR1929` | 15 | 03 | 3200 | CHEQUE | 0265458 | জনতা ব্যাংক | 29/09/2005 | 980 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R04` | `PDF-P15-BMR1929` | 15 | 04 | 3200 | CHEQUE | 0265459 | জনতা ব্যাংক | 31/10/2005 | 1190 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R05` | `PDF-P15-BMR1929` | 15 | 05 | 3200 | CHEQUE | 9055312 | জনতা ব্যাংক | 22/11/2005 | 1298 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R06` | `PDF-P15-BMR1929` | 15 | 06 | 3200 | CHEQUE | 9055315 | জনতা ব্যাংক | 29/12/2005 | 1561 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R07` | `PDF-P15-BMR1929` | 15 | 07 | 3200 | CHEQUE | 9055319 | জনতা ব্যাংক | 29/01/2006 | 1725 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R08` | `PDF-P15-BMR1929` | 15 | 08 | 3200 | CHEQUE | 2842322 | জনতা ব্যাংক | 28/02/2006 | 1933 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R09` | `PDF-P15-BMR1929` | 15 | 09 | 3200 | CHEQUE | 2842326 | জনতা ব্যাংক | 29/03/2006 | 2120 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R10` | `PDF-P15-BMR1929` | 15 | 10 | 3200 | CHEQUE | 2842330 | জনতা ব্যাংক | 29/04/2006 | 2282 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R11` | `PDF-P15-BMR1929` | 15 | 11 | 3200 | CHEQUE | 8683343 | জনতা ব্যাংক | 28/05/2006 | 2482 | WRITTEN_INSTALLMENT_TERM | HELD |  |
| `PDF-P15-R12` | `PDF-P15-BMR1929` | 15 | 12 | 3200 | CHEQUE | 8683346 | জনতা ব্যাংক | 28/06/2006 | 2630 | WRITTEN_INSTALLMENT_TERM | HELD |  |

## 4. Full machine-readable register

- `g2-records.csv` — one row per record with source, normalized, financial, relationship, payload, and raw payload JSON.
- `g2-preview.json` — full preview object including canonical staging records.
