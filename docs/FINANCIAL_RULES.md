# Financial Rules — Real Estate Management System

> **Status: DESIGN ONLY (Stage 2 Revision).** Exact algorithms and worked
> examples for every financial operation. Pseudocode is platform-agnostic; the
> eventual implementation must run these steps inside **one PostgreSQL
> transaction** per operation (see `docs/DATABASE_ARCHITECTURE.md` §23–§25). All
> amounts are `numeric(14,2)` in taka (৳). All examples below are illustrative
> unless they reuse confirmed numbers.
>
> This revision changes the allocation model from "automatic" to **admin-driven**
> (REQ 2), moves the 50-installment schedule to the **BMR** (REQ 1), adds
> **refunds** (REQ 12) and **payment editing** (REQ 10), and — per the final
> Stage 2 confirmation — makes the **BMR number an auto-generated serial
> integer** supplied by `bmr_number_seq` (REQ 4).

## Reference worked figures (used across examples)

For the numbered BMR **BMR 506** with **two plots**:

| Item | Amount (৳) |
|------|------------|
| Plot 101 booking money | 50,000 |
| Plot 102 booking money | 50,000 |
| Installment amount (fixed per BMR) | 2,800 |
| Installment count (shared) | 50 |
| 50-installment total | 2,800 × 50 = 140,000 |
| Development charge D1 "Road" | 20,000 |
| Development charge D2 "WASA" | 10,000 |
| **Total payable** | 50,000+50,000+140,000+20,000+10,000 = **270,000** |

Every allocation references `bmr_id` and optionally a plot (`bmr_property_id`),
so nothing is ever wired with a single `installment_id` column and no target
state is stored "free-form".

---

## 1. Creating a BMR

The **BMR number is an auto-generated serial text identifier** (REQ 4, implemented as text for legacy format preservation). The system
supplies the next number from a dedicated sequence (`bmr_number_seq`, starts at
100) cast to text: `nextval('bmr_number_seq')::text`; the admin never types a serial number for new BMRs. The number is unique per owner, unbounded
(continues `1001, 1002, …` with no structural change), and never reused.

```
FUNCTION create_bmr(customer_id, project_id, installment_amount, actor, bmr_number text DEFAULT NULL)
   -- inside ONE transaction
   1. IF customer is a new person: INSERT customers first (same tx).
   2. IF bmr_number IS NULL:
         bmr_number = nextval('bmr_number_seq')::text  -- atomic, concurrency-safe
         bmr_number_key = upper(regexp_replace(bmr_number, '\s+', '', 'g'))
      ELSE:
         bmr_number = btrim(bmr_number)  -- preserve exact legacy format
         bmr_number_key = upper(regexp_replace(bmr_number, '\s+', '', 'g'))
         CHECK bmr_number_key unique per owner
   3. INSERT INTO bmr_accounts
        (bmr_number, project_id, customer_id, installment_count=50,
         installment_amount, status='ACTIVE', owner_id)
        VALUES (bmr_number, :project_id, :customer_id, 50, :installment_amount, 'ACTIVE', :actor);
   4. INSERT INTO ownership_history
        (bmr_id, owner_customer_id, valid_from, valid_to, reason)
        VALUES (new_bmr_id, :customer_id, now(), NULL, 'initial');
   5. audit action='CREATE', entity='bmr_accounts', new_values={bmr_number, ...}.
COMMIT (all-or-nothing)
```

Points:

- `bmr_number` is unique business identity per owner; the PK is the internal UUID (REQ 4).
- **Generation is concurrency-safe**: `nextval` is atomic and the `UNIQUE` index
  on `(owner_id, bmr_number_key)` is the backstop — two concurrent creations can never receive
  the same number. The sequence has no `MAXVALUE`, so numbering continues
  `1001, 1002, …` without structural change.
- **Legacy format preservation:** The `bmr_number` column stores the exact printed value (Bengali/Western digits, slashes, leading zeros, internal spaces). The `bmr_number_key` computed column normalizes for uniqueness and sorting: `upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))`.
- **Numbers are never reused.** A cancelled BMR keeps its number; a rolled-back
  creation consumes a number (leaving a harmless gap). Gaps are acceptable — the
  confirmed rule is a *serial*, not "fill the lowest unused hole". Contiguity is
  not guaranteed by design.
- **Data import:** when migrating existing BMRs (e.g. the current ~1000 range),
  import the original numbers as-is and seed the sequence with
  `setval('bmr_number_seq', max(imported bmr_number))` so new BMRs continue after
  the imported range. Imported numbers must already be unique per owner.
