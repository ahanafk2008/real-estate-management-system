# Backend / Service Architecture (STAGE 4A — design only)

Status: **DESIGN ONLY.** No code is implemented yet. The database (Stage 3 /
Stage 3.5) is the source of truth and is **not modified** by this design. This
document specifies how the Next.js application will talk to the existing
Supabase/PostgreSQL schema, functions, views, RLS policies, and Storage
buckets defined in `supabase/migrations/00001–00015` and exercised by
`supabase/tests/`.

## Design principles

1. **PostgreSQL is the source of truth for every financial figure.** The
   application never re-derives money math in TypeScript. Balances come from
   the canonical views (`v_bmr_ledger`, `v_payment_refunds`, `v_bmr_refunds`);
   money movement comes from the SECURITY DEFINER financial functions
   (`00012`). TypeScript only shapes requests and formats responses.
2. **Every money-moving operation is one database transaction** owned by an
   existing function (`record_payment`, `edit_payment`, `cancel_payment`,
   `bounce_cheque`, `refund_payment`, `cancel_refund`, `early_settlement`,
   `create_bmr`, `link_plot_to_bmr`, `transfer_ownership`, `cancel_bmr`). The
   app layer never opens multi-statement DB transactions; it calls one function
   per operation.
3. **Authorization is enforced in the database, twice.** RLS gates reads and
   direct writes; the SECURITY DEFINER functions re-check `auth.uid()` against
   an active ADMIN via `require_admin()`. The app layer only decides *routing*
   (which screens a user may open) — never money authority.
4. **All writes go through the server** (Server Actions / Route Handlers) so
   money-intent never reaches Supabase directly from the browser and there is a
   single place for validation, error mapping, and logging. The browser anon
   client is used for interactive reads only (RLS still protects them).
5. **No new libraries.** The current dependency set (Next.js + React +
   supabase-js) is sufficient. Validation is a small hand-rolled module. If
   request-validation complexity ever grows, Zod is the single acceptable
   addition — nothing else.

---

## 1. Authentication flow

Supabase Auth (email/password) is the only identity provider.

```
1. User submits email + password on /login.
2. Server Action calls supabase.auth.signInWithPassword(...).
3. On success, the SSR session cookie is set by the Supabase Next.js
   integration.
4. The client fetches /me (or middleware prefetches the profile): the
   profiles row keyed by auth.uid().
5. If profiles.is_active = false  -> force sign-out ("account deactivated").
6. If no profiles row           -> force sign-out (auth user is not staff).
7. Redirect by role: ADMIN and STAFF both land on the dashboard; the UI
   shows admin-only screens based on role.
```

Session refresh is handled by the Supabase SSR helpers (cookies) so the JWT is
always fresh. `auth.uid()` used inside the database functions is the `sub`
claim of this JWT — the same identity the browser session carries.

## 2. Admin authentication

Being an ADMIN means two things, both derived from `profiles.role = 'ADMIN'`
and `is_active = true`:

- **Routing gate (app layer, UX only):** middleware/admin-guard in server
  components checks the profile so non-admin screens are not even rendered.
- **Authoritative gate (database):** every financial function calls
  `require_admin(auth.uid())`, which raises unless the session is an active
  ADMIN. Direct table writes to operational tables are additionally blocked by
  RLS (`is_admin()` in the INSERT/UPDATE/DELETE policies). A client that
  bypasses the app entirely still cannot move money without being an ADMIN.

`refund_payment` has a second approval check: `approved_by` must be an active
ADMIN (`assert_active_admin`) — independent of the session actor, so a refund
needs both a recording admin and a (possibly different) approving admin.

## 3. Staff authentication / read-only access

STAFF members can sign in and read operational data, but cannot move money or
write directly:

- **Reads:** RLS `…_select` policies (`is_staff()`) give STAFF full read access
  to customers, projects, properties, BMRs, installments, dev charges,
  payments, allocations, refunds, ownership history, and documents. The ledger
  views are `security_invoker`, so the same staff policy applies to them.
- **No audit_logs / deleted_records for staff:** those have admin-only SELECT
  policies.
