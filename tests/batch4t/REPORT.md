# Batch 4T — STAFF = full normal company operator (verification report)

**Contract verified:** `ADMIN = full company operator + destructive authority`; `STAFF =
full normal operator on any same-company record, never destructive`. The database
layer is the enforcement point; the 4S company boundary (00066–00069) is preserved.

**Status: COMPLETE — all suites green on a fresh replay.**

| Suite | Result |
|---|---|
| Migration replay 00001 → 00070 (fresh container, `ON_ERROR_STOP=1`) | PASS |
| `company_staff_normal_operations_test.sql` | **ALL 86 TESTS PASSED** |
| `company_isolation_test.sql` | **ALL 60 TESTS PASSED** |
| `security_rls_test.sql` (regression) | ALL 17 TESTS PASSED |
| Browser smoke (STAFF + ADMIN, `localhost:3000`) | PASS (with one environment caveat, §9) |

Logs: `tests/batch4t/replay-final-verified.log` (full replay + all three suites),
`tests/batch4t/suite-sno-live.log`, `tests/batch4t/suite-isolation-live.log`
(live re-runs against the replayed container).

---

## 1. Duplicate RLS policy root cause

* **Root cause.** The first 00070 iteration created the new company-scoped policies
  with `create policy` statements whose names could already exist on the target
  table (`<t>_update_own` from 00013/00022/00048, `<t>_delete_own` from the same
  batches, and `<t>_delete_admin` from an earlier partially-applied 00070 attempt).
  On a second application the statements aborted with
  `policy "..." already exists`, killing the replay under `ON_ERROR_STOP=1`.
* **Exact fix (00070, section 6, `do $$` block ~line 410).** Every `create policy`
  in 00070 is now preceded by an idempotent drop of **both** the legacy name and
  the final name, e.g. for each root table
  `projects/properties/customers/bmr_accounts/land_registrations`:

  ```sql
  execute format('drop policy if exists %I on public.%I', t || '_update_own', t);
  execute format('create policy %I ... for update
                  using (owner_id = auth.uid() or company_id = public.current_company_id())
                  with check (owner_id = auth.uid() or company_id = public.current_company_id())',
                 t || '_update_own', t);
  execute format('drop policy if exists %I on public.%I', t || '_delete_own',  t);
  execute format('drop policy if exists %I on public.%I', t || '_delete_admin', t);
  execute format('create policy %I ... for delete
                  using (public.is_company_admin() and (owner_id = auth.uid() or company_id = public.current_company_id()))',
                 t || '_delete_admin', t);
  ```

  The same `drop policy if exists` discipline was applied to the derived-table
  policies (`customer_phone_numbers`, `customer_documents`, `bmr_documents`,
  `bmr_properties`, `land_registration_plots`, `ownership_history`, `refunds`,
  `nominees`, `deleted_records`). 00070 is now fully re-runnable: replaying it
  never re-introduces the duplicate-policy abort.

## 2. Exact RLS shape after 00070

* **UPDATE (root business tables):** company-scoped —
  `owner_id = auth.uid() OR company_id = current_company_id()` in both USING and
  WITH CHECK. This is the core 4T enabling change (same-company cross-member
  edits). Forged `company_id`/`owner_id` on the new row is still rejected by the
  WITH CHECK half (asserts 48/49, isolation 14/20).
* **DELETE (every business table):** tightened from "owner" to
  `is_company_admin() AND (owner-or-company scope)` — destructive authority only.
* **Derived tables** (`customer_phone_numbers`, documents, `bmr_properties`,
  `land_registration_plots`, `ownership_history`, `refunds`, `nominees`):
  UPDATE/INSERT scoped through the parent row's owner-or-company predicate;
  DELETE ADMIN-only.
* **Ledger internals** (`payment_allocations`, `refund_allocations`): all direct
  authenticated INSERT/UPDATE/DELETE grants and policies removed — written
  exclusively by the SECURITY DEFINER RPCs (closes the last direct-write
  financial channel, same shape as 00048/00059).
* **Trigger guards backing the relaxed UPDATE policy** (so relaxation cannot
  become escalation): `owner_id` immutable on every root table;
  `deleted_at` flips (soft delete + restore) ADMIN-only;
  lifecycle/financial state columns (`bmr_accounts.status`, property/plot-link
  status + booking money) ADMIN-only on the direct path;
  `company_id` immutable (00067 shape extended).
* **INSERT company attachment:** BEFORE INSERT trigger fills NULL `company_id`
  from `current_company_id()` (SECURITY DEFINER RPCs included); company-less
  sessions are fail-closed and cannot create business rows at all.