- **Sorting:** Use numeric collation on `bmr_number_key` (or `bmr_number` with `localeCompare(..., { numeric: true })` in TypeScript) for correct ordering (e.g., "100" < "101" < "1001").
- The **initial owner** is recorded in history (`valid_to = NULL`), so every
  BMR has a full ownership chain from day one.
- A BMR belongs to one project (REQ 7); a purchase in another project gets a
  **new BMR**.

---

## 2. Linking a plot to a BMR (was "creating a booking")

```
FUNCTION link_plot_to_bmr(bmr_id, property_id, booking_date, booking_money_amount, actor)
   -- ONE transaction
   1. CHECK bmr exists and status='ACTIVE'.
   2. LOCK bmr FOR UPDATE.
   3. LOCK property = SELECT * FROM properties WHERE id=:property_id FOR UPDATE;
      CHECK property.status='AVAILABLE' (else plot already booked).
   4. CHECK NOT EXISTS (1 FROM bmr_properties
        WHERE property_id=:property_id AND status='ACTIVE');   -- partial index also blocks
   5. INSERT INTO bmr_properties
        (bmr_id, property_id, status='ACTIVE', booking_date,
         booking_money_amount, booking_money_received=0);
   6. UPDATE properties SET status='BOOKED' WHERE id=:property_id;
   7. audit CREATE bmr_properties.
COMMIT
```

- One `bmr_properties` row per plot; a BMR may have several.
- **No installments are generated here.** The 50-installment schedule is
  BMR-wide and generated once (§3). Linking a second plot does **not** create a
  second schedule (REQ 1).
- Booking money is a per-plot deposit (`booking_money_amount`); the exact
  adjustment semantics are REQUIRES CLIENT CONFIRMATION (§22.1 of the
  architecture).

---

## 3. Generating the shared 50 installments

```
FUNCTION generate_installments(bmr_id)   -- called once per BMR, within a transaction
   1. READ bmr_accounts (installment_amount, installment_count).
   2. FOR i IN 1..installment_count:
        INSERT INTO installments
          (bmr_id, installment_no=i, amount=bmr.installment_amount,
           status='ACTIVE', paid_amount=0);
   3. audit summary='generated 50 installments'.
```

- `installment_no` is 1..50 and `UNIQUE (bmr_id, installment_no)`.
- This runs **once per BMR**, regardless of how many plots the BMR holds (REQ 1,
  REQ 17).
- **There are no `scheduled_date` / due-date columns** (REQ 5). The schedule
  only has number, amount, and paid/unpaid state. No late-fee/due-date logic
  exists (REQ 20A).
- Booking money is not an installment.

---

## 4. Recording booking money

Booking money is received per plot (`bmr_properties`).

```
FUNCTION record_booking_money(bmr_id, bmr_property_id, amount, method, ...)  -- ONE transaction
   1. LOCK bmr FOR UPDATE; LOCK bmr_properties FOR UPDATE.
   2. CHECK amount > 0.
   3. CHECK booking_money_received + :amount <= booking_money_amount
        (can't over-pay booking money).
   4. INSERT payments (bmr_id, amount, method, status='ACTIVE', ...).
   5. INSERT payment_allocations
        (payment_id, bmr_id, bmr_property_id, allocation_type='BOOKING',
         installment_id=NULL, development_charge_id=NULL,
         amount=:amount, status='ACTIVE').
   6. UPDATE bmr_properties SET booking_money_received += :amount.
   7. audit.
COMMIT
```

Worked example: Plot 101's booking money agreed at ৳50,000; admin records the
full ৳50,000 (CASH) → one `BOOKING` allocation of 50,000 tagged to Plot 101;
`booking_money_received` = 50,000.

Partial receipts are allowed; each creates a new `BOOKING` allocation and the
cache accumulates up to the cap.

---

## 5. Recording a payment — **admin-driven allocation** (REQ 2)

**This is the central change from the previous design.** The system does **not**
automatically decide "installments first → development charge". The admin
submits an explicit allocation plan; the server validates it and applies it
atomically.

