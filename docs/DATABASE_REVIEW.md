# Database Safety Review — Real Estate Management System

> **Status: DESIGN REVIEW (Stage 2 Revision).** This document is a systematic
> audit of `docs/DATABASE_ARCHITECTURE.md` and `docs/FINANCIAL_RULES.md`
> **after** the client's confirmed requirements (REQ 1–20) **and the final Stage
> 2 closure confirmation** were incorporated, and **before any implementation**. Each confirmed requirement is examined:
> **Requirement → Design response → Verdict.** Where the review found that a
> previous design decision contradicted a confirmed requirement, the design was
> changed and the change is recorded here.
>
> No migrations, tables, or application code were created as part of this
> review.

---

## Part A — Audit of the previous design against the confirmed requirements

The earlier design was reviewed requirement-by-requirement. The following
defects were found and **fixed** in the revised architecture/financial rules.

### A1. 50 installments were per booking — now per BMR (REQ 1)

**Previous design:** `bookings` (1 per property) each carried its own 50
installments; a BMR with two plots had two schedules.

**Confirmed requirement (REQ 1):** one BMR with multiple plots has **ONE**
shared 50-installment schedule covering those plots; a separate schedule is not
created per plot.

**Fix applied:** `bookings` → `bmr_properties` (pure BMR↔plot link, no
schedule); `installments` re-parented to `bmr_accounts` with
`UNIQUE (bmr_id, installment_no)`; installment terms (`installment_count`,
`installment_amount`) moved onto `bmr_accounts`; installments are generated
once per BMR (FINANCIAL_RULES §3). **Verdict: fixed.**

### A2. Automatic allocation contradicted REQ 2

**Previous design:** payment allocation was automatic —
"oldest unpaid installments first, remainder to development charge".

**Confirmed requirement (REQ 2):** the **admin** decides how a payment is
allocated. The system must NOT automatically decide installments-first →
development charge unless the admin explicitly chooses it. A single payment may
cover installments, dev charges, booking money, and multiple plots of the same
BMR.

**Fix applied:** `record_payment` now takes an explicit admin **plan** of
targets; the server validates (targets belong to the BMR, caps, Σ = amount) and
applies atomically (FINANCIAL_RULES §5). A UI suggestion is never committed
silently. `payment_allocations` gained an optional `bmr_property_id` so one
payment can be tagged across plots (REQ 9). **Verdict: fixed.**

### A3. Refunds did not exist — added (REQ 12)

**Previous design:** no refund mechanism; cancellation offered no way to return
money.

**Confirmed requirement (REQ 12):** refunds are required — amount, date, method,
related payment/allocation, reason, approving admin, audit history; the original
payment is never deleted; original + refund must be reconstructable; no
negative/inconsistent balances.

**Fix applied:** `refunds` and `refund_allocations` tables added; refunds are
proper financial reversals that flip the referenced `payment_allocations` to
`REVERSED` (pointing at the refund line) and undo caches, all atomically
(architecture §16–§17, FINANCIAL_RULES §13). **Verdict: fixed.**

### A4. Payment editing re-allocated implicitly — now safe & explicit (REQ 10)

**Previous design:** editing an ACTIVE payment re-ran allocation but the
original value was not explicitly recorded as a first-class audit fact.

**Confirmed requirement (REQ 10):** edit must (1) preserve audit history,
(2) record the original value, (3) update the payment, (4) recalculate
allocations, (5) update installment/payment status, (6) update balances — all
atomically; history is never overwritten.

**Fix applied:** `edit_payment` records a `PAYMENT_EDIT` audit row with the full
original payment state **first**, then reverses old allocations (never deletes)
and re-allocates the new amount per an admin plan, in one transaction
(FINANCIAL_RULES §15). **Verdict: fixed.**

### A5. BMR cancellation auto-set property to AVAILABLE — removed (REQ 11)

**Previous design:** BMR cancellation set affected `properties.status =
'AVAILABLE'` automatically.

**Confirmed requirement (REQ 11):** a cancelled BMR does **not** automatically
return the property to AVAILABLE; property status follows the company's business
process, and the exact post-cancellation status is marked REQUIRES CLIENT
CONFIRMATION.