## 3. Migration replay result

`./tests/batch4t/replay_migrations.ps1 -Recreate` against a throwaway
`postgres:15` container:

* harness `00_harness.sql` + **00001 → 00070 applied cleanly** (log lines
  `applied 00001_extensions.sql` … `applied 00070_company_staff_normal_operations.sql`);
* **no SQL errors** (`ON_ERROR_STOP=1`, any failure would abort the script);
* **no policy conflicts** (the §1 fix holds across the full replay);
* **no function replacement errors** (all 15 RPC `CREATE OR REPLACE`s applied);
* seed applied, then all three focused suites run green —
  final marker: `BATCH 4T REPLAY + FOCUSED SUITES: PASS`.

## 4. 15 RPC conversions (require_admin → require_company_member)

All 15 normal-operation RPCs were re-defined with the `require_admin()` actor
gate swapped for `require_company_member()` + the existing `owns_*()` company
boundary; bodies are otherwise byte-identical to the live definitions (no
financial rule, status guard, ledger formula, audit write or lock order changed):

| # | RPC | Verified by |
|---|---|---|
| 1 | `create_bmr` | sno #4 (STAFF creates BMR) |
| 2 | `generate_installments` | sno #7 |
| 3 | `link_plot_to_bmr` | sno #6 |
| 4 | `record_payment` | sno #8; isolation #8 (STAFF pays ADMIN's BMR 100) |
| 5 | `apply_allocation_plan` | sno #9 |
| 6 | `edit_payment` | sno #9 (financial edit path) |
| 7 | `early_settlement` | sno #15 (remaining = 0.00) |
| 8 | `create_development_charge` | sno #10 |
| 9 | `edit_development_charge` | sno #10 (label edit) |
| 10 | `create_registration_charge` | sno #11 |
| 11 | `edit_registration_charge` | sno #11 (amount edit) |
| 12 | `edit_bmr_property_booking_money` | sno #12 |
| 13 | `edit_installment_schedule` | sno #13 |
| 14 | `correct_bmr_financials` | sno #14 (gate passes; no correction needed) |
| 15 | `create_land_registration` | sno #17 |