```
FUNCTION record_payment(bmr_id, amount, payment_date, method, ...,
                        plan)  -- plan = [ {type, target_id, amount, bmr_property_id?}, ... ]
   -- ONE transaction
   1. LOCK bmr = SELECT * FROM bmr_accounts WHERE id=:bmr_id FOR UPDATE.
      -- serializes ALL concurrent allocations for this BMR (REQ 14)
   2. CHECK amount > 0.
   3. CHECK SUM(plan.amount) = :amount                    -- fully allocated
   4. FOR each entry e IN plan:
        a. validate target belongs to this BMR:
             INSTALLMENT → installment.bmr_id = :bmr_id,
                           e.amount <= installment.amount - installment.paid_amount
                           (partial allocations are allowed: fund the remaining
                            balance; the row is locked FOR UPDATE so racing
                            payments serialize and the loser re-reads the cache)
             DEV_CHARGE  → development_charge.bmr_id = :bmr_id,
                           e.amount <= amount_due - paid_amount
             BOOKING     → bmr_properties.bmr_id = :bmr_id,
                           e.amount <= booking_money_amount - booking_money_received
           (CHECKs + triggers block any violation)
        b. INSERT payment_allocations (payment_id, bmr_id, bmr_property_id,
             allocation_type, installment_id | development_charge_id, amount,
             status='ACTIVE');
        c. UPDATE the target's cache column (+= e.amount);
   5. INSERT payments (...) FIRST to obtain id, then the allocation rows
        reference it (order within tx: payments → allocations → caches).
   6. audit.
COMMIT (any invalid target, any cap breach → full rollback)
```

Notes:

- **No automatic order.** If the admin's plan is `[INSTALLMENT 5, DEV_CHARGE D2]`,
  that is exactly what happens. The UI may *suggest* "oldest unpaid
  installments first" but the server never commits an allocation the admin did
  not choose (REQ 2).
- **One payment, many purposes, many plots.** Because each allocation carries an
  optional `bmr_property_id`, a single payment can fund obligations tagged to
  Plot 101 and Plot 102 in one transaction (REQ 9).
- **Partial installments are supported**: an `INSTALLMENT` allocation may be
  less than the installment's `amount`; it is capped at the remaining balance
  (`amount - paid_amount`) and the installment stays payable until the balance
  reaches zero (client-confirmed change of the earlier all-or-nothing rule;
  00034 / 00077). The cache CHECK is `0 ≤ paid_amount ≤ amount`.
- Over-allocation is blocked by target caps; if the admin submits a plan that
  over-allocates, the transaction rolls back.

---

## 6. Paying multiple installments at once

Identical to §5 — multiple `INSTALLMENT` allocations in one payment, each
funding an installment's remaining balance (partial amounts allowed), for
whatever installment numbers the admin selects.
There is no implicit "floor(amount / installment)" rule; the admin decides
which installments (e.g. 1–5, or 3, 7, 12) and any remainder is allocated
explicitly to dev charges / booking money or left to another payment.

---

## 7. Paying development charge(s)

Development charges are **multiple and separate** (REQ 3). Each is paid via
`DEV_CHARGE` allocations.

- **Paid once:** one payment whose plan is a single `DEV_CHARGE` allocation of
  the full `amount_due`.
- **Paid over several payments:** several `DEV_CHARGE` allocations accumulate;
  `paid_amount` climbs up to `amount_due`; the `CHECK paid_amount ≤ amount_due`
  blocks overpayment.
- A payment may allocate to **more than one** development charge in the same
  transaction (plan entries for D1 and D2).

Worked example: Payment of ৳8,000, admin plan `[DEV_CHARGE D1 8,000]` →
D1 `paid_amount` 8,000 / 20,000. A later ৳12,000 → `[DEV_CHARGE D1 12,000]`
completes D1. Payment ৳10,000 → `[DEV_CHARGE D2 10,000]` completes D2.

---

## 8. Early full settlement

```
FUNCTION early_settlement(bmr_id, amount, method, ...)  -- ONE transaction
   1. LOCK bmr FOR UPDATE.
   2. remaining = total_payable - total_paid          -- as computed in §14
   3. CHECK amount = remaining                         -- exact settlement
   4. Allocate exactly as §5 with a plan that clears every remaining target
        (all unpaid installments, all remaining dev charges, all unpaid
        booking money) — installments take full amounts, remainders go to
        dev charges / booking money per the plan.
   5. UPDATE bmr_properties SET status='COMPLETED' WHERE bmr_id=:bmr_id AND status='ACTIVE';
      UPDATE properties SET status='SOLD' FOR each completed plot.
   6. audit.
COMMIT
```

Notes:

- Paying future installments early does **not** create a new schedule; the same
  1–50 rows move to paid.
- The BMR's 50-installment schedule remains intact for reporting.

---

## 9. Cancelling a payment

