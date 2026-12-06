# G2 apply-behavior test report

**Database: `g2_disposable_20261110` (disposable copy only). The main database `import-batch-20261028` was never approved or applied.**

- Test suite: `g2_apply_tests.py`
- Actual SQL source: `g2-apply-tests.sql` (58,996 bytes)
- Full SQL transcript: `g2-apply-tests-run.log`
- Machine-readable result: `g2-apply-tests-output.json`
- Run time: `2026-11-10T04:48:15Z` through `2026-11-10T04:48:19Z`
- Result: **50/50 checks passed, 0 failed**
- Migration under test: `00087_import_identity_and_booking_safety.sql`

The suite uses a unique token (`20261110C`) so that batch ids, names, plot numbers, and BMR numbers cannot collide with earlier test runs. Earlier test customers are soft-deleted because the financial-history tables reject physical deletes; `classify_import_customer` ignores soft-deleted customers.

## 1. Customer-only apply scenarios

All calls below use `public.apply_import_batch_customers_only(...)` against an isolated one-record batch. Counts are whole-database row counts on the disposable database.

| Case | Isolated batch | Fixture | Preview result | Apply result | Customers before → after | Phone rows before → after | Customer ID / origin |
|---|---|---|---|---|---:|---:|---|
| C1 | `g2test-20261110C-c1` | New identity: `G2 TEST CUSTOMER ONE 20261110C`, father ONE, address ONE, phone `01799000001` | hash `c4ecd206…`, 0 blocking | applied 1 | 66 → 67 | 19 → 20 | `6c78c5a8-454d-4965-8781-e0fd899fbe45` — `CREATED` |
| C2 | `g2test-20261110C-c2` | Same identity and same phone as C1 | hash `a1de9e96…`, 0 blocking | applied 1 | 67 → 67 | 20 → 20 | `6c78c5a8-454d-4965-8781-e0fd899fbe45` — `REUSED` |
| C4 | `g2test-20261110C-c4` | Same full name as C1, different father FOUR, address FOUR, phone `01799000004` | hash `b20f7d8a…`, 0 blocking | applied 1 | 67 → 68 | 20 → 21 | `3119a271-837d-4887-82f1-e2ae91f39447` — `CREATED` (distinct from C1) |
| C5 | `g2test-20261110C-c5` | Same name, father, and address as C1; phone missing (`null`) | hash `f0c9a7c1…`, 0 blocking | applied 1 | 68 → 68 | 21 → 21 | `6c78c5a8-454d-4965-8781-e0fd899fbe45` — `REUSED` |
| C3 | `g2test-20261110C-c3` | Same phone as C1, but full name `G2 TEST CUSTOMER THREE 20261110C`, father THREE, address THREE | hash `d27db4e1…`, **1 blocking HOLD** | **applied 0**, record `DEFERRED`, no `created_entity_id` | 68 → 68 | 21 → 21 | none |
| C6 | `g2test-20261110C-c6` | Phone `01799000006` with **two** active candidates already present | hash `0d7f105b…`, **1 blocking HOLD** | **applied 0**, record `DEFERRED`, no `created_entity_id` | 70 → 70 | 21 → 21 | none |

### C1 — create, then C2 — exact reuse

C1 created exactly one customer and one phone row. C2 was staged as a separate batch with byte-identical identity data and reused C1's exact ID. Customer and phone counts did not change on C2.

### C4 — same name, different identity

C4 has the same `full_name` as C1 but a different father name, address, and phone. It created a second customer rather than reusing C1. This proves a name-only collision is not enough to reuse.

### C5 — missing phone

C5 has no phone but matches C1 on full name, father name, and address. The classifier returned `REUSE|identity matches an existing customer and the phone is compatible` and the applied record points at C1's exact ID. Counts did not change.

### C3 — same phone, conflicting identity

After C1 exists, C3's phone matches C1 but its full name (and father/address) conflicts. Preview returns one blocking error and apply returns 0:

```text
T-20261110C-C3: customer identity requires manual review:
HOLD|phone number matches but full_name conflicts; manual review required
```

The staged record is `DEFERRED` with `entity_origin = null` and `created_entity_id = null`. No row is picked arbitrarily; the customer and phone counts are unchanged. Note that C3's *early* preview (before C1 was created) had no candidate and therefore no blocking error. The preview is recalculated against current data, so the same payload becomes blocking once the conflicting customer exists.

### C6 — multiple matching candidates

The suite first verified a clean preview, then inserted two active candidates with phone `01799000006`:

- `fe26ab39-6799-4e74-8a36-ab79c70b41ee` — `G2 TEST CANDIDATE SIX A 20261110C`
- `659e45ba-ec0d-4b07-84cd-caa8fb5edc44` — `G2 TEST CANDIDATE SIX B 20261110C`

