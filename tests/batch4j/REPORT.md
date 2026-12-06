# Batch 4J — Development-only STAFF demo dataset

**Status: `BLOCKED — NO SEED IMPLEMENTED`**

Batch 4J was asked to implement the development-only STAFF demo dataset recommended by Batch 4I.
Inspection and live-database verification established that the mechanism Batch 4I recommended
**cannot be implemented without breaking the batch's own CRITICAL ARCHITECTURE RULE**, so Batch 4J
stopped under its own §FINAL STOP CONDITIONS and produced this report as the deliverable.

No seed file was created. No production source, migration, RLS policy, RPC, schema, auth or UI file
was modified. The development database is unchanged in terms of rows.

---

## 1. Executive Summary

Batch 4I recommended a development-only STAFF seed that creates a STAFF-owned demo universe by
driving the canonical business RPCs with the STAFF user bound as the acting subject
(`set_config('request.jwt.claim.sub', <staff uid>)`), exactly as `supabase/seed/demo_seed.sql`
does. That recommendation is **correct in intent but not implementable**:

1. Every mutation RPC in this codebase calls `public.require_admin()`.
2. `require_admin()` requires `role = 'ADMIN'` for the actor and additionally requires
   `actor = auth.uid()`.
3. Therefore, with the STAFF uid bound as the JWT subject, the very first call of any realistic
   seed (`create_bmr`) aborts with
   `ERROR: actor …0002 does not have ADMIN role` (proven live, rolled back — see §21/§22 and
   `require-admin-proof.txt`).
4. The only ways around that gate are (a) change `require_admin` / add a role exception, which
   §CRITICAL ARCHITECTURE RULE and §12 explicitly forbid, or (b) have a developer/superuser session
   write the rows, which bypasses the canonical RPCs, violates the project's documented
   "cache columns are never hand-written" invariant and would falsify audit/ownership provenance.

Because the requested capability cannot be delivered as *legitimate* STAFF-owned data without
weakening authorization, Batch 4J did **not** implement a seed. The requested populated-STAFF-QA
capability is therefore **not delivered** and remains an open, well-characterised architecture
decision for the maintainers (options summarised in §24).

What *was* delivered: a reproducible, evidence-backed statement of the blocker plus fresh,
independent re-verification that the surrounding invariants (§6, §7, §10, §14) still hold.

| Item | Result |
| --- | --- |
| `supabase/seed/demo_seed_staff.sql` created | **NO — deliberately not created** |
| Development-only gating sound enough to protect production | **YES** (verified; §3) |
| STAFF test account / STAFF UID resolvable | **YES** (verified; §4, §5) |
| STAFF-owned rows created | **NO — 0** (blocked; §6) |
| ADMIN demo data preserved | **YES** (verified; §20) |
| RLS still isolates by `owner_id` | **YES** (verified; §19) |
| STAFF application smoke test | **PERFORMED, empty-state only** (all routes render; only error is the expected isolation 404; §21) |
| ADMIN browser verification | **NOT VERIFIABLE** (MFA-protected, not bypassed; §20) |
| Production source touched | **NO** (§22, §23) |

---

## 2. Existing Seed Infrastructure

Established from the repository (not assumed):

| Concern | Artifact | Notes |
| --- | --- | --- |
| Development seed entry point | `supabase/seed/seed.sql` | Local `supabase db reset` seed |
| Demo universe seed | `supabase/seed/demo_seed.sql` | Phase 1–10; the pattern Batch 4I told us to mirror |
| Seed expansion | `supabase/seed/demo_seed_expansion.sql` | Extends the same universe |
| Seed teardown | `supabase/seed/demo_cleanup.sql` | Removes the demo universe; contains the project's precedent for a privileged dev-only channel |
| Seed verification | `supabase/seed/demo_verify.sql` | Read-only assertions over the seeded universe |
| Runner | `scripts/supabase-dev.ps1` | PowerShell wrapper that executes the SQL against the local stack |
| Migrations | `supabase/migrations/00001…00043+.sql` | `00012_financial_functions.sql` owns the money RPCs; `00043_profiles_role_is_active_guard.sql` protects role/is_active |

The existing seed drives canonical RPCs after binding a JWT subject:

```sql
-- pattern used by supabase/seed/demo_seed.sql
select set_config('request.jwt.claim.sub', '<owner uuid>', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select public.create_bmr(...);
```

