# Database Architecture — Real Estate Management System

> **Status: DESIGN ONLY (Stage 2 Revision).** No database tables, migrations, or
> application code have been created. This document is the reference schema
> design for the eventual Supabase PostgreSQL database.
>
> This is a **revision** of the earlier design. Every change from the previous
> architecture is explained inline under the heading **Change from previous
> design**. The confirmed client answers that drove each change are cited by
> requirement number (REQ 1–20), plus the **final Stage 2 closure confirmation**
> — most notably that BMR numbers are **auto-generated serial integers**, not
> admin-entered text.
>
> This document **supersedes the entity sketch** in `docs/DATABASE_PLAN.md`
> where they differ. The earlier file remains as the high-level plan; the
> authoritative design is this document plus `docs/FINANCIAL_RULES.md`.

---

## 1. Design principles

1. **PostgreSQL is the source of truth** for all financial data.
2. **Money is never a floating point number.** All amounts are
   `NUMERIC(14, 2)`, stored in taka with two decimal places.
3. **All financial writes happen inside one database transaction** — payment +
   allocations + installment/dev-charge/booking state + refund records + audit
   either all succeed or all roll back. Nothing relies on browser JavaScript.
4. **The authoritative financial history is `payments` + `payment_allocations`
   + `refunds` + `refund_allocations` (+ reversal state), not any cached
   balance.** Cached values (`paid_amount`, `booking_money_received`,
   `paid_amount` on dev charges) exist only for performance, indexing, and
   constraint enforcement, and may only be changed inside the same controlled
   database transactions that write the allocations (see §24).
5. **Financial rows are never physically deleted.** They are cancelled,
   reversed, or refunded and remain in history.
6. **Non-financial rows are soft-deleted** and recoverable for 90 days.
7. **The customer and the BMR are separate entities.** A customer may own many
   BMRs. BMR identity never changes after creation.
8. **The BMR is the financial unit, not the plot and not the customer.** A BMR
   owns one shared 50-installment schedule across all its plots; installments
   never exist per plot (REQ 1, REQ 17).
9. **The admin decides payment allocation.** The system never silently decides
   "installments first, then development charge". Allocation is admin-driven and
   validated by the database (REQ 2).
10. **Business identity (BMR number, plot number) and technical identity (UUID)
     are separate.** UUIDs are the primary keys; business numbers are `UNIQUE`
     but never the PK. The BMR number is an **auto-generated serial integer**
     (starting around 100, unbounded), never typed by the admin and never reused
     (REQ 4, final confirmation).
11. **Nothing is invented.** Every point that the client has not confirmed is
    collected in section 22 (REQUIRES CLIENT CONFIRMATION). No silent
    assumptions. Notably: no installment due dates (REQ 5), no late-fee
    calculation (REQ 20A), no auto property-re-availability after BMR
    cancellation (REQ 11).

---

## 2. Naming and type conventions

- All primary keys: `uuid` (`gen_random_uuid()`).
- All `…_id` foreign keys: `uuid`.
- All tables carry `created_at timestamptz NOT NULL DEFAULT now()` and
  `updated_at timestamptz NOT NULL DEFAULT now()`.
- Business identifiers are separate from primary keys: `bmr_accounts.bmr_number`
  is an `integer` filled from the dedicated sequence `bmr_number_seq`
  (`START WITH 100`, `NO MAXVALUE`) so creation is concurrency-safe and the
  column stays `UNIQUE`; plot numbers remain human text. Business identifiers
  are never the primary key.
- Money columns: `numeric(14,2) NOT NULL DEFAULT 0` with
  `CHECK (col >= 0)` unless stated otherwise.
- Dates: `date` where a calendar date is meant; `timestamptz` for audit/pinned
  moments.
- Optional text/phone/NID fields use `NULL`; phone/NID are stored as text
  (leading zeros are significant, no numeric coercion).
- Status values use PostgreSQL `ENUM`s (or `TEXT`+`CHECK`; enum chosen for
  clarity). The full enum list is in section 3.
- **There is deliberately no `scheduled_date`/due date on installments** (REQ
  5). Payments still carry a `payment_date`, and booking/transfer dates are
  recorded, but no monthly installment due-date is modelled until the client
  confirms one.

---

## 3. Entity list (18 tables)

| # | Table | Role | Status vs previous |
|---|-------|------|--------------------|
| 1 | `profiles` | Staff who operate the system (maps to `auth.users`) | unchanged |
| 2 | `customers` | People the company deals with (current + past owners) | unchanged |
| 3 | `nominees` | Optional nominee per customer | **made optional** |
| 4 | `projects` | Land development projects | unchanged (multi-project supported) |
| 5 | `properties` | Plots/units (inventory, ~600) | unchanged |
| 6 | `bmr_accounts` | The BMR: auto-serial number, owner, shared 50-installment terms | **BMR number auto-generated serial; carries installment terms** |
| 7 | `bmr_properties` | **Renamed from `bookings`** — the per-plot link of a BMR with its per-plot booking money | **renamed + financial terms removed** |
| 8 | `installments` | **The shared 50-installment schedule of a BMR** (not per booking) | **moved to BMR level; dates removed** |
| 9 | `development_charges` | Variable charges, separate from installments; **multiple allowed** | **attached to BMR; optional plot tag** |
| 10 | `payments` | Money received | **method fields aligned to REQ 6** |
| 11 | `payment_allocations` | How a payment is applied to targets | **admin-driven; optional plot tag** |
| 12 | `refunds` | **NEW** — money returned to the customer after cancellation | **added** |
| 13 | `refund_allocations` | **NEW** — how a refund reverses payment allocations | **added** |
| 14 | `ownership_history` | Chronological owner periods of a BMR | unchanged |
| 15 | `customer_documents` | Versioned customer paperwork | unchanged |
| 16 | `bmr_documents` | Versioned BMR paperwork | unchanged |
| 17 | `audit_logs` | Who/what/when/old/new for important changes | unchanged |
| 18 | `deleted_records` | Soft-delete registry (90-day recovery) | unchanged |

> **Structural changes (REQ 18 re-evaluation) — why:**
>
> - **`bookings` → `bmr_properties`.** The confirmed model (REQ 17) is
>   `Customer → BMR Accounts → Properties/Plots → one shared 50-installment
>   schedule → Payments → Payment Allocations`. There is no financial-terms
>   "booking" entity between the BMR and its plots. The old `bookings` table
>   carried per-booking installment schedules and booking-money terms; both of
>   those responsibilities move (schedule → `bmr_accounts`/`installments`;
>   booking money → per-plot on `bmr_properties`). What remains is a pure link
>   table that records *which plot belongs to which BMR* (and the per-plot
>   booking money deposit). It is renamed to make its role clear.
> - **`installments` re-parented to `bmr_accounts`.** One shared 50-installment
>   schedule per BMR covering all of its plots (REQ 1). A BMR with two plots
>   has exactly 50 installments, not 100.
> - **`refunds` + `refund_allocations` added.** Refunds are a confirmed
>   requirement (REQ 12) and are proper financial reversals, not negative
>   payments (see §16–§17).
> - **Everything else kept** because it still maps 1:1 to confirmed concepts.