- **No writes:** RLS write policies require `is_admin()`; financial functions
  raise for non-ADMIN actors. Staff calling a financial RPC get a clear
  "does not have ADMIN role" error.
- **Documents:** staff may read document metadata and download via signed URLs
  (read policy), but uploads (INSERT into `storage.objects` /
  `customer_documents` / `bmr_documents`) are admin-only.

## 4. Server / client boundary

| Concern | Where it lives | Why |
|---|---|---|
| Reads for initial page render | Server Components via the **server** Supabase client | Fast, SSR, session-scoped, no client round-trip |
| Interactive reads (search-as-you-type, filters) | Browser **anon** client | Low latency; RLS still enforces staff-read |
| All mutations (money + non-money) | Server Actions / Route Handlers via the **server** client | Single choke point for validation, error mapping, logging; browser never sends money-intent directly to the DB |
| File downloads | Route Handler returning a **signed URL** | Signed URL generation requires the service-role key (server-only) |
| File uploads | Browser upload to the private bucket (admin RLS) followed by a Server Action that inserts the document metadata row | Storage INSERT is gated by `is_admin()`; metadata insert is admin RLS |

Boundary rule: **no `service_role` key ever reaches the browser**; the browser
only ever holds the `anon` key (JWT-scoped) and never constructs financial
state.

## 5. Supabase client structure

`lib/supabase/` holds three entry points (plus the generated types):

- `client.ts` — browser `createBrowserClient` (anon key + URL). Used for
  interactive reads only.
- `server.ts` — `createServerClient` bound to the request cookies (anon key +
  URL). Used by Server Components, Server Actions, and Route Handlers. RPC
  calls made through it carry the user's JWT, so `auth.uid()` resolves to the
  signed-in staff member.
- `types.ts` — hand-maintained (or generated) types for `Database` (table row
  shapes) and typed RPC call signatures matching the function signatures in
  `00012` and the three views in `00015`.

The `anon` key is safe to expose (`NEXT_PUBLIC_*`); the `service_role` key is
read server-side only (used for `createSignedUrl`).

## 6. Service / repository structure

Two thin layers over supabase-js:

- **Repositories** (`lib/repositories/`) — the *only* modules that touch
  supabase-js. One file per aggregate. Each method is either a parameterized
  `.select()` (reads, always RLS-scoped) or a `.rpc()` call with a fixed
  function name and typed params. **No business logic lives here.**
- **Services** (`lib/services/`) — the only modules allowed to contain workflow
  logic: auth checks, input validation, multi-call orchestration (e.g. create
  customer → create BMR → link plot), error mapping, and logging. A service
  never runs a raw SQL string and never computes balances.

The layers call in one direction only: `app/` → `services` → `repositories`
→ `supabase-js`. Nothing else imports supabase-js.

## 7. Customer services

- `customerService.list/search/get` — reads via RLS (staff). Search delegates
  to the search service.
- `customerService.create/update` — admin RLS insert/update on `customers`
  (checked by RLS `is_admin()`), then `write_audit` RPC in the same request
  (see §16 for the atomicity caveat).
- `customerService.archive` — `status = 'ARCHIVED'` for customers with
  financial history.
- `customerService.softDelete` — only when the customer has no financial links
  (a SELECT against `bmr_accounts`/`ownership_history`/`payments`/`refunds`
  first); writes a `deleted_records` registry row with `restore_payload`, then
  sets `customers.deleted_at`. Pairs with `restore` and the 90-day purge job.
- **DB functions used:** none for CRUD (RLS + triggers enforce correctness);
  `write_audit` for the audit entry. Money-related customer facts are never
  computed here — they come from `v_bmr_ledger`.

## 8. BMR services

The BMR lifecycle is DB-driven; the service is an orchestrator only.

- `bmrService.create` (multi-call workflow, see §21):
  1. validate customer exists + project active (via SELECTs),
  2. validate the target plot is AVAILABLE and same project,
  3. `rpc('create_bmr', …)` → BMR + 50 installments + initial owner + audit,
  4. `rpc('link_plot_to_bmr', …)` for each chosen plot,
  5. on any link failure, compensate with `rpc('cancel_bmr', …)`.