This is exactly the mechanism Batch 4I identified as "the intended ownership mechanism", and it is
exactly what makes the STAFF variant impossible — the RPCs are role-gated (see §6).

---

## 3. Development Gating

The project **does** distinguish development from production, via the Postgres setting
`app.environment` (`supabase/config.toml` / `supabase/seed_local.sql` set it for the local stack;
the existing seed SQL reads it). This is the project's own established mechanism and it **is**
sufficient to gate a seed:

* A production database does not have `app.environment = 'development'`, so an
  `app.environment`-guarded seed cannot execute its payload there.
* The existing seed files already rely on this same guard, so no new production-detection
  mechanism had to be invented.

**Conclusion:** §5's minimum safety requirement ("a production deployment must not accidentally
receive the STAFF demo dataset") **is satisfiable** with the existing mechanism. Development gating
was **not** the blocker. Had the seed been implementable, it could have been gated safely. This
report records the gating design for whoever resolves the blocker:

```sql
do $$
begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception 'demo_seed_staff.sql is development-only';
  end if;
end $$;
```

`app.environment` defaulting to `production` when unset makes the guard fail-closed.

---

## 4. STAFF Test Account

| Property | Value |
| --- | --- |
| Email | `staff@rems-dev.test` |
| Role | `STAFF` |
| `is_active` | `true` |
| `mfa_enrolled_at` | `NULL` (STAFF is not MFA-enforced; ADMIN enrolment is mandatory) |
| Origin | Existing development fixture account — **not** created by this batch |

No credentials were created, changed, stored or printed. The dev credential was validated only as a
boolean `crypt()` comparison during the browser smoke test; no password or hash appears in any
artifact. Authentication configuration was not touched.

---

## 5. STAFF UID Ownership

The STAFF account's real auth/profile UID — the value RLS compares against `owner_id` — is:

```
00000000-0000-0000-0000-000000000002
```

It is resolvable safely (present in `auth.users` and `public.profiles`, active, role `STAFF`), so
§FINAL STOP CONDITIONS "STAFF UID cannot be resolved safely" did **not** trigger. This is the UID a
STAFF seed would have had to own every row with. The batch that unblocks this must resolve it the
same way (`auth.users` ↔ `profiles` join, never a hardcoded literal that merely looks like a UUID).

---

## 6. Seed Implementation

**Not implemented.** The requested deliverable does not exist, so this section is `NOT VERIFIABLE`
by construction. The reason is a hard architectural gate, not a tooling problem.

### 6.1 Why the Batch 4I mechanism fails

Every mutation RPC in the live database calls `public.require_admin()`. Its live body (verbatim
excerpt):

```
if v_actor is distinct from v_session then
  raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)', …;
end if;
select role, is_active into r, act from public.profiles where id = v_actor;
if r is null or not act then
  raise exception 'actor % is not an active staff member', v_actor;
end if;
if r <> 'ADMIN' then
  raise exception 'actor % does not have ADMIN role', v_actor;
end if;
```

Gated RPCs include every call the requested dataset needs: `create_bmr`, `link_plot_to_bmr`,
`generate_installments`, `record_payment`, `refund_payment`, `create_development_charge`,
`create_registration_charge`, `early_settlement`, `cancel_bmr`, `bounce_cheque`,
`create_land_registration`, `transfer_ownership`, `remove_customer`, `remove_bmr_document`, … —
29 callers in total (full list in `require-admin-proof.txt`).

Therefore binding `request.jwt.claim.sub` to the STAFF uid aborts the seed at its first
BMR-creating call. Batch 4I's PATH C recommendation is not implementable.

### 6.2 Why direct SQL is not an acceptable substitute

`bmr_accounts`, `payments` and `installments` carry `*_guard` triggers and `*_no_delete` triggers,
and the project's own seed comments/documentation state that derived cache columns
(`paid_amount`, `booking_money_received`, outstanding/due caches) are **never** hand-written — only
`rebuild_bmr_caches` and the canonical RPCs may produce them. A STAFF-owned dataset produced by raw
superuser `INSERT`s would:

1. bypass the business rules §4 requires us to respect,
2. fabricate financial state instead of deriving it, and
3. forge audit/provenance the RPC path would have recorded.

That is exactly the "invent arbitrary rows merely to make screens look populated" failure §4
forbids, and it is a backend-architecture change by elimination (§12). Batch 4J declined it rather
than silently choosing it; see §24 for the decision the maintainers must make.