Enums: `user_role`, `customer_status`, `bmr_status`, `bmr_property_status`,
`property_status`, `installment_status`, `payment_status`, `payment_method`,
`allocation_type`, `allocation_status`, `refund_status`,
`document_type_customer`, `document_type_bmr`. Their value sets are given
inline in each entity's "Fields" tables throughout this document.

---

## 4. `profiles`

**Purpose:** Maps a Supabase `auth.users` row to an operating staff member and
their role. Authentication is handled by Supabase Auth; this table holds the
operational profile and access level.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | Equal to `auth.users.id` (1:1) |
| `full_name` | `text NOT NULL` | |
| `role` | `user_role NOT NULL` | `ADMIN`, `STAFF` |
| `phone` | `text` | |
| `is_active` | `boolean NOT NULL DEFAULT true` | Deactivate without deleting |
| `created_at`, `updated_at` | as per convention | |

### Keys / constraints

- PK: `id`.
- FK: `id → auth.users(id)`.
- Indexes: role for admin queries.

### Deletion

Staff are deactivated (`is_active = false`), never deleted — historical audit
rows reference them forever.

---

## 5. `customers`

**Purpose:** One row per person (buyer, previous owner, new owner). Core
identity lives here **once**; BMRs reference the customer instead of copying
identity. A customer may own many BMRs; a customer may appear in ownership
history even if they no longer own anything.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `full_name` | `text NOT NULL` | |
| `father_name` | `text` | |
| `mother_name` | `text` | |
| `date_of_birth` | `date` | |
| `phone` | `text NOT NULL` | Primary contact; indexed |
| `alternate_phone` | `text` | Optional |
| `email` | `text` | `CHECK`ed as email-like at app layer |
| `nid` | `text` | Business identifier, nullable |
| `address` | `text` | |
| `profession` | `text` | |
| `status` | `customer_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `ARCHIVED` |
| `deleted_at` | `timestamptz` | Soft delete (only when no financial involvement) |
| `deleted_by` | `uuid` | → `profiles.id` |

### Keys / constraints

- PK: `id`.
- FK: `deleted_by → profiles(id)`.
- Unique: partial unique on `nid` where `deleted_at IS NULL` (restores must
  not collide).
- Check: `phone` non-empty.
- Indexes: `phone`, `full_name`, `nid` (see section 21).
- Notes: the customer's current photo is looked up through
  `customer_documents` (`document_type='PHOTO'`, `is_current=true`).

### Deletion

- **Soft delete** only when the customer has **no** BMRs, payments, refunds, or
  ownership history (pure duplicate or mis-entry). Recovery window: 90 days.
- A customer who **does** have financial involvement can never be deleted; use
  `status = 'ARCHIVED'` instead. Financial history must never disappear.

---

## 6. `nominees`

**Purpose:** A nominee is **optional** (REQ 8). At most one current nominee per
customer, and no nominee is required — in particular, a customer who only
appears as a **previous owner in history** does not need nominee data.

> **Change from previous design:** previously "one required nominee per
> customer, enforced at app layer". Now zero-or-one, optional everywhere. The
> table is kept because nominee data is still meaningful when provided.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `customer_id` | `uuid NOT NULL` | The owning customer |
| `full_name` | `text NOT NULL` | |
| `relation` | `text NOT NULL` | e.g. spouse, child |
| `nid` | `text` | |
| `date_of_birth` | `date` | |
| `phone` | `text` | |
| `address` | `text` | |
| `deleted_at`, `deleted_by` | as per convention | |

### Keys / constraints

- PK: `id`.
- FK: `customer_id → customers(id)`.
- Partial unique: `(customer_id) WHERE deleted_at IS NULL` — at most one
  current nominee per customer; zero is allowed.
- Check: relation non-empty.

### Deletion

Soft delete with the customer. No app-layer "nominee required" rule.

---

## 7. `projects`

**Purpose:** The land project(s) the company develops. Properties belong to a
project; the visual project map is per project.

> **Business rule (REQ 7):** the company **may have multiple projects**, but
> the current priority is the existing project. A customer/BMR does **not**
> normally move across projects; a purchase in another project is handled by
> creating a **new BMR** in that project. This is why `bmr_accounts` carries
> `project_id` (section 9) and why the schema does not model cross-project
> BMR movement.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `name` | `text NOT NULL` | |
| `location` | `text` | |
| `status` | `text NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `ARCHIVED` |
| `deleted_at`, `deleted_by` | as per convention | |

### Keys / constraints

- PK: `id`.
- Unique: `name`.

### Deletion

Soft delete. An `ARCHIVED` project keeps its properties/plots and BMRs.

---

## 8. `properties` (plots)

**Purpose:** Inventory of ~600 plots/units. Each plot is its **own row**; two
plots bought by the same BMR remain two separate rows. Every plot has a map
position so the visual map can link to a clickable detail view.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `project_id` | `uuid NOT NULL` | → `projects.id` |
| `plot_number` | `text NOT NULL` | Business identifier, e.g. `101`, `A-12` |
| `size` | `numeric(14,2)` | E.g. katha |
| `size_unit` | `text` | E.g. `katha`, `decimal` |
| `price` | `numeric(14,2) NOT NULL DEFAULT 0` | Base price (informational) |
| `status` | `property_status NOT NULL DEFAULT 'AVAILABLE'` | `AVAILABLE`, `BOOKED`, `SOLD` |
| `map_row` | `int` | Map position (optional) |
| `map_col` | `int` | Map position (optional) |
| `map_polygon` | `jsonb` | Optional geometry for irregular plots |
| `notes` | `text` | |
| `deleted_at`, `deleted_by` | as per convention | |

### Keys / constraints

- PK: `id`.
- FK: `project_id → projects(id)`.
- **Unique: `(project_id, plot_number)`** partial where `deleted_at IS NULL`.
- **Partial unique index on `bmr_properties`:** `(property_id) WHERE status =
  'ACTIVE'` — a plot can be linked to only one active BMR at a time (section
  10).
- Indexes: `status`, `(project_id, plot_number)`.

### Status lifecycle

`AVAILABLE → BOOKED` (on `bmr_properties` creation) `→ SOLD` (when the BMR's
obligations are fully settled). Status is **maintained by the write
transaction**, never by the frontend directly.

> **REQ 11 — property status on BMR cancellation:** a cancelled BMR does
> **not** automatically return its plots to `AVAILABLE`. Property status after
> cancellation stays whatever the company's business process dictates. The
> exact post-cancellation status is **REQUIRES CLIENT CONFIRMATION** (section
> 22, item 4). Until confirmed, the cancellation procedure (FINANCIAL_RULES
> §12) leaves `properties.status` untouched.

### Deletion

Soft delete allowed for `AVAILABLE` plots only. Plots ever referenced by a
`bmr_properties` row are permanent.

> Note: plot number is text (may contain block prefixes like `B-12`). No
> `101 + 102` merging — plots are always independent rows linked to the same
> BMR via separate `bmr_properties` rows, under **one shared installment
> schedule** (REQ 1).

---

## 9. `bmr_accounts`

**Purpose:** The unique account/profile identifier of the business and the
**financial unit** of the system. It owns:
- the BMR number (human/marketing identity) — an **auto-generated serial
  integer**, unique, never typed by the admin, never reused (REQ 4 final);
- the project it belongs to (REQ 7);
- the current owner (`customer_id`, a cache of `ownership_history`);
- the **shared installment terms**: fixed per-installment amount and the
  count (50), which drive the single 50-installment schedule covering all of
  the BMR's plots (REQ 1, REQ 17);