```
FUNCTION cancel_payment(payment_id, reason)   -- ONE transaction
   1. LOCK payment = SELECT * FROM payments WHERE id=:payment_id FOR UPDATE.
   2. CHECK payment.status='ACTIVE'   -- CANCELLED/BOUNCED are final
   3. FOR each ACTIVE allocation a OF payment:
        a. UPDATE payment_allocations SET status='REVERSED',
             reversed_at=now(), reversed_by_allocation_id=a.id
             WHERE id=a.id
        b. UNDO its effect on the cache, per type:
           INSTALLMENT  → UPDATE installments SET paid_amount=0 WHERE id=a.installment_id
           DEV_CHARGE   → UPDATE development_charges SET paid_amount -= a.amount
           BOOKING      → UPDATE bmr_properties SET booking_money_received -= a.amount
        c. audit REVERSE allocation
   4. UPDATE payments SET status='CANCELLED' WHERE id=:payment_id.
   5. audit CANCEL payment (old/new values).
COMMIT
```

Worked example: payment ৳8,400 allocated to installments 1, 2, 3. Cancel ⇒ the
three allocations → `REVERSED`; installments 1–3 back to `paid_amount=0`
(UNPAID). The payment row **remains** with `status='CANCELLED'`.

---

## 10. Cheque bounce (REQ 15)

Identical mechanics to cancellation, different terminal state and audit fact.

```
FUNCTION bounce_cheque(payment_id, bounce_reason)   -- ONE transaction
   1. CHECK payment.method='CHEQUE' AND payment.status='ACTIVE'
   2. Perform the same per-allocation reversal as §9 (whole tx).
   3. UPDATE payments SET status='BOUNCED', bounced_at=now(),
        bounce_reason=:reason WHERE id=:payment_id
   4. audit action='BOUNCE' payment and each allocation reversal.
COMMIT (atomic: reversal + status + cache update either all succeed or none)
```

Worked example: cheque ৳8,400 allocated to installments 4–6, then bounces.

```
installments 4,5,6: paid_amount 2800 → 0 (installments return to UNPAID)
payments.status:    ACTIVE → BOUNCED   (payment record kept)
any DEV_CHARGE / BOOKING allocations of that payment: also REVERSED,
caches decremented accordingly.
```

Running balance is recalculated from ACTIVE allocations only, so the bounced
cheque disappears from "paid" automatically — with the full history still
auditable. **This must be atomic** (REQ 15).

---

## 11. Ownership transfer (REQ 16)

```
FUNCTION transfer_ownership(bmr_id, new_owner_customer_id, transfer_date,
                            transfer_documents[], notes)   -- ONE transaction
   1. LOCK bmr FOR UPDATE; CHECK status='ACTIVE'.
   2. LOCK current ownership row FOR UPDATE:
        SELECT * FROM ownership_history WHERE bmr_id=:bmr_id AND valid_to IS NULL
      IF none → ROLLBACK (corrupt state)
   3. UPDATE ownership_history SET valid_to = :transfer_date WHERE id = current.id
   4. INSERT ownership_history
        (bmr_id, owner_customer_id=:new_owner, valid_from=:transfer_date,
         valid_to=NULL, reason='transfer', performed_by=actor)
   5. UPDATE bmr_accounts SET customer_id=:new_owner WHERE id=:bmr_id
        (customer_id is a cache of the current owner)
   6. IF new_owner is a new person: INSERT customers first (same tx).
   7. Store transfer documents:
        INSERT INTO bmr_documents (bmr_id, document_type='TRANSFER',
          ownership_history_id=new_row_id, storage_key, ..., is_current=true)
        for each uploaded file (≤ 5 MB, jpg/png/pdf).
   8. audit action='TRANSFER' with old owner id and new owner id.
COMMIT
```

Effect: BMR number/UUID unchanged; **previous owner is never overwritten or
deleted** — their closed period remains; new owner gets an open period; nominee
data for either owner is **optional** (REQ 8). Existing payments,
installments, dev charges, and plot links are untouched — the BMR account (and
all its history) moves to the new owner (REQ 16).

---

## 12. BMR cancellation (REQ 11)