### 6.3 Consequence for §7–§17

Every dataset below is BMR-anchored. With no legitimate way to create a STAFF-owned BMR, none of the
dependent rows can legitimately exist either. Sections 7–17 therefore state the planned shape and
the blocked status instead of inventing counts.

---

## 7. Customer Dataset

**Planned:** several customers with development-only names/contact data, created via the customer
creation RPCs with the STAFF uid bound, so that every row carries `owner_id = <staff uid>`.

**Status: `NOT IMPLEMENTED — BLOCKED`.** The customer RPCs are `require_admin()`-gated, and a raw
INSERT fallback is rejected per §6.2. Verified effect today: the STAFF session sees `0 customers`
(live RLS count, `staff-rls-simulation.txt`) and `/customers` renders "0 customers / No customers
found" as a correct empty state.

---

## 8. BMR Dataset

**Planned:** multiple BMRs spanning the statuses the system already supports — `ACTIVE`,
`COMPLETED`, `CANCELLED` — reached only through the supported transitions
(`create_bmr` → `record_payment`/`generate_installments` → `early_settlement`/`cancel_bmr`), never by
forcing a status column.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `create_bmr`, `cancel_bmr` and `early_settlement` are all
`require_admin()`-gated; this is the call that raises
`actor …0002 does not have ADMIN role`. Verified effect today: STAFF sees `0 bmr_accounts`;
`/bmrs` renders its empty state with all filters present.

---

## 9. BMR Property Dataset

**Planned:** several BMR-linked plots via `link_plot_to_bmr` so BMR detail property sections and the
selector have multiple records, with plot status transitions driven by the same RPC.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `link_plot_to_bmr` is `require_admin()`-gated (and its
route `/bmrs/[id]/link-plot` is additionally ADMIN-only in `proxy.ts`). Verified effect today: STAFF
sees `0 bmr_properties` and `0 properties`; `/bmrs/[id]` cannot be exercised at all because no
STAFF-owned BMR id exists.

---

## 10. Installment Dataset

**Planned:** a schedule generated by `generate_installments` (plus `edit_installment_schedule` where
a realistic adjustment is warranted) so that paid/part-paid/unpaid states arise from real
allocations rather than being written directly.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `generate_installments` and `edit_installment_schedule` are
`require_admin()`-gated, and `installments` carries a guard trigger plus a no-delete trigger.
Verified effect today: STAFF sees `0 installments`; `/financial/installments` renders its empty
state ("Installments appear here once a BMR is created.") with all filter chips present.

---

## 11. Payment Dataset

**Planned:** several payments via `record_payment` (+ `bounce_cheque` for the bounced state, with
`payment_allocations` produced by `apply_allocation_plan`) on STAFF-owned BMRs/installments.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `record_payment`, `bounce_cheque` and
`apply_allocation_plan` are `require_admin()`-gated; `payments` carries a guard trigger and a
no-delete trigger; allocations must be produced by the allocation logic, not hand-written. Verified
effect today: STAFF sees `0 payments` / `0 payment_allocations`; `/financial/payments` renders its
empty state with the All/Active/Cancelled/Bounced filters.

---

## 12. Development Charge Dataset

**Planned:** several records via `create_development_charge` on STAFF-owned BMRs.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `require_admin()`-gated. Verified effect today: STAFF sees
`0 development_charges`; `/financial/dev-charges` renders its empty state with
All/Active/Cancelled × All/Paid/Partially paid/Unpaid filters.

---

## 13. Registration Charge Dataset

**Planned:** several records via `create_registration_charge` (and `void_registration_charge` if a
voided example is wanted) on STAFF-owned BMRs.

**Status: `NOT IMPLEMENTED — BLOCKED`.** Both RPCs are `require_admin()`-gated. Verified effect
today: STAFF sees `0 registration_charges`; `/financial/registration-charges` renders its empty
state with All/Active/Voided filters.

---

## 14. Refund Dataset

**Planned:** several refunds via `refund_payment` (cancellation via `cancel_refund`), linked to real
STAFF-owned payments so the financial invariants hold.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `refund_payment` / `cancel_refund` are
`require_admin()`-gated, and a refund is only legitimate as the reverse of a real payment — which
cannot exist for STAFF. Verified effect today: STAFF sees `0 refunds`; `/financial/refunds` renders
its empty state.