- status and cancellation facts.

**Never renamed or reused after creation.** Payment/installment/refund/property
history is attached to the BMR and persists across owner changes and
cancellation.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | Internal identity |
| `bmr_number` | `text NOT NULL` | **Human-readable identifier**; auto-generated from `bmr_number_seq` as text (starts at "100") or manually entered for legacy imports; unique per owner via `bmr_number_key`; immutable after creation |
| `bmr_number_key` | `text` (stored generated) | **Sorting key**: `upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))` — whitespace-insensitive, case-insensitive; used for unique index and numeric collation |
| `project_id` | `uuid` | → `projects.id`; intended required for new BMRs (REQ 7) |
| `customer_id` | `uuid NOT NULL` | **Current owner** (cache of ownership_history) |
| `installment_count` | `int NOT NULL DEFAULT 50` | Constant per confirmed rules |
| `installment_amount` | `numeric(14,2) NOT NULL` | Fixed per-installment amount, `> 0` (shared across plots) |
| `status` | `bmr_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `CANCELLED` |
| `generated_at` | `timestamptz NOT NULL DEFAULT now()` | Frozen at creation |
| `cancelled_at` | `timestamptz` | Set once on cancellation |
| `cancelled_by` | `uuid` | → `profiles.id` |

### Keys / constraints

- PK: `id`.
- FK: `customer_id → customers(id)`, `project_id → projects(id)`,
  `cancelled_by → profiles(id)`.
- **Unique: `(owner_id, bmr_number_key)`** — per-owner uniqueness on the normalized sorting key (migration 00082). The raw `bmr_number` preserves exact legacy format (Bengali digits, slashes, leading zeros, internal spacing).
- Check:
  - `installment_count BETWEEN 1 AND 50`
  - `installment_amount > 0`
  - `cancelled_at IS NULL OR status = 'CANCELLED'`
  - `bmr_number = btrim(bmr_number) AND char_length(bmr_number) BETWEEN 1 AND 40 AND bmr_number !~ '[[:cntrl:]]'` (shape constraint, 00082)
- Indexes: `uq_bmr_number_key_per_user` (unique on `owner_id, bmr_number_key`; used for BMR-number search and sorting), `customer_id` (customer → BMRs list), `status`, `project_id`.

### Rules enforced by design

- **BMR number is auto-generated by the system (default) or manually entered for legacy imports.** A dedicated sequence
  (`bmr_number_seq`, `START WITH 100`, `NO MAXVALUE`) supplies the next number as text
  inside the `create_bmr` transaction: `nextval('bmr_number_seq')::text`. The admin never types a serial number for new BMRs;
  two concurrent creations can never receive the same number because `nextval` is atomic and the unique index on `bmr_number_key` is the backstop.
- **Legacy import preservation:** During data import (migration 00082), existing BMRs retain their original printed numbers exactly (Bengali/Western digits, slashes, leading zeros, internal spaces). The `bmr_number_key` computed column normalizes for uniqueness and sorting: `upper(regexp_replace(btrim(bmr_number), '\s+', '', 'g'))`.
- **Numbers are never reused.** A cancelled BMR keeps its number; a rolled-back
  creation leaves a harmless gap (contiguity is not guaranteed — the confirmed
  rule is a *serial*, not "fill the lowest unused hole").
- **No upper bound.** The sequence has no `MAXVALUE`; numbering continues
  `1001, 1002, …` with no structural change. The ~1000 figure is only today's
  business range.
- **Data import:** existing BMRs are imported with their original numbers, and
  the sequence is seeded with `setval('bmr_number_seq', max(imported))` so new
  BMRs continue after the imported range.
- **Sorting:** BMR numbers are sorted using numeric collation on `bmr_number_key` (or `bmr_number` with `localeCompare(..., { numeric: true })` in TypeScript) to ensure correct ordering (e.g., "100" < "101" < "1001").
- **One customer → many BMRs** (1:N allowed).
- **No reactivation**: there is no update path to reset `status` to `ACTIVE`
  after cancellation; the app never offers it and a DB rule/trigger guards it
  (see FINANCIAL_RULES §12).
- **BMR stays the same on ownership transfer**: `id` and `bmr_number` are
  immutable; only `customer_id` changes inside the transfer transaction, while
  `ownership_history` records the full chain.
- **Shared schedule per BMR**: installments are generated against this table,
  not against individual plots (section 11).

### Deletion

**Never deleted.** A BMR can only be `CANCELLED`; its history remains
accessible indefinitely.

---

## 10. `bmr_properties`

**Purpose:** The link between a BMR and a property (plot). One row per plot a
BMR holds. Carries the per-plot arrangement facts: booking date and the
**per-plot booking money deposit** (term + received cache).

> **Change from previous design (was `bookings`):** the old `bookings` table
> owned the 50-installment schedule, the fixed installment amount, and booking
> money as a BMR+property deal. Under the confirmed model (REQ 1, REQ 17):
> - the 50-installment schedule moves to the **BMR** (`installments`),
> - the fixed installment amount moves to `bmr_accounts.installment_amount`,
> - booking money stays per-plot here (a deposit for each plot's deal),
> - the table becomes a pure, normalized BMR↔plot link with status.
>
> Why booking money stays per-plot: REQ 9's example shows a single payment
> allocated across "Plot 101 → ৳20,000, Plot 102 → ৳20,000", and REQ 2 lists
> "booking money / booking adjustment" as an allocation target. Attaching the
> booking-money term to each plot lets the admin allocate a payment to
> specific plots' obligations. The exact *adjustment* semantics remain
> REQUIRES CLIENT CONFIRMATION (section 22, item 1).

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `property_id` | `uuid NOT NULL` | → `properties.id` |
| `status` | `bmr_property_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `COMPLETED`, `CANCELLED` |
| `booking_date` | `date NOT NULL` | |
| `booking_money_amount` | `numeric(14,2) NOT NULL` | The agreed booking-money figure for this plot, `> 0` |
| `booking_money_received` | `numeric(14,2) NOT NULL DEFAULT 0` | Cache: sum of ACTIVE `BOOKING` allocations for this row |
| `notes` | `text` | |

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`, `property_id → properties(id)`.
- Unique: `(bmr_id, property_id)` — no duplicate links.
- Check:
  - `booking_money_amount > 0`
  - `0 <= booking_money_received <= booking_money_amount`
- **Partial unique index:** `(property_id) WHERE status = 'ACTIVE'` — one plot
  cannot be concurrently linked to two active BMRs.
- Indexes: `bmr_id`, `property_id`, `status`.

### Deletion

**Never deleted.** `CANCELLED` when the arrangement is void; `COMPLETED` when
the BMR's obligations are settled. History stays.

---

## 11. `installments`

**Purpose:** The **one shared 50-installment schedule per BMR**, numbered 1–50,
covering **all** of that BMR's plots (REQ 1). The installment amount is fixed
per BMR (`bmr_accounts.installment_amount`). There are **no due dates or
scheduled dates** (REQ 5): the schedule tracks number, amount, paid/unpaid
state, payment allocation, and remaining balance only. Payment state is
**derived** from active allocations, with a cached `paid_amount` for
indexing/constraint checks.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `installment_no` | `int NOT NULL` | 1..50 |
| `amount` | `numeric(14,2) NOT NULL` | = `bmr_accounts.installment_amount` at creation |
| `status` | `installment_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `CANCELLED` |
| `paid_amount` | `numeric(14,2) NOT NULL DEFAULT 0` | Cache of active (net of refunds) allocations; source of truth = allocations |

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`.
- **Unique: `(bmr_id, installment_no)`** — one schedule per BMR; a BMR with
  two plots still has exactly one `installment_no = 1`..50 (REQ 1).
- Check:
  - `installment_no BETWEEN 1 AND 50`
  - `amount > 0`
  - **`0 ≤ paid_amount ≤ amount`** (`installments_paid_amount_check` + `installments_paid_within_amount`, 00077) — an installment may be **partially paid** (client-confirmed change; `apply_allocation_plan` funds each remaining balance, 00034) but can never be over-paid or negative.
- Indexes: `bmr_id`, `(bmr_id, installment_no)`.

### Relationship to payment rules

- One payment may fund several installments — one row per installment via
  `payment_allocations` (never a comma-separated list, never a single
  `installment_id` column on the payment).
- **No overdue/date-based queries exist** (REQ 5). If the client later
  confirms due dates or late-fee rules (REQ 20A), a `scheduled_date` column and
  a partial index can be added then — they are not invented now.

### Deletion

Never deleted. When the BMR is cancelled, its unpaid/future installments are
transitioned to `CANCELLED`; paid ones keep their paid state and history.

---

## 12. `development_charges`

**Purpose:** Variable charges separate from booking money, plot price, and the
50 installments. A BMR **may have multiple** development charges (REQ 3). They
- are separate from installments,
- can vary and be added multiple times,
- are paid through `payment_allocations` of type `DEV_CHARGE`,
- appear separately in financial calculations,
- are **never** merged into the installment amount.

Each charge carries an optional plot tag (`bmr_property_id`) so a charge can be
attributed to a specific plot of the BMR; if the charge is BMR-wide the tag is
NULL.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `bmr_property_id` | `uuid` | → `bmr_properties.id`; optional plot attribution, must belong to `bmr_id` |
| `label` | `text` | e.g. "Road development", "WASA line" |
| `amount_due` | `numeric(14,2) NOT NULL` | `> 0` |
| `paid_amount` | `numeric(14,2) NOT NULL DEFAULT 0` | Cache; source of truth = allocations |
| `status` | `text NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `CANCELLED` |

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`, `bmr_property_id → bmr_properties(id)`.
- Check: `amount_due > 0`, `0 <= paid_amount <= amount_due`.
- Indexes: `bmr_id`, `bmr_property_id`.

### Notes

- **No single-row assumption.** The design explicitly supports N development
  charges per BMR (REQ 3). There is no UNIQUE constraint on (bmr, label).
- Payment against a charge is modelled as one or more `DEV_CHARGE`
  allocations; `paid_amount` accumulates up to `amount_due`.

### Deletion

Never deleted. `CANCELLED` alongside a BMR cancellation.

---

## 13. `payments`

**Purpose:** Money received from a customer, regardless of method. One payment
belongs to one BMR and is applied to one or more targets through
`payment_allocations`. Payments are **never deleted**; they are cancelled,
bounced, or refunded.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `receipt_number` | `text` | Human reference for receipts; format TBD |
| `amount` | `numeric(14,2) NOT NULL` | `> 0` |
| `payment_date` | `date NOT NULL` | |
| `method` | `payment_method NOT NULL` | `CASH`, `CHEQUE`, `MOBILE_BANKING`, `BANK` |
| `cheque_number` | `text` | Required when `method = CHEQUE` (REQ 6) |
| `cheque_date` | `date` | Optional |
| `bank_name` | `text` | Required when `method = CHEQUE` (REQ 6) |
| `mobile_banking_provider` | `text` | Required when `method = MOBILE_BANKING` (REQ 6) |
| `transaction_reference` | `text` | Required when `method = MOBILE_BANKING` (REQ 6) |
| `notes` | `text` | |
| `status` | `payment_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `CANCELLED`, `BOUNCED` |
| `bounced_at` | `timestamptz` | Set when status → BOUNCED |
| `bounce_reason` | `text` | |
| `recorded_by` | `uuid NOT NULL` | → `profiles.id` |