```
FUNCTION cancel_bmr(bmr_id, reason)   -- ONE transaction
   1. LOCK bmr FOR UPDATE; CHECK status='ACTIVE'
   2. UPDATE bmr_accounts SET status='CANCELLED', cancelled_at=now(),
        cancelled_by=actor
   3. -- future/unpaid obligations are closed; paid ones keep history:
      UPDATE installments SET status='CANCELLED'
        WHERE bmr_id=:bmr_id AND paid_amount=0
      UPDATE development_charges SET status='CANCELLED'
        WHERE bmr_id=:bmr_id AND paid_amount=0
      UPDATE bmr_properties SET status='CANCELLED'
        WHERE bmr_id=:bmr_id AND status='ACTIVE'
   4. -- DO NOT touch properties.status.
      -- A cancelled BMR does NOT automatically return plots to AVAILABLE (REQ 11).
      -- Exact post-cancellation property status: REQUIRES CLIENT CONFIRMATION.
   5. audit action='CANCEL' bmr.
COMMIT
```

Effects matched to confirmed rules (REQ 11):

- cancelled BMR **cannot be reactivated** (no status path back to ACTIVE; a DB
  trigger rejects any UPDATE that resurrects it);
- history **remains accessible** — payments, paid installments, allocations,
  refunds, ownership history, documents all stay;
- the property status is **left unchanged** — no automatic AVAILABLE flip;
  the company's business process decides. **REQUIRES CLIENT CONFIRMATION**
  for the exact post-cancellation property status.

After cancellation, money can be returned to the customer through **refunds**
(§13).

---

## 13. Refunds (REQ 12)

A refund is a **proper financial reversal**, never a delete. The original
`payments` row and its `payment_allocations` stay; `refunds` + `refund_allocations`
reverse the specific allocations that are being paid back.

### 13.1 Partial / full refund

```
FUNCTION refund_payment(bmr_id, payment_id, amount, refund_date, method,
                        reason, approved_by, target_allocation_ids[], actor)
   -- ONE transaction
   1. LOCK payment FOR UPDATE; CHECK payment.status='ACTIVE'
      (refunds only against active, non-bounced, non-cancelled payments)
   2. LOCK bmr FOR UPDATE.
   3. refundable = Σ active payment_allocations of :payment_id
                 − Σ active refund_allocations of :payment_id
      CHECK :amount > 0 AND :amount <= refundable          -- no over-refund
   4. SELECT target payment_allocations a IN :target_allocation_ids
        WHERE a.payment_id=:payment_id AND a.status='ACTIVE'
      CHECK Σ selected a.amount >= :amount                 -- admin picks which lines
   5. INSERT refunds (bmr_id, payment_id, amount, refund_date, method,
        method-details, reason, status='ACTIVE', approved_by, recorded_by=actor);
   6. FOR the selected allocations, walk oldest first until :amount covered:
        part = MIN(remaining_refund, a.amount)
        INSERT refund_allocations (refund_id, payment_allocation_id=a.id,
          amount=part, status='ACTIVE');
        UPDATE payment_allocations SET status='REVERSED',
          reversed_by_refund_allocation_id=<new refund_allocation.id>
          WHERE id=a.id;
        UNDO cache per type (same as §9 step 3b);
        remaining_refund -= part
   7. audit REFUND (refund row + each allocation reversal).
COMMIT
```

Worked example — **partial refund** (REQ 19 CASE 9):

BMR 506; a ৳8,400 payment funded installments 1–3 (allocation lines A1, A2, A3
of ৳2,800 each). After cancellation, the company refunds ৳5,600 of it.

```
refundable = 8400 - 0 = 8400
admin selects target lines [A1, A2] (each 2800); amount 5600
INSERT refunds (amount=5600, reason='after cancellation')
INSERT refund_allocations (A1, 2800), (A2, 2800)
UPDATE payment_allocations A1, A2 → status='REVERSED',
       reversed_by_refund_allocation_id = <ra1>, <ra2>
UPDATE installments 1, 2 → paid_amount=0 (UNPAID)
installment 3 stays PAID; payment row unchanged (status stays ACTIVE)
```

Result (reconstructable): payment ৳8,400 + refund ৳5,600 → net received
৳2,800; installments 1–2 unpaid, 3 paid. No negative balance anywhere.

Worked example — **full refund** (REQ 19 CASE 10): same payment, `amount=8400`,
targets [A1, A2, A3]. All three allocations reversed; installments 1–3 unpaid;
`refunds.amount` = 8,400 = the original payment. Original + refund fully
reconstructable; net = ৳0.

### 13.2 Cancelling a refund (e.g. refund cheque bounces)

```
FUNCTION cancel_refund(refund_id, reason)   -- ONE transaction
   1. LOCK refund FOR UPDATE; CHECK status='ACTIVE'
   2. FOR each ACTIVE refund_allocation r OF refund:
        UPDATE refund_allocations SET status='REVERSED' WHERE id=r.id
        UPDATE payment_allocations SET status='ACTIVE',
               reversed_by_refund_allocation_id=NULL
          WHERE id=r.payment_allocation_id
        RE-APPLY cache (+= r.amount per type)
   3. UPDATE refunds SET status='CANCELLED', cancelled_at=now(), cancelled_by=actor
   4. audit.
COMMIT
```