- `bmrService.get` — BMR header + plot links + installments via views/selects.
- `bmrService.balance` — **one SELECT on `v_bmr_ledger`** (payable / paid /
  remaining split by booking / installments / dev-charges). No arithmetic in
  TypeScript.
- `bmrService.cancel` — `rpc('cancel_bmr', { p_bmr_id, p_reason, p_actor_id })`.
  Post-cancellation property status is deliberately untouched (REQ 11 —
  REQUIRES CLIENT CONFIRMATION); the UI reflects DB state as-is.
- `bmrService.rebuildCaches` (admin maintenance) — `rpc('rebuild_bmr_caches', …)`.
- **DB functions used:** `create_bmr`, `link_plot_to_bmr`, `cancel_bmr`,
  `rebuild_bmr_caches`; reads from `v_bmr_ledger`.

## 9. Property services

- `propertyService.list/get` — reads (RLS staff). Plot map data comes from
  `properties.map_row/map_col/map_polygon`.
- `propertyService.create/update` (admin) — RLS-gated; guarded by
  `properties_guard` (project/plot_number immutable, status lifecycle
  AVAILABLE→BOOKED→SOLD only). The service never sets `status` directly in
  business flows — status changes are owned by the DB functions
  (`link_plot_to_bmr` → BOOKED, `early_settlement` → SOLD).
- `propertyService.softDelete` — AVAILABLE plots only; via `deleted_records`.
- **DB functions used:** none for CRUD; `link_plot_to_bmr` and
  `early_settlement` own the status transitions.

## 10. Payment services

The core of the system. Every action is a thin typed call into a DB function.

- `paymentService.record` — validates the admin's allocation plan (shape,
  positive amounts, Σ = amount) then calls
  `rpc('record_payment', { p_bmr_id, p_amount, p_payment_date, p_method,
  p_plan, p_actor_id, …method details })`. The **plan is passed through
  verbatim** — the DB re-validates every target and its caps. TypeScript does
  not check caps.
- `paymentService.edit` — `rpc('edit_payment', …)`; blocked by the DB while
  ACTIVE refunds exist.
- `paymentService.cancel` — `rpc('cancel_payment', …)`.
- `paymentService.bounce` — `rpc('bounce_cheque', …)` (CHEQUE only, enforced
  in the function).
- `paymentService.settleEarly` — `rpc('early_settlement', …)`; the DB builds
  the plan and enforces `amount = remaining`.
- `paymentService.list/get/refundSummary` — reads from `payments` +
  `payment_allocations` + `v_payment_refunds`.
- **DB functions used:** `record_payment` (+ `apply_allocation_plan` inside),
  `edit_payment`, `cancel_payment`, `bounce_cheque`, `early_settlement`. No
  balance math in TypeScript.

## 11. Installment services

Installments are **read-only at the app layer.** Funding happens exclusively
through `record_payment`/`edit_payment`/`early_settlement` (INSTALLMENT plan
entries) — there is no separate "pay installment" action.

- `installmentService.schedule(bmrId)` — reads the 1–50 schedule with
  `paid_amount` (cache, maintained by `trg_sync_allocation_caches`).
- `installmentService.paymentPlanSuggest(bmrId)` — a *helper* for the UI
  (oldest unpaid first). It only builds a suggested plan; the DB never commits
  it unless the admin confirms (REQ 2). This is presentation logic, clearly
  marked as non-authoritative.
- **DB functions used:** none (writes happen through payment functions).

## 12. Development-charge services

- `devChargeService.create` (admin) — RLS insert into `development_charges`
  (guard enforces `bmr_property_id` belongs to the same BMR, terms immutable).
  Also a `write_audit` entry.
- `devChargeService.list/get` — reads.
- `devChargeService.pay` — **not a separate operation:** funding is an
  admin-chosen `DEV_CHARGE` entry in a `record_payment` plan.
- **DB functions used:** none for creation (RLS + `development_charges_guard`);
  payment via `record_payment` → `apply_allocation_plan`.