> **Change from previous design (REQ 6):**
> - CASH requires only `amount` + `date`.
> - CHEQUE requires `amount`, `date`, `cheque_number`, `bank_name`.
> - MOBILE_BANKING requires `amount`, `date`, `mobile_banking_provider`
>   (service/provider), `transaction_reference`.
> - BANK requires **no** bank/account fields — the previous `bank_account`
>   column and the "BANK requires bank_name" idea are removed. `bank_name` and
>   the other detail columns stay on the row but are only *required* for the
>   methods above.

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`, `recorded_by → profiles(id)`.
- Check:
  - `amount > 0`
  - `method = 'CHEQUE'        ⇒ cheque_number IS NOT NULL AND bank_name IS NOT NULL`
  - `method = 'MOBILE_BANKING' ⇒ mobile_banking_provider IS NOT NULL AND transaction_reference IS NOT NULL`
  - (BANK and CASH impose no extra required detail.)
  - `status = 'BOUNCED' ⇒ bounced_at IS NOT NULL`.
- Indexes: `bmr_id`, `payment_date`, `status`, expression index on
  `cheque_number` / `transaction_reference` / `receipt_number`.

### State machine

```
ACTIVE ──cancel──▶ CANCELLED        (allocations reversed, history kept)
ACTIVE ──bounce──▶ BOUNCED          (allocations reversed, history kept)
ACTIVE ──refund──▶ stays ACTIVE     (refunds are separate records; a full
                                     refund reverses allocations but the
                                     payment row keeps its ACTIVE/allocation
                                     history for reconstruction — REQ 12)
CANCELLED/BOUNCED: final, cannot be edited or re-activated
ACTIVE:       amount/date/method/notes may be edited by admin
              (edit re-runs allocation atomically — REQ 10)
