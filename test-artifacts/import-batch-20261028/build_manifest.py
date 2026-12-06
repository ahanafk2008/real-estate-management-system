import csv
import hashlib
import json
import os
from datetime import datetime, timezone
from decimal import Decimal

BASE = os.path.dirname(os.path.abspath(__file__))
PDF = r"C:\Users\User\Downloads\CamScanner 10-27-2026 00.12.pdf"

COMPANY_BN = "মিস ফালাহ প্রপার্টিজ (প্রা.) লি:"
COMPANY_EN = "MIS FALAH PROPERTIES (PVT.) LTD."
COMPANY_ADDRESS_BN = "প্রধান কার্যালয় কুম নং-০১, ৪র্থ তলা শাহ আমানত সিটি, কপোর্স সুপার মার্কেট, জুবলী রোড, চট্টগ্রাম। ফোন:- ৬১৪০৬৩"
REGISTRATION_BN = "রেজিস্ট্রেশন নং-চট্ট নং ৫৩০৯ অব ২০০৫ ইং"

ACCOUNTS = []


def row(rng, amount, page, method=None, ref=None, bank=None, date=None, imr=None, flags=None):
    return {
        "installment_range": rng,
        "amount_bdt": str(Decimal(amount)),
        "method_raw": method,
        "reference_raw": ref,
        "bank_raw": bank,
        "date_raw": date,
        "imr_raw": imr,
        "source_page": page,
        "flags": flags or [],
    }


def account(ref, pages, doc_type, name, relation, address, phone, bmr, tmr, booking_date,
            booking_amount, plots, katha_raw, rows, printed_total=None, extra=None):
    ACCOUNTS.append({
        "import_ref": ref,
        "source_pages": pages,
        "document_type": doc_type,
        "customer": {
            "full_name_bn": name,
            "relation_label_raw": relation[0],
            "relation_name_bn": relation[1],
            "address_bn": address,
            "phone_raw": phone,
        },
        "bmr": {
            "printed_bmr": bmr,
            "printed_tmr": tmr,
            "printed_combined_raw": None if tmr is None else f"{bmr}/{tmr}",
        },
        "booking": {
            "booking_date_raw": booking_date,
            "booking_amount_bdt": str(Decimal(booking_amount)),
            "payment_method_raw": None,
            "bank_raw": None,
            "cheque_raw": None,
        },
        "properties": plots,
        "katha_raw": katha_raw,
        "payment_rows": rows,
        "source_printed_total_bdt": None if printed_total is None else str(Decimal(printed_total)),
        "extra": extra or {},
    })


# --- BMR 101 (pages 1-2) -------------------------------------------------
p1_cheques = ["2080773", "2080873", "2080979", "2281409", "2281508", "2281675",
              "2281762", "2408865", "0240849", "02403070", "2403149", "2403238",
              "2403334", None, "2490118", "2492215", "2492340", "2610019",
              "2610140", "2610169", "2781305", "2781397"]
p1_dates = ["01/01/05", "01/02/05", "02/03/05", "23/08/05", "05/09/05", "08/06/05",
            "08/07/05", "28/03/05", "05/09/05", "08/10/05", "02/11/05", "05/12/05",
            "02/01/06", "06/02/06", "08/03/06", "02/08/06", "30/08/06", "06/06/06",
            "05/07/06", "07/08/06", "02/09/06", "03/10/06"]
p1_imrs = ["01", "12", "50", "88", "165", "299", "420", "487", "628", "1016", "1199",
           "1409", "1602", "1795", "1963", "2158", "2326", "2526", "2668", "2872", "2956", "3112"]
rows101 = []
for i in range(22):
    rows101.append(row(f"{i+1:02d}", "2800", 1, "CHEQUE", p1_cheques[i],
                       "Agrani Bank New Market" if i == 0 else "Agrani Bank New Market",
                       p1_dates[i], p1_imrs[i],
                       ["date_out_of_order"] if i in (5, 6, 7, 17) else []))