## 13. Refund services

- `refundService.create` — the UI shows the payment's ACTIVE allocations
  (refundable = Σ ACTIVE, shown from `v_payment_refunds` + allocations); the
  admin picks whole allocations summing to the refund amount; the service calls
  `rpc('refund_payment', { p_bmr_id, p_payment_id, p_amount, p_refund_date,
  p_method, p_reason, p_approved_by, p_target_allocation_ids, p_actor_id, … })`.
  The DB enforces whole-allocation coverage, refundable limits, and approver
  validity.
- `refundService.cancel` — `rpc('cancel_refund', …)` (e.g. refund cheque
  bounced); the DB re-instates allocations only while the payment is ACTIVE.
- `refundService.list/get` — reads from `refunds`, `refund_allocations`,
  `v_bmr_refunds`, `v_payment_refunds`.
- **DB functions used:** `refund_payment`, `cancel_refund`. Net figures come
  from the refund views.

## 14. Ownership-transfer services

- `ownershipService.transfer` — orchestration:
  1. create/select the new-owner `customers` row (admin RLS),
  2. `rpc('transfer_ownership', { p_bmr_id, p_new_owner_customer_id,
     p_transfer_date, p_actor_id, p_notes })` (closes current period, opens new
     one, syncs `bmr_accounts.customer_id` via trigger, audits),
  3. `documentService.attachTransfer` for each transfer document (type
     `TRANSFER`, `ownership_history_id` = the returned ownership row).
- `ownershipService.history(bmrId)` — reads `ownership_history` (the full
  owner chain; previous owners kept).
- **DB functions used:** `transfer_ownership`; documents via `bmr_documents`
  insert. Nominees remain optional (REQ 8).

## 15. Document services

Metadata lives in `customer_documents` / `bmr_documents`; binaries in the
private `customer-documents` / `bmr-documents` buckets (5 MB, JPG/PNG/PDF —
enforced by DB CHECK and re-checked server-side).

- `documentService.upload` — browser uploads to the bucket (admin RLS on
  `storage.objects`), then a Server Action validates MIME/size and inserts the
  metadata row (versioning handled by `set_document_version` trigger).
- `documentService.list/get` — reads (staff).
- `documentService.replace` — upload a new version (new row, old row
  `is_current=false`, old file kept).
- `documentService.download` — Route Handler: authorize (staff/admin) then
  return a `createSignedUrl` (service-role key, server-only) for the private
  object.
- `documentService.softDelete` — `deleted_records` registry + `deleted_at`.
- **DB functions used:** none beyond RLS + triggers; signed URL via the
  service-role client (server-only).

## 16. Audit services

- **Writes:** every financial operation writes its audit row *inside* its DB
  transaction (`write_audit` called by the functions). Non-financial writes
  (customer/property/dev-charge/document changes) append audit via
  `rpc('write_audit', …)` from the service. `write_audit` binds the actor to
  `auth.uid()` (anti-spoofing).
  - **Atomicity caveat (known, documented):** non-financial audit appends are
    a second statement after the RLS-gated table write, so they are not in the
    same DB transaction as the write. Money movement is never affected — the
    financial functions audit atomically. If per-operation atomicity for
    non-financial writes becomes a requirement, the fix is a future DB
    function (out of scope here; the DB is not being modified).
- **Reads:** `auditService.history(entityType, entityId)` — admin-only SELECT
  on `audit_logs` (RLS enforces). Immutability is enforced by
  `audit_logs_immutable`.
- **DB functions used:** `write_audit` (appends); `audit_logs` is never
  updated/deleted by the app.

## 17. Search services

Parameterized, injection-safe supabase-js queries against existing indexes —
never raw SQL.

- `searchService.customers(query)` — `.or()` over `full_name`, `phone`, `nid`
  (indexes: `idx_customers_name`, `idx_customers_phone`, `idx_customers_nid`).
- `searchService.bmrs(query)` — BMR number (unique index `uq_bmr_number`),
  plus current-owner name via join.