```

> Note on the "refund" arrow: a refunded payment keeps `status = 'ACTIVE'` for
> the part that remains valid; its allocations that were refunded are marked
> `REVERSED` via `refund_allocations`. See §16–§17 and FINANCIAL_RULES §13.

### Deletion

**Never physically deleted, ever** — not even soft. The only acceptable
"removal" is `CANCELLED` (or `BOUNCED`), which keeps the record and reverses
its allocations.

---

## 14. `payment_allocations`

**Purpose:** The single, normalized link between a payment and what it pays
off. Enables a **single payment to cover multiple purposes and multiple plots
of the same BMR** (REQ 2, REQ 9) and safe, auditable reversal.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `payment_id` | `uuid NOT NULL` | → `payments.id` |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` — the BMR being paid |
| `bmr_property_id` | `uuid` | → `bmr_properties.id`; optional plot tag (REQ 9) |
| `allocation_type` | `allocation_type NOT NULL` | `BOOKING`, `INSTALLMENT`, `DEV_CHARGE` |
| `installment_id` | `uuid` | → `installments.id`, required for `INSTALLMENT` |
| `development_charge_id` | `uuid` | → `development_charges.id`, required for `DEV_CHARGE` |
| `amount` | `numeric(14,2) NOT NULL` | `> 0` |
| `status` | `allocation_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `REVERSED` |
| `reversed_by_allocation_id` | `uuid` | Self-FK; generic reversal pairing (cancel/bounce/edit) |
| `reversed_by_refund_allocation_id` | `uuid` | → `refund_allocations.id`; set when a refund reverses this allocation (REQ 12) |
| `created_by` | `uuid NOT NULL` | → `profiles.id` |

### Keys / constraints

- PK: `id`.
- FKs: `payment_id → payments(id)`, `bmr_id → bmr_accounts(id)`,
  `bmr_property_id → bmr_properties(id)`, `installment_id → installments(id)`,
  `development_charge_id → development_charges(id)`,
  `reversed_by_allocation_id → payment_allocations(id)`,
  `reversed_by_refund_allocation_id → refund_allocations(id)`,
  `created_by → profiles(id)`.
- Check — type/target pairing:
  - `allocation_type = 'INSTALLMENT' ⇔ installment_id IS NOT NULL AND development_charge_id IS NULL`
  - `allocation_type = 'DEV_CHARGE'  ⇔ development_charge_id IS NOT NULL AND installment_id IS NULL`
  - `allocation_type = 'BOOKING'     ⇒ bmr_property_id IS NOT NULL AND installment_id IS NULL AND development_charge_id IS NULL`
- Check: `amount > 0`; `status = 'REVERSED' ⇒ (reversed_by_allocation_id IS NOT NULL OR reversed_by_refund_allocation_id IS NOT NULL)`.
- **Consistency rule (trigger):** target rows must belong to the same BMR:
  - `INSTALLMENT`: `installments.bmr_id = bmr_id`
  - `DEV_CHARGE`: `development_charges.bmr_id = bmr_id`
  - any present `bmr_property_id`: `bmr_properties.bmr_id = bmr_id`
  Prevents cross-BMR misapplication.
- **Over-allocation prevented by design** (DB-enforced, not just app code):
  - a `BOOKING` allocation can never push `bmr_properties.booking_money_received`
    above its `booking_money_amount`;
  - an `INSTALLMENT` allocation can never exceed the installment's remaining
    balance (`amount - paid_amount`); partial allocations are allowed and are
    capped by `apply_allocation_plan` (00034/00070);
  - a `DEV_CHARGE` allocation can never push `paid_amount` above `amount_due`.
  These are enforced by `CHECK`s on the cached columns plus a trigger that
  rejects inserts that would exceed them.
- **Race guard:** `apply_allocation_plan` locks the target row (`for update`) and
  reads the transactionally maintained `paid_amount` cache (= Σ ACTIVE
  allocations), so two concurrent admins serialize and the loser re-reads the
  winner's cache and is rejected when its allocation no longer fits. The
  obsolete `uq_active_installment_alloc` partial unique index (one ACTIVE
  allocation per installment) was dropped by 00078 — with partial installments
  a later payment must be able to complete an earlier one. Reversals/refunds
  drop out of the ACTIVE set, so a later payment may fund the same installment
  again.
- Indexes: `payment_id`, `bmr_property_id`, `installment_id`,
  `development_charge_id`, `(status)`.

### Reversal model

A reversal is **not a delete**. It is either a new allocation row marked
`REVERSED` paired with the original, or the original row marked `REVERSED`
with a pointer to its replacement. Cancels/bounces use
`reversed_by_allocation_id`; refunds use `reversed_by_refund_allocation_id` so
the refund chain is separately reconstructable (REQ 12). In all cases a
**pair** remains that leaves complete history.

### Deletion

Never deleted. Active rows are flipped to `REVERSED` (never removed).

---

## 15. `ownership_history`

**Purpose:** The complete, chronological owner periods of a BMR. The BMR never
changes identity; ownership is a sequence of owner rows with open
(`valid_to IS NULL` = current) and closed periods. **Previous owners are never
erased**; they remain as `customers` and their ownership rows stay (REQ 16).
Nominee data for historical owners is **optional** (REQ 8).

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `owner_customer_id` | `uuid NOT NULL` | → `customers.id` |
| `valid_from` | `timestamptz NOT NULL` | When this owner took ownership |
| `valid_to` | `timestamptz` | NULL = current owner |
| `reason` | `text` | e.g. initial, transfer, succession |
| `performed_by` | `uuid NOT NULL` | → `profiles.id` |
| `notes` | `text` | |

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`, `owner_customer_id → customers(id)`,
  `performed_by → profiles(id)`.
- Check: `valid_from < valid_to` (when `valid_to` set); no overlapping periods
  per BMR (trigger).
- **Partial unique index:** `(bmr_id) WHERE valid_to IS NULL` — exactly one
  current owner per BMR.
- Indexes: `bmr_id`, `valid_to`, `owner_customer_id`.

### Transfer flow (see FINANCIAL_RULES §11)

Close the current period (`valid_to = transfer_date`), insert a new row
(`valid_from = transfer_date`, `valid_to = NULL`, new owner), update
`bmr_accounts.customer_id` in the **same transaction**. Transfer documents are
stored as `bmr_documents` of type `TRANSFER`, referencing the transfer's
`ownership_history` row.

### Deletion

Never deleted.

---

## 16. `refunds`

**Purpose:** A proper financial transaction that returns previously received
money to the customer (REQ 12). Refunds are triggered by the company (typically
after cancellation). A refund is **never a delete of the original payment**: the
original `payments` row and its `payment_allocations` stay, and the refund
**reverses** the affected allocations via `refund_allocations`.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `payment_id` | `uuid NOT NULL` | → `payments.id` — the original payment being refunded (REQ 12) |
| `amount` | `numeric(14,2) NOT NULL` | `> 0`; total money returned by this refund |
| `refund_date` | `date NOT NULL` | |
| `method` | `payment_method NOT NULL` | Reuses the method enum; detail fields as in §13 |
| `cheque_number` | `text` | CHEQUE refunds |
| `cheque_date` | `date` | |
| `bank_name` | `text` | CHEQUE refunds |
| `mobile_banking_provider` | `text` | MOBILE_BANKING refunds |
| `transaction_reference` | `text` | MOBILE_BANKING refunds |
| `reason` | `text NOT NULL` | Why the money is being returned |
| `status` | `refund_status NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `CANCELLED` (e.g. refund cheque bounces — see FINANCIAL_RULES §13) |
| `approved_by` | `uuid NOT NULL` | → `profiles.id` — approving admin (REQ 12) |
| `recorded_by` | `uuid NOT NULL` | → `profiles.id` |
| `cancelled_at`, `cancelled_by` | as per convention | When the refund itself is reversed |

### Keys / constraints

- PK: `id`.
- FK: `bmr_id → bmr_accounts(id)`, `payment_id → payments(id)`,
  `approved_by → profiles(id)`, `recorded_by → profiles(id)`.
- Check:
  - `amount > 0`
  - method–detail consistency mirrors §13 (CHEQUE ⇒ cheque_number+bank_name;
    MOBILE_BANKING ⇒ provider+reference).
- Indexes: `bmr_id`, `payment_id`, `refund_date`, `status`.

### Consistency rules

- A refund's total `amount` must equal `Σ refund_allocations.amount` (trigger).
- The **net refundable amount** of the referenced payment (Σ ACTIVE
  `payment_allocations` minus already-ACTIVE `refund_allocations` for that
  payment) must be ≥ refund amount — you cannot refund money that was not
  received (and remains unreversed). Enforced inside the refund transaction
  (FINANCIAL_RULES §13).
- A refund **never creates a negative balance**: because the reversed
  allocations drop out of every paid/remaining calculation, balances only move
  back toward zero.

### Deletion

Never deleted. `CANCELLED` if the refund itself is reversed (e.g. refund cheque
bounces), which re-instates the original allocations in the same transaction.

---

## 17. `refund_allocations`

**Purpose:** The normalized link between a refund and the specific
`payment_allocations` it reverses. Together with §14/§16 it makes
"original payment + refund" fully reconstructable from history (REQ 12).

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `refund_id` | `uuid NOT NULL` | → `refunds.id` |
| `payment_allocation_id` | `uuid NOT NULL` | → `payment_allocations.id` — the allocation being reversed |
| `amount` | `numeric(14,2) NOT NULL` | `> 0`, ≤ the allocation's original amount |
| `status` | `text NOT NULL DEFAULT 'ACTIVE'` | `ACTIVE`, `REVERSED` (when the refund is cancelled) |
| `notes` | `text` | |

### Keys / constraints

- PK: `id`.
- FK: `refund_id → refunds(id)`, `payment_allocation_id → payment_allocations(id)`.
- Check: `amount > 0`.
- Indexes: `refund_id`, `payment_allocation_id`.

### How reversal is applied (atomic)

```
INSERT refunds (…, amount)
INSERT refund_allocations (refund_id, payment_allocation_id, amount)
UPDATE payment_allocations SET status='REVERSED',
       reversed_by_refund_allocation_id = <new refund_allocation.id>
       WHERE id = <payment_allocation_id>