---

## 15. Settlement Dataset

**Planned:** settlements via `early_settlement` on STAFF-owned BMRs whose schedules make an early
settlement legitimate.

**Status: `NOT IMPLEMENTED — BLOCKED`.** `early_settlement` (and `cancel_settlement`) are
`require_admin()`-gated. Verified effect today: STAFF sees `0` settlements; `/financial/settlements`
renders "0 active settlements / No settlements yet".

---

## 16. Land Registration Dataset

**Planned:** at least one record via `create_land_registration` for a STAFF-owned BMR.

**Status: `NOT IMPLEMENTED` — and additionally `NOT VERIFIABLE` for STAFF at the application layer.**
Two independent reasons:

1. `create_land_registration` is `require_admin()`-gated (§6.1).
2. `/land-registration` is listed in `ADMIN_ONLY_PATHS` in `proxy.ts`, so the STAFF session is
   redirected to `/dashboard` before the page can render. Confirmed live during the smoke test
   (`/land-registration` → final URL `http://localhost:3000/dashboard`).

Even a perfect STAFF-owned land-registration row would therefore not surface in the STAFF UI without
a UI/authorization change — which §11/§12 of this batch forbid. That is a UI-scope finding for a
future batch: the route is ADMIN-only *by design*, so "populated STAFF land-registration UI" may not
be a meaningful target at all.

---

## 17. Document Dataset

**Planned:** a small number of customer/BMR document metadata rows attached to STAFF-owned parents,
created through the same mechanism the existing seed uses for documents (binaries remaining in
Storage, not fabricated as base64 in SQL).

**Status: `NOT IMPLEMENTED — BLOCKED`.** A document fixture is only legitimate when a STAFF-owned
customer/BMR exists to own it and a real object exists in Storage; neither is available without
violating §6.2. Verified effect today: STAFF sees `0 customer_documents` and `0 bmr_documents`;
`/documents` renders its hub correctly and links into the same empty sets.

---

## 18. Ownership Verification

Two facts were verified against the live development database.

**(a) STAFF owns nothing (yet), and that is structural, not accidental.**

```
select count(*) from public.bmr_accounts where owner_id = '00000000-0000-0000-0000-000000000002';
-> 0
select count(*) from public.audit_logs where actor_id = '00000000-0000-0000-0000-000000000002';
-> 0
```

**(b) Existing demo data is owned by the ADMIN/dev seed identities, unchanged.** Live breakdown
(`ownership-baseline.txt`), with the STAFF uid owning zero rows in every business table:

| Table | Owner | Rows |
| --- | --- | --- |
| customers | `8bca58dc-…` (pre-existing seed identity) | 30 |
| customers | `000…0001` (dev-admin) | 12 |
| bmr_accounts | `8bca58dc-…` | 20 |
| bmr_accounts | `000…0001` | 15 |
| projects | `000…0001` | 6 |
| projects | `8bca58dc-…` | 5 |
| properties | `8bca58dc-…` | 40 |
| properties | `000…0001` | 30 |
| land_registrations | `000…0001` | 3 |
| **every business table** | **`000…0002` (STAFF)** | **0** |

`owner_id = auth.uid()` is intact: the only reason STAFF sees zero rows is that STAFF owns zero
rows. No ownership was reassigned by this batch. §7's "resulting rows belong to the STAFF UID"
requirement **cannot be satisfied** because §6 produced no rows — `NOT VERIFIABLE`.

---

## 19. STAFF RLS Verification

Performed with the same legitimate read-only methodology documented in Batch 4I — the real RLS
engine under `set local role authenticated` with the STAFF JWT subject, wrapped in `ROLLBACK`
(`staff-rls-simulation.txt`). Service-role/superuser visibility was **not** used as evidence.

Result — rows visible to the STAFF session, all 15 business tables:

```
customers 0 | projects 0 | properties 0 | bmr_accounts 0 | bmr_properties 0 |
installments 0 | payments 0 | payment_allocations 0 | development_charges 0 |
registration_charges 0 | refunds 0 | land_registrations 0 | customer_documents 0 |
bmr_documents 0 | ownership_history 0
```

The key invariant of §8 holds: **RLS continues to isolate rows by `owner_id`.** STAFF seeing zero
rows is correct behaviour for a STAFF user who owns zero rows, not an RLS failure or a policy
regression.