- `searchService.properties(query)` — plot number per project
  (`idx_prop_project_plot`), status filter.
- `searchService.payments(query)` — receipt/cheque/transaction reference
  (expression index `idx_pay_ref`).
- A single allow-list of searchable columns keeps the API surface fixed and
  safe. All results are RLS-scoped (staff read).

## 18. Dashboard data services

Read-only aggregates over the canonical views, fetched in Server Components:

- BMR counts by status; property counts by status; payment counts by status
  (`idx_pay_status`).
- Project totals: `sum(total_payable)`, `sum(total_paid)`, `sum(remaining)`
  from `v_bmr_ledger` filtered by project/status.
- Recent activity: latest `audit_logs` (admin) or latest payments/refunds
  (staff) — small indexed reads.
- No financial arithmetic beyond PostgreSQL aggregation.

## 19. Error handling

- **Single mapping layer:** `lib/server/errors.ts` converts supabase-js /
  PostgREST errors into typed app errors (`ValidationError`, `AuthError`,
  `ConflictError`, `NotActiveError`, `NotAdminError`, `LimitExceededError`,
  `NotFoundError`, `UnknownError`).
- **DB-first messaging:** the financial functions raise descriptive messages
  (e.g. `apply_allocation_plan: installment … is already paid`). The mapping
  layer inspects `PostgrestError.message` (and `code` 23514/23505/40001/42501
  etc.) and returns the message to the UI unchanged where it is already
  human-readable.
- Server Actions return `{ ok, data } | { ok:false, error:{ code, message } }`;
  the UI shows `error.message` and never assumes success.
- No stack traces leak to the browser; full errors are logged (§23).

## 20. Validation strategy

- **Shape validation (TypeScript, server-only):** a small hand-rolled
  `lib/server/validation.ts` (no dependency) validates request shapes:
  required fields, positive `numeric` amounts (string-safe, no floats), date
  formats, enum membership (payment method, allocation type), method–detail
  requirements (CHEQUE → cheque number + bank; MOBILE_BANKING → provider +
  reference — mirroring the DB CHECKs), and the allocation-plan array shape
  (type/target_id/amount/bmr_property_id, Σ = amount).
- **Authoritative validation (database):** every financial function re-checks
  caps, targets, statuses, and sums. TypeScript validation is a fast-fail
  convenience, never a security boundary.
- **Document validation:** MIME + ≤ 5 MB, server-side, matching the DB CHECK.
- **Enums & amounts:** validated on the server; the DB enum/CHECKs are the
  backstop.

## 21. Transaction handling

- **One DB transaction per financial operation.** The app calls exactly one
  function; the function locks `bmr_accounts FOR UPDATE` first, validates the
  plan, writes allocations + caches + audit, and commits or rolls back. The
  app never issues `BEGIN/COMMIT` and never batches statements.
- **Concurrency is the DB's job:** row locks (BMR + target installment), the
  transactionally maintained `paid_amount` cap in `apply_allocation_plan`, and
  cap CHECKs prevent over-funding (installments, dev charges, booking money).
  The concurrency test suite (2 racing sessions) proves this.
- **Multi-call workflows** (create BMR + link plots; transfer + documents) are
  orchestrated by a service with compensating actions: on failure of a later
  step, the service rolls the earlier step back through its own function
  (e.g. `cancel_bmr`). Each call is individually atomic; the service restores
  the "no-op" state on partial failure and logs the compensation.
- **Soft-delete + registry** is a two-statement pair (registry insert, then
  `deleted_at`); the registry is written first so a crash leaves a restorable
  snapshot. Documented limitation, no DB change.

## 22. Authorization strategy

Four layers, most-authoritative last:

1. **Supabase Auth session (JWT)** — proves the user signed in.
2. **RLS policies** — staff read operational data; admin write; admin-only
   audit/deleted_records; `security_invoker` ledger views inherit the same
   rules. No `USING (true)` anywhere.
3. **SECURITY DEFINER financial functions** — `require_admin()` binds to
   `auth.uid()` and rejects anything else; `assert_active_admin()` validates
   refund approvers. This is the money gate.