rows101 += [
    row("23", "2800", 2, "CHEQUE", "3711706", "Agrani Bank New Market", "05/11/06", "3281"),
    row("24", "2800", 2, "CHEQUE", None, "Agrani Bank New Market", "02/12/06", "3376"),
    row("25", "2800", 2, "CHEQUE", None, "Agrani Bank New Market", None, "3405", ["missing_date"]),
    row("26-29", "11200", 2, "CHEQUE", "2942649", "Agrani Bank New Market", None, "3622", ["grouped_range", "missing_date"]),
    row("30-31", "5600", 2, "CASH", None, "Agrani Bank New Market", "16/06/07", "4108", ["grouped_range"]),
    row("32-34", "8400", 2, "CASH", None, "Agrani Bank New Market", "1/08/07", "4231", ["grouped_range"]),
    row("35", "2800", 2, "CASH", None, "Agrani Bank New Market", "03/11/07", "4318"),
    row("36", "2800", 2, "CASH", None, "Agrani Bank New Market", "24/01/08", "4458"),
    row("37", "2800", 2, "CASH", None, "Agrani Bank New Market", "23/02/08", "4486"),
    row("38", "2800", 2, "CASH", None, "Agrani Bank New Market", "03/05/08", "4576"),
    row("39", "2800", 2, "CASH", None, "Agrani Bank New Market", "05/07/08", "4575", ["imr_not_monotonic"]),
    row("40", "2800", 2, "CASH", None, "Agrani Bank New Market", "30/08/08", "4725"),
    row("41", "2600", 2, "UNSPECIFIED", None, None, None, "5120", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
    row("42", "2600", 2, "UNSPECIFIED", None, None, None, "6444", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
    row("43", "2600", 2, "UNSPECIFIED", None, None, None, "6486", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
    row("44", "2600", 2, "UNSPECIFIED", None, None, None, "7082", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
    row("45", "2600", 2, "UNSPECIFIED", None, None, None, "7186", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
    row("46-47", "4200", 2, "UNSPECIFIED", None, None, None, "7296", ["handwritten", "bengali_digits", "grouped_range"]),
    row("48-49", "4200", 2, "UNSPECIFIED", None, None, None, "7480", ["handwritten", "bengali_digits", "grouped_range"]),
    row("50", "2600", 2, "UNSPECIFIED", None, None, None, "7609", ["handwritten", "bengali_digits", "amount_differs_from_2800"]),
]
account("PDF-P01-BMR101", [1, 2], "FIRST_PACKAGE_STATEMENT",
        "মিসেস ইসমত আরা হাসনাত", ("স্বামী/পিতা", "আবু হাসনাত শহীদ"),
        "ফিরিঙ্গী বাজার, চট্টগ্রাম", "৬৩৮৬৩৮", "101", None, "01/12/04", "20000",
        [{"plot_raw": "৪৬/এ", "plot_number": "46", "block_raw": "এ", "status_raw": None}],
        "8 (চার)", rows101, printed_total="280800",
        extra={"booking_date_interpretation": "01/12/2004 (4-digit year not printed)",
               "katha_conflict": "Printed Western digit looks like 8, but the Bengali word reads চার (four).",
               "alternate_phone_raw": "০১৮১৯৭৩২৭৪১৭",
               "alternate_phone_note": "Handwritten above the header, outside the phone box. The boxed phone is ৬৩৮৬৩৮. Preserve both; confirm which is primary.",
               "phone_normalized": "638638",
               "header_flags": ["katha_conflict", "alternate_phone_handwritten"],
               "source_total_note": "Handwritten total ২৮০,৮০০ does not equal the extracted installment sum ১৩৬,০০০; it is likely the total contract price, not money received."})

# --- BMR 105 (pages 3-4) -------------------------------------------------
rows105 = []
p3_dates = ["10/12/08", "12/02/09", "18/03/09", "19/08/09", "19/09/09", "19/05/09",
            "29/06/09", "23/08/09", "28/09/09", "29/10/09", "27/11/09", "29/12/09",
            "31/01/10", "28/02/10", "29/03/10", "28/08/10", "28/09/10", "28/05/10",
            "27/07/10", "31/08/10", "28/09/10"]
p3_imrs = ["06", "19", "49", "111", "205", "304", "424", "724", "938", "1129", "1306",
           "1481", "1650", "1809", "2102", "2268", "2471", "2685", "2815", "2945", "3079"]
for i in range(21):
    rows105.append(row(f"{i+1:02d}", "2100", 3, "CASH", None, None, p3_dates[i], p3_imrs[i],
                       ["date_out_of_order"] if i in (5, 7, 15, 17) else []))
p4 = [
    ("22", "2100", "31/10/07", "3219"), ("23", "2100", "28/11/07", "3367"),
    ("24", "2100", "30/12/07", "3499"), ("25", "2100", "28/01/08", "3617"),
    ("26", "2100", "26/02/08", "3713"), ("27", "2100", "27/03/08", "3835"),
    ("28", "2100", "28/04/08", "3935"), ("29", "2100", "31/05/08", "4004"),
    ("30", "2100", "30/06/08", "4147"), ("31", "2100", "30/07/08", "4198"),
    ("32", "2100", "01/09/08", "4233"), ("33", "2100", "06/10/08", "4280"),
    ("34", "2100", "12/11/08", "4337"),
]
for rng, amt, dt, imr in p4:
    rows105.append(row(rng, amt, 4, "CASH", None, None, dt, imr,
                       ["date_out_of_order"] if rng in ("32", "33", "34", "35-36", "37") else []))
rows105 += [
    row("35-36", "4200", 4, "CASH", None, None, "02/03/08", "4419", ["grouped_range", "date_out_of_order"]),
    row("37", "2100", 4, "CASH", None, None, "08/02/08", "4451", ["date_out_of_order"]),
    row("38", "2100", 4, "CASH", None, None, "1/03/08", "4517"),
    row("39", "2100", 4, "CASH", None, None, "28/08/08", "4572"),
    row("40", "2100", 4, "CASH", None, None, "19/04/08", "4599"),
    row("41", "2100", 4, "CASH", None, None, "02/04/08", "4615"),
    row("42", "2100", 4, "CASH", None, None, "08/07/08", "4670"),
    row("43", "2100", 4, "CASH", None, None, "08/04/08", "4690"),
    row("44", "2100", 4, "CASH", None, None, "11/10/08", "4791"),
    row("45", "11", 4, "UNSPECIFIED", None, None, "29.??.??", "5017", ["handwritten", "amount_illegible", "date_illegible"]),
    row("46", "11", 4, "UNSPECIFIED", None, None, "20.2.??", "2444", ["handwritten", "amount_illegible", "date_illegible", "imr_not_monotonic"]),
    row("47", "11", 4, "UNSPECIFIED", None, None, "??.6.??", "622", ["handwritten", "amount_illegible", "date_illegible", "imr_not_monotonic"]),
    row("48", "11", 4, "UNSPECIFIED", None, None, "28.4.??", "1720", ["handwritten", "amount_illegible", "date_illegible", "imr_not_monotonic"]),
    row("49", "11", 4, "UNSPECIFIED", None, None, "4.10.??", "2035", ["handwritten", "amount_illegible", "date_illegible", "imr_not_monotonic"]),
]
account("PDF-P03-BMR105", [3, 4], "FIRST_PACKAGE_STATEMENT",
        "মো: রমজান আলী", ("স্বামী/পিতা", "হাজী সোলতান আহমদ"),
        "ও আর নিজাম রোড, চট্টগ্রাম", "01819626778", "105", None, "১০/১২/০৪", "15000",
        [{"plot_raw": "৩২৯/এ", "plot_number": "329", "block_raw": "এ", "status_raw": None}],
        "৩ (তিন)", rows105,
        extra={"missing_installments": "Rows 1-49 are present; installment 50 is absent.",
               "booking_amount_note": "Header reads ১৫,০০০ (15,000); an earlier working note said 12,000 and is corrected here."})

# --- BMR 107 (page 5) ----------------------------------------------------
rows107 = [
    row("01-03", "6000", 5, "CHEQUE", "3509300", "Agrani Bank New Market", "07/02/05", "16", ["grouped_range"]),
    row("04", "3000", 5, "CASH", None, None, "02/03/05", "52"),
    row("05-17", "27000", 5, "CASH", None, None, "01/08/05", "595", ["grouped_range", "amount_not_divisible_by_2100"]),
    row("18-26", "19000", 5, "CASH", None, None, "02/07/07", "4151", ["grouped_range", "amount_not_divisible_by_2100"]),
]
account("PDF-P05-BMR107", [5], "FIRST_PACKAGE_STATEMENT",
        "মো: মহসীন", ("স্বামী/পিতা", "ওয়াকিল আহমদ"),
        "দ: রাজানগর, দামাইর হাট", None, "107", None, "11/12/04", "15000",
        [{"plot_raw": "৩৮৮/এ", "plot_number": "388", "block_raw": "এ", "status_raw": None}],
        "৩ (তিন)", rows107,
        extra={"missing_installments": "Only rows 1-26 appear; installments 27-50 are absent.",
               "amount_note": "Installment amounts are variable (6000/3000/27000/19000), incompatible with REMS's one fixed installment_amount per BMR."})

# --- BMR 111 (page 6) ----------------------------------------------------
rows111 = [
    row("01", "4200", 6, "CHEQUE", "1644962", "ইসলামী ব্যাংক সি.এড", "12/01/05", "05"),
    row("02", "4200", 6, "CHEQUE", "1694963", "ইসলামী ব্যাংক সি.এড", "28/02/05", "45"),
    row("03", "4200", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "06/08/05", "95"),
    row("04", "4200", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "16/05/05", "200"),
    row("05", "4200", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "09/08/05", "533"),
    row("06", "4200", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", None, None, ["missing_date", "missing_imr"]),
    row("07", "4200", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", None, None, ["missing_date", "missing_imr"]),
    row("08-10", "12600", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "20/11/05", "1276", ["grouped_range"]),
    row("11-13", "12600", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "12/03/06", "2082", ["grouped_range"]),
    row("14-16", "12600", 6, "CASH", None, "ইসলামী ব্যাংক সি.এড", "27/06/06", "2699/2708", ["grouped_range", "imr_ambiguous"]),
    row("17-50", "54600", 6, "UNSPECIFIED", None, "ইসলামী ব্যাংক সি.এড", "07/12/10", "3095", ["grouped_range", "range_amount_inconsistent", "amount_not_divisible_by_4200"]),
]
account("PDF-P06-BMR111", [6], "FIRST_PACKAGE_STATEMENT",
        "আবুল হাশেম আজিজ", ("স্বামী/পিতা", "মো: আদ্দুর রহমান"),
        "রাঙ্গুনিয়া, কদমতলী, চট্টগ্রাম", "৬৬০৯৫২", "111", None, "13/12/04", "30000",
        [{"plot_raw": "এ/৩৯৮/৩৯৯/এ", "plot_number": "398, 399 (third 'এ' ambiguous)", "block_raw": "এ", "status_raw": None}],
        "০৬ (ছয়)", rows111,
        extra={"property_note": "Plot field 'এ/৩৯৮/৩৯৯/এ' contains two clear plot numbers and a trailing ambiguous 'এ'.",
               "range_note": "17-50 is 34 installments but 54,600 equals only 13 x 4,200; the range is inconsistent."})

# --- BMR 113 (page 7) ----------------------------------------------------
rows113 = [
    row("01", "2100", 7, "CASH", None, None, "27/01/05", "09"),
    row("02", "2100", 7, "CASH", None, None, "28/02/05", "36"),
    row("03", "2100", 7, "CASH", None, None, "30/03/05", "83"),
    row("04", "2100", 7, "CASH", None, None, "27/04/05", "133"),
    row("05", "2100", 7, "CASH", None, None, "30/05/05", "261"),
    row("06", "2100", 7, "CASH", None, None, "28/07/05", "516"),
    row("07", "2100", 7, "CASH", None, None, "28/07/05", "517", ["duplicate_date"]),
    row("08", "2100", 7, "CASH", None, None, "22/08/05", "712"),
    row("09", "2100", 7, "CASH", None, None, "28/09/05", "923"),
    row("10", "2100", 7, "CASH", None, None, "29/10/05", "1126"),
    row("11-12", "4200", 7, "CASH", None, None, "02/01/06", "1296", ["grouped_range"]),
    row("13-15", "6300", 7, "CASH", None, None, "28/03/06", "2112", ["grouped_range"]),
    row("16-18", "8400", 7, "CASH", None, None, "26/08/06", "2273", ["grouped_range", "range_amount_inconsistent"]),
    row("19", "2100", 7, "CASH", None, None, "12/08/06", "2589", ["date_out_of_order"]),
    row("20", "2100", 7, "CASH", None, None, "19/09/06", "5052", ["imr_jump"]),
    row("21", "2100", 7, "CASH", None, None, "10/10/06", "5133"),
    row("22", "2100", 7, "CASH", None, None, "31/12/06", "5310"),
    row("23-24", "4200", 7, "CASH", None, None, "25/01/07", "5610", ["grouped_range"]),
    row("25-26", "4200", 7, "CASH", None, None, "26/02/07", "6922", ["grouped_range"]),
    row("27-29", "6300", 7, "CASH", None, None, "18/06/07", "8226", ["grouped_range"]),
    row("30-31", "4200", 7, "CASH", None, None, "02/02/08", "8886", ["grouped_range"]),
    row("32-34", "6300", 7, "CASH", None, None, "28/06/08", "8540", ["grouped_range", "imr_not_monotonic"]),
    row("35-38", "8400", 7, "UNSPECIFIED", None, None, "25/12/??", "9679", ["grouped_range", "handwritten", "date_illegible"]),
    row("39-42", "8400", 7, "UNSPECIFIED", None, None, "29/12/??", "9084", ["grouped_range", "handwritten", "date_illegible", "imr_not_monotonic"]),
    row("CHEQUE-NOTE-1", "25000", 7, "CHEQUE", "9226483", "UCBL", "25/12/??", None, ["outside_table", "handwritten", "date_illegible"]),
    row("CHEQUE-NOTE-2", "25000", 7, "CHEQUE", "02828482", "UCBL", "02/02/08", None, ["outside_table", "handwritten"]),
]
account("PDF-P07-BMR113", [7], "FIRST_PACKAGE_STATEMENT",
        "মো: আনোয়ারুল আলম চৌধুরী", ("স্বামী/পিতা", "মৃত শাহআলম চৌধুরী"),
        "রাজানগর, দামাইরহাট, রাঙ্গুনিয়া", "01818-017603", "113", None, "14/12/04", "15000",
        [{"plot_raw": "এ/৪১২", "plot_number": "412", "block_raw": "এ", "status_raw": None}],
        "০৩ (তিন)", rows113,
        extra={"missing_installments": "Rows stop at 42; installments 43-50 are absent.",
               "cheque_note": "Two separate UCBL cheques of 25,000 each are written below the table; their relationship to installment rows is not stated."})

# --- BMR 114 (page 8) ----------------------------------------------------
rows114 = [
    row("01", "2100", 8, "CASH", None, None, "27/01/05", "10"),
    row("02", "2100", 8, "CASH", None, None, "28/02/05", "37"),
    row("03", "2100", 8, "CASH", None, None, "30/03/05", "84"),
    row("04", "2100", 8, "CASH", None, None, "27/04/05", "135"),
    row("05", "2100", 8, "CASH", None, None, "30/05/05", "262"),
    row("06", "2100", 8, "CASH", None, None, "28/07/05", "518"),
    row("07", "2100", 8, "CASH", None, None, "28/07/05", "519", ["duplicate_date"]),
    row("08", "2100", 8, "CASH", None, None, "22/08/05", "716"),
    row("09", "2100", 8, "CASH", None, None, "28/09/05", "960"),
    row("10", "2100", 8, "CASH", None, None, "29/10/05", "1129"),
    row("11-12", "4200", 8, "CASH", None, None, "02/01/06", "1297", ["grouped_range"]),
    row("13-15", "6300", 8, "CASH", None, None, "28/03/06", "2113", ["grouped_range"]),
    row("16-18", "6300", 8, "CASH", None, None, "26/08/06", "2273", ["grouped_range"]),
    row("19", "2100", 8, "CASH", None, None, "09/05/06", "2589", ["date_out_of_order", "imr_shared_with_BMR113"]),
    row("20", "2100", 8, "CASH", None, None, "12/08/06", "2688"),
    row("21", "2100", 8, "CASH", None, None, "19/09/06", "6053", ["imr_jump"]),
    row("22", "2100", 8, "CASH", None, None, "10/10/06", "6138"),
    row("23-24", "4200", 8, "CASH", None, None, "25/01/07", "6611", ["grouped_range"]),
    row("25-26", "4200", 8, "CASH", None, None, "26/02/07", "4123", ["grouped_range", "imr_not_monotonic"]),
    row("27-29", "6300", 8, "CASH", None, None, "18/06/07", "4117", ["grouped_range", "imr_not_monotonic"]),
    row("30-31", "4200", 8, "CASH", None, None, "02/02/08", "4851", ["grouped_range"]),
    row("32-34", "6300", 8, "CASH", None, None, "28/06/08", "4561", ["grouped_range", "imr_not_monotonic"]),
    row("35-36", "8400", 8, "UNSPECIFIED", None, None, "25/12/??", "290", ["grouped_range", "handwritten", "range_amount_inconsistent", "date_illegible"]),
    row("37-45", "25600", 8, "UNSPECIFIED", None, None, "26/06/10", "2278", ["grouped_range", "handwritten", "amount_not_divisible_by_2100"]),
]
account("PDF-P08-BMR114", [8], "FIRST_PACKAGE_STATEMENT",
        "মিসেস ছেনোয়ারা বেগম", ("স্বামী/পিতা", "আলহাজ্ব জাহাঙ্গীর আলম"),
        "হালিমপুর, ঠাকুরছড়া, রাঙ্গুনিয়া", "01819-646547", "114", None, "14/12/04", "15000",
        [{"plot_raw": "এ/৪১১", "plot_number": "411", "block_raw": "এ", "status_raw": None}],
        "০৩ (তিন)", rows114,
        extra={"missing_installments": "Rows 1-45 are present; installments 46-50 are absent.",
               "range_note": "35-36 with 8,400 is internally inconsistent; the range may actually be 35-38."})

# --- BMR 115 (page 9) ----------------------------------------------------
rows115 = [
    row("01", "4200", 9, "CHEQUE", "026339", "বাংলাদেশ কৃষি ব্যাংক", "12/01/05", "04"),
    row("02", "4200", 9, "CHEQUE", "2851861", "বাংলাদেশ কৃষি ব্যাংক", "28/02/05", "43"),
    row("03", "4200", 9, "CHEQUE", None, "বাংলাদেশ কৃষি ব্যাংক", "28/02/05", "43", ["duplicate_imr", "duplicate_date", "missing_cheque"]),
    row("04", "4200", 9, "CHEQUE", None, "বাংলাদেশ কৃষি ব্যাংক", "11/05/05", "171", ["missing_cheque"]),
    row("05", "4200", 9, "CHEQUE", "2851863", "বাংলাদেশ কৃষি ব্যাংক", "12/06/05", "321"),
    row("06", "4200", 9, "CHEQUE", "7899402", "বাংলাদেশ কৃষি ব্যাংক", "10/07/05", "456"),
    row("07", "4200", 9, "CHEQUE", None, "সোনালী ব্যাংক", "11/10/05", "1060", ["missing_cheque"]),
    row("08", "4200", 9, "CASH", None, None, "14/12/05", "1481"),
    row("09", "4200", 9, "CASH", None, None, "18/12/05", "1481", ["duplicate_imr"]),
    row("10-11", "8400", 9, "CASH", None, None, "03/05/06", "2324", ["grouped_range"]),
    row("12-15", "16800", 9, "CASH", None, None, "03/09/07", "4234", ["grouped_range"]),
    row("16-17", "8400", 9, "CASH", None, None, "10/09/08", "4549", ["grouped_range"]),
    row("18-20", "12600", 9, "UNSPECIFIED", None, None, "8.10.10", "3636", ["grouped_range", "handwritten", "date_ambiguous"]),
    row("21-30", "82000", 9, "UNSPECIFIED", None, None, "28.10.10", "3682", ["grouped_range", "handwritten", "amount_not_divisible_by_4200"]),
]
account("PDF-P09-BMR115", [9], "FIRST_PACKAGE_STATEMENT",
        "মো: খোরশেদ আলম", ("স্বামী/পিতা", "মাষ্টার নবীর হোসেন"),
        "রাজানগর, রাঙ্গুনিয়া, দামাইরহাট", "01819-336142", "115", None, "14/12/04", "30000",
        [{"plot_raw": "এ/৪০২,৪০৩", "plot_number": "402, 403", "block_raw": "এ", "status_raw": None}],
        "০৬ (ছয়)", rows115,
        extra={"missing_installments": "Rows 1-30 are present; installments 31-50 are absent.",
               "range_note": "21-30 totals 82,000, which is not a multiple of the 4,200 installment amount."})

# --- BMR 126 (page 10) ---------------------------------------------------
rows126 = [
    row("01", "2800", 10, "CASH", None, None, "17/02/05", "25"),
    row("02", "2800", 10, "CASH", None, None, "22/04/05", "721"),
    row("03", "2800", 10, "CASH", None, None, "12/03/06", "2080"),
    row("04-05", "5600", 10, "CASH", None, None, "29/06/06", "2680", ["grouped_range"]),
    row("06-08", "8400", 10, "CASH", None, None, "27/08/06", "2938", ["grouped_range"]),
    row("09-11", "8400", 10, "CASH", None, None, "22/01/07", "3602", ["grouped_range"]),
    row("12-14", "8400", 10, "CASH", None, None, "19/02/09", "3691", ["grouped_range"]),
    row("15-17", "8400", 10, "CASH", None, None, "26/05/09", "4009", ["grouped_range"]),
    row("18-20", "8400", 10, "CASH", None, None, "19/08/08", "4546", ["grouped_range", "date_out_of_order"]),
    row("21-22", "5600", 10, "UNSPECIFIED", None, None, "1.5.10", "7176", ["grouped_range", "handwritten", "date_ambiguous"]),
    row("23", "2800", 10, "UNSPECIFIED", None, None, "20.2.10", "8224", ["handwritten", "date_ambiguous"]),
    row("24-27", "11200", 10, "UNSPECIFIED", None, None, "8.2.10", "8248", ["grouped_range", "handwritten", "date_ambiguous"]),
    row("28-30", "8400", 10, "UNSPECIFIED", None, None, "2.6.20", "8006", ["grouped_range", "handwritten", "date_ambiguous"]),
    row("31", "2800", 10, "UNSPECIFIED", None, None, "12.10.20", "8762", ["handwritten", "date_ambiguous"]),
    row("32", "2800", 10, "UNSPECIFIED", None, None, "??.2.??", "8902", ["handwritten", "date_illegible"]),
    row("33", "2800", 10, "UNSPECIFIED", None, None, "??.8.??", "8940", ["handwritten", "date_illegible"]),
    row("34", "2800", 10, "UNSPECIFIED", None, None, "??.10.??", "8468", ["handwritten", "date_illegible", "imr_not_monotonic"]),
    row("35", "2800", 10, "UNSPECIFIED", None, None, "??.10.??", "8462", ["handwritten", "date_illegible", "imr_not_monotonic"]),
    row("36-40", "14000", 10, "UNSPECIFIED", None, None, "10.12.10", "948", ["grouped_range", "handwritten", "date_ambiguous"]),
    row("41-44", "11200", 10, "UNSPECIFIED", None, None, "??.??.??", "940", ["grouped_range", "handwritten", "date_illegible"]),
    row("45-50", "16800", 10, "UNSPECIFIED", None, None, "8.9.10", "906", ["grouped_range", "handwritten"]),
    row("CHEQUE-NOTE-1", "20000", 10, "CHEQUE", "2680202", None, "8.9.??", "906", ["outside_table", "handwritten", "imr_shared_with_row_45_50"]),
    row("CHEQUE-NOTE-2", "20000", 10, "CHEQUE", "2680203", None, "9.10.??", "957", ["outside_table", "handwritten"]),
    row("35-DUPLICATE", "2800", 10, "CASH", None, None, "12.9.??", "8190", ["duplicate_installment_label", "handwritten"]),
]
account("PDF-P10-BMR126", [10], "FIRST_PACKAGE_STATEMENT",
        "আলহাজ্ব নুরুল হুদা", ("স্বামী/পিতা", "মরহুম কোরবান আহমদ"),
        "উত্তর সত্তা, রাউজান", None, "126", None, "25/12/04", "20000",
        [{"plot_raw": "এ/৮৫", "plot_number": "85", "block_raw": "এ", "status_raw": None}],
        "০৪ (চার)", rows126,
        extra={"dense_handwriting": "Rows 21-50 and the two 20,000 cheques are handwritten and contain several ambiguous dates.",
               "duplicate_note": "Installment 35 appears twice (printed 2,800 cash plus a later handwritten 2,800). The two cheque notes share IMR 906 with row 45-50."})

# --- BMR 127 (page 11) ---------------------------------------------------
rows127 = [
    row("01", "2100", 11, "CASH", None, None, "27/02/05", "41"),
    row("02", "2100", 11, "CASH", None, None, "05/04/05", "94"),
    row("03", "2100", 11, "CASH", None, None, "14/05/05", "192"),
    row("04-05", "4200", 11, "CASH", None, None, "27/07/05", "542", ["grouped_range"]),
    row("06-07", "4200", 11, "CASH", None, None, "12/09/05", "860", ["grouped_range"]),
    row("08-09", "4200", 11, "CASH", None, None, "24/12/05", "1523", ["grouped_range"]),
    row("10", "2100", 11, "CASH", None, None, "08/02/06", "1805"),
    row("11-12", "4200", 11, "CASH", None, None, "10/04/06", "2105", ["grouped_range"]),
    row("13-14", "4200", 11, "CASH", None, None, "06/06/06", "2543", ["grouped_range"]),
    row("15-17", "6300", 11, "CASH", None, None, "10/09/06", "3001", ["grouped_range"]),
    row("18", "2100", 11, "CASH", None, None, "17/10/06", "3197"),
    row("19-21", "8400", 11, "CASH", None, None, "06/03/07", "3736", ["grouped_range"]),
    row("22-25", "6300", 11, "CASH", None, None, "13/06/07", "4102", ["grouped_range", "range_amount_inconsistent"]),
]
account("PDF-P11-BMR127", [11], "FIRST_PACKAGE_STATEMENT",
        "আব্দুল মালেক", ("স্বামী/পিতা", "মরহুম হাজী সোলতান আহমদ"),
        "রাজানগর, ধামাইরহাট, রাঙ্গুনিয়া", None, "127", None, "29/12/04", "15000",
        [{"plot_raw": "এ/৩৮৪", "plot_number": "384", "block_raw": "এ", "status_raw": None}],
        "০৩ (তিন)", rows127,
        extra={"missing_installments": "Rows 1-25 are present; installments 26-50 are absent.",
               "range_note": "22-25 is four installments but the amount 6,300 equals only three."})

# --- BMR 147 (page 12) ---------------------------------------------------
rows147 = [
    row("01", "2800", 12, "CHEQUE", "3382905", "ইসলামী ব্যাংক - সি টি এ", "24/02/05", "55"),
    row("02", "2800", 12, "CHEQUE", "3382907", "ইসলামী ব্যাংক - সি টি এ", "22/03/05", "81"),
    row("03", "2800", 12, "CHEQUE", "5543523", "ইসলামী ব্যাংক - সি টি এ", "12/05/05", None, ["missing_imr"]),
    row("04", "2800", 12, "CASH", None, None, "04/07/05", "181"),
    row("05-06", "5600", 12, "CHEQUE", "5543527", "ইসলামী ব্যাংক - সি টি এ", "02/08/05", "430", ["grouped_range"]),
    row("07", "2800", 12, "CHEQUE", "5543528", "ইসলামী ব্যাংক - সি টি এ", "18/09/05", "601"),
    row("08", "2800", 12, "CHEQUE", "6131961", "ইসলামী ব্যাংক - সি টি এ", "09/10/05", "884"),
    row("09", "2800", 12, "CASH", None, None, "05/12/05", "1053"),
    row("10", "2800", 12, "CASH", None, None, "08/01/06", "1360"),
    row("11", "2800", 12, "CASH", None, None, "15/03/06", "1634"),
    row("12-13", "5600", 12, "CHEQUE", "9623797", "ইসলামী ব্যাংক - সি টি এ", "13/08/06", "2096", ["grouped_range"]),
    row("14-15", "5600", 12, "CHEQUE", "0902171", "ইসলামী ব্যাংক - সি টি এ", "31/05/06", "2219", ["grouped_range", "date_out_of_order"]),
    row("16", "2800", 12, "CHEQUE", "0902174", "ইসলামী ব্যাংক - সি টি এ", "08/07/06", "2497"),
    row("17", "2800", 12, "CASH", None, None, "08/07/06", "2687", ["duplicate_date"]),
    row("18", "2800", 12, "CASH", None, None, "11/02/09", "3633", ["date_out_of_order"]),
    row("26-28", "8500", 12, "UNSPECIFIED", None, None, "28.10.10", "8687", ["grouped_range", "handwritten", "amount_not_divisible_by_2800", "missing_range_19_25"]),
    row("29-30", "3600", 12, "UNSPECIFIED", None, None, "28.10.10", "982", ["grouped_range", "handwritten", "amount_not_divisible_by_2800"]),
    row("CHEQUE-NOTE", "4000", 12, "CHEQUE", None, None, "28.10.10", "982", ["outside_table", "handwritten", "duplicate_imr"]),
]
account("PDF-P12-BMR147", [12], "FIRST_PACKAGE_STATEMENT",
        "কুলসুমা বেগম", ("স্বামী/পিতা", "মোশতাক"),
        "বাড়ি-৫৬৫ রোড-০৪, ব্লক-বি, চাঁদগাঁও আ/এ", "011212167", "147", None, "06/01/05", "20000",
        [{"plot_raw": "এ/১৭৮", "plot_number": "178", "block_raw": "এ", "status_raw": None}],
        "০৪ (চার)", rows147,
        extra={"missing_installments": "Rows 1-18 and handwritten rows 26-30 are present; installments 19-25 are absent.",
               "duplicate_note": "The 3,600 row and the 4,000 cheque note both use IMR 982."})

# --- BMR/TMR 315/1908 (page 13) -----------------------------------------
rows315 = [
    row("01-04.5", "25200", 13, "CHEQUE", "1561533", "ইউ সি বি এল ব্যাংক লিমিটেড", "18/08/06", "695", ["fractional_installment", "grouped_range"]),
    row("05-06.5", "33400", 13, "CASH", None, None, None, "2369", ["fractional_installment", "grouped_range", "missing_date"]),
    row("12-20", "50000", 13, "CASH", None, None, None, "3952", ["grouped_range", "missing_range_7_11", "source_note_400_short"]),
]
account("PDF-P13-BMR315-TMR1908", [13], "TRANSFERRED_ACCOUNT_STATEMENT",
        "আব্দুল মালেক", ("স্বামী/পিতা", "মৃত আতার মিঞা"),
        "ফটিকছড়ি", "01819394708", "315", "1908", "28/08/05", "80000",
        [{"plot_raw": "৩৫৯,৩৬০/এ", "plot_number": "359, 360", "block_raw": "এ", "status_raw": None}],
        "০৮ (আট)", rows315,
        extra={"document_title": "টোলফার কৃত প্লটের হিসাব দাখিলা",
               "range_note": "Rows use fractional installment ranges (1-4.5, 5-6.5); the table itself notes that 12-20 is 400 short.",
               "do_not_merge": "Same name as BMR 127 but different father, address, phone, plot and account; must remain a separate customer."})

# --- BMR/TMR 155/1912 (page 14) -----------------------------------------
rows155 = [
    row("01", "2800", 14, "CASH", None, None, "02/05/06", "2321"),
    row("02", "2800", 14, "CASH", None, None, "07/06/06", "2549"),
    row("FORFEITURE", "2350", 14, "ADJUSTMENT", None, None, "29/3/??", None, ["not_a_receipt", "handwritten", "20_percent_forfeiture"]),
    row("REFUND", "23080", 14, "REFUND", "7272608", None, "29/3/??", None, ["not_a_receipt", "handwritten", "voucher_or_cheque"]),
]
account("PDF-P14-BMR155-TMR1912", [14], "CANCELLED_TRANSFERRED_STATEMENT",
        "মোঃ আফজুর রহমান", ("স্বামী/পিতা", "মৃত মতিউর রহমান"),
        "রাঙ্গুনিয়া", "01817-852869", "155", "1912", "10/08/05", "20000",
        [{"plot_raw": "২১৩/এ", "plot_number": "213", "block_raw": "এ", "status_raw": "CANCELLED (বাতিল stamp)"}],
        "8 (চার)", rows155,
        extra={"cancelled": True,
               "cancellation_note": "Page carries a বাতিল stamp and handwritten date 29/3/??; 20% forfeiture 2,350 and refund 23,080 are written in the table.",
               "arithmetic_note": "Extracted inflows 5,600 + booking 20,000 = 25,600. A 20% forfeiture would be 5,120, not 2,350; refund 23,080 also does not reconcile to a single obvious base. Needs manual review.",
               "katha_conflict": "Printed Western 8 with Bengali চার (four), same ambiguity as BMR 101."})

# --- BMR/TMR 1929 (page 15) ---------------------------------------------
rows1929 = []
p15 = [
    ("01", "8161036", "19/07/2005", "495"), ("02", "0265451", "25/08/2005", "739"),
    ("03", "0265458", "29/09/2005", "980"), ("04", "0265459", "31/10/2005", "1190"),
    ("05", "9055312", "22/11/2005", "1298"), ("06", "9055315", "29/12/2005", "1561"),
    ("07", "9055319", "29/01/2006", "1725"), ("08", "2842322", "28/02/2006", "1933"),
    ("09", "2842326", "29/03/2006", "2120"), ("10", "2842330", "29/04/2006", "2282"),
    ("11", "8683343", "28/05/2006", "2482"), ("12", "8683346", "28/06/2006", "2630"),
]
for rng, chq, dt, imr in p15:
    rows1929.append(row(rng, "3200", 15, "CHEQUE", chq, "জনতা ব্যাংক", dt, imr))
account("PDF-P15-BMR1929", [15], "TRANSFERRED_ACCOUNT_STATEMENT",
        "মোহাম্মদ আবদুল করিম", ("স্বামী/পিতা", "মোহাম্মদ জয়নাল আবেদীন"),
        "আল আমিন বাড়ীয়া মাদ্রাসা, থানা-চাঁদগাঁও, চট্টগ্রাম", None, "1929", None, "25/07/2005", "20000",
        [{"plot_raw": "৮২/বি", "plot_number": "82", "block_raw": "বি", "status_raw": None}],
        "০৪ কাঠা", rows1929,
        extra={"document_title": "ট্রান্সফারকৃত প্লটের হিসাব দাখিলা",
               "missing_installments": "Only 12 installment rows are present; no booking-money row or total is printed."})

# -------------------------------------------------------------------------

def parse_range(rng):
    if not rng:
        return 0
    if rng.startswith("CHEQUE") or rng in ("FORFEITURE", "REFUND"):
        return 0
    if "-" in rng:
        a, b = rng.split("-", 1)
        try:
            return Decimal(b) - Decimal(a) + Decimal("0.5") if "." in b else Decimal(b) - Decimal(a) + 1
        except Exception:
            return 0
    try:
        return Decimal("1")
    except Exception:
        return 0


def money(v):
    return Decimal(v or "0")


for acct in ACCOUNTS:
    rows = acct["payment_rows"]
    acct["payment_row_count"] = len(rows)
    acct["installment_rows"] = sum(1 for r in rows if not r["installment_range"].startswith("CHEQUE") and r["installment_range"] not in ("FORFEITURE", "REFUND"))
    acct["covered_installments"] = str(sum(parse_range(r["installment_range"]) for r in rows))
    acct["extracted_amount_total_bdt"] = str(sum(money(r["amount_bdt"]) for r in rows))
    acct["installment_amount_total_bdt"] = str(sum(money(r["amount_bdt"]) for r in rows if not r["installment_range"].startswith("CHEQUE") and r["installment_range"] not in ("FORFEITURE", "REFUND")))
    acct["extra_amount_total_bdt"] = str(sum(money(r["amount_bdt"]) for r in rows if r["installment_range"].startswith("CHEQUE")))
    acct["forfeiture_total_bdt"] = str(sum(money(r["amount_bdt"]) for r in rows if r["installment_range"] == "FORFEITURE"))
    acct["refund_total_bdt"] = str(sum(money(r["amount_bdt"]) for r in rows if r["installment_range"] == "REFUND"))
    acct["uncertain_row_count"] = sum(1 for r in rows if r["flags"])
    plot_units = 0
    ambiguous_plot_units = 0
    for p in acct["properties"]:
        raw = p.get("plot_number") or ""
        parts = [x.strip() for x in raw.split(",") if x.strip()]
        plot_units += max(1, len(parts))
        if "third" in raw or "ambiguous" in raw:
            ambiguous_plot_units += 1
            plot_units += 1
    acct["property_count"] = plot_units
    acct["ambiguous_plot_units"] = ambiguous_plot_units

# Duplicate reference checks within each account
duplicates = []
for acct in ACCOUNTS:
    seen_imr = {}
    seen_cheque = {}
    for r in acct["payment_rows"]:
        imr = r.get("imr_raw")
        if imr:
            seen_imr.setdefault(imr, []).append(r["installment_range"])
        chq = r.get("reference_raw")
        if chq and r.get("method_raw") == "CHEQUE":
            seen_cheque.setdefault(chq, []).append(r["installment_range"])
    for imr, ranges in seen_imr.items():
        if len(ranges) > 1:
            duplicates.append({"account": acct["import_ref"], "type": "IMR", "value": imr, "rows": ranges})
    for chq, ranges in seen_cheque.items():
        if len(ranges) > 1:
            duplicates.append({"account": acct["import_ref"], "type": "CHEQUE", "value": chq, "rows": ranges})

# Cross-account shared IMRs (possible global receipt sequence; must not be treated as duplicate payments)
imr_accounts = {}
for acct in ACCOUNTS:
    for r in acct["payment_rows"]:
        if r.get("imr_raw") and "/" not in r["imr_raw"]:
            imr_accounts.setdefault(r["imr_raw"], set()).add(acct["import_ref"])
shared_imrs = {k: sorted(v) for k, v in imr_accounts.items() if len(v) > 1}

uncertainties = []
for acct in ACCOUNTS:
    for r in acct["payment_rows"]:
        for f in r["flags"]:
            uncertainties.append({
                "account": acct["import_ref"],
                "source_page": r["source_page"],
                "installment_range": r["installment_range"],
                "flag": f,
                "import_ref": f"{acct['import_ref']}-ROW-{r['installment_range']}",
            })

sha = hashlib.sha256()
with open(PDF, "rb") as fh:
    for chunk in iter(lambda: fh.read(1024 * 1024), b""):
        sha.update(chunk)

manifest = {
    "schema_version": "1.0",
    "batch_id": "import-batch-20261028",
    "status": "DRAFT_PENDING_APPROVAL",
    "generated_at": datetime.now(timezone.utc).isoformat(),
    "source": {
        "file_name": os.path.basename(PDF),
        "sha256": sha.hexdigest(),
        "page_count": 15,
        "text_layer": "absent (CamScanner scan; 10-character watermark only)",
        "extraction_method": "page rendering + visual transcription; Windows OCR only supports en-US, so no automated Bengali OCR was used",
    },
    "document": {
        "company_name_bn": COMPANY_BN,
        "company_name_en": COMPANY_EN,
        "address_bn": COMPANY_ADDRESS_BN,
        "registration_bn": REGISTRATION_BN,
        "document_types": [
            "প্রথম প্যাকেজের হিসাব দাখিলা (First package account statement)",
            "টোলফার কৃত প্লটের হিসাব দাখিলা (Transferred plot account statement)",
            "ট্রান্সফারকৃত প্লটের হিসাব দাখিলা (Transferred plot account statement)",
        ],
        "statement_year_context": "2004-2010 (dates printed as DD/MM/YY; two-digit years normalized only where unambiguous)",
    },
    "counts": {
        "pages_processed": 15,
        "distinct_customers": len({a["import_ref"] for a in ACCOUNTS}),
        "distinct_bmr_accounts": len(ACCOUNTS),
        "standard_first_package_accounts": sum(1 for a in ACCOUNTS if a["document_type"] == "FIRST_PACKAGE_STATEMENT"),
        "transferred_or_cancelled_accounts": sum(1 for a in ACCOUNTS if a["document_type"] != "FIRST_PACKAGE_STATEMENT"),
        "property_references": sum(a["property_count"] for a in ACCOUNTS),
        "unambiguous_plots": sum(a["property_count"] - a["ambiguous_plot_units"] for a in ACCOUNTS),
        "ambiguous_plot_references": sum(a["ambiguous_plot_units"] for a in ACCOUNTS),
        "bookings": len(ACCOUNTS),
        "payment_table_rows": sum(a["payment_row_count"] for a in ACCOUNTS),
        "installment_rows_excluding_adjustments": sum(a["installment_rows"] for a in ACCOUNTS),
        "covered_installment_units": str(sum(Decimal(a["covered_installments"]) for a in ACCOUNTS)),
        "uncertainty_flags": len(uncertainties),
        "uncertain_rows": sum(1 for a in ACCOUNTS for r in a["payment_rows"] if r["flags"]),
        "same_name_not_merged_pairs": 1,
        "potential_duplicate_references": len(duplicates),
        "shared_imr_values_across_accounts": len(shared_imrs),
    },
    "financial_summary": {
        "booking_amount_total_bdt": str(sum(money(a["booking"]["booking_amount_bdt"]) for a in ACCOUNTS)),
        "installment_amount_total_bdt": str(sum(money(a["installment_amount_total_bdt"]) for a in ACCOUNTS)),
        "outside_table_cheque_notes_total_bdt": str(sum(money(a["extra_amount_total_bdt"]) for a in ACCOUNTS)),
        "forfeiture_total_bdt": str(sum(money(a["forfeiture_total_bdt"]) for a in ACCOUNTS)),
        "refund_total_bdt": str(sum(money(a["refund_total_bdt"]) for a in ACCOUNTS)),
        "all_extracted_amount_rows_total_bdt": str(sum(money(a["extracted_amount_total_bdt"]) for a in ACCOUNTS)),
        "note": "These are sums of amounts written on the pages, not confirmed cash received. Grouped rows, uncertain handwritten amounts, forfeiture and refund entries are included only as indicated. Source-printed totals are kept separately per account.",
    },
    "accounts": ACCOUNTS,
    "uncertainties": uncertainties,
    "duplicate_references": duplicates,
    "shared_imr_values_across_accounts": shared_imrs,
    "unsupported_or_high_risk_fields": [
        {"field": "legacy BMR/TMR number", "reason": "REMS generates bmr_number from a sequence and has no legacy/external reference field."},
        {"field": "variable installment amount", "reason": "REMS stores one installment_amount for all 50 installments per BMR."},
        {"field": "grouped installment ranges", "reason": "One source row can cover several installments; REMS allocates payments to individual installments."},
        {"field": "fractional installment ranges", "reason": "BMR/TMR 315 has ranges such as 1-4.5; REMS installment_no is an integer 1-50."},
        {"field": "refund / 20% forfeiture / cancelled account", "reason": "REMS models refunds and cancellations, but the source arithmetic does not reconcile and the cancellation date is incomplete."},
        {"field": "booking cheque / bank", "reason": "Header booking fields are blank or cash; REMS booking-money allocation requires a payment method and receipt."},
        {"field": "plot block", "reason": "REMS properties store a single plot_number and project; block is not a separate column. Block must be encoded into plot_number or a project."},
        {"field": "spouse relation", "reason": "Source label is স্বামী/পিতা; REMS customers has father_name but no spouse_name or relation-type field."},
        {"field": "project name", "reason": "The PDF names the company and package but not a REMS project. All 15 pages must map to a project that does not yet exist."},
        {"field": "IMR reference", "reason": "REMS payments has receipt_number/cheque_number/transaction_reference but no dedicated IMR field; IMR must be stored in notes or receipt_number with a documented convention."},
        {"field": "source page / row provenance", "reason": "No generic source-page/import-reference columns exist on business tables; an import batch table or notes convention is required."},
    ],
}

with open(os.path.join(BASE, "extraction-manifest.json"), "w", encoding="utf-8") as fh:
    json.dump(manifest, fh, ensure_ascii=False, indent=2)

# CSV of all rows
with open(os.path.join(BASE, "payment-rows.csv"), "w", encoding="utf-8-sig", newline="") as fh:
    w = csv.writer(fh)
    w.writerow(["account_ref", "source_page", "installment_range", "amount_bdt", "method", "reference", "bank", "date_raw", "imr", "flags"])
    for a in ACCOUNTS:
        for r in a["payment_rows"]:
            w.writerow([a["import_ref"], r["source_page"], r["installment_range"], r["amount_bdt"], r["method_raw"], r["reference_raw"], r["bank_raw"], r["date_raw"], r["imr_raw"], "; ".join(r["flags"])])

preview = {
    "batch_id": manifest["batch_id"],
    "status": manifest["status"],
    "counts": manifest["counts"],
    "financial_summary": manifest["financial_summary"],
    "accounts": [
        {
            "import_ref": a["import_ref"],
            "pages": a["source_pages"],
            "customer_name_bn": a["customer"]["full_name_bn"],
            "bmr": a["bmr"]["printed_bmr"],
            "tmr": a["bmr"]["printed_tmr"],
            "booking_bdt": a["booking"]["booking_amount_bdt"],
            "plots": [p["plot_raw"] for p in a["properties"]],
            "katha_raw": a["katha_raw"],
            "payment_rows": a["payment_row_count"],
            "installments_covered": a["covered_installments"],
            "extracted_amount_bdt": a["extracted_amount_total_bdt"],
            "uncertain_rows": a["uncertain_row_count"],
            "notes": a["extra"],
        }
        for a in ACCOUNTS
    ],
    "approval_gate": {
        "business_records_written": 0,
        "required_decisions": [
            "Approve the extraction manifest and row-level uncertainty list.",
            "Decide legacy BMR policy: preserve printed BMR/TMR in a new legacy reference field while keeping generated bmr_number internal (recommended), or allow manual bmr_number (not recommended).",
            "Approve creation of one project to hold all plots, and a documented block-in-plot_number convention.",
            "Approve an import mechanism for variable/grouped installments or restrict import to booking + customer + property + account header first.",
            "Approve bilingual architecture and translation scope before UI changes.",
        ],
    },
}
with open(os.path.join(BASE, "import-preview.json"), "w", encoding="utf-8") as fh:
    json.dump(preview, fh, ensure_ascii=False, indent=2)

lines = []
lines.append("# Reconciliation report — import batch 2026-10-28\n")
lines.append("Status: DRAFT, pending user approval. No business record has been written.\n")
lines.append("All amounts below are sums of amounts written on the source pages. They are not confirmed cash receipts. "
             "Grouped rows, illegible handwritten amounts, forfeiture and refund entries are treated as described in the manifest.\n")
lines.append("## Per-account arithmetic\n")
lines.append("| Import ref | Pages | Printed BMR/TMR | Rows | Installments covered | Extracted amount (BDT) | Printed total (BDT) | Uncertain rows |")
lines.append("|---|---|---|---:|---:|---:|---:|---:|")
for a in ACCOUNTS:
    bmr = a["bmr"]["printed_bmr"] + (("/" + a["bmr"]["printed_tmr"]) if a["bmr"]["printed_tmr"] else "")
    total = a["source_printed_total_bdt"] or "—"
    lines.append(f"| {a['import_ref']} | {', '.join(map(str, a['source_pages']))} | {bmr} | {a['payment_row_count']} | {a['covered_installments']} | {a['extracted_amount_total_bdt']} | {total} | {a['uncertain_row_count']} |")
lines.append("")
lines.append("## Source totals and reconciliation\n")
lines.append(f"- Booking amounts: **{manifest['financial_summary']['booking_amount_total_bdt']} BDT** across 13 accounts.")
lines.append(f"- Installment-table rows (including uncertain and grouped rows): **{manifest['financial_summary']['installment_amount_total_bdt']} BDT**.")
lines.append(f"- Cheque notes written outside the table: **{manifest['financial_summary']['outside_table_cheque_notes_total_bdt']} BDT** (BMR 113: 50,000; BMR 126: 40,000; BMR 147: 4,000).")
lines.append(f"- Forfeiture entry: **{manifest['financial_summary']['forfeiture_total_bdt']} BDT** (not a receipt). Refund entry: **{manifest['financial_summary']['refund_total_bdt']} BDT** (money out).")
lines.append("- Only BMR 101 has a printed/handwritten total: **280,800 BDT**. It is not equal to the 136,000 BDT sum of its 50 listed installment amounts. It appears to be a contract value (8 x 35,100) rather than collected money, but this is not proven by the page.")
lines.append("- No other account has a printed total. Therefore no account-level paid/outstanding balance can be independently verified from the document.")
lines.append("")
lines.append("## Material discrepancies\n")
lines.append("1. **BMR 101**: 42 source rows cover 50 installments. Rows 41-50 are handwritten in Bengali digits; five are 2,600 and four are grouped as 4,200, so the schedule sum is 136,000, not 50 x 2,800 = 140,000. Katha field says Western 8 but Bengali চার (four).")
lines.append("2. **BMR 105**: rows 1-49 present, installment 50 missing. Rows 45-49 show amount `১১` (11) with dates/IMRs that do not follow the printed sequence; they may be ditto marks for 2,100, but this is unverified. Two different booking amounts were seen in working notes (12,000 vs 15,000); the header clearly reads 15,000.")
lines.append("3. **BMR 107**: only installments 1-26 are present. Amounts are variable (6,000 / 3,000 / 27,000 / 19,000), incompatible with REMS's single fixed installment amount.")
lines.append("4. **BMR 111**: row `17-50` is 34 installments but 54,600 equals 13 x 4,200. The range is inconsistent; the true end installment must be confirmed from the image.")
lines.append("5. **BMR 113**: two 25,000 UCBL cheques are written below the table and are not linked to installment rows; table rows stop at 42. Whether those cheques are payments, adjustments, or a separate settlement is not stated.")
lines.append("6. **BMR 114**: rows stop at 45; `35-36` is written with 8,400 (should be 4,200 for two installments), so the range may be 35-38. Rows 37-45 total 25,600, not a multiple of 2,100.")
lines.append("7. **BMR 115**: IMR 43 is used for rows 02 and 03; IMR 1481 is used for rows 08 and 09. Row 03 has the same date and no cheque number. IMR is therefore not a unique key in the source. Rows 21-30 total 82,000, not a multiple of 4,200.")
lines.append("8. **BMR 126**: dense handwritten rows 21-50. Installment 35 appears twice (printed 2,800 cash and later handwritten 2,800). Two 20,000 cheque notes share IMR 906 with row 45-50. Dates are frequently ambiguous.")
lines.append("9. **BMR 127**: rows 1-25 only. Range 22-25 has four installments but 6,300 equals three.")
lines.append("10. **BMR 147**: installments 19-25 are absent. The 3,600 row and the 4,000 cheque note both use IMR 982. Rows 26-28 total 8,500, not a multiple of 2,800.")
lines.append("11. **BMR/TMR 315/1908**: fractional ranges 1-4.5 and 5-6.5 cannot map to integer installments. Range 12-20 is annotated as 400 short. Range 7-11 is absent.")
lines.append("12. **BMR/TMR 155/1912**: account stamped বাতিল (cancelled). 20% forfeiture is written as 2,350 and refund as 23,080; neither reconciles cleanly to the 5,600 installments plus 20,000 booking. The cancellation date is incomplete (`29/3/??`).")
lines.append("13. **BMR/TMR 1929**: only 12 x 3,200 rows; no booking row or total. Account is marked transferred; the current owner/history is not stated on the page.")
lines.append("")
lines.append("## Duplicate references found\n")
for d in duplicates:
    lines.append(f"- {d['account']}: {d['type']} `{d['value']}` repeated on rows {', '.join(d['rows'])}.")
lines.append("")
lines.append(f"Shared IMR values across different accounts (possible global receipt sequence, not automatically duplicates): {json.dumps(shared_imrs, ensure_ascii=False)}.")
lines.append("")
lines.append("## Same-name, different-person check\n")
lines.append("- `আব্দুল মালেক` appears as BMR 127 (father: মরহুম হাজী সোলতান আহমদ; রাজানগর, ধামাইরহাট, রাঙ্গুনিয়া; 3 katha; plot এ/384) and as BMR/TMR 315/1908 (father: মৃত আতার মিঞা; ফটিকছড়ি; 8 katha; plots 359,360/এ; phone 01819394708). These are **not merged**.")
lines.append("")
with open(os.path.join(BASE, "reconciliation-report.md"), "w", encoding="utf-8") as fh:
    fh.write("\n".join(lines) + "\n")

print(json.dumps({
    "counts": manifest["counts"],
    "financial_summary": manifest["financial_summary"],
    "duplicate_references": duplicates,
    "shared_imr_count": len(shared_imrs),
}, ensure_ascii=False, indent=2))