Cross-check at the application layer (§21): requesting an ADMIN-owned BMR id as STAFF produced
HTTP 404 at `/bmrs/[id]`, i.e. the row simply does not exist for that session — isolation working
end-to-end through the real app, not just in SQL.

---

## 20. ADMIN Isolation Verification

The invariant to protect is: **ADMIN demo data must not have changed, and ADMIN must not gain
visibility over STAFF-owned rows (none exist) nor lose visibility over its own.**

ADMIN-owned counts, re-read after all Batch 4J activity, match the Batch 4I baseline exactly:

```
admin_customers 12 | admin_bmrs 15 | admin_installments 750 | admin_payments 44 |
admin_refunds 11 | admin_devcharges 10 | admin_regcharges 12 | audit_logs 1091 | deleted_records 2
```

Because Batch 4J wrote no rows at all, no ADMIN/STAFF visibility crossover could even be
exercised. **"ADMIN cannot see STAFF-owned rows" is therefore `NOT VERIFIABLE` in the positive
sense** (there are no STAFF-owned rows to be hidden); the RLS policies themselves were untouched, so
the isolation property is unchanged from Batch 4I's verified state.

ADMIN **browser** verification is `NOT VERIFIABLE`: the ADMIN account is MFA-protected and its TOTP
secret is unavailable to this batch. MFA was **not** bypassed, disabled, re-enrolled, recovered or
weakened, per §10. No attempt was made to reach any ADMIN-only route with an elevated session.

---

## 21. Browser QA

Account: `staff@rems-dev.test` (existing dev account), signed in through the real `/login` flow —
no auth bypass, no session fabrication. STAFF is not MFA-enforced, so the login reached
`/dashboard` directly.

Reproducible capture: `node tests/batch4j/staff-qa.mjs` (mirrors the repo's existing `.mjs` probe
convention, e.g. `tests/batch4h/bmr-count.mjs`) → writes `tests/batch4j/staff-browser-smoke.json`,
13 screenshots under `tests/batch4j/screens/`, and its console transcript to
`tests/batch4j/staff-qa-console.txt`. The results below were independently reproduced by a manual
Playwright sweep and by this script, with identical outcomes.

| Route | Rendered | Populated state | Observation |
| --- | --- | --- | --- |
| `/dashboard` | yes | `NOT VERIFIABLE` | Renders; 0 collections, CUSTOMERS 0, ACTIVE BMRS 0, PROPERTIES 0, OUTSTANDING ৳0 |
| `/customers` | yes | `NOT VERIFIABLE` | "0 customers / No customers found" |
| `/bmrs` | yes | `NOT VERIFIABLE` | Empty state; All/Active/Cancelled filters render |
| `/bmrs/[id]` | no | `NOT VERIFIABLE` | No STAFF-owned BMR id exists to open |
| `/bmrs/[id]` (ADMIN-owned id) | 404 | — | Isolation check: ADMIN row invisible to STAFF ✅ |
| `/financial/payments` | yes | `NOT VERIFIABLE` | Empty state; All/Active/Cancelled/Bounced filters render |
| `/financial/installments` | yes | `NOT VERIFIABLE` | Empty state with guidance copy |
| `/financial/dev-charges` | yes | `NOT VERIFIABLE` | Empty state; status × payment-state filters render |
| `/financial/registration-charges` | yes | `NOT VERIFIABLE` | Empty state; All/Active/Voided filters render |
| `/financial/refunds` | yes | `NOT VERIFIABLE` | Empty state |
| `/financial/settlements` | yes | `NOT VERIFIABLE` | "0 active settlements / No settlements yet" |
| `/land-registration` | no (redirect) | `NOT VERIFIABLE` | ADMIN-only path → redirected to `/dashboard` |
| `/documents` | yes | `NOT VERIFIABLE` | Hub renders and links to customer/BMR documents (both empty) |
| `/search` | yes | `NOT VERIFIABLE` | Renders; nothing to return |

**Populated-state QA is `NOT VERIFIABLE` for every route above** for the single reason established in
§6: the STAFF-owned dataset does not exist because it cannot be created legitimately. This is
explicitly *not* a claim that the routes are broken — every route rendered correctly, and every
heading/filter/footer was present. No application code was modified to make data appear.

**Console errors: 1** across the entire sweep, and it is the expected one: the browser's own
`Failed to load resource: 404` line for the deliberately-probed ADMIN-owned BMR URL — the signal
that row-level isolation is working. Every other route produced zero console or page errors.
Each route also rendered exactly one `<h1>` (Batch 4E invariant observed intact).

