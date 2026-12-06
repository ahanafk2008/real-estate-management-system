# G2 clarified apply verification (disposable clone)

- Database: `g2_clarified_apply_20261116` (disposable clone of `g2_clarified_20261116`)
- Derived eligible batch: `import-batch-20261028-clarified-eligible-20261116`
- Real clarified batch: `import-batch-20261028-clarified-20261116` (still `DRAFT`, never approved or applied)
- Derived payload hash: `3a8be066c60657d7e2c0d154f064af897523fd806fc8e4ecbdcbeb96c58eef52`
- Real clarified batch hash: `69ae1344bae76d67aa9552b1155bd4aebbb85326092b1aec1f10750795266832`
- Checks: 38/38 passed

## Why a derived batch

`approve_import_batch` requires every staged record to be `VALIDATED`.
The clarified 296-record batch intentionally keeps 77 held records in
`ERROR`. Applying it as-is is impossible without overriding the hold
policy, so the apply test copies only the 37 eligible records
(1 project + 9 accounts x customer/property/BMR/booking) into a clearly
labelled derived batch. Held records are never copied or applied.

## Imported accounts

| BMR | Model | Account amount | Plot amount | Payable | Links |
|---|---|---:|---:|---:|---:|
| 105 | PLOT | - | 15000.00 | 15000.00 | 1 |
| 107 | PLOT | - | 15000.00 | 15000.00 | 1 |
| 111 | ACCOUNT | 30000.00 | - | 30000.00 | 1 |
| 113 | PLOT | - | 15000.00 | 15000.00 | 1 |
| 114 | PLOT | - | 15000.00 | 15000.00 | 1 |
| 115 | ACCOUNT | 30000.00 | - | 30000.00 | 1 |
| 126 | PLOT | - | 20000.00 | 20000.00 | 1 |
| 127 | PLOT | - | 15000.00 | 15000.00 | 1 |
| 147 | PLOT | - | 20000.00 | 20000.00 | 1 |

BMR 115 and BMR 111 each carry one 30,000 BDT account-level term,
stored once, with NULL on the single operational property link. BMR 105
and the other plot-level accounts keep their printed per-plot term.

## Counts

| Table | Before | After | Delta |
|---|---:|---:|---:|
| bmr_accounts | 56 | 65 | 9 |
| bmr_properties | 38 | 47 | 9 |
| customer_phone_numbers | 17 | 23 | 6 |
| customers | 62 | 71 | 9 |
| ownership_history | 58 | 67 | 9 |
| projects | 13 | 14 | 1 |
| properties | 91 | 100 | 9 |

## Cancellation test

- Inside a rolled-back transaction: {"status": "CANCELLED", "remaining": "0.00", "total_paid": "0", "active_links": 0, "total_payable": "0.00", "booking_money_payable": "0.00"}
- After rollback: {"status": "ACTIVE", "remaining": "15000.00", "active_links": 1, "total_payable": "15000.00", "account_amount": null}

## Real batch after all tests

```json
{
  "status": "DRAFT",
  "records": 296,
  "held_count": 77,
  "approved_at": null,
  "approved_by": null,
  "status_counts": {
    "ERROR": 77,
    "VALIDATED": 219
  },
  "imported_count": 0,
  "approved_payload_hash": null
}
```

Derived preview: 37 records, 0 blocking errors.