The re-run preview and apply return one blocking error and apply 0:

```text
T-20261110C-C6: customer identity requires manual review:
HOLD|multiple matching customers (2); manual review required
```

The record is `DEFERRED` with no `created_entity_id`. Both candidates remain untouched; no arbitrary choice is made.

### C1 replay

C1 was applied again at the end of the customer-only suite:

- apply result: **0**
- customers before → after: **70 → 70**
- phone rows before → after: **21 → 21**
- record stays `IMPORTED`, `CREATED`, with the same ID `6c78c5a8-454d-4965-8781-e0fd899fbe45`
- `updated_at` stays `2026-11-10T04:48:16.374966Z`

## 2. BMR 115 multi-plot booking test

Separate batch: `g2test-20261110C-bmr115`, six staged records (`PROJECT`, `CUSTOMER`, two `PROPERTY`, `BMR_HEADER`, `BOOKING`).

- Preview: hash `4a7bbbcf6f60abbf7dba66cda937bb12ba36ab70b8d96f361f84bd791710cade`, 6 records, 0 blocking errors
- Apply run id: `b8afaf14-ee53-4755-861a-69db493d6fa4`

Result:

| Item | Value |
|---|---|
| BMR account | `b2eeb1d3-ed64-41b8-b7e9-d7789b2b37b6` |
| BMR number | `G2T-BMR115-20261110C` |
| BMR status after apply | `ACTIVE` |
| Customer | `6c78c5a8-454d-4965-8781-e0fd899fbe45` (`REUSED`) |
| Booking date | `2004-12-14` |
| Property link 1 | `b3c38633-3275-435a-8baa-35014b2ababb`, property `7099b3f1-0de3-4ba5-ac80-d37ce4c082de`, `booking_money_amount = 15000.00`, `ACTIVE` |
| Property link 2 | `cd4e5717-07d8-4bfe-82bf-76b43a3141c2`, property `bc819620-f560-479f-ab35-834d82ee75e9`, `booking_money_amount = 15000.00`, `ACTIVE` |
| Link count | **2** |
| Sum of link amounts | **30000.00** |
| BOOKING records | **1** |

The account-level contractual term is ৳30,000. `00087` distributes that single amount evenly across the two links (15,000 + 15,000) instead of writing 30,000 to each link (which previously produced 60,000). The source BOOKING payload remains `booking_amount = "30000"` and `booking_money_received = "0"`.

### Row counts before → after apply

| Table | Before | After |
|---|---:|---:|
| projects | 14 | 15 |
| properties | 93 | 95 |
| bmr_accounts | 57 | 58 |
| bmr_properties | 40 | 42 |
| customers | 70 | 70 (reused) |
| installments | 3610 | 3610 |
| payments | 183 | 183 |
| customer_phone_numbers | 21 | 21 |

### Replay

The same batch was applied a second time. The result was **0 applied records**. The bank of links and amount remained unchanged:

- link count: **2**
- sum of link amounts: **30000.00**
- BOOKING records: **1**
- run history: `DRY_RUN` passed, `APPLY` applied 6, `APPLY` replay applied 0

### Rollback

Rollback was exercised only on the disposable database after the apply/replay proof:

- both links: `CANCELLED`
- BMR account: `CANCELLED`
- batch status: `ROLLED_BACK`
- reused customer `6c78c5a8-454d-4965-8781-e0fd899fbe45`: `deleted_at = null` (not deleted)
- customer phone rows: still 1

This proves rollback cancels all multi-plot links and does not delete a pre-existing reused customer.

## 3. Check coverage

`g2-apply-tests-output.json` contains all 50 named checks and their expected/actual values. The checks cover:

- A01–A05: C1 create and exact row-count delta
- A06–A10: C2 exact reuse
- A11–A14: C4 same-name/different-identity create
- A15–A18: C5 missing-phone identity reuse
- A19–A25: C3 HOLD, deferred row, no ID, unchanged counts, blocking preview
- A26–A33: C6 HOLD, deferred row, no ID, two candidates, blocking preview
- A34–A36: C1 replay idempotence
- A37–A43: BMR 115 creation, two links, 15,000 + 15,000, 30,000 total, one BOOKING, reused customer
- A44–A47: BMR 115 replay idempotence
- A48–A50: rollback behavior

## 4. Reproduction

```powershell
cd E:\real-estate-management-system
python -X utf8 test-artifacts\import-batch-20261028\migration-review\execution\g2-corrected-20261110\apply-tests\g2_apply_tests.py
```

The runner refuses to run unless `current_database()` is `g2_disposable_20261110`. It executes the literal SQL in `g2-apply-tests.sql` through `docker exec ... psql` and writes the JSON/transcript files in this directory.