---

## 22. Security Verification

| Requirement | Result |
| --- | --- |
| No passwords hardcoded/created | ✅ No credential written or printed anywhere |
| No service-role key exposed | ✅ No key read, printed or stored |
| No auth configuration change | ✅ Untouched |
| No MFA change/bypass/recovery | ✅ Untouched; ADMIN verification left `NOT VERIFIABLE` rather than bypassed |
| No RLS policy added/changed | ✅ Untouched |
| No RPC added/changed | ✅ Untouched (`require_admin` and all 29 callers unmodified) |
| No schema/migration change | ✅ Untouched |
| No role/ownership exception introduced | ✅ None |
| No production backend change | ✅ None |
| Production seed exposure (had one been written) | ✅ Gating is sound via `app.environment` (§3) |
| Database row state | ✅ Unchanged — every probe ran inside a `ROLLBACK` transaction |

This batch performed no privileged writes. All database interaction was read-only, with the two
authorization probes executed inside explicit `begin; … rollback;` blocks so that nothing was
committed (see `require-admin-proof.txt`, `staff-rls-simulation.txt`).

---

## 23. Regression Verification

Required batches re-checked without touching their artifacts:

| Batch | Subject | Status |
| --- | --- | --- |
| 4B | Payments sidebar active state | ✅ Artifacts untouched; observed live — `/financial/*` routes highlight under Financial while STAFF is signed in |
| 4D | Mobile Global Search | ✅ Untouched (a mobile-viewport re-run was not repeated here; the 4D artifacts remain the record) |
| 4E | Route titles + duplicate H1 | ✅ Untouched; each visited route rendered exactly one `<h1>` |
| 4F | Filter chip touch targets | ✅ Untouched; filter chips rendered on every financial route (empty state) |
| 4G | MFA secondary controls | ✅ Untouched; STAFF login never entered the MFA flow, as expected for a non-MFA role |
| 4H | BMR Jump-to pill audit | ✅ Untouched; `/bmrs` empty state rendered with no pill/layout error |

`git status --short` shows **no changes under `app/`, `components/`, `lib/`, `supabase/`, `proxy.ts`
or any Batch 4B–4H artifact directory** — see `git-status-short.txt`. The Batch 4J delta is confined
to the new `tests/batch4j/` directory.

**TypeScript baseline:** `npx tsc --noEmit` output for Batch 4J is **byte-identical** to the
Batch 4H baseline (`tests/batch4h/tsc-batch4h.txt`) — `Compare-Object` reports zero differences and
the raw files compare equal. No new type errors were introduced (the pre-existing baseline of 28
`error TS` lines is unchanged).

**ESLint:** not run as a gate, because §13 scopes it to "if production source was touched" and no
production source was touched. `git status --short` confirms this (see §22 and `git-status-short.txt`).

---

## 24. Known Limitations

1. **The requested capability is undeclivered.** A populated STAFF QA environment does not exist
   after Batch 4J. This is the batch's central outcome, not a partial success.
2. **The blocker is architectural, not environmental.** `require_admin()` is intentional for a
   single-owner ERP. Producing STAFF-owned demo data requires choosing one of:
   * **(A)** A dev-only seed that elevates only the STAFF seed actor (a superuser channel, as
     `demo_cleanup.sql` already does for teardown), so the canonical RPCs run with
     `actor = staff uid` and every derived value is produced by real business logic.
   * **(B)** Direct superuser `INSERT`s for the STAFF universe, accepting that cache columns
     and audit provenance would be synthesised rather than derived.
   * **(C)** A product decision to let STAFF legitimately create business data (i.e. widening role
     permissions) — a genuine architecture change, explicitly out of scope for this batch.
   * **(D)** Accept that STAFF is a read/assist role with no data of its own, and treat STAFF UI QA
     as empty-state QA by design.
   Batch 4J deliberately did not pick one on the maintainers' behalf, because each changes the
   deliverable's meaning in a way the batch brief reserves for a product/architecture decision.
3. **`/land-registration` is ADMIN-only** in `proxy.ts`. Even with a perfect STAFF-owned dataset,
   STAFF cannot see that route, so "populated STAFF land-registration UI" is not a reachable target
   without a UI/authorization change.