Invariants:

- `Σ refund_allocations.amount = refunds.amount` (trigger).
- A refund can never exceed what is net-received and still unreversed.
- Reversing an allocation drops it from paid/remaining, so balances move
  **toward zero**, never negative (REQ 12).

---

## 14. Balance calculation (read-only, reconstruction from history — REQ 13)

Matches the confirmed pricing model —
`Booking Money + 50 Installments + Development Charges = Grand Total`; booking
money and development charges are never baked into the installment amount.

```
-- per BMR
total_payable = Σ bmr_properties.booking_money_amount
              + Σ development_charges.amount_due (status != 'CANCELLED')
              + Σ installments.amount            (status != 'CANCELLED')

total_paid    = Σ payment_allocations.amount WHERE status='ACTIVE' AND bmr_id=:b
              (refunded/cancelled/bounced allocations are REVERSED and excluded)

remaining     = total_payable − total_paid       -- never < 0 (caps block over-pay)

-- per installment (derived)
is_paid ⇔ paid_amount = amount   -- paid_amount is a cache, source = allocations

-- per development charge (derived)
paid = Σ ACTIVE DEV_CHARGE allocations for the charge (cache = paid_amount)

-- per plot (booking money, derived)
booking_money_paid = Σ ACTIVE BOOKING allocations for that bmr_property
                     (cache = booking_money_received)

-- reconstruction of the ledger (REQ 13)
payments + payment_allocations + refunds + refund_allocations
   → original value of every received and returned amount, with method/date,
     is always recoverable from these four tables alone.
```

Worked example at an arbitrary midpoint of BMR 506:

```
Plot 101 booking money paid        50,000   (BOOKING alloc, 101)
Plot 102 booking money paid        50,000   (BOOKING alloc, 102)
paid installments count            20   → 56,000
dev charge D1 paid                  8,000
dev charge D2 paid                  0
total_paid                        164,000
total_payable                     270,000
remaining                         106,000
```

Money is never stored as a single editable "balance"; every figure is computed
from the ledger, and cached summary columns are maintained exclusively inside
the same transactions that change allocations (architecture §24).

---

## 15. Editing an ACTIVE payment (REQ 10)

Editing must be safe and atomic: **preserve audit history, record the original
value, update the payment, recalculate allocations, update installment/payment
status, update balances** — all in one transaction. History is never
overwritten.

```
FUNCTION edit_payment(payment_id, new_fields, new_plan?, actor)  -- ONE transaction
   1. LOCK payment FOR UPDATE; CHECK status='ACTIVE'
   2. audit action='PAYMENT_EDIT' old_values=<full current payment row>  -- records original value
   3. Update meta fields (method, bank, cheque, reference, date, notes):
        UPDATE payments SET ...; audit UPDATE payment (old/new).
   4. IF amount changed (Δ = new_amount − old_amount):
        a. FOR each ACTIVE allocation a OF payment:
             reverse exactly as §9 step 3 (status='REVERSED',
                reversed_by_allocation_id=a.id; caches decremented)   -- atomic, history kept
        b. Re-allocate :new_amount using the admin's plan (or, if the admin
             re-submits an adjusted plan, that plan) via §5.             -- admin-driven
        c. If the new amount cannot be allocated to a valid plan
             (e.g. it exceeds the total remaining balance of the chosen targets,
             or no target is chosen), the whole transaction
             ROLLS BACK and the admin must provide a valid plan.
   5. audit the full before/after (original value already captured in step 2).
COMMIT
```

Worked example — REQ 19 CASE 6:

Original payment ৳20,000 was allocated as installments 1–7 (7 × 2,800 =
19,600) + ৳400 to D1. Admin changes it to **৳15,000**.

```
old_values        = full original payment (20,000) + allocation snapshot  (audit)
step 4a           : allocations A1..A8 (7 installments + D1 400) → REVERSED;
                    installments 1-7 paid_amount → 0; D1 paid_amount → 400 − 400 = 0
step 4b           : re-allocate 15,000 per admin plan,
                    e.g. installments 1-5 (5 × 2,800 = 14,000) + 1,000 to D1
                    → installments 1-5 PAID, D1 paid 1,000
payments.amount   : 15,000  (original 20,000 recorded in audit)
result            : every balance consistent; history shows 20,000 → 15,000
                    with all intermediate allocation states preserved.
```