**Fix applied:** `cancel_bmr` no longer touches `properties.status`
(FINANCIAL_RULES §12); open item logged (architecture §22.4). **Verdict: fixed.**

### A6. BMR number — final confirmation: auto-generated serial (REQ 4)

**Intermediate design:** the BMR number was treated as admin-entered text (the
interim answer to REQ 4). The **final confirmation** confirms the system must
safely generate the next serial; the admin must not type the next serial for new
BMRs; the system must continue 1001, 1002, … without structural change.

**Confirmed requirement (REQ 4 final):** `bmr_accounts.bmr_number` is a **text
identifier**, `UNIQUE` per owner via `bmr_number_key`, auto-generated by the
system as `nextval('bmr_number_seq')::text` (or manually entered for legacy
imports), searchable, and **never** the PK. No maximum of 1000 BMRs is imposed.
The `bmr_number_key` computed column (`upper(regexp_replace(btrim(bmr_number),
'\s+', '', 'g'))`) provides whitespace-insensitive, case-insensitive uniqueness
and correct numeric sorting.

**Fix applied (migration 00082):** `bmr_number` converted from `integer` to `text`
to preserve exact legacy printed formats (Bengali/Western digits, slashes,
leading zeros, internal spaces). Auto-generation uses `nextval('bmr_number_seq')::text`.
Unique index on `(owner_id, bmr_number_key)` backstops concurrency; numbers are
never reused; data import preserves original numbers and seeds the sequence via
`setval`. Shape constraint enforces 1-40 chars, trimmed, no control characters.
**Verdict: implemented as text for legacy format preservation; deviation from
original integer requirement documented.**

### A7. Installment due dates existed — removed (REQ 5)

**Previous design:** `installments.scheduled_date NOT NULL` + an overdue partial
index and overdue reporting.

**Confirmed requirement (REQ 5):** there are NO specific installment dates or
deadlines; the system still needs installment number 1–50, amount, paid/unpaid
state, payment allocation, remaining balance — but no invented due dates.

**Fix applied:** `scheduled_date` column and overdue index **removed**;
installments now carry only `installment_no`, `amount`, `status`,
`paid_amount`. No late-fee/due-date logic (also REQ 20A). **Verdict: fixed.**

### A8. Payment method fields realigned (REQ 6)

**Previous design:** `bank_name`/`bank_account`/`cheque_number`/`cheque_date`/
`transaction_reference` with loose method coupling; BANK required bank details.

**Confirmed requirement (REQ 6):** Cash = amount + date; Cheque = amount + date +
cheque number + bank; Mobile Banking = amount + date + provider + transaction
ID/reference; Bank = no bank/account info required; unnecessary bank fields must
not be mandatory.

**Fix applied:** `bank_account` removed; CHEQUE requires `cheque_number` +
`bank_name`; MOBILE_BANKING requires `mobile_banking_provider` +
`transaction_reference`; BANK/CASH require no extra detail (architecture §13;
enforced by CHECKs). **Verdict: fixed.**

### A9. Nominee was required — now optional (REQ 8)

**Previous design:** one required nominee per customer, enforced at app layer.

**Confirmed requirement (REQ 8):** previous-owner nominee information is
optional; ownership history must still preserve the previous owner; nominee data
must not be mandatory for historical owners.

**Fix applied:** `nominees` is now zero-or-one per customer (partial unique), no
app-layer requirement (architecture §6). **Verdict: fixed.**

### A10. Multiple projects documented as a business rule (REQ 7)

**Previous design:** kept the `projects` table but treated "one project" as the
working assumption.

**Confirmed requirement (REQ 7):** multiple projects may exist; current priority
is the existing project; a customer/BMR does not normally move across projects;
a purchase in another project gets a new BMR.

**Fix applied:** `bmr_accounts.project_id` added; the business rule is documented
(architecture §7, §9); schema supports multiple projects without complicating
the current implementation. **Verdict: handled.**

---

## Part B — Standard checklist (re-audited on the revised design)

### B1. Double-counted money

**Risk:** booking money or dev charges counted twice; a payment counted under
multiple targets.