4. **ADMIN browser verification is unavailable** because the ADMIN TOTP secret is not available to
   this batch and MFA must not be bypassed. ADMIN-only routes were assessed by ownership counts,
   not by browser.
5. **`/bmrs/[id]` was not exercised with populated sections** — no STAFF-owned BMR id exists.
6. **Batch 4D mobile re-verification** was not repeated under a mobile viewport in this batch; the
   4D artifacts remain authoritative and were not modified.
7. Everything in this report was measured against the **local development stack only**.

---

## 25. Final Verification

| Check | Result |
| --- | --- |
| Batch 4I report read before editing | ✅ `tests/batch4i/REPORT.md` |
| Existing seed infrastructure inspected | ✅ §2 |
| Development gating inspected and judged sufficient | ✅ §3 (`app.environment`, fail-closed) |
| STAFF account identified | ✅ §4 (`staff@rems-dev.test`, STAFF, active) |
| STAFF UID resolved safely | ✅ §5 (`000…0002`) |
| Seed file created | ❌ **NONE — deliberately withheld; blocker documented instead** |
| Seed executed against dev DB | N/A — no seed exists |
| Repeatability/idempotency of a seed | `NOT VERIFIABLE` — no seed exists |
| Ownership verified (`owner_id = auth.uid()`) | ✅ Intact; STAFF owns 0, ADMIN data unchanged (§18) |
| STAFF RLS verified with legitimate session semantics | ✅ §19 (0 rows, isolation working) |
| ADMIN data preserved | ✅ §20 (counts identical to the Batch 4I baseline) |
| ADMIN browser verification | `NOT VERIFIABLE` (MFA-protected; not bypassed) |
| STAFF browser smoke test on all §9 routes | ✅ Performed — all render, empty states, 1 expected isolation 404 (§21) |
| Populated STAFF UI | `NOT VERIFIABLE` — dataset could not be created (§6) |
| UI modified | ✅ None |
| Production backend modified | ✅ None |
| TypeScript baseline | ✅ Byte-identical to Batch 4H; no new errors |
| Console errors | ✅ 0 (plus the expected isolation 404) |
| Batch 4B/4D/4E/4F/4G/4H regressions | ✅ None introduced; artifacts untouched |
| `git status --short` | ✅ Captured (`git-status-short.txt`); only `tests/batch4j/` added by this batch |
| Git mutated (commit/reset/stash/clean/restore/checkout/branch) | ✅ **No git state-changing command was run** |
| Secrets exposed | ✅ None |

**Final outcome: Batch 4J is `BLOCKED` under its own §FINAL STOP CONDITIONS** ("existing
schema/business rules make the requested demo dataset impossible without backend changes" and "seed
creation would require weakening RLS/auth"). No seed was implemented. The ownership architecture
`business row.owner_id = auth.uid()` is preserved exactly, RLS still isolates by `owner_id`, the
ADMIN demo universe is untouched, and the development database row state is unchanged.

The decision required to unblock this work is recorded in §24, item 2; it is a product/architecture
decision rather than a coding one.

---

### Batch 4J artifacts

| File | Purpose |
| --- | --- |
| `tests/batch4j/REPORT.md` | This report (deliverable) |
| `tests/batch4j/require-admin-proof.txt` | Live proof that `require_admin()` blocks the STAFF actor + full list of gated RPCs |
| `tests/batch4j/staff-rls-simulation.txt` | STAFF-session RLS visibility re-verification (rolled back) |
| `tests/batch4j/ownership-baseline.txt` | Owner breakdown + ADMIN baseline counts |
| `tests/batch4j/staff-qa.mjs` | Reproduction script: STAFF login + route sweep + screenshots (read-only) |
| `tests/batch4j/staff-browser-smoke.json` | Script-generated per-route STAFF results (h1, empty state, console errors) |
| `tests/batch4j/staff-qa-console.txt` | Console transcript of the script run |
| `tests/batch4j/screens/*.png` | 13 STAFF screenshots (dashboard, customers, bmrs, the 404 isolation probe, all financial routes, documents, search) |
| `tests/batch4j/tsc-batch4j.txt` | TypeScript baseline capture (byte-identical to Batch 4H) |
| `tests/batch4j/git-status-short.txt` | `git status --short` captured before any Batch 4J work |
| `tests/batch4j/git-status-final.txt` | `git status --short` captured after Batch 4J work (identical to the pre-work capture) |