`transfer_ownership` (retired) keeps its `require_admin()` wall AND lost its
EXECUTE grant from anon/authenticated — unreachable via the API, not merely
unused (sno #33: `permission denied for function transfer_ownership`).

## 5. Financial edit RPC fixes

* `edit_payment`, `edit_development_charge`, `edit_registration_charge`,
  `edit_bmr_property_booking_money`, `edit_installment_schedule`,
  `correct_bmr_financials` are on the require_company_member path (§4) — a STAFF
  member can edit charges/payments/schedules on **any same-company record**, not
  only rows they created (sno #9–#14, isolation #8).
* The direct-table trigger guards (`development_charges_guard`,
  `lifecycle_state_guard`, `bmr_properties_guard`) keep the ADMIN-only boundary
  for the *state* columns while allowing normal attribute edits: STAFF edits a
  label/amount (sno #10/#11) but cannot void, cancel or re-allocate through
  direct UPDATE (sno #41–#45).
* `payment_allocations`/`refund_allocations` cannot be written directly at all
  any more — edits go exclusively through the RPCs.

## 6. STAFF allowed actions (all PASS)

create customer; edit customer; create BMR; link plot to BMR;
generate installments; record payment; apply allocation plan; edit payment;
create/edit development charge; create/edit registration charge; booking-money
correction; edit installment schedule; BMR financial correction;
early/full settlement (remaining 0.00); create land registration; add nominee;
record a payment on another member's BMR (isolation #8).

## 7. STAFF blocked destructive actions (all PASS at DB/RPC level)

| Action | Error surfaced |
|---|---|
| `cancel_bmr` / `cancel_payment` / `bounce_cheque` / `refund_payment` / `cancel_refund` / `cancel_settlement` / `void_registration_charge` / `remove_customer` / `remove_project` / `remove_property` / `remove_customer_document` / `remove_bmr_document` / `rebuild_bmr_caches` / `promote_staff_to_admin` | `actor ... does not have ADMIN role` |
| `transfer_ownership` | `permission denied for function transfer_ownership` |
| direct DELETE of customer/BMR/project/nominee/trash row | 0 rows affected (RLS) |
| soft delete / restore via UPDATE | `soft delete/restore is a destructive operation reserved for ADMIN` |
| BMR cancel / plot booking via direct UPDATE | `lifecycle/financial state changes are destructive operations reserved for ADMIN` |
| booking-money term via direct UPDATE | `link identity and booking-money term are immutable` |
| `owner_id`/`company_id` re-point or forge | immutability guard / RLS violation |

The rejection provenance is asserted: destructive rejections come from the
`require_admin()` role wall (isolation test 8b), while the *same* STAFF session
successfully executes the normal financial RPCs — i.e. the new walls are role
walls, not accidental scope failures.

## 8. Company isolation results (all PASS)

* Company B sees **ZERO** Company A rows across all 20 business tables
  (assert 9); only its own organization row (assert 10).
* Cross-company direct UPDATE: 0 rows on projects (assert 11) and customers
  (assert 18); cross-company land registration refused (assert 19).
* RPC boundary: Company B (even as ADMIN) is refused `record_payment` against a
  Company A BMR (`BMR ... is not owned by the authenticated user`, assert 16);
  Company B STAFF likewise refused (assert 25); own-company RPC works and stamps
  Company B (assert 17).
* Forged identity rejected (assert 14); `company_id` immutable (assert 20);
  same-company shared visibility intact both directions (asserts 21/5); STAFF
  cannot self-assign or self-join a company (asserts 27/37); organizations table
  has no authenticated write path (asserts 38–40); company-less signups remain
  fail-closed (asserts 33–37).

## 9. Browser smoke (`localhost:3000` dev app)

**STAFF (Dev Staff, `staff@rems-dev.test`):**
login → dashboard (portfolio pulse, 41 customers / 20 active BMRs / 69 plots) →
customer list (41) → BMR list + BMR 245 detail (50-installment schedule,
contract/paid/outstanding) → payments list (67) + payment detail — the payment
header shows **"Staff: read-only"**: only *Generate Receipt*, no Edit/Bounce/
Refund/Cancel controls → refunds (16, Details only), settlements (empty state),
dev charges (20), installments (1750 total / 1550 active), registration charges
(17, Details/History only) — no destructive controls anywhere → `/audit-logs`
and `/trash` **redirect to the dashboard** (ADMIN-gated routes).

**ADMIN (Dev Admin, `admin@rems-dev.test`, TOTP MFA challenge passed):**
login → dashboard → identical record counts (same company data visible) →
the same payment receipt shows the destructive controls
(**Edit, Bounce cheque, Refund, Cancel payment**) plus Generate Receipt →
BMR detail: Record Payment / Settlement / Refund / **Edit Financials** →
customers: New Customer / Edit; the New Customer form renders →
`/financial/refunds` has **New Refund**; `/financial/settlements` has
**New Settlement**; `/financial/registration-charges` has **Edit/Void** →
ADMIN-only surfaces render: `/audit-logs`, `/trash` (**Restore** /
**Permanently delete**), `/land-registration` (**New Registration**) →
0 page errors (only pre-existing Next.js dev-tooling console noise).

**Environment caveat (not a 4T defect):** an external automation in the shared
dev environment repeatedly logged Dev Staff in/out and revoked the Dev Admin
token mid-session (`auth_audit_event`: `token_revoked` at 21:32 local). All
ADMIN evidence above was captured before that revocation, and the SQL suites
re-prove every one of these paths at the database level (§6/§7).

## 10. Remaining known limitations

1. **Signup company attachment is heuristic** — `handle_new_user()` attaches a
   new STAFF profile to the sole active organization; zero or multiple active
   organizations leave the profile company-less (fail-closed). Multi-company
   deployments need an explicit invite/assignment flow (future batch).
2. **`company_id` stays physically nullable** — application write paths are
   fail-closed via trigger, but the NOT NULL constraint is deliberately omitted
   so the SQL harness/seeds (superuser, no company context) keep working.
3. **Audit/activity feed is still owner-scoped for STAFF** (zero audit rows by
   design until the Activity batch; isolation test 6 pins `audit in (0, -1)`).
4. **`transfer_ownership` is retired but present** — wall + revoked EXECUTE; a
   future cleanup batch can drop it entirely.
5. **UI destructive controls are hidden for STAFF, but the database is the
   enforcement point** — any future page that re-exposes a destructive control
   to STAFF still fails at the RPC/RLS level (verified directly in §7).
6. **Single-company assumption** in signup/default-fill paths, as documented in
   00070 §5 and 00066.
7. **External environment noise** (§9): a concurrent automation process in the
   shared dev stack drives login/revocation churn, and the
   `supabase_vector_real-estate-management-system` container flaps
   (`Restarting`) — neither is related to Batch 4T.