-- then decrement caches per target type (installment/dev-charge/booking)
-- in the SAME transaction
```

The reversed `payment_allocations` row keeps its original `amount` and pointer,
so history is preserved exactly.

---

## 18. `customer_documents` and `bmr_documents`

**Purpose:** Metadata/reference rows for files kept in **Supabase Storage**
(PostgreSQL stores references, never the binary blob). Both tables share the
same shape. Versioning: a replacement is inserted as a new row with
`version = previous+1`, the old row's `is_current` flips to `false`, and the
old file **remains in Storage** — nothing is overwritten or deleted.

### Shared fields (`customer_documents`)

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `customer_id` | `uuid NOT NULL` | → `customers.id` |
| `document_type` | `document_type_customer NOT NULL` | `NID_FRONT`, `NID_BACK`, `PHOTO`, `NOMINEE`, `SUCCESSOR_CERTIFICATE`, `OTHER` |
| `storage_key` | `text NOT NULL` | Full object path in the private bucket |
| `original_filename` | `text NOT NULL` | |
| `mime_type` | `text NOT NULL` | `image/jpeg`, `image/png`, `application/pdf` |
| `file_size_bytes` | `int NOT NULL` | |
| `version` | `int NOT NULL DEFAULT 1` | Starts at 1, increments per replacement |
| `is_current` | `boolean NOT NULL DEFAULT true` | Exactly one current row per logical doc |
| `uploaded_by` | `uuid NOT NULL` | → `profiles.id` |
| `deleted_at`, `deleted_by` | as per convention | |

### `bmr_documents` same shape with

| Field | Type | Notes |
|-------|------|-------|
| `bmr_id` | `uuid NOT NULL` | → `bmr_accounts.id` |
| `document_type` | `document_type_bmr NOT NULL` | `BOOKING_FORM`, `TRANSFER`, `RECEIPT`, `REFUND_RECEIPT`, `SUCCESSOR_CERTIFICATE`, `OTHER` |
| optional `ownership_history_id` | `uuid` | Links a TRANSFER document to its transfer |

### Keys / constraints (both)

- PK: `id`.
- FK per table; uploader FK.
- Check: `file_size_bytes <= 5242880` (5 MB) and `mime_type IN
  ('image/jpeg','image/png','application/pdf')`.
- **Partial unique index:** one current version per logical document
  (customer: `(customer_id, document_type) WHERE is_current`; bmr:
  `(bmr_id, document_type) WHERE is_current`).
- Indexes: owner FK, `is_current`.

### Deletion

- Replacement: new version, old version retained (`is_current = false`) —
  the previous file stays downloadable by admins.
- A document row can be soft-deleted (recoverable 90 days). Deleting a
  **current** version is discouraged; replacing is preferred, so history is
  never lost.

### Storage

- Private bucket(s). Access only via Supabase Storage signed URLs issued
  server-side after an RLS-authorized check. Files are never in the Next.js
  `public/` folder and never publicly listable.

---

## 19. `audit_logs`

**Purpose:** Immutable trail of who did what, when, and the old/new values, for
every important change. Generic (one table for many entities), diff payloads in
`jsonb`.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `actor_id` | `uuid` | → `profiles.id` (nullable: system/trigger) |
| `action` | `text NOT NULL` | `CREATE`, `UPDATE`, `CANCEL`, `BOUNCE`, `REFUND`, `REVERSE`, `TRANSFER`, `STATUS_CHANGE`, `PAYMENT_EDIT`, ... |
| `entity_type` | `text NOT NULL` | Table name, e.g. `payments` |
| `entity_id` | `uuid NOT NULL` | Row being changed |
| `summary` | `text` | One-line human description |
| `old_values` | `jsonb` | Changed fields before |
| `new_values` | `jsonb` | Changed fields after |
| `created_at` | `timestamptz NOT NULL DEFAULT now()` | |

### Keys / constraints

- PK: `id`.
- FK: `actor_id → profiles(id)`.
- Indexes: `(entity_type, entity_id)`, `created_at`, `action`.

### What is audited (minimum set)

- customer create/update/archive
- BMR creation and cancellation
- BMR–plot link creation
- payment create / **edit (old AND new full payment state — records the
  original value, REQ 10)** / cancel / bounce
- allocation reversal (implicitly via payment/refund ops)
- refund create / cancel (REQ 12)
- ownership transfer
- document upload/replace/soft-delete
- user (staff) role changes
- deleted-record purge

### Strategy notes

- Financial operations write the audit row **inside the same transaction** as
  the operation — audit cannot be out of sync with the money movement.
- No UPDATE/DELETE allowed on `audit_logs` through normal paths; only a
  dedicated purge/retention job (never for financial records) may prune.

---

## 20. `deleted_records` (trash / 90-day recovery)

**Purpose:** Registry of every soft-deleted row so deleted items can be listed
and restored, and so a scheduled job can purge them after 90 days. Financial
tables never use this — they use cancellation/reversal/refund instead.

### Fields

| Field | Type | Notes |
|-------|------|-------|
| `id` | `uuid` PK | |
| `entity_type` | `text NOT NULL` | Table name |
| `entity_id` | `uuid NOT NULL` | The deleted row's PK |
| `restore_payload` | `jsonb` | Snapshot needed to restore |
| `deleted_at` | `timestamptz NOT NULL` | Start of window |
| `deleted_by` | `uuid` | → `profiles.id` |
| `purge_after` | `timestamptz` | `deleted_at + 90 days` |
| `purged_at` | `timestamptz` | Set by the purge job |

### Rules

- Which tables: `customers` (only when no financial involvement), `nominees`,
  `projects`, `properties` (AVAILABLE only), `customer_documents`,
  `bmr_documents`.
- **Excluded**: `payments`, `payment_allocations`, `refunds`,
  `refund_allocations`, `installments`, `development_charges`,
  `bmr_properties`, `bmr_accounts`, `ownership_history`, `audit_logs`.
- Restore: copy `restore_payload` back, clear `deleted_at`, remove the registry
  row.
- Purge: a scheduled database job deletes rows where `purge_after < now()`
  (only non-financial tables). Audit keeps the "it existed and was purged"
  fact.

---

## 21. Indexes and performance

The scale is small (~1,000 customers, ~600 plots, ≤10 staff). **No blind
indexes**; each has a stated reason. Note: there is **no overdue-installment
index** anymore because there are no installment due dates (REQ 5). The
BMR-number search mandated by REQ 4 is served by the unique index on
`bmr_accounts.bmr_number` (integer equality — fast).

| Index | Table | Purpose |
|-------|-------|---------|
| `customers.idx_customers_phone` | customers | Phone lookup |
| `customers.idx_customers_name` | customers | Name search |
| `customers.idx_customers_nid` (unique, partial) | customers | NID search |
| `bmr_accounts.uq_bmr_number` (unique) | bmr_accounts | **BMR-number search (REQ 4)** |
| `bmr_accounts.idx_bmr_customer` | bmr_accounts | "all BMRs of a customer" |
| `bmr_accounts.idx_bmr_status` | bmr_accounts | status filter (reports) |
| `bmr_accounts.idx_bmr_project` | bmr_accounts | project-scoped lists |
| `properties.idx_prop_project_plot` (unique) | properties | plot lookup per project |
| `properties.idx_prop_status` | properties | map/list by status |
| `bmr_properties.idx_bp_bmr` | bmr_properties | BMR → its plots |
| `bmr_properties.uq_active_bp_property` (partial unique) | bmr_properties | one active BMR per plot |
| `installments.idx_inst_bmr_no` (unique) | installments | schedule lookup |
| `development_charges.idx_dc_bmr` | development_charges | charges of a BMR |
| `payments.idx_pay_bmr_date` | payments | payment history of a BMR |
| `payments.idx_pay_status` | payments | dashboard status counts |
| `payments.idx_pay_ref` (expression) | payments | search by cheque/ref number |
| `payment_allocations.idx_alloc_payment` | payment_allocations | allocations of a payment |
| `payment_allocations.idx_alloc_installment` | payment_allocations | per-installment paid sums |
| `payment_allocations.idx_alloc_devcharge` | payment_allocations | per-dev-charge paid sums |
| `refunds.idx_refund_bmr` | refunds | refunds of a BMR |
| `refunds.idx_refund_payment` | refunds | refunds against a payment |
| `refund_allocations.idx_ra_refund` | refund_allocations | lines of a refund |
| `refund_allocations.idx_ra_allocation` | refund_allocations | reversed-by lookup |
| `ownership_history.idx_own_bmr` | ownership_history | BMR owner chain |
| `ownership_history.idx_own_owner` | ownership_history | "what did this person ever own" |
| `customer_documents` / `bmr_documents` indexes | docs | doc list per owner |
| `audit_logs.idx_audit_entity` | audit_logs | history of one record |
| `deleted_records.idx_trash_purge` | deleted_records | purge job + trash list |

---

## 22. REQUIRES CLIENT CONFIRMATION

Every point below is explicitly open. None is silently locked as a business
rule.

> Two previously-open items are **resolved by the final Stage 2 confirmation**
> and removed from this list: the **BMR number** (now an auto-generated serial
> integer, §9) and **late-payment rules** (confirmed: no late fee, no penalty,
> no interest, and no fixed installment due dates).

1. **Booking-money adjustment semantics (REQ 20B).** Whether booking money
   simply reduces total balance, is allocated against specific installments, or
   can be handled both ways is unresolved. The design stores booking money as a
   per-plot term (`bmr_properties.booking_money_amount`) and lets admin allocate
   payments of type `BOOKING`; the exact "adjustment" operation is
   **REQUIRES CLIENT CONFIRMATION** and must remain configurable until fully
   confirmed.

2. **Per-plot vs BMR-wide booking money.** The design keeps booking money per
   plot (each `bmr_properties` row). If the company treats booking money as one
   BMR-wide figure instead, the term moves to `bmr_accounts`. **REQUIRES CLIENT
   CONFIRMATION.**

3. **Allocation authoring.** The design is admin-driven (REQ 2) with
   DB validation. Whether the UI must also offer an "auto-suggest" (oldest
   unpaid installments first) helper — and its exact ordering — is a UX
   question for the client. The system never applies it silently.

4. **Property status after BMR cancellation (REQ 11).** A cancelled BMR does
   **not** automatically set its plots to `AVAILABLE`. The exact
   post-cancellation property status follows the company's process and is
   **REQUIRES CLIENT CONFIRMATION**. Until then, the cancellation procedure
   leaves `properties.status` unchanged.

5. **Installment schedule start/alignment.** With no due dates (REQ 5) the
   schedule is just 1–50. Whether the company wants a recorded "schedule start
   month" for reporting (informational only) is open.

6. **Receipt numbers.** Confirm the receipt layout/sequence and whether it is
   auto-issued per payment.

7. **BMR ↔ project binding (REQ 7).** The design stores `project_id` on the BMR
   and treats a new project as a new BMR. Confirm the company never expects a
   single BMR to hold plots from two different projects.

8. **Bounced refunds.** The design allows a refund itself to be cancelled
   (e.g. refund cheque bounces), re-instating the original allocations. Confirm
   this is a real scenario.

---

## 23. Strategy summary

### Financial transaction strategy

Every money-moving operation — payment create, payment edit, payment cancel,
cheque bounce, refund, refund cancel, booking-money allocation, early
settlement, ownership transfer, BMR cancellation — runs as **one PostgreSQL
transaction** using Server Actions/Route Handlers (or a database function)
with:
- `SELECT … FOR UPDATE` on the affected `bmr_accounts` row first (this
  serializes **all** concurrent allocations for a BMR, since the BMR is the
  financial unit), then on the specific `bmr_properties`/`installments`/
  `development_charges` rows,
- the partial unique index on `payment_allocations(installment_id) WHERE
  status='ACTIVE'` as a second, unconditional race guard (REQ 14),
- all cache columns updated in the same statement set,
- the audit row inserted in the same transaction,
- full rollback on any constraint violation.

The browser never computes or persists balances; it only submits intent
(amount, method, date, and the admin's chosen allocation plan) and the server
recalculates everything.

### Balance calculation strategy

- **Derived from terms + ACTIVE allocations − reversed/refunded allocations**
  (the source of truth; REQ 13).
- Matches the confirmed pricing model —
  `Booking Money + 50 Installments + Development Charges = Grand Total`; booking
  money and development charges are never baked into the installment amount.
- Per BMR:
  ```
  total_payable = Σ per-plot booking_money_amount
                + Σ development_charges.amount_due (status != CANCELLED)
                + Σ installments.amount (status != CANCELLED)
  total_paid    = Σ payment_allocations(ACTIVE)          -- refunded/cancelled
                                                          -- allocations excluded
  remaining     = total_payable − total_paid
  ```
- Per installment: paid iff net active allocations ≥ amount (cached in
  `paid_amount`, `CHECK 0 ≤ paid_amount ≤ amount` — a partially funded
  installment keeps its remaining balance until the balance reaches zero).
- Per development charge: paid = Σ active allocations, checked ≤ `amount_due`.
- Per plot (`bmr_properties`): booking money received = Σ ACTIVE `BOOKING`
  allocations, checked ≤ `booking_money_amount`.
- **Caching decision:** balances are *computed* on read, with
  *transactionally maintained* summary columns used only for CHECKs, indexes,
  and fast display. Summary columns are never admin-editable and are recomputed
  inside the same transactions that mutate allocations, so derived and cached
  values cannot diverge except by a programming bug that tests must catch.

### Allocation strategy (admin-driven)

- The admin chooses the allocation: any mix of `BOOKING`, `INSTALLMENT`, and
  `DEV_CHARGE` targets, across any plots of the BMR (REQ 2, REQ 9).
- The system validates the plan (targets belong to the BMR, per-target caps,
  Σ amounts = payment amount) and applies it atomically.
- A UI *helper* may pre-suggest "oldest unpaid installments first", but the
  system never commits any allocation the admin did not choose.

### Refund strategy (REQ 12)

- Refunds are separate `refunds` + `refund_allocations` rows that reverse
  specific `payment_allocations`; original payment rows are untouched.
- Balance reconstruction: `payments` + `payment_allocations` + `refunds` +
  `refund_allocations` (see §24).
- Refunded allocations drop out of paid/remaining sums, so balances move toward
  zero and never negative.

### Ownership transfer strategy

- BMR `id`/`bmr_number` immutable.
- Open/close period rows in `ownership_history`; update
  `bmr_accounts.customer_id`; attach `TRANSFER` documents; ONE transaction.
- New owner is first created/upserted in `customers`; nominee optional.

### Document strategy

- Storage holds the file; the DB holds metadata + version + storage key.
- Version = new row, old row `is_current=false`, old file kept.
- 5 MB limit and JPG/PNG/PDF enforced at the DB layer (`CHECK`) plus
  server-side multipart validation.

### Audit strategy

- Central, generic `audit_logs`; appended inside business transactions;
  indexed for entity-history; non-editable. Payment edits record both the
  original and the new full payment state (REQ 10).

### Soft-delete / cancellation strategy — table reference

| Table | Strategy |
|-------|----------|
| `profiles` | deactivate |
| `customers` | soft-delete (no financial links) or ARCHIVED |
| `nominees` | soft-delete with customer |
| `projects` | soft-delete / ARCHIVED |
| `properties` | soft-delete (AVAILABLE only) |
| `bmr_accounts` | **never deleted; CANCELLED** |
| `bmr_properties` | **never deleted; CANCELLED/COMPLETED** |
| `installments` | **never deleted; CANCELLED** |
| `development_charges` | **never deleted; CANCELLED** |
| `payments` | **never deleted; CANCELLED/BOUNCED** |
| `payment_allocations` | **never deleted; REVERSED** |
| `refunds` | **never deleted; CANCELLED** |
| `refund_allocations` | **never deleted; REVERSED** |
| `ownership_history` | **never deleted** |
| `customer_documents` / `bmr_documents` | versioning + soft-delete |
| `audit_logs` | immutable |
| `deleted_records` | purge after 90 days (non-financial only) |

### Security considerations

1. `service_role` secret is server-only; never in `NEXT_PUBLIC_*`.
2. Client talks to Supabase only via the `anon` client with **Row Level
   Security** enabled on every table when implemented. Policies: only
   authenticated staff with an active `profiles` row can read; write paths
   limited by role; customer/financial/document rows never readable by
   unauthenticated sessions.
3. Financial invariants are **database-constraint enforced** (CHECK, FK,
   triggers, partial unique indexes), so a buggy or malicious client cannot
   produce over-allocation, negative balances, or consistent-looking but wrong
   states.
4. Uploaded files: MIME/extension/size check server-side; private buckets;
   signed URLs.
5. Amounts are validated/derived server-side; the client's `amount` is input,
   not authority.

---

## 24. Financial source of truth and consistency maintenance (REQ 13)

**Authoritative history** (what every balance can be reconstructed from):

```
payments            -- every amount received, with method/date/status
payment_allocations -- how each payment was applied (BOOKING/INSTALLMENT/
                       DEV_CHARGE), with ACTIVE/REVERSED status