**Response:** payable = Σ booking money terms + Σ dev-charge terms + Σ
installment terms (disjoint, each term counted once). Paid = Σ ACTIVE
`payment_allocations` only. A refunded/reversed allocation is `REVERSED` and
excluded from paid. `CHECK`s on `payment_allocations` force exactly one target
type per row (`INSTALLMENT ⇔ installment_id`, `DEV_CHARGE ⇔ development_charge_id`,
`BOOKING ⇒ bmr_property_id`). **Verdict: handled.**

### B2. One payment covering multiple plots of one BMR

**Risk:** the schema cannot represent REQ 9 ("one payment = ৳40,000 across Plot
101 and Plot 102").

**Response:** `payment_allocations.bmr_property_id` (optional) tags each
allocation to a plot; a single `payments` row can have allocations tagged to
several plots, with a trigger ensuring every tagged plot belongs to the payment's
BMR (FINANCIAL_RULES §5, CASE 3). **Verdict: handled.**

### B3. Multiple development charges

**Risk:** assuming one dev-charge row per BMR.

**Response:** `development_charges` is a child of `bmr_accounts` (1:N), no
uniqueness on label; optional `bmr_property_id` for plot attribution (REQ 3,
architecture §12; FINANCIAL_RULES §7). **Verdict: handled.**

### B4. Duplicate BMR numbers / orphan records

**Risk:** two BMRs sharing one business number; rows pointing at deleted
parents.

**Response:** `bmr_number` `UNIQUE` (auto-generated serial, REQ 4 final); all FKs `uuid` with
`ON DELETE RESTRICT`/`NO ACTION`; financial tables never delete parents.
**Verdict: handled.**

### B5. Invalid installment states / negative balances

**Risk:** installment numbers outside 1–50, partial-paid states, balances below
zero.

**Response:** `CHECK (installment_no BETWEEN 1 AND 50)`, `CHECK (paid_amount IN
(0, amount))`, `CHECK (amount > 0)`, `UNIQUE (bmr_id, installment_no)`. All caps
(`booking_money_received ≤ amount`, `paid_amount ≤ amount_due`) plus
`CHECK (col >= 0)` on every money column. Refunds reverse allocations so paid
sums only decrease toward zero. **Verdict: handled.**

### B6. Over-allocation and race conditions

**Risk:** two admins allocate the same remaining balance/installment
simultaneously (REQ 14, REQ 19 CASE 12).

**Response:** three layers — (1) the transaction **locks `bmr_accounts` FOR
UPDATE** first (serializes all concurrent allocation for the BMR, since every
obligation belongs to the BMR); (2) the **partial unique index**
`payment_allocations(installment_id) WHERE status='ACTIVE'` makes double-funding
of an installment fail unconditionally; (3) cap `CHECK`s + triggers reject
over-allocation. **Verdict: handled.**

### B7. Bounced cheque integrity (REQ 15)

**Risk:** a bounced cheque leaves installments marked paid or loses the payment
record.

**Response:** `bounce_cheque` reverses every ACTIVE allocation (installments →
unpaid; dev-charge/booking caches decremented), sets `payments.status='BOUNCED'`
(+`bounced_at`/`bounce_reason`), audits everything — one atomic transaction; the
payment row remains (FINANCIAL_RULES §10). **Verdict: handled.**

### B8. Cancelled-payment integrity

**Risk:** a cancelled payment still counts toward paid balances or is physically
deleted.

**Response:** cancellation = reversal loop + `status='CANCELLED'`, atomic; paid
queries filter `status='ACTIVE'`. **Verdict: handled.**

### B9. Payment editing safety (REQ 10)

**Risk:** editing a payment overwrites history or leaves inconsistent balances.

**Response:** `edit_payment` records the original value (audit), reverses old
allocations (kept as history), re-allocates the new amount per an admin plan,
and updates caches/status — one transaction; invalid new plans roll back
(FINANCIAL_RULES §15). **Verdict: handled.**

### B10. Refund correctness (REQ 12)

**Risk:** refunds delete the original payment, over-refund, or create negative
balances.

**Response:** refunds are separate rows that reverse specific allocations;
`refundable ≤ net received − already refunded`; `Σ refund_allocations =
refunds.amount`; reversed allocations drop out of paid sums so balances move to
zero but never below (FINANCIAL_RULES §13; architecture §16–§17, §24). Full
reconstruction from `payments + payment_allocations + refunds +
refund_allocations`. **Verdict: handled.**

### B11. Ownership history loss (REQ 16)

**Risk:** transfer overwrites the owner.

**Response:** `ownership_history` period rows (close old, insert new, partial
unique for one current owner); `bmr_accounts.customer_id` is only a cache.
Previous owner's row and closed period remain; nominee optional (REQ 8).
**Verdict: handled.**

### B12. Financial source of truth (REQ 13)

**Risk:** cached balances become the only authority and drift.

**Response:** authoritative history = `payments + payment_allocations + refunds +
refund_allocations`. Caches are performance/index/constraint-only, never
admin-editable, and only mutated inside the same transactions that write the
allocations; caches are rebuildable from history at any time. Documented in
architecture §24 with a planned invariant test suite. **Verdict: handled.**

### B13. Deletion safety, FK coverage, indexing, security

Unchanged from the previous review and re-verified on the revised schema:
physically deletable tables are limited to non-financial ones (soft-delete +
90-day `deleted_records`); every `…_id` is a real FK; indexes (architecture §21)
cover BMR-number search (REQ 4), status lists, and payment/refund lookups (no
overdue index — no due dates, REQ 5); RLS on every table, server-only
`service_role`, constraint-enforced invariants. **Verdict: handled.**

---

## Part C — Residual risks / open items (REQUIRES CLIENT CONFIRMATION)

These are genuine business questions, **not** design defects. None is silently
locked in; each is flagged in the architecture (§22) and financial rules.

> Resolved by the final confirmation and removed from this list: **BMR number
> format** (now an auto-generated serial integer, §A6) and **late-payment rules**
> (confirmed: no late fee, no penalty, no interest, and no fixed installment due
> dates).

1. **Booking-money adjustment semantics (REQ 20B)** — reduce-total-balance vs
   allocate-to-installments vs both is unresolved. Term stored per plot; the
   adjustment operation is open and must remain configurable until fully
   confirmed.
2. **Property status after BMR cancellation (REQ 11)** — not auto-AVAILABLE;
   exact post-cancellation status open.
3. **BMR ↔ project binding (REQ 7)** — a new project = new BMR; confirm no
   single BMR spans projects.
4. **Per-plot vs BMR-wide booking money** — design defaults to per-plot.
5. **Bounced refunds** — whether a refund itself (e.g. refund cheque) can bounce
   and need reversal.

---

## Review conclusion

The revised design — after incorporating REQ 1–20 — passes the checklist for
the shared per-BMR schedule, admin-driven allocation, multi-plot payments,
multiple development charges, refunds, payment editing, bounced cheques, BMR
cancellation semantics, ownership transfer, source-of-truth reconstruction,
concurrency safety, deletion safety, FK coverage, indexing, and security.

Structural fixes applied during this revision:

1. **`bookings` → `bmr_properties`** and **`installments` re-parented to
   `bmr_accounts`** — one shared 50-schedule per BMR (REQ 1).
2. **Allocation is admin-driven** — automatic installments-first logic removed
   (REQ 2).
3. **`refunds` + `refund_allocations` added** (REQ 12).
4. **`edit_payment` records original value and reverses-then-reallocates**
   atomically (REQ 10).
5. **BMR cancellation no longer auto-flips property to AVAILABLE** (REQ 11).
6. **BMR number is an auto-generated serial integer** from `bmr_number_seq`,
   unique and searchable (REQ 4 final).
7. **Installment due dates and overdue index removed** (REQ 5).
8. **Payment method fields realigned** — BANK needs no bank fields (REQ 6).
9. **Nominee made optional**, incl. historical owners (REQ 8).
10. **`project_id` on BMR** with documented multi-project rule (REQ 7).

The database must **not** be implemented until the open items in Part C are
answered and this review is re-run against the final answers.

> As required, no migrations, no tables, and no application code were produced
> by this stage.