- Permitted edits on ACTIVE payments only; `CANCELLED`/`BOUNCED` are final.
- The original value is **recorded** (audit `PAYMENT_EDIT` old_values) and the
  old allocations are **reversed, not deleted** — nothing is overwritten
  (REQ 10).

---

## 16. Concurrency and locking (REQ 14)

- Every operation above is **one transaction**; any failure rolls everything
  back.
- **Row locking:** each financial operation first locks the `bmr_accounts` row
  `FOR UPDATE`. Since all obligations belong to the BMR, this serializes all
  concurrent allocation attempts for that BMR (REQ 19 CASE 12).
- **BMR-number sequence:** `create_bmr` calls `nextval('bmr_number_seq')` in the
  same transaction; the atomic next + unique index means concurrent BMR creation
  never collides on a number (REQ 4 final).
- **Installment row lock + cache cap:** `apply_allocation_plan` locks the target
  installment `FOR UPDATE` and re-reads the transactionally maintained
  `paid_amount` cache, so a second transaction that races to fund an
  installment is rejected when its amount no longer fits the remaining
  balance. Partial allocations are allowed (00034 / 00077), so the obsolete
  one-ACTIVE-allocation-per-installment unique index was dropped (00078).
- **Cap CHECKs + triggers** (booking money, dev charge, and
  `paid_amount <= amount` on installments) are the final guard against
  over-allocation.

---

## 17. Worked cases — exact record changes (REQ 19)

Reference BMR 506 (two plots, shared 50 × ৳2,800 schedule, D1 ৳20,000,
D2 ৳10,000, booking money ৳50,000 per plot).

### CASE 1 — One BMR + one plot + 50 installments

Records created: `bmr_accounts` (1), `ownership_history` (1, initial),
`bmr_properties` (1, Plot 101), `installments` (**50**, `installment_no`
1..50, `amount` 2,800, `paid_amount` 0). Property 101 → `BOOKED`. Total
payable = 50,000 + 140,000 + D-charges.

### CASE 2 — One BMR + two plots + ONE shared 50-installment schedule

Records created: `bmr_accounts` (1), `ownership_history` (1), `bmr_properties`
(**2**, Plot 101 + Plot 102), `installments` (**50 — one shared set**, NOT 100).
Properties 101, 102 → `BOOKED`. Installment amounts unchanged; schedule is
BMR-wide. This is the confirmed multi-plot model (REQ 1).

### CASE 3 — One payment allocated across two plots (REQ 9)

Payment ৳40,000; admin plan: `BOOKING Plot 101 ৳20,000` +
`BOOKING Plot 102 ৳20,000`.

Records changed: `payments` (1, amount 40,000, ACTIVE); `payment_allocations`
(2 — one tagged `bmr_property_id=Plot101` type BOOKING 20,000, one tagged
`bmr_property_id=Plot102` type BOOKING 20,000); both
`bmr_properties.booking_money_received` → 20,000. Both plots' obligations
partially settled by one payment.

### CASE 4 — One payment to installments + development charge

Payment ৳8,400; admin plan: `INSTALLMENT 1 (2,800)`, `INSTALLMENT 2 (2,800)`,
`INSTALLMENT 3 (2,800)`, `DEV_CHARGE D1 (0)`. → 3 INSTALLMENT allocations +
0 to D1. Installments 1–3 `paid_amount` → 2,800 (PAID). (Alternatively plan
`INSTALLMENT 1-2` + `DEV_CHARGE D1 2,800`.) The mix is whatever the admin
chooses (REQ 2).

### CASE 5 — Multiple development charges

Records: two `development_charges` rows (D1 20,000, D2 10,000) under the same
BMR (REQ 3). Payment ৳10,000 plan `DEV_CHARGE D2 10,000` → D2 complete.
Payment ৳20,000 plan `DEV_CHARGE D1 20,000` → D1 complete. Each charge's
`paid_amount` accumulates independently and appears separately in balance
reports.

### CASE 6 — Payment edited after allocation

See §15 worked example: audit `PAYMENT_EDIT` records original ৳20,000 +
allocation snapshot; old allocations → REVERSED (history kept); caches
decremented; re-allocation of ৳15,000 per new admin plan; all in one
transaction. Records changed: `audit_logs` (1+), `payment_allocations`
(old lines REVERSED, new lines INSERTED), `installments`/`development_charges`
cache columns, `payments.amount`.