refunds             -- every amount returned, with method/date/status
refund_allocations  -- which payment_allocations each refund reversed
```

**Reconstruction rule (always computable from these four tables):**

```
net_paid(target) = Σ ACTIVE payment_allocations(target)
                   − Σ ACTIVE refund_allocations whose payment_allocation
                     is ACTIVE and belongs to target
```

In practice refunds mark the `payment_allocations` `REVERSED` immediately, so
`net_paid` collapses to `Σ ACTIVE payment_allocations`; the refund tables add
the "money went back out" narrative and audit trail. Either expression agrees.

**Cached values** (`installments.paid_amount`,
`development_charges.paid_amount`, `bmr_properties.booking_money_received`,
`bmr_accounts.customer_id`, property/BMR statuses) exist **only** for:
- performance (fast list/detail display),
- indexing (search, status filters),
- constraint enforcement (`CHECK`s and triggers that block over-allocation).

**Rules that keep caches honest:**
1. Cached columns are **never** directly editable by admins or clients (RLS
   blocks writes except through the server paths).
2. Every cache mutation happens **inside the same transaction** that writes the
   allocation/refund rows it derives from. There is no code path that changes a
   cache alone.
3. If a bug ever drifts a cache, the correction is a recompute from the four
   authoritative tables — the history is complete enough to rebuild every
   balance. The cache is a convenience, never the source of truth.
4. Invariant tests (planned in `tests/`) assert
   `cache == Σ ACTIVE allocations` (and refund adjustments) after every
   operation including reversals, refunds, and edits.

---

## 25. Concurrency and atomicity (REQ 14)

- Every financial operation is one transaction. If any step fails, everything
  rolls back.
- **Row locking:** the transaction locks the `bmr_accounts` row `FOR UPDATE`
  first. Because every obligation (installments, dev charges, booking money)
  belongs to the BMR, this serializes all concurrent allocation attempts for
  that BMR — two admins cannot simultaneously allocate the same remaining
  balance.
- **Installment row lock + cache cap:** `apply_allocation_plan` locks the target
  installment `FOR UPDATE` and re-reads the transactionally maintained
  `paid_amount`, so a race that reached the INSERT still cannot over-fund it;
  the `paid_amount <= amount` CHECK and the cache verifier reject any
  allocation whose cache update would exceed the installment amount (REQ 19
  CASE 12). The obsolete one-ACTIVE-allocation-per-installment partial unique
  index was dropped by 00078 — a partial installment must be completable by a
  later payment.
- **Cap CHECKs + triggers** on booking money, dev charges, and installments
  provide the final backstop.
- **BMR-number sequence:** `create_bmr` obtains the next number via
  `nextval('bmr_number_seq')` inside the same transaction. `nextval` is atomic
  and the `UNIQUE` index on `bmr_number` backstops it, so concurrent BMR
  creations can never collide on a number (REQ 4 final).
- Operations covered: create BMR, create payment, allocate payment, edit payment,
  cancel payment, bounce cheque, refund, booking adjustment, ownership financial
  adjustment, early settlement, BMR cancellation.