4. **App routing** — middleware/server components hide unauthorized screens
   (UX convenience only; a crafted client still hits layers 2–3).

Authorization is never decided in the browser. `profiles.role` + `is_active`
are the only role inputs; both are read from the DB.

## 23. Logging strategy

- **No new logging library.** A small `lib/server/logger.ts` writes structured
  JSON lines to stdout (captured by the host).
- **What is logged:** request id, server-action name, actor id, outcome
  (ok/error), error code + message, duration. **Never** log passwords, JWT,
  cheque/bank details, or amounts beyond what audit already records.
- **What is NOT logged as "log":** financial audit. That is the database's
  `audit_logs` (immutable, in-transaction). App logs are operational
  telemetry only and may be rotated freely; `audit_logs` is the permanent,
  authoritative trail.
- Correlation: one request id per action, included in log lines and returned
  to the client for support lookup.

---

## Financial operations → database functions (the complete map)

| Operation | DB function (`00012`) | Atomicity / notes |
|---|---|---|
| Create BMR | `create_bmr` | One tx: BMR + 50 installments + initial owner + audit. Plot links are separate. |
| Link plot to BMR | `link_plot_to_bmr` | One tx; BOOKED transition; project + AVAILABLE checks. |
| Generate schedule (repair) | `generate_installments` | One tx; rejects existing schedule. |
| Record payment + allocate | `record_payment` → `apply_allocation_plan` | One tx; BMR lock first; plan re-validated (Σ = amount, caps, targets). |
| Early settlement | `early_settlement` | One tx; builds full plan; enforces exact remaining; SOLD. |
| Edit payment | `edit_payment` | One tx; reverses old allocations (history kept), re-allocates; blocked with ACTIVE refunds. |
| Cancel payment | `cancel_payment` | One tx; reverses allocations; CANCELLED. |
| Bounce cheque | `bounce_cheque` | One tx; reverses allocations; BOUNCED (CHEQUE only). |
| Refund | `refund_payment` | One tx; whole-allocation coverage; approver check; ≤ refundable. |
| Cancel refund | `cancel_refund` | One tx; restores allocations only while payment ACTIVE. |
| Transfer ownership | `transfer_ownership` | One tx; closes/opens periods; cache sync trigger; audit. |
| Cancel BMR | `cancel_bmr` | One tx; cancels unpaid obligations; properties.status untouched. |
| Rebuild caches | `rebuild_bmr_caches` | One tx; recompute from ACTIVE allocations (repair tool). |
| Read balances | `v_bmr_ledger` (view) | security_invoker; payable/paid/remaining per BMR. |
| Read payment refunds | `v_payment_refunds` (view) | net_received = amount − ACTIVE refunds. |
| Read BMR refunds | `v_bmr_refunds` (view) | totals by BMR. |
| Audit appends | `write_audit` | Binds actor to auth.uid(); called inside financial functions, or as a follow-up RPC for non-financial writes. |

Not DB-function-covered (RLS + triggers instead): customer/project/property/
dev-charge CRUD, document metadata, soft-delete registry. These are direct
parameterized table writes gated by admin RLS.

---

## Backend folder structure

```
lib/
  supabase/
    client.ts            # browser anon client (interactive reads)
    server.ts            # request-scoped server client (SSR, actions, routes)
    types.ts             # Database + RPC + view row types
  server/
    auth.ts              # session/profile helpers, requireStaff/requireAdmin wrappers
    errors.ts            # PostgrestError -> typed app errors
    validation.ts        # hand-rolled shape/amount/enum validators
    logger.ts            # structured JSON stdout logging
  repositories/          # ONLY module that imports supabase-js
    customer.repository.ts
    bmr.repository.ts
    property.repository.ts
    payment.repository.ts
    installment.repository.ts
    devCharge.repository.ts
    refund.repository.ts
    ownership.repository.ts
    document.repository.ts
    audit.repository.ts
    ledger.repository.ts # reads v_bmr_ledger / v_payment_refunds / v_bmr_refunds
    trash.repository.ts  # deleted_records registry + restore + purge query
  services/              # workflow + auth + validation + logging only
    customer.service.ts
    bmr.service.ts
    property.service.ts
    payment.service.ts
    installment.service.ts
    devCharge.service.ts
    refund.service.ts
    ownership.service.ts
    document.service.ts
    audit.service.ts
    search.service.ts
    dashboard.service.ts
    softDelete.service.ts
app/
  (login)/
  (dashboard)/...
  middleware.ts          # session check + role-aware routing (UX only)
  api/
    documents/[id]/route.ts   # signed URL download
  actions/               # server actions; one per mutation, 1:1 with a service method
```