### CASE 7 — Cheque bounced after allocation

See §10: `payments.status` → BOUNCED (+`bounced_at`, `bounce_reason`);
each ACTIVE allocation of the payment → REVERSED; affected installments
`paid_amount` → 0 (UNPAID); any DEV_CHARGE/BOOKING caches decremented;
`audit_logs` BOUNCE + REVERSE rows. Atomic.

### CASE 8 — BMR cancelled

See §12: `bmr_accounts.status` → CANCELLED (+`cancelled_at`, `cancelled_by`);
unpaid `installments` → CANCELLED (paid ones keep state); unpaid
`development_charges` → CANCELLED; `bmr_properties` → CANCELLED;
`properties.status` **unchanged** (no auto-AVAILABLE; REQUIRES CLIENT
CONFIRMATION). All financial history (payments, allocations, refunds) stays.

### CASE 9 — Partial refund

See §13.1: `refunds` (1, amount 5,600), `refund_allocations` (2 × 2,800),
two `payment_allocations` → REVERSED (`reversed_by_refund_allocation_id` set),
installments 1–2 → UNPAID. Net = original 8,400 − refund 5,600 = 2,800
(reconstructable). No negative balances.

### CASE 10 — Full refund

See §13.1: `refunds` (1, amount = full), `refund_allocations` covering every
selected allocation, all selected `payment_allocations` → REVERSED, caches
zeroed. Original payment row remains; original + refund reconstruct net ৳0.

### CASE 11 — Ownership transferred

See §11: `ownership_history` old row `valid_to` = transfer date (closed);
new row inserted (`valid_from` = transfer date, `valid_to` = NULL);
`bmr_accounts.customer_id` updated; `bmr_documents` TRANSFER rows added.
Previous owner's row + period remain; all financial history and plot links
unchanged.

### CASE 12 — Two admins allocating concurrently

Admin A and Admin B both attempt to allocate the same unpaid installment
(৳2,800) of BMR 506 at the same time.

```
A: BEGIN; LOCK bmr506 FOR UPDATE; ...  -- A holds the lock
B: BEGIN; LOCK bmr506 FOR UPDATE; ...  -- B blocks (waits on the lock)
A: allocates installment 5, commits.
B: acquires lock, re-checks target → installment 5's remaining balance can no
   longer take B's amount; B's plan is invalid → B's transaction fails/rolls
   back cleanly.
```

Even if both somehow passed the lock (impossible here), the **`paid_amount`
CHECK + cache verifier** make B's second INSERT fail: the cache update would
exceed the installment amount. Installments can never be over-funded; balances
stay consistent (REQ 14).

---

## Summary of invariants (always true at rest)

| # | Invariant | Where enforced |
|---|-----------|----------------|
| 1 | `total_payable = Σ booking money + Σ dev charges + Σ installments` | definition, derivation only |
| 2 | `Σ ACTIVE payment_allocations(bmr_id) ≤ total_payable` | sum of target caps |
| 3 | `0 ≤ installments.paid_amount ≤ amount` (partials allowed) | `CHECK` + allocation cap |
| 4 | `bmr_properties.booking_money_received ≤ booking_money_amount` | `CHECK` |
| 5 | `development_charges.paid_amount ≤ amount_due` | `CHECK` |
| 6 | An installment's ACTIVE allocations never exceed its amount (partials allowed; racing admins serialize on the locked installment row and the loser is rejected) | `apply_allocation_plan` `FOR UPDATE` cap + `paid_amount` cache CHECK |
| 7 | One shared schedule per BMR: `UNIQUE (bmr_id, installment_no)` | unique index |
| 8 | Payments never hard-deleted; status ∈ ACTIVE \| CANCELLED \| BOUNCED | app + enum |
| 9 | Refunds never hard-deleted; `Σ refund_allocations = refunds.amount`; refund ≤ net received | trigger + app |
| 10 | Installments/dev-charge/booking caches only change inside allocation/refund transactions; otherwise read-only | app architecture |
| 11 | `bmr_number` unique, auto-generated serial (`integer`), never reused, never edited; BMR never reactivated after cancellation | sequence + unique + trigger |
| 12 | Every financial operation produces ≥1 audit row in the same tx | app architecture |
| 13 | At most one current owner per BMR | partial unique index |
| 14 | At most one ACTIVE `bmr_properties` per property | partial unique index |
| 15 | Ledger reconstructable from `payments` + `payment_allocations` + `refunds` + `refund_allocations` alone | design (REQ 13) |