## Service list

`customerService`, `bmrService`, `propertyService`, `paymentService`,
`installmentService`, `devChargeService`, `refundService`,
`ownershipService`, `documentService`, `auditService`, `searchService`,
`dashboardService`, `softDeleteService` (+ `authService` for sign-in/out and
profile gating).

## API / action list

Mutations (Server Actions): signIn, signOut, customerCreate/Update/Archive,
customerSoftDelete, customerRestore, bmrCreate, bmrLinkPlot, bmrCancel,
bmrRebuildCaches, propertyCreate/Update/SoftDelete, devChargeCreate,
paymentRecord, paymentEdit, paymentCancel, paymentBounce, paymentSettleEarly,
refundCreate, refundCancel, ownershipTransfer, documentUpload,
documentReplace, documentSoftDelete, trashPurge (scheduled job wrapper).

Reads (Server Components / repositories): customerDetail, bmrDetail + balance
(v_bmr_ledger), propertyDetail, plotMap, installmentSchedule, paymentDetail +
allocations + refund summary (v_payment_refunds), devChargeList, refundList,
ownershipHistory, documentList, auditHistory, dashboardTotals, search*.

Route Handlers: `GET /api/documents/[id]` → signed URL.

## Authentication flow

Supabase Auth email/password → SSR session cookie → middleware verifies
session + active `profiles` row → role-aware routing (ADMIN/STAFF) → DB re-
authorizes every write via `require_admin`/RLS. Deactivated or unknown users
are signed out.

## Financial-operation flow

UI submits intent (amount, method, date, allocation plan, actor) → Server
Action → validation (shape only) → one DB function RPC → DB validates caps/
targets/statuses in-transaction, writes allocations + caches + audit, commits
or raises → typed error mapping → UI. Balances are never computed by the app;
they are read from `v_bmr_ledger`.

## Error-handling strategy

Central `errors.ts` maps PostgrestError → typed app errors; DB messages pass
through to the UI; Server Actions return `{ok}`/`{ok:false,error}`; stack
traces server-only; every error logged with request id.

## Security boundaries

1. `service_role` key never leaves the server (signed URLs only).
2. Browser holds only the `anon` key; all writes go through the server.
3. RLS (staff-read/admin-write, no `USING(true)`) on every table; ledger views
   `security_invoker`.
4. Financial functions gate on `auth.uid()` + active ADMIN (`require_admin`,
   `assert_active_admin`).
5. Money math lives in PostgreSQL only; TypeScript validates shapes, never
   balances.
6. Private buckets, MIME/size checks, signed-URL downloads; no public files.

## Recommended implementation order

1. `lib/supabase/*` (client/server/types) + env wiring + login + middleware
   session/profile gate.
2. Read layer: repositories + customer/BMR/property/installment/dev-charge/
   payment/refund/ownership reads and the ledger views (balances everywhere).
3. Search service over the existing indexes.
4. Payment actions: record, edit, cancel, bounce, early settle (RPC wrappers +
   validation + error mapping).
5. BMR lifecycle actions: create (+link plot, with compensation), cancel,
   rebuild caches.
6. Refund actions (create/cancel) and transfer-ownership workflow (+documents).
7. Non-financial writes: customer/property/dev-charge CRUD + soft-delete/
   restore + audit appends.
8. Documents: upload/replace/signed-URL download.
9. Dashboard aggregates.
10. Logging polish, error-message review, and end-to-end smoke tests against
    the existing DB test data.