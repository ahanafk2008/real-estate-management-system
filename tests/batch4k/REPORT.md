# Batch 4K — Development-only privileged STAFF seed channel: design & security review

**Status: `INVESTIGATION ONLY — NOTHING IMPLEMENTED`**
**Verdict: `NOT SAFE TO IMPLEMENT`** (see §23)

This batch is a **design-only security/architecture investigation** of the STAFF populated-QA blocker
documented by Batch 4J. It asks whether a strictly development-only privileged seed execution channel
can safely run the EXISTING canonical mutation RPCs to create a STAFF-owned demo universe.

Nothing was implemented. No seed, function, RPC, migration, RLS policy, role, auth setting or
application file was created or modified. The only files created are
`tests/batch4k/REPORT.md` (this document) and `tests/batch4k/experiments.txt` (raw transcripts of
every probe, verbatim). Every write-capable probe was executed inside a transaction that was rolled
back, or against session-local temporary objects; §25 re-proves that the database is unchanged.

Evidence conventions: **`T1`…`T16`** refer to the numbered sections of `tests/batch4k/experiments.txt`.
"measured" means an executed probe; "code-derived" means read from the migration/seed/app source and
explicitly flagged as not executed.

---

## 1. Executive Summary

The proposed channel — a development-only privileged execution context that runs the canonical
mutation RPCs with the STAFF actor bound so that every created row carries `owner_id = <STAFF uid>`
— **cannot be built without defeating the product's authorization gate**. That is now established
mechanically, not by assumption:

1. `public.require_admin()` is the single money gate and is called by **29** functions (re-measured,
   `T14`). It requires a non-null `auth.uid()`, requires the caller-supplied actor to equal
   `auth.uid()`, and then requires the **`public.profiles` row of that same actor** to exist, be
   active, and have `role = 'ADMIN'` (migration `00012`, live body identical).
2. The profile lookup inside `require_admin()` is **schema-qualified (`public.profiles`)** and runs
   inside a `SECURITY DEFINER` function owned by `postgres`, so no caller-side trick
   (temp-schema shadowing, search_path manipulation, RLS) can substitute a different row.
3. `session_replication_role = replica` **does not** help: it disables user triggers (`T4`) and
   foreign-key enforcement (`T5`), but it does **not** bypass RLS (`T6`) and does **not** weaken
   function authorization — under `replica` the STAFF actor is still rejected with
   `actor …0002 does not have ADMIN role` (`T7`).
4. Because ownership is derived from the acting identity (`bmr_accounts.owner_id = v_actor`,
   `write_audit` stamps `owner_id = auth.uid()`, migration `00020`/`00024`), "STAFF-owned rows" and
   "a non-ADMIN actor" are mutually exclusive in the current architecture. The only levers are
   therefore **(a) change the `profiles.role` of the STAFF actor, (b) change `require_admin()`, or
   (c) re-point `owner_id` after creation** — each of which is an authorization-architecture change
   or an integrity-guard bypass, i.e. exactly what the batch brief forbids.
5. A *transaction-scoped, reverted* role flip is technically achievable (the `postgres` role owns
   `profiles` and therefore bypasses the `00043` guard) — but its entire purpose is to make the money
   gate accept an actor the product says must be rejected. It would also silently satisfy the second
   independent ADMIN dependency, `assert_active_admin(p_approved_by)` in `refund_payment` (`T14`).
   Even confined to a local session, it is a documented privilege-escalation recipe that is *not*
   blocked by any database control.
6. **No reliable production gate exists for a privileged channel.** The existing dev gate is the
   `app.environment` GUC, which is **unset** in a fresh session on the local stack (`T2`) and is
   self-declared by whoever runs the script on *any* database. Meanwhile the Supabase CLI is
   **linked to a remote project** (`supabase/.temp/…`: `rems-dev` / `niogbmdctvlncxnylfez`, `T15`) and
   `supabase db push --include-seed --linked` is a documented path that runs seed SQL remotely.

| Question the brief asked | Answer |
| --- | --- |
| Can a privileged context run the canonical RPCs as a STAFF actor? | **No** — not without changing the actor's persistent role or the gate itself (`T7`, §9, §12) |
| Does `session_replication_role` bypass RLS / role checks? | **No** — triggers and FKs only (`T4`, `T5`, `T6`, `T7`) |
| Is the mechanism session-scoped and non-persistent? | **Yes** (`T10`), but that is not the blocking issue |
| Can a privileged seed be guaranteed to hit only local dev? | **No reliable gate exists today** (§14) |
| Would ADMIN/STAFF RLS isolation survive? | **Yes, by construction** (§18) — it is per-user ownership, not role-based |
| Verdict | **NOT SAFE TO IMPLEMENT** (§23) |

What *is* delivered: an evidence-backed map of every layer that blocks the capability, an explicit
list of the only technical levers, and a decision menu for the maintainers (§22).

## 2. Batch 4J Context

Batch 4J (`tests/batch4j/REPORT.md`, status `BLOCKED — NO SEED IMPLEMENTED`) established empirically,
and this batch accepts as given rather than re-litigating:

| Batch 4J finding | Evidence file | Re-checked in 4K |
| --- | --- | --- |
| All mutation RPCs call `public.require_admin()` | `require-admin-proof.txt` | ✅ 29 callers re-measured (`T14`) |
| `require_admin()` requires `role = 'ADMIN'` and `actor = auth.uid()` | `require-admin-proof.txt` | ✅ live body read; same three checks |
| STAFF cannot execute those RPCs | `require-admin-proof.txt` | ✅ re-proved under `replica` (`T7`) |
| STAFF owns 0 rows; RLS sees 0 rows | `staff-rls-simulation.txt`, `ownership-baseline.txt` | ✅ baseline re-measured (`T16`) |
| `/land-registration` is ADMIN-only in `proxy.ts` | `REPORT.md` §16/§24 | ✅ layers identified precisely (§21) |
| Direct INSERTs would bypass the canonical architecture | `REPORT.md` §6.2 | ✅ quantified: ACL, guards, caches (§12.D) |

What Batch 4J did **not** determine, and this batch adds:

* the exact effect of `session_replication_role` on triggers, FKs, RLS, function authorization and
  `auth.uid()` (§4, §5, §6, §7) — measured, not assumed;
* whether any privileged context can make `require_admin()` pass for a STAFF actor **without** a
  production change (§9, §12) — it cannot;
* the *ownership coupling* that makes the STAFF universe architecturally self-contradictory (§10, §17);
* that a second ADMIN dependency exists inside the financial rules (`assert_active_admin`, `T14`);
* the privilege/compliance surface that actually gates the local stack (`supabase_admin` superuser,
  `postgres` = BYPASSRLS + `supautils`-assisted SET, `service_role` cannot disable triggers) (§8, §13);
* that the CLI is **linked to a remote project**, which is the concrete accidental-production channel
  for seed SQL (§14, §19).

Batch 4J's option (A) — "a dev-only seed that elevates only the STAFF seed actor (a superuser channel,
as `demo_cleanup.sql` already does for teardown)" — is the hypothesis this batch tests and does not
confirm. Batch 4J itself listed the alternatives in its §24 item 2; §22 of this report carries them
forward with a verdict for each.

---

## 3. `demo_cleanup.sql` Precedent

**Location (not assumed):** `supabase/seed/demo_cleanup.sql` (5,084 bytes). It is *not* wired into the
Supabase CLI seed list (`supabase/config.toml` → `[db.seed] sql_paths = ["seed/seed.sql"]`, `T15`);
its own header documents the invocation:
`Get-Content supabase/seed/demo_cleanup.sql -Raw | docker exec -i supabase_db_real-estate-management-system psql -U postgres -d postgres`.

**Exact use of the setting (verbatim structure):**

```sql
begin;
-- Dev-only trigger bypass (restored at the end).          <- file comment
set session_replication_role = replica;
  ... identify DEMO rows via temp tables; delete children in FK order ...
set session_replication_role = DEFAULT;
commit;
```

**Answers to the brief's questions:**

| Question | Answer for this file |
| --- | --- |
| Why is it used? | The schema **forbids direct DELETE** on `bmr_accounts` and other financial tables (`trg_*_no_delete` → `raise_delete_forbidden()`) and several caches are trigger-guarded. The header states this explicitly ("A dev-only cleanup therefore runs with session_replication_role = replica (triggers disabled) for the duration of the deletes"). |
| Which operations depend on it? | Exactly the `delete from` statements in steps 1–9 (refunds, payments/allocations, installments, charges, BMR children, BMRs, customer children, trash rows, properties/projects), i.e. every delete that would otherwise hit a `no-delete` trigger. The `create temp table` statements do not depend on it. |
| Transaction-scoped? | Yes — the `SET` is inside the single `begin; … commit;` block and is explicitly restored to `DEFAULT` before `commit`. |
| Trigger behaviour | Disables **user triggers** for the session (measured in `T4`: a `before insert` trigger stopped firing while the row was still inserted). |
| RLS behaviour | **Unchanged** (measured in `T6`: under `replica`, an `authenticated` session still saw 15 of 35 BMR rows and a foreign-owned INSERT was still rejected). |
| Function authorization | **Unchanged** (measured in `T7`: `require_admin()` still rejected the STAFF actor under `replica`). |
| Other sessions | Affected not at all — GUCs are per-session. |
| Persistence | None: `SET LOCAL` reverts at transaction end, `SET` reverts at session end (`T10`), and no `ALTER DATABASE/ROLE … SET session_replication_role` entry exists (`T2`). |
| Precedent for "privileged dev-only operations"? | **Yes for data hygiene, no for authorization.** The file establishes that the project accepts a superuser/postgres-only, dev-only, trigger-disabling mechanism *to tear down its own DEMO data*. It does **not** establish a precedent for making an ADMIN-only authorization gate accept a non-ADMIN actor; that is a categorically different action (see §12.A). |

Note also that this precedent is *narrower than it looks*: `service_role` **cannot** set
`session_replication_role` (measured, `T9`), so the mechanism is not available to the application's
server key at all — only to the `postgres` role used by `docker exec`/the CLI, which is exactly why
the header says "Requires the postgres superuser that local development uses."

## 4. `session_replication_role` Semantics

Determined from the **actual project/database configuration**, not from assumption.

**Shipment facts (local stack, `T1`/`T2`):** `context = superuser`, `vartype = enum`,
default/current `setting = origin`; short description "Sets the session's behavior for triggers and
rewrite rules". PostgreSQL 17.6.1.155 (`supabase_db_real-estate-management-system`).

**Who can set it (measured):**

| Actor | `SET` / `SET LOCAL` | `set_config()` | Evidence |
| --- | --- | --- | --- |
| `postgres` (session role; `rolsuper = f`, `rolbypassrls = t`, table owner) | **works** → `replica` | **denied** (`permission denied to set parameter`) | `T3`, `T9` |
| `authenticated` | denied | denied | `T3` |
| `service_role` (`rolbypassrls = t`, the Supabase server key) | denied | denied | `T9` |
| `supabase_admin` (`rolsuper = t`) | not reachable: `SET ROLE supabase_admin` → `permission denied to set role` from `postgres` | — | `T9` |
| `anon` | denied (same class as `authenticated`) | denied | `T3` |

The local stack preloads `supautils` (and `safeupdate`) for the `authenticator` role
(`pg_db_role_setting`, `T2`), which is the Supabase mechanism that lets the non-superuser `postgres`
role perform selected privileged operations. The exact internal reason for the `SET` vs `set_config()`
asymmetry observed above **was not resolved by this batch** and is recorded as a known limitation
(§24). For this review only the *measured* behaviour matters, and it means: **any privileged seed must
use the `SET` statement form (as `demo_cleanup.sql` does), must run as `postgres`, and cannot use
`set_config()` to disable triggers.**

**Effect matrix (measured, not assumed):**

| Mechanism | Under `replica` | Evidence |
| --- | --- | --- |
| User triggers (`before/after … for each row`) | **disabled** — a `before insert` trigger stopped firing while the row was still inserted | `T4` |
| Foreign keys | **not enforced** — an orphan child row was accepted | `T5` |
| Row-level security | **still enforced** — `authenticated` saw 15 of 35 `bmr_accounts`; a foreign-owned INSERT was rejected with `new row violates row-level security policy` | `T6` |
| Function authorization (`require_admin()`, `auth.uid()` checks, `owns_*`) | **unaffected** — STAFF actor still rejected | `T7` |
| `auth.uid()` | **unaffected** — identity comes from the JWT-claim GUC, not the replication role | `T6`, `T7` |
| `current_user` / role membership | **unaffected** | `T3`, `T9` |
| `public.require_admin()` | **unaffected** — the profile role check is a normal SELECT inside a `SECURITY DEFINER` function | `T7` |

**Scoping / persistence (measured):**

* `SET LOCAL …` inside a transaction reverts at `COMMIT`/`ROLLBACK` (`T3`, `T7` — back to `origin`
  after `ROLLBACK`).
* Session-scope `SET …` reverts when the session ends: session 1 set `replica` and exited **without**
  resetting; session 2 reported `origin` (`T10`).
* No `ALTER DATABASE … SET` / `ALTER ROLE … SET` entry for this parameter exists (`pg_db_role_setting`,
  `T2`). It cannot affect another session; making it persistent would require a separate superuser DDL
  action, which is itself a persistent database-object change.

**Consequence:** `session_replication_role = replica` is a *trigger/FK* switch only. It is not an
authorization switch. The Batch 4J hope that "a superuser channel" could run the canonical RPCs as a
STAFF actor therefore fails at the first RPC call — not because of triggers, but because
`require_admin()` is an ordinary function that reads the actor's profile row.

## 5. RLS Semantics

The project's RLS model is **per-user ownership**, established by
`supabase/migrations/00022_rls_per_user.sql` (which dropped the earlier `is_staff()`/`is_admin()`
policies from `00013`) and confirmed as the live state (`T12`):

```sql
-- root tables: projects, properties, customers, bmr_accounts, land_registrations
create policy <t>_select_own on public.<t> for select using (owner_id = auth.uid());
create policy <t>_insert_own on public.<t> for insert with check (owner_id = auth.uid());
create policy <t>_update_own on public.<t> for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy <t>_delete_own on public.<t> for delete using (owner_id = auth.uid());
-- derived tables: ownership proved through the parent row, e.g.
create policy bmr_documents_select_own on public.bmr_documents for select
  using (exists (select 1 from public.bmr_accounts b
                  where b.id = bmr_documents.bmr_id and b.owner_id = auth.uid()));
-- profiles (live state)
create policy profiles_select_own on public.profiles for select using (id = auth.uid());
create policy profiles_update_self on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
```

Live measurement: **29 public tables** have `relrowsecurity = t` and `relforcerowsecurity = f`, all
owned by `postgres`. There is **no `role = 'ADMIN'` predicate anywhere in the policies** — the
role-based model was deliberately removed by `00022` ("ADMIN role checks are removed: every user is the
admin of their own ERP").

**Who bypasses RLS:** superusers and roles with `BYPASSRLS` (`service_role`, `postgres`), and — because
`relforcerowsecurity = f` on every table — the table owner (`postgres`). This is why the canonical
`SECURITY DEFINER` RPCs (owned by `postgres`) can write financial rows at all.

**Critically: `replica` does not change any of this** (`T6`). RLS is applied by the executor, not by a
trigger, so disabling triggers leaves it fully in force:

* an `authenticated` session bound to the ADMIN uid saw **15** of the 35 live `bmr_accounts` rows and
  **0** rows owned by anyone else;
* an INSERT of a project owned by *another* user was rejected under `replica` with
  `new row violates row-level security policy for table "projects"`;
* an INSERT of a project owned by **the caller** (`owner_id = auth.uid()`) **succeeded** under
  `replica` for a STAFF-bound session — because the policy is ownership-based, not role-based.

That last point is an important nuance: **RLS is not what prevents STAFF from creating data.** The
application service layer (`requireAdmin()`) plus `public.require_admin()` inside the RPCs are. RLS
would happily admit a STAFF session's *own* root rows if a code path ever inserted them.

**Layer below RLS — table grants (measured, `T8`):** `authenticated` holds **no** INSERT/UPDATE/DELETE
on the financial core (`bmr_accounts`, `bmr_properties`, `installments`, `payments`, `refunds`,
`refund_allocations`, `registration_charges`, `development_charges`, `settlement_cancellation_marker`).
A direct INSERT from `authenticated` therefore fails with `permission denied for table bmr_accounts`
*before* RLS is consulted (`T6`/`T8`). `service_role` does hold those privileges (and `BYPASSRLS`), but
cannot disable triggers (`T9`). `anon` holds default Supabase grants that are inert because every
policy evaluates `auth.uid()` (null for `anon`).

## 6. Trigger Semantics

Measured inventory (`pg_trigger`, non-internal only, `T13`): **46 user triggers** across
`profiles, projects, customers, properties, bmr_accounts, bmr_properties, installments, payments,
payment_allocations, refunds, registration_charges, development_charges, land_registrations,
audit_logs, deleted_records`, in five behavioural classes:

| Class | Examples | What it enforces |
| --- | --- | --- |
| Cache verifiers | `trg_verify_bmr_customer_cache`, `trg_verify_booking_cache`, `trg_verify_dev_charge_cache`, `trg_verify_registration_charge_cache`, `trg_sync_allocation_caches`, `payment_allocations_total_guard` | derived caches (`paid_amount`, `booking_money_received`, outstanding) must equal the ledger |
| No-delete guards | `trg_bmr_accounts_no_delete`, `trg_payments_no_delete`, `trg_refunds_no_delete`, `trg_development_charges_no_delete`, `trg_registration_charges_no_delete`, `trg_bmr_properties_no_delete` → `raise_delete_forbidden()` | a financial record is never destroyed |
| Immutability guards | `trg_bmr_accounts_guard` (business identity **and `owner_id`**), `trg_payments_guard`, `trg_refunds_guard`, `trg_refunds_consistency`, `trg_bmr_properties_guard`, `trg_properties_guard`, `trg_audit_logs_immutable` | created rows cannot be re-pointed or rewritten |
| Authorization guard | `trg_profiles_role_is_active_guard` (`before update of role, is_active, mfa_enrolled_at`) | only an active ADMIN (or privileged infrastructure) may change a profile's role |
| Plumbing | `trg_*_updated_at` → `set_updated_at()` | audit timestamps |

**Under `session_replication_role = replica` every one of these is skipped** (proved behaviourally in
`T4`, not inferred from the names). Consequences for the proposed channel:

1. The switch *removes the project's entire database-side integrity net for the duration of the seed*.
   A seed that only drives canonical RPCs does not need it; a seed that hand-writes caches, deletes
   financial rows, or re-points `owner_id` needs it — and needing it is a red flag rather than a
   feature, because it means the operation is one the schema intentionally forbids.
2. The `no-delete` guards are why `demo_cleanup.sql` needs the switch (§3). *Creating* data does not
   require it.
3. Re-pointing `bmr_accounts.owner_id` (the "create as ADMIN, then hand the universe to STAFF"
   variant) is blocked **only** by `trg_bmr_accounts_guard` (`00021`: "owner_id is immutable; a BMR
   cannot be transferred between users"). Under `replica` that guard is inert, so the variant becomes
   *technically* possible — at the cost of falsified provenance (§17). This was **not executed**
   (§24 limitation 1) to avoid transiently creating business rows and consuming a non-transactional
   `bmr_number_seq` value; the claim is code-derived from `T4` + `00021` + the trigger inventory.
4. `00043`'s own header documents the guard's actor model: trusted infrastructure (superuser /
   `BYPASSRLS` / table owner) may change `role` and is expected to, for administration, while the guard
   exists to close self-service escalation through the API. A seed changing `profiles.role` therefore
   lands in that "administration" bucket — but uses it to obtain a money-gate approval (§12.A).

---

## 7. `auth.uid()` Semantics

Live definition (read from `pg_proc`; identical to the Batch 4J capture):

```sql
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
```

* **Identity is a session GUC, not a database privilege.** Anything that can execute SQL can set it:
  measured, `authenticated` itself can call `set_config('request.jwt.claim.sub', '<any uid>', true)`
  and `auth.uid()` then returns that uid (`T11`). This is the mechanism the existing seeds use
  deliberately (`supabase/seed/demo_seed.sql` line 38) and is not a new capability.
* **It is not browser-reachable.** The HTTP channel is PostgREST, whose exposed schemas are
  `public, storage, graphql_public` (`supabase/config.toml`); `pg_catalog.set_config` is not exposed
  and PostgREST owns the `request.*` GUCs derived from the verified JWT.
* **It is strictly weaker than the authorization layer it feeds.** `require_admin()` trusts
  `auth.uid()` for *identity*, then independently reads `public.profiles.role` for *authority* — which
  is why spoofing identity changes `owner_id` but grants no mutation rights (§9).
* `session_replication_role` has no effect on it (`T6`/`T7`).

## 8. `current_user` Semantics

Measured role facts (`T2`, `T3`, `T9`):

| Role | `rolsuper` | `rolbypassrls` | Relevance |
| --- | --- | --- | --- |
| `postgres` | **f** | **t** | the role every seed/test/dev command in this repo connects as (`docker exec … psql -U postgres`); owns every table and every canonical RPC; bypasses RLS as table owner; can `SET session_replication_role` (via `supautils`, §4) |
| `supabase_admin` | **t** | t | the true superuser; **not reachable** from `postgres` (`SET ROLE` → `permission denied to set role`) |
| `service_role` | f | t | the Supabase server key; bypasses RLS, holds INSERT on the financial tables, but **cannot** set `session_replication_role` |
| `authenticated` | f | f | the PostgREST role for signed-in users; RLS-governed; no write grants on the financial core |
| `anon` | f | f | unauthenticated API role; inert under RLS (`auth.uid()` is null) |

The decisive fact: because every canonical RPC is `SECURITY DEFINER` and owned by `postgres`, when an
RPC runs it executes **as `postgres`, not as the caller** — RLS and table grants are bypassed *inside*
the RPC. The only thing standing between a STAFF caller and money authority is
`public.require_admin()`, which re-derives the actor from `auth.uid()` and then reads that actor's
profile row. No choice of *session role* changes that outcome: `authenticated` and `service_role`
produce the same rejection, and `replica` changes nothing (`T7`).

---

## 9. `require_admin()` Analysis

Live implementation (`supabase/migrations/00012_financial_functions.sql` lines 29–54; single definition —
no later migration replaces it; confirmed live by the Batch 4J `pg_proc.prosrc` capture):

```sql
create or replace function public.require_admin(p_actor_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_session uuid; v_actor uuid; r public.user_role; act boolean;
begin
  v_session := auth.uid();
  if v_session is null then
    raise exception 'no authenticated session (auth.uid() is null); financial operations require a signed-in admin';
  end if;
  v_actor := coalesce(p_actor_id, v_session);
  if v_actor is distinct from v_session then
    raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)', v_actor, v_session;
  end if;
  select role, is_active into r, act from public.profiles where id = v_actor;
  if r is null or not act then
    raise exception 'actor % is not an active staff member', v_actor;
  end if;
  if r <> 'ADMIN' then
    raise exception 'actor % does not have ADMIN role', v_actor;
  end if;
  return v_actor;
end $$;
```

**What it requires, exactly:**

| Requirement | Source | Can a privileged dev channel satisfy it while `actor = STAFF auth.uid()`? |
| --- | --- | --- |
| non-null session identity | `auth.uid()` ← `request.jwt.claim.sub` GUC | yes (bind the STAFF uid) |
| `p_actor_id = auth.uid()` | anti-spoofing check | yes (pass the STAFF uid) |
| profile row exists + `is_active` | `public.profiles` (schema-qualified) | yes (STAFF dev profile is active) |
| **`role = 'ADMIN'`** | `public.profiles` (schema-qualified) | **NO** — not without modifying that row |

Why none of the "clever" routes work:

* **Temp-schema / `search_path` shadowing is impossible here**: the lookup is written
  `from public.profiles`, and the function pins `set search_path = public`. No caller-supplied
  relation can substitute the row.
* **RLS cannot be used to fake it**: the function is `SECURITY DEFINER` as the table owner, so it reads
  the real row; and RLS is untouched by `replica` anyway (`T6`).
* **A different session role cannot fake it**: `service_role` / `authenticated` both still read the same
  profile row; `replica` changes nothing (`T7`).
* **`p_actor_id` cannot be used to act as the ADMIN while writing STAFF rows**: ownership is derived
  from the same `v_actor` that the role check validates (`create_bmr` → `owner_id = v_actor`), so
  passing the ADMIN uid produces ADMIN-owned rows, not STAFF-owned ones.

**Therefore the only ways to make it pass for a STAFF actor are:** (a) change `profiles.role` for that
actor (persistently, or transiently inside the seed transaction), or (b) change the function / add a
role exception. Both are production-object changes of the authorization model. This is the hard,
mechanical core of the blocker, and it is why §12.A is rejected.

## 10. Canonical RPC Analysis

Measured gates for the RPCs the brief names (plus the closely-coupled ones), `T14`:

| RPC | `require_admin` | `assert_active_admin` | ownership gate | writes audit | ownership of created rows |
| --- | --- | --- | --- | --- | --- |
| `create_bmr` | ✔ | — | `owns_customer`, `owns_project` | ✔ | `bmr_accounts.owner_id = v_actor` |
| `link_plot_to_bmr` | ✔ | — | `owns_bmr` | ✔ | derived from the BMR |
| `record_payment` | ✔ | — | `owns_bmr` | ✔ | derived from the BMR |
| `refund_payment` | ✔ | **✔ (`p_approved_by`)** | `owns_bmr` | ✔ | derived from the BMR |
| `early_settlement` | ✔ | — | `owns_bmr` | ✔ | derived from the BMR |
| `create_registration_charge` | ✔ | — | `owns_bmr` | ✔ | derived from the BMR |
| `cancel_bmr` | ✔ | — | `owns_bmr` | ✔ | — (state transition) |
| `create_land_registration` | ✔ | — | `assert_land_registration_eligible` | ✔ | `land_registrations.owner_id = v_bmr.owner_id`, `registered_by = v_actor` |
| (+ `apply_allocation_plan`, `bounce_cheque`, `generate_installments`, `transfer_ownership`, `create_development_charge`, `rebuild_bmr_caches`) | ✔ | — | `owns_bmr` / `owns_customer` | mostly ✔ | derived |

**Exact requirements (all four documented identity inputs):**

* **`auth.uid()`** — must be non-null and is authoritative; every RPC passes `v_actor :=
  public.require_admin(p_actor_id)` and then uses `v_actor` for `created_by` / `recorded_by` /
  `cancelled_by` / `performed_by` / `registered_by` and for `write_audit`.
* **`current_user`** — irrelevant to the decision: the RPCs are `SECURITY DEFINER` as `postgres`, so the
  calling role cannot influence the outcome (`T7` shows `authenticated`, `service_role` and `replica`
  all yield the same rejection).
* **profile role** — decisive (`role = 'ADMIN'` + `is_active`), plus a *second* independent ADMIN
  requirement in `refund_payment` (`assert_active_admin(p_approved_by)`).
* **`owner_id`** — never a parameter the caller can choose: it is *derived* (`v_actor`, or inherited
  from the BMR for derived rows).
* **Transaction/session state** — every RPC is a single transaction with row locking, cache updates,
  audit insert and full rollback on violation; nothing in the RPCs depends on session state other than
  the two GUC-derived values above.

`write_audit` adds its own hard check (`00024`, lines 17–35): the audit actor must equal `auth.uid()`
and the audit row's `owner_id` is stamped from `auth.uid()`. So audit provenance and row ownership are
bound to the same identity that `require_admin()` validates.

**Conclusion:** a privileged PostgreSQL execution context *could* call these RPCs and have every
derived value (caches, allocations, installments, audit rows, ownership history) produced by real
business logic **only if `require_admin()` approves the bound actor**. Since it approves only
`role = 'ADMIN'` profiles, "run the canonical RPCs as STAFF" is a contradiction in terms under the
current authorization model: the RPC that would produce the STAFF-owned rows is exactly the RPC that
forbids STAFF from calling it.

## 11. STAFF JWT Context

**What was tested (rolled back, no business rows written):** whether the development database can
establish the STAFF authentication context needed to execute the canonical RPCs — i.e.
`request.jwt.claim.sub = 00000000-0000-0000-0000-000000000002` (the STAFF dev profile) and
`request.jwt.claim.role = 'authenticated'`, therefore `auth.uid()` = STAFF uid — and then whether the
RPCs accept it.

**Result (measured, `T6`, `T7`):**

* Establishing the context **works exactly as the existing seeds do it**: the GUC is settable in the
  session, and `auth.uid()` resolves to the STAFF uid even from the `authenticated` role (`T11`).
* Executing the canonical RPCs under that context **fails**: `require_admin()` →
  `actor 00000000-0000-0000-0000-000000000002 does not have ADMIN role`; `create_bmr()` → same error.
  This holds under both the default replication role and `replica` (`T7`); the failure is independent
  of the trigger switch.
* The probe was a pure authorization observation and was rolled back; **no business row was created**
  (§25) — no mutation RPC was allowed to succeed, so there was nothing to undo beyond the transaction.

**Identity resolution convention (unchanged from Batch 4J):** the STAFF uid must be resolved by joining
`auth.users` ↔ `public.profiles` (role `STAFF`, `is_active`), never by a hardcoded literal that merely
looks like a UUID. In the current dev database it resolves to
`00000000-0000-0000-0000-000000000002` ("Dev Staff", STAFF, active, `mfa_enrolled_at` null).

**Conclusion:** the *context* half of Batch 4J's option (A) is feasible; the *authorization* half is
not. Binding the STAFF subject is necessary but insufficient, and by itself changes nothing about the
blocker.

## 12. Privileged Execution Channels

### A. Existing privileged SQL/session mechanism — **NOT SAFE**

*Could a development seed establish the STAFF JWT subject, satisfy `require_admin()`, preserve STAFF
`owner_id`, and stay isolated to one local session, without changing function/RLS/schema definitions?*

* Establish the STAFF subject: **yes** (§11).
* Satisfy `require_admin()`: **only by modifying `public.profiles.role` for the STAFF actor.** Inside a
  transaction the `postgres` session can do that — it *owns* `profiles`, and `00043`'s guard
  deliberately exempts superusers / `BYPASSRLS` / table owners (`T2`, `T9`); `session_replication_role`
  would also skip the guard if needed (`T4`). The flip could in principle be reverted before `COMMIT`,
  giving a net-zero persistent effect.
* Preserve STAFF `owner_id`: **yes** — with the role flipped, `create_bmr(…, p_actor_id => staff_uid)`
  yields `owner_id = staff_uid`, and caches/audit are produced by the canonical logic.

**Why it is rejected anyway:**

1. **It defeats the money gate.** The mechanism's only purpose is to make an authorization check accept
   an actor the product design says must be rejected. The brief requires that the channel not bypass
   `require_admin()` and not weaken production authorization.
2. **It is a privilege-escalation primitive with no database-level safeguard.** Nothing in the SQL ties
   it to a development target; the only guard would be the self-declared `app.environment` GUC (§14).
   Run against the linked remote project it would transiently (or, with any error-path bug,
   permanently) give a real STAFF user ADMIN rights.
3. **It gratuitously satisfies the second ADMIN dependency** (`assert_active_admin(p_approved_by)` in
   `refund_payment`), letting the seed approve its own refunds as if an ADMIN had — falsified approval
   provenance inside a money path.
4. **It produces a universe the product cannot produce.** Even if flawless, the seeded STAFF workspace
   would hold rows no real STAFF user can ever create, so the QA would validate screens against data
   that contradicts the authorization model under test.
5. **Failure modes are asymmetric.** A partial commit (`ON_ERROR_STOP=0`, an early `COMMIT`, a manual
   edit, the revert being skipped) leaves a STAFF profile with `role = 'ADMIN'`.

### B. Existing Supabase development tooling — **NOT SUFFICIENT**

* `supabase/config.toml` → `[db.seed] sql_paths = ["seed/seed.sql"]`: the CLI runs exactly one seed, on
  `supabase db reset` (local), with the connection's privileges (`postgres`). The `demo_*` files are
  **not** wired in; they are applied by hand via `docker exec … psql -U postgres` (§3, `T15`).
* The CLI offers **no mechanism to run a seed under a caller-specified role or identity**: the SQL sets
  its own JWT-claim GUC, and its *privileges* always come from the connection role. So the CLI provides
  no legitimate STAFF mutation path; it provides a privileged `postgres` connection — the same lever as
  (A) with the same defect.
* `supabase db push` can run seed data against a **remote linked project**
  (`--include-seed`, `--linked`, `--db-url` — measured from `npx supabase db push --help`, `T15`), and
  this repo *is* linked (`rems-dev`, `T15`). That makes the CLI a concrete accidental-production
  channel rather than a safety net (§14).
* `supabase/tests/run_tests.ps1` is the safest tooling in the repo: it starts an ephemeral `postgres:15`
  container, applies migrations + `seed.sql`, runs suites that roll back, and removes the container. It
  is a *test* harness (no Supabase Auth, no browsable app) and cannot produce a STAFF universe in the
  real dev stack.

### C. Dedicated development-only helper — **NOT SAFE / NOT POSSIBLE AS DESCRIBED**

Any helper able to make the canonical RPCs pass for a STAFF actor must do one of:

* falsify `profiles.role` (identical to (A)), or
* bypass `require_admin()` inside a new `SECURITY DEFINER` function — i.e. re-implement the money gate
  and, by consequence, hand-write the cache/audit values the architecture says are derived, or
* write the rows itself (direct DML — see (D)).

It would additionally be a **new database object**. Creating it inside the seed transaction and dropping
it before `COMMIT` is technically possible in PostgreSQL, but relocation does not remove the bypass:
the helper's *purpose* is still to defeat the gate. Rejected.

### D. Direct INSERT — **UNACCEPTABLE**

Quantified in this batch (`T6`, `T8`, `T13`):

* `authenticated` **cannot** INSERT/UPDATE/DELETE the financial core at all (grant-level denial:
  `permission denied for table bmr_accounts`), so a direct-insert seed must run as `postgres` /
  `service_role` — outside every policy the product relies on.
* Root tables *would* accept owner-scoped inserts under RLS, but the derived universe (BMRs,
  installments, allocations, charges, refunds, land registrations) is precisely the protected part.
* Derived caches are guarded (`trg_verify_*`, `payment_allocations_total_guard`), financial rows are
  undeletable (`trg_*_no_delete`), audit rows are immutable and must satisfy `write_audit`'s
  `actor = auth.uid()` rule — a direct-insert seed would have to disable the triggers (`replica`) or
  hand-write the values those triggers exist to protect.
* Provenance would be false: `owner_id`, `created_by`, `recorded_by`, `registered_by`, `approved_by` and
  `audit_logs.actor_id/owner_id` would be asserted rather than derived, and `ownership_history` would
  not describe a real lifecycle.

Batch 4J rejected (D) and this batch confirms the rejection with the measured ACL / trigger / RLS layer
map.

---

## 13. Supabase Local Infrastructure

Measured facts about the environment a seed would run in (`T15`):

| Concern | Finding |
| --- | --- |
| Local stack | Docker containers `supabase_db_real-estate-management-system` (postgres 17.6.1.155), `supabase_kong`, `supabase_auth`, `supabase_rest`, `supabase_storage`, studio, pg-meta, realtime, analytics (all up) |
| Ports | `api.port = 54999`, `db.port = 54998`, `studio.port = 54997` (documented in `config.toml` as deliberate deviations from CLI defaults because the Windows/WinNAT reserved ranges block 54321/54322/54323) |
| CLI seed wiring | `[db.seed] sql_paths = ["seed/seed.sql"]` — **only** `seed.sql`; every `demo_*` file is manual |
| Documented manual convention | `demo_cleanup.sql` header: `Get-Content … | docker exec -i supabase_db_… psql -U postgres -d postgres` (i.e. **`postgres`**, the privileged role) |
| Privilege plumbing | `pg_db_role_setting`: `authenticator` → `session_preload_libraries=supautils, safeupdate`; `postgres` → `search_path`; anon/authenticated statement timeouts |
| App-side env | `.env.local` → `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54999` (local), anon key + `SUPABASE_SERVICE_ROLE_KEY` present (values withheld); `lib/server/env.ts` exposes only the URL and anon key |
| CLI project link | `supabase/.temp/project-ref` = `niogbmdctvlncxnylfez`; `linked-project.json` = `{"ref":"niogbmdctvlncxnylfez","name":"rems-dev", …}`; `pooler-url` points at `aws-0-<region>.pooler.supabase.com`; `supabase/.branches/_current_branch` = `main` |
| Test harness | `supabase/tests/run_tests.ps1` — throwaway `postgres:15` container, migrations + `seed.sql`, tests roll back, container deleted |
| Runner wrapper | `scripts/supabase-dev.ps1` loads git-ignored `supabase/.env` (Google OAuth secret) into the process env and forwards CLI args; it withholds values |

Two structural observations that matter for a future privileged channel:

1. **The privileged channel already exists and is the documented status quo** — any SQL piped into
   `docker exec … psql -U postgres` runs with table ownership, RLS bypass and (via supautils) the ability
   to disable triggers. That is how `seed.sql`, `demo_seed.sql`, `demo_seed_expansion.sql`,
   `demo_cleanup.sql` and `demo_verify.sql` are all applied today.
2. **That channel is not development-aware.** It is a *connection*, not a gate: nothing about
   `docker exec … psql -U postgres` distinguishes the local container from the linked remote project —
   and the repo demonstrably has a remote project linked.

## 14. Production Gating

The brief asks: how could a privileged seed be guaranteed to execute **only** in local Supabase
development / the intended development project, and never accidentally against production?

**The project's existing gate, measured.** Every dev seed carries the same guard (contract from
`00027_seed_guard.sql`, implementation in `seed.sql`, `demo_seed.sql`, `demo_seed_expansion.sql`,
`seed_local.sql`):

```sql
do $$ begin
  if coalesce(current_setting('app.environment', true), 'production') <> 'development' then
    raise exception '… seed blocked: app.environment is not ''development'' (current=%)', …;
  end if;
end $$;
```

Measured properties of that gate (`T2`):

| Property | Finding |
| --- | --- |
| Value in a fresh session on the **local** stack | **unset** (`current_setting('app.environment', true)` is NULL) |
| Fail-open or fail-closed? | **fail-closed** — unset coerces to `'production'`, so the payload refuses to run |
| Is it persisted anywhere? | **No.** `00027` sets it with `set_config('app.environment','production', false)` (session-scoped), so it does not survive the migration session; `pg_db_role_setting` contains no `app.environment` entry |
| How do the existing seeds actually run, then? | the operator must set `app.environment = 'development'` in the same session before running the file (nothing in `config.toml`, `docker-compose.override.yml`, `scripts/supabase-dev.ps1` or the repo docs sets it automatically — verified by searching `docs/`, root `*.md`, `scripts/`, `supabase/migrations/`) |
| Is the value verifiable/attributable? | No. It is a **self-declared** session GUC: whoever runs the script declares the environment. Nothing binds it to the database identity |
| Does anything check **which database** is being targeted? | **No.** No check of `current_database()`, host, project ref or `pg_settings`. `supabase/.temp/linked-project.json` (T15) shows a remote project *is* linked (`rems-dev`) |

**Concrete accidental-production channels found:**

1. `supabase db push --include-seed --linked` — documented by the CLI itself (`T15`) and this repo is
   linked; `--db-url` allows any remote database. `seed.sql` is the file the CLI would send.
2. Any manual `psql`/`docker exec`/`pg` connection to a remote database (the `pooler-url` in
   `supabase/.temp/` is exactly such a connection string) run with the seed SQL — the guard is satisfied
   by a single preceding `set app.environment = 'development';`.
3. A `NEXT_PUBLIC_SUPABASE_URL`/`.env.local` pointing at a remote project (not the case today: it is
   `http://127.0.0.1:54999`) would not affect seeds at all, since seeds do not run through the app.

**Verdict for a *data-only* seed (today's design):** the `app.environment` gate is *acceptable* — it is
fail-closed, it is the project's own established contract, and a mistaken run would only insert
correctly-derived demo rows (recoverable via `demo_cleanup.sql`).

**Verdict for a *privileged* seed (the proposed channel):** the gate is **insufficient**, and this is a
blocker in its own right:

* the only gate is a self-declared session variable, satisfiable on any target, including the linked
  remote project;
* the mechanism itself (mutating a profile role and/or disabling triggers) is *not* blocked by any
  database control once the connection exists — the brief's own security requirements ("must not
  weaken production authorization", "must not create a production privilege escalation") therefore rest
  entirely on operator discipline;
* no target-identity check exists, and the CLI's link state makes the remote target one flag away.

Per the brief, no new production-gating mechanism was invented in this batch. The honest finding is
that **a sufficiently reliable gate does not exist today**, and any future privileged channel would
first need one (e.g. asserting `app.environment` *and* the target database identity *and* an
unconditional revert, with the privileged statements confined to a single transaction) — which is
itself a design task with its own review.

## 15. Security Analysis

Assessment of the potential privileged channel (the (A)/(C) variants of §12 — a `postgres` session that
binds the STAFF subject and flips the STAFF profile's role for the duration of the seed):

| Question | Answer | Evidence / reasoning |
| --- | --- | --- |
| Can it affect another user's session? | **No** | `session_replication_role` and `request.jwt.claim.*` are per-session GUCs; measured: a second connection always starts at `origin` (`T10`), and nothing in `pg_db_role_setting` carries them (`T2`) |
| Can it alter persistent roles? | **It can — this is its core defect.** A transaction-scoped, reverted flip has net-zero persistent effect, but the same SQL has no guard against being committed, and an error path that commits leaves `role = 'ADMIN'` on a STAFF profile | `00043` explicitly exempts table owners/superusers/`BYPASSRLS` from the role guard; the `postgres` seed role is the table owner (`T2`, `T9`) |
| Can it alter RLS? | **No** | RLS changes are DDL (`CREATE/ALTER POLICY`); the mechanism contains none, and `replica` does not bypass RLS (`T6`) |
| Can it bypass `require_admin()`? | **Only by falsifying the profile row it reads** — which is exactly what makes it unsafe. No session-level route exists: not `replica` (`T7`), not `service_role` (`T9`), not temp-schema shadowing (the lookup is `public.profiles`, schema-qualified) | §9 |
| Can it accidentally disable triggers? | **Yes.** `SET session_replication_role = replica` disables *all* user triggers and FK enforcement in that session until reset; forgetting the reset keeps the database's integrity net off for the remainder of the transaction/session (it does not survive the session, `T10`) | `T4`, `T5` |
| Can it leave `session_replication_role` changed? | **Within the session, yes; persistently, no.** The existing precedent restores `DEFAULT` before `COMMIT`; even without it the setting dies with the session (`T10`) and there is no `ALTER DATABASE/ROLE` entry to mutate (`T2`) | §4 |
| Can it leak service-role credentials? | **No, and it does not need them.** The channel is a local `docker exec … psql -U postgres` connection using Postgres peer/trust auth inside the container — no Supabase key involved. `service_role` cannot even set `session_replication_role` (`T9`). `SUPABASE_SERVICE_ROLE_KEY` stays in `.env.local` (git-ignored, `.env*`) and is only consumed by server-only modules (`lib/supabase/service.ts` imports `server-only`; also `lib/server/mfa-grant.ts`, `lib/server/pending-password.ts`) | `T9`, §19 |
| Can it be invoked by the browser? | **No.** It is a SQL file executed by a container-side `psql`. The browser reaches the database only through PostgREST under the exposed schemas; `pg_catalog.set_config`, `SET`, and the seed files are unreachable | `supabase/config.toml` (`schemas`), §7 |
| Can it ship to Vercel? | **Not as executable code.** Nothing in `package.json` (`dev/build/start/lint` only) or the Next.js build consumes `supabase/seed/*.sql`, and no route imports it, so it cannot execute in a deployment. It *is* however part of the repository, so it is distributed to anyone with repo access and is trivially copy-pasteable to any database connection | `package.json`, `.gitignore` |
| Can it execute against production? | **Yes — nothing prevents it.** Gating is a self-declared `app.environment` GUC (§14); the CLI is linked to a remote project; `--db-url`/`pooler-url`/manual `psql` all bypass any local-only assumption | §14 |
| Can it leave persistent database objects behind? | **Only if it creates objects and commits.** A pure DML seed leaves none; a helper-function variant would leave a new `public.*` object (which is why §12.C is rejected); the *dangerous* residue is a committed `profiles.role` change, not the trigger switch | §12.A.5, §12.C |

**Net assessment against the brief's prohibition list:** the mechanism as described would (i) weaken the
authorization model by defeating `require_admin()`, (ii) constitute a production privilege-escalation
primitive if pointed at a non-local database, and (iii) depend on operator discipline rather than a
database-enforced gate. It would **not** expose service-role credentials, **would not** become
browser-callable, and **would not** modify persistent RLS/auth configuration. Even so, the first two
points are disqualifying.

## 16. Data Integrity Analysis

Asked: *if* the gate could be satisfied, would running the canonical RPCs as a STAFF actor naturally
produce `owner_id = STAFF UID` and correctly maintain every derived artefact — without hand-written
cache values? Code-derived from `00012`, `00024`, `00033`–`00058` and the trigger inventory (`T13`),
with the measured gate facts from `T14`:

| Artefact | Produced by | Owner / actor stamped | Derived correctly without hand-written values? |
| --- | --- | --- | --- |
| BMR state | `create_bmr` (BMR + 50 installments + initial `ownership_history` + audit, one transaction) | `owner_id = v_actor` = STAFF | ✔ yes |
| Installment state | `generate_installments`, `edit_installment_schedule`, plus `sync_allocation_caches` on allocation writes | derived from the BMR | ✔ yes (requires triggers **enabled**) |
| Plot link / plot status | `link_plot_to_bmr` (link row + property `BOOKED` + `booking_money_received` cache) | derived from the BMR | ✔ yes (requires triggers enabled) |
| Payment state | `record_payment` → `apply_allocation_plan`; `bounce_cheque`, `cancel_payment`, `edit_payment` | derived from the BMR; audit actor = STAFF | ✔ yes (requires triggers enabled) |
| Payment allocations | allocation logic + `payment_allocations_total_guard` | derived | ✔ yes — hand-writing them is explicitly forbidden by the guard |
| Financial caches | `trg_sync_allocation_caches`, `trg_verify_*` | derived | ✔ yes **only** with triggers enabled; under `replica` they are skipped (§6) |
| Refund state | `refund_payment` (allocations summed to the refund) + `cancel_refund` | `owner_id` derived from the BMR; **`approved_by` must be an active ADMIN** (`assert_active_admin`) | ✔ yes, but with an ADMIN approver participating by rule |
| Settlement state | `early_settlement` / `cancel_settlement` + `settlement_cancellation_marker` | derived from the BMR | ✔ yes |
| Registration charges | `create_registration_charge`, `edit_registration_charge`, `void_registration_charge` | derived from the BMR | ✔ yes (requires triggers enabled) |
| Land registration | `create_land_registration` (+ `land_registration_plots`) | `owner_id = v_bmr.owner_id`, `registered_by = v_actor` | ✔ yes — but requires `assert_land_registration_eligible` (full payment / completed BMR) |
| Audit records | `write_audit` in every RPC | `actor_id = owner_id = auth.uid()` = STAFF | ✔ yes |
| Ownership history | `create_bmr` (initial), `transfer_ownership` (transfer between customers) | `performed_by = v_actor` | ✔ yes |

**Two decisive caveats:**

1. **The derived-value guarantee holds only if the RPCs are the sole write path and all triggers are
   enabled.** Any use of `session_replication_role = replica` inside the seed silently disables the
   verifier/sync/no-delete/immutability triggers and FK checks (`T4`, `T5`), so "caches are derived"
   stops being *enforced* and becomes merely hoped for. A clean RPC-only seed must therefore run with the
   replication role at its default (`origin`) — which leaves the role flip (§12.A) as the only lever,
   i.e. the integrity argument cannot rescue the security argument.
2. **A STAFF-owned refund is not a purely STAFF-owned record.** `refund_payment` requires
   `assert_active_admin(p_approved_by)`; the actor gate notwithstanding, a canonical STAFF universe must
   embed an ADMIN's approval. That is a legitimate business rule, not a blocker — but it means
   "STAFF-only universe" is inexact.

Per the batch brief, **no records were created** while establishing any of the above; these are
statements about what the canonical logic *would* produce, verified from the function bodies and the
measured gate matrix.

## 17. Ownership Analysis

**The rule, measured and code-derived:** ownership is *derived identity*, never a client parameter.

* `bmr_accounts.owner_id = v_actor` inside `create_bmr` (`00024`, lines 79–81).
* `write_audit` inserts `owner_id = v_session` = `auth.uid()` (`00024`, lines 33–34).
* `land_registrations.owner_id = v_bmr.owner_id`, `registered_by = v_actor` (`00055`, lines 290–297).
* Root-table defaults: `alter table … alter column owner_id set default auth.uid()` (`00021`) — even a
  future direct INSERT is bound to the session identity.
* Ownership helpers (`00023`) compare `owner_id = auth.uid()`: `owns_bmr`, `owns_customer`,
  `owns_project`, `owns_property`, `owns_land_registration`, `owns_deleted_record`, `owns_source_row`.

**Ownership immutability:** `trg_bmr_accounts_guard` (`00021`) makes `owner_id` immutable on
`bmr_accounts` ("a BMR cannot be transferred between users"). The only ownership *history* mechanism is
`transfer_ownership`, which moves a BMR between **customers** (`ownership_history.owner_customer_id`) and
never touches `owner_id`. Post-hoc re-pointing of `owner_id` therefore requires disabling that guard
(`replica`) and would falsify:

* `ownership_history.performed_by` (records the original actor),
* `audit_logs.actor_id` / `audit_logs.owner_id` (record the original actor and owner),
* per-owner **BMR numbering**: `00028`/`00029` create per-user unique indexes
  (`uq_bmr_number_per_user on bmr_accounts(owner_id, bmr_number)`, plus per-user `projects(owner_id, name)`
  and `customers(owner_id, nid)`), so a mass re-point can collide and fail outright, and the
  "monotonic within one ERP" property assumed by search/UI would no longer describe reality.

**Measured current ownership (baseline, `T16`) — unchanged from Batch 4J:**

| Owner | customers | bmr_accounts | projects | properties | land_registrations |
| --- | --- | --- | --- | --- | --- |
| `00000000-0000-0000-0000-000000000001` (dev admin) | 12 | 15 | 6 | 30 | 3 |
| `8bca58dc-0b65-43f8-bde8-b6583678d3db` (earlier seed identity) | 30 | 20 | 5 | 40 | — |
| `00000000-0000-0000-0000-000000000002` (**STAFF**) | **0** | **0** | **0** | **0** | **0** |

**Consequence:** a STAFF-owned universe can only originate from a run in which `auth.uid()` = STAFF uid
*and* the gate approved that actor — precisely the contradiction established in §9, §10 and §12.A.
Ownership *re-pointing* would produce STAFF-owned rows, but with ownership and provenance that never
existed in a real lifecycle (and with the integrity guards switched off to achieve it).

---

## 18. ADMIN/STAFF Isolation

**Measured facts:**

* RLS is per-user ownership on every table (§5), with **no role-based bypass clause anywhere**. There is
  therefore no policy that would grant an ADMIN visibility of another user's rows.
* An `authenticated` session bound to the **ADMIN** uid saw **15** of the 35 live `bmr_accounts` rows and
  **0** rows owned by another identity (`T6`).
* An `authenticated` session bound to the **STAFF** uid sees **0** rows in all 15 business tables (Batch 4J
  `staff-rls-simulation.txt`), and the baseline re-measured after this batch confirms STAFF still owns 0
  rows (`T16`).
* `profiles` privacy is tighter than the directory model of `00022`: the live policies are
  `profiles_select_own` (`id = auth.uid()`) and `profiles_update_self`, so visibility is self-only.

**Would the resulting architecture preserve the isolation? Yes — for any mechanism that keeps
`owner_id = auth.uid()` intact**, regardless of whether the rows were produced by an RPC or by direct DML:

* STAFF sees STAFF-owned rows (policy: `owner_id = auth.uid()`);
* STAFF does not see ADMIN-owned rows (measured above);
* ADMIN does **not** automatically gain STAFF-owned rows — the current application/policy set grants no
  such visibility; an ADMIN would only see another user's rows if the policies were changed (or if the
  ADMIN used a privileged/bypass connection).

**Important corollary for the QA goal:** the isolation property is already *correct*; what is missing is
STAFF-owned *content*, and no amount of ACCESSIBILITY tuning changes that. This is why the blocker is
about authorization/provenance, not about RLS. No RLS change was made or is proposed.

## 19. Credential Safety

* **The proposed channel needs no Supabase credentials at all.** It is a container-side
  `psql -U postgres -d postgres` connection (§3, §13); Postgres trust/peer auth inside the container,
  no anon key, no service-role key, no JWT. Nothing in the mechanism requires or exposes
  `SUPABASE_SERVICE_ROLE_KEY`.
* **The service key would not even help.** Measured: `service_role` **cannot** set
  `session_replication_role` (`T9`), so the trigger switch is unavailable through the server key — which
  is also why `demo_cleanup.sql` documents the `postgres` requirement.
* **Where secrets live (inventoried without printing values).** `.env.local` contains
  `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54999`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and
  `SUPABASE_SERVICE_ROLE_KEY` (both values withheld throughout this batch); `supabase/.env` contains the
  Google OAuth client id/secret consumed only by `scripts/supabase-dev.ps1`. Both files are covered by
  `.gitignore` (`.env*`, with `.env.example` re-allowed; `supabase/.temp/` is ignored too).
* **Server-only handling is already enforced in code.** `lib/supabase/service.ts` begins with
  `import "server-only"` and is the only service-role client; `lib/server/mfa-grant.ts` and
  `lib/server/pending-password.ts` consume the key as a server-side signing input; `lib/server/env.ts`
  exposes only the URL and anon key (its `Env` interface has exactly those two fields).
* **Identifiers ≠ credentials.** `supabase/.temp/project-ref`, `linked-project.json` and `pooler-url`
  contain the ref/host of the linked remote project. They are identifiers, not secrets, and the captured
  pooler URL embeds no password — but they are what makes the remote target reachable (§14).
* **Nothing was leaked by this batch.** No key, password, TOTP secret, hash or credentialed connection
  string appears in this report or in `experiments.txt`; the one captured `app.settings.jwt_secret` line
  was shortened to `…`. No credential was created, changed or validated.
* **Design rule for any future channel:** it must not require, transport or log the service-role key. The
  `psql`/`postgres` route satisfies that rule — but fails the authorization and gating rules (§12, §14),
  which is what actually decides this batch.

---

## 20. Transaction Safety

**Measured behaviour of the mechanism's state changes:**

| Change | Scope | Persistence | Evidence |
| --- | --- | --- | --- |
| `SET LOCAL session_replication_role = replica` | current transaction | reverts at `COMMIT`/`ROLLBACK` | `T3`, `T7` |
| `SET session_replication_role = replica` | current session | reverts when the session ends (verified across two connections) | `T10` |
| `set_config('request.jwt.claim.sub', …)` | session/transaction | same GUC semantics; no persistence | `T11` |
| temp tables / temp functions created by probes | session | dropped by `ROLLBACK` and by session end | `T4`, `T5` |
| `ALTER DATABASE/ROLE … SET` of any of these | would persist in `pg_db_role_setting` | **none exist** | `T2` |

**Failure modes a privileged seed must be designed around (and that the proposed design does not solve):**

1. **Partial commit.** With `psql` defaults (`ON_ERROR_STOP` off) or a multi-phase script, an early phase
   can commit while a later one fails. For a *data* seed that costs cleanup (`demo_cleanup.sql` exists for
   exactly this). For a *role-flipping* seed it can persist `role = 'ADMIN'` on the staff profile — a
   privilege escalation, not a data blemish.
2. **The revert must be unconditional and inside the same transaction.** `BEGIN … flip … RPCs … revert …
   COMMIT` has net-zero effect only if every path reaches the revert. PostgreSQL offers no script-level
   `finally`, and `SET LOCAL` cannot express a role change (the flip *is* DML on `profiles`, not a GUC).
3. **Non-transactional side effects exist.** Sequences (`bmr_number_seq`) advance outside transaction
   control, so even a *rolled-back* `create_bmr` consumes a number. That is why the ownership-re-pointing
   variant was **not** executed here (§6 note 3, §24 limitation 1): the brief requires that no persistent
   mutation remain, and such a probe would still alter the sequence.
4. **Locks.** A `CREATE FUNCTION`/`CREATE TRIGGER` "helper" inside the seed transaction takes catalog
   locks and, in a long transaction, can block concurrent development; dropping it before `COMMIT` is
   possible but pointless (§12.C).
5. **`session_replication_role` left set.** Not persistent (§4), but if a seed forgets to restore it the
   rest of that session runs with triggers and FKs disabled — a silent integrity gap for any follow-up
   statement (the existing precedent explicitly restores `DEFAULT`, §3).

**Transaction-safety verdict:** the *trigger switch* is well-behaved and reversible; the *role flip* is
not, because its "revert" is an ordinary DML statement whose omission has lasting effect. This asymmetry
is a second, independent reason the proposed channel is unsafe.

## 21. Land Registration Restriction

`/land-registration` is currently ADMIN-only. Layer-by-layer inspection (no change made):

| Layer | Where | Nature of the restriction |
| --- | --- | --- |
| Proxy / routing | `proxy.ts` — `ADMIN_ONLY_PATHS` includes `"/land-registration"`; the file's own header says "UX-only routing … the proxy never makes money or authorization decisions" | **routing redirect only** (`profile.role !== "ADMIN"` → `/dashboard`). Not an authorization boundary |
| Page | `app/(app)/land-registration/page.tsx` (line 25), `…/new/page.tsx` (line 8), `…/[id]/page.tsx` (line 30) — each calls `await requireAdmin()` | **page-level** authorization (server component) |
| Server action | `app/actions/landRegistration.ts` — `landRegistrationCreateAction` delegates to the service; the plots action calls `requireAdmin()` directly (line 40) | **action-level** |
| Service | `lib/services/landRegistration.service.ts` — `create()` (line 40) and `attachDocument()` (line 118) call `requireAdmin()` | **service-level** (the real application boundary) |
| Database RPC | `public.create_land_registration` → `require_admin(p_actor_id)` (`00055`, line 240) + `assert_land_registration_eligible` | **RPC-level** (authoritative money gate) |
| RLS | `land_registrations` policies are `*_own` on `owner_id = auth.uid()`; `authenticated` holds INSERT (`T8`, `T12`) | **NOT role-restricted at all** — the DB would accept a STAFF-owned land registration if a code path inserted one |

**Conclusion:** the restriction is **proxy + page + action + service + RPC**, and is **not**
RLS-level. It is a genuine product/authorization decision layered on top of an ownership-scoped table,
and it has a second, independent consequence for the STAFF QA goal: even a perfect STAFF-owned
land-registration row would be unreachable in the STAFF UI (the proxy redirects before the page renders —
Batch 4J observed `/land-registration` → `/dashboard` live).

Per the brief, this is documented as a **separate future product/authorization decision**. Nothing was
changed here, and this batch takes no position on whether STAFF *should* see land registration; it only
records that "populated STAFF land-registration QA" is not a reachable target without such a decision.

---

## 22. Alternative Options

Carried forward from Batch 4J §24 with a verdict from this investigation:

| # | Option | Mechanics | Verdict after Batch 4K |
| --- | --- | --- | --- |
| A | Dev-only privileged seed that elevates the STAFF seed actor and drives the canonical RPCs | requires falsifying `profiles.role` (gate) — optionally with `replica` | **NOT SAFE** — defeats `require_admin()`; privilege-escalation primitive; no reliable production gate (§12.A, §14, §15) |
| B | Direct superuser `INSERT`s for a STAFF universe | `postgres`/`service_role` writes, `replica` to pass guards | **NOT SAFE** — bypasses ACL/RLS/caches/audit; falsified provenance; disables the integrity net (§12.D, §17) |
| C | Product decision: let STAFF create their own business data | widen authorization (app `requireAdmin()` + DB `require_admin()`) | **Not evaluated here — out of scope.** It is a genuine product/architecture change and the only *legitimate* way to obtain a STAFF-owned universe that the product itself could produce (§23) |
| D | Accept STAFF as a read/assist role with no data of its own; STAFF QA = empty-state QA | no seeding at all | **Safe and available today** (Batch 4J already performed a full empty-state STAFF smoke test). Zero architectural risk; limited QA value |
| E | Fix the real ADMIN-QA blocker instead: provide an ADMIN second-factor path for local QA | ADMIN is MFA-mandated (`requireAdmin()` requires `mfa_enrolled_at`); Batch 4I/4J could not verify ADMIN in a browser because the dev TOTP secret is unavailable | **Recommended direction** — this is the *actual* blocker for populated QA in general, and it is a development-credential/provisioning problem, not an authorization-bypass problem. It requires no privileged seed channel and no change to production rules; note that MFA must never be *bypassed* (only provisioned). |
| F | Database-snapshot fixture: dump the existing ADMIN demo universe, rewrite `owner_id` to the STAFF uid, restore into the local dev database | pure DML/DBA copy; no RPC execution, no role flip; ownership, audit provenance and cache-vs-ledger consistency are asserted/rewritten rather than derived | **Not recommended, but the least-bad privileged variant** if a populated STAFF universe is ever judged mandatory: it needs no authorization bypass and no trigger disabling, and it is trivially confined to a local restore. It still falsifies provenance (`audit_logs.actor_id`, `ownership_history.performed_by`, per-user BMR numbering) so it must be labelled a *fixture*, never "STAFF data a user produced". Requires its own review before implementation. |
| G | Add a second, ADMIN-role dev profile whose data is "STAFF-like" and log in as that profile for populated QA | data is legitimately ADMIN-owned | **Not a STAFF QA substitute** — it produces ADMIN-owned rows and exercises the ADMIN role path, which Batch 4J's finding says is the real QA blocker (MFA), not the role |

**Do not implement any of A/B/F in this batch**; the decision belongs to the maintainers after reviewing
this report.

## 23. Final Recommendation

### `NOT SAFE TO IMPLEMENT`

A development-only privileged seed channel **cannot** safely run the existing canonical mutation RPCs to
create a STAFF-owned demo universe. The evidence:

1. **The gate cannot be satisfied legitimately.** `public.require_admin()` (29 callers) requires the
   acting identity's `public.profiles` row to have `role = 'ADMIN'`; the lookup is schema-qualified and
   RLS-exempt, so no session-level trick can substitute it (§9, §10).
2. **No privileged channel changes that.** `session_replication_role = replica` disables triggers and FKs
   but leaves RLS, `auth.uid()`, `current_user` and function authorization untouched — the STAFF actor is
   still rejected (`T4`–`T7`). `service_role` cannot even set the switch (`T9`).
3. **The only remaining lever is disqualifying.** Making the gate pass requires falsifying the STAFF
   profile's role: the mechanism's purpose would be to defeat the product's money gate; it would also
   satisfy the second ADMIN dependency (`assert_active_admin` in `refund_payment`); it has no
   database-enforced local-only guard; and its "revert" is ordinary DML whose omission persists a
   privilege escalation (§12.A, §15, §20).
4. **The alternative (re-pointing `owner_id`) is also disqualifying.** It requires disabling
   `trg_bmr_accounts_guard` (`replica`) and produces ownership/provenance that never existed:
   `audit_logs.actor_id`, `ownership_history.performed_by` and the per-user BMR numbering invariants would
   all be falsified (§6, §17).
5. **The production gate is not reliable for a privileged channel.** The only gate is a self-declared
   session GUC, unset by default (fail-closed, good) but satisfiable on any target, with no
   target-identity check — while the CLI is linked to a remote project and `db push --include-seed` exists
   (§14). Per the brief, this alone is a blocker for a privileged channel.
6. **Even if it worked, the QA value is questionable.** The resulting STAFF workspace would contain rows
   the product's own authorization model cannot produce, so the screens would be validated against data
   contradicting the rules under test (§12.A.4).

**What would change the verdict** (none of it in scope for this batch):

* a *product/architecture decision* (Batch 4J option C) that STAFF may create their own business data —
  the authorization model itself changes, so the RPCs legitimately accept a STAFF actor; or
* a **development fixture** explicitly *not* produced through the canonical RPCs, labelled as such
  (option F), with its own review of the provenance it falsifies; or
* accepting option D (STAFF QA = empty-state QA) while separately unblocking *ADMIN* populated QA
  (option E, MFA provisioning) — where the real Batch 4I/4J blocker lies.

**Explicitly not done in Batch 4K:** no seed, no helper function, no RPC, no migration, no RLS change, no
role change, no auth change, no application change, no demo data inserted or modified. The implementation
decision now belongs to the maintainers, based on this report.

## 24. Known Limitations

1. **The ownership-re-pointing variant was not executed.** It would require transiently creating business
   rows and would consume a non-transactional `bmr_number_seq` value even if rolled back, conflicting with
   the brief's "no persistent state" rule. Its feasibility is therefore **code-derived** from the measured
   trigger-bypass behaviour (`T4`), `00021`'s `owner_id` immutability guard and the trigger inventory —
   not measured end-to-end.
2. **The `SET` vs `set_config()` asymmetry for `session_replication_role` was measured but not explained.**
   `postgres` succeeds with `SET`/`SET LOCAL` and fails with `set_config()`; the internal cause (likely
   `supautils`, preloaded for the local `authenticator` role) was not established from server source in
   this batch. Only the measured behaviour is claimed.
3. **The role-flip variant was deliberately not executed**, because the brief forbids changing STAFF/ADMIN
   roles. Its mechanics are code-derived from `00043`'s documented actor model plus measured privilege
   facts (`postgres` is the table owner with `BYPASSRLS`; triggers can be disabled).
4. **ADMIN browser verification remains unperformed** (inherited from Batch 4J): the ADMIN account is
   MFA-mandated and its TOTP secret is unavailable. MFA was **not** bypassed, weakened or re-enrolled; the
   ADMIN QA blocker is reported, not solved.
5. **Local stack only.** Every measurement comes from the local Supabase development containers. The linked
   remote project (`rems-dev`) was **not** contacted and no remote credentials were used.
6. **Trigger inventory scope.** The 46-trigger inventory covers the 15 audited business tables; triggers on
   `notifications`, `notification_preferences`, `mfa_recovery_codes`, `pending_password_changes`,
   `recovery_email_verifications`, `storage.objects` and the `auth` schema were not enumerated (they are
   not part of the proposed STAFF universe).
7. **Policy text sampling.** RLS flags were verified for all 29 public tables; policy *expressions* were
   printed for a representative set (`profiles`, `projects`, `bmr_accounts`, `land_registrations`) plus the
   `00013`/`00022`/`00052` migration sources. A full dump of every policy expression was not captured.
8. **Historical seed invocation.** Nothing in the repo (config, scripts, docs) sets
   `app.environment = 'development'`; the exact command historically used to apply `demo_seed.sql` was not
   reconstructable and is inferred (a session that sets the GUC first). The guard's fail-closed behaviour
   is measured; the operator's habit is not.
9. **No gating mechanism was designed.** Per the brief, this batch invented no new production gate; §14
   only records that the existing one is insufficient for a privileged channel.
10. **STAFF UI behaviour was not re-tested.** Batch 4J's empty-state browser sweep remains the
    authoritative record; this batch re-measured database state only.

## 25. Final Verification

### 25.1 Experiment ledger — what was tested, and what state it left behind

| ID | Experiment | Mode | Persistent state |
| --- | --- | --- | --- |
| `T1`, `T2` | `pg_settings`, `pg_roles`, `pg_db_role_setting`, `pg_policy`/`pg_trigger`/`pg_proc` metadata, `app.environment` | **read-only** | none |
| `T3` | `session_replication_role` privilege (`postgres` vs `authenticated`) | transaction, `ROLLBACK` | none |
| `T4` | user-trigger bypass with **temp** table/function/trigger | transaction, `ROLLBACK` (temp objects dropped) | none |
| `T5` | FK enforcement with **temp** tables | transaction, `ROLLBACK` | none |
| `T6` | RLS under `replica` (SELECT counts) + three INSERT probes: one *rejected*, two allowed into probe rows that were **rolled back** | transaction, `ROLLBACK` | none |
| `T7` | `require_admin()` / `create_bmr()` for the STAFF actor under `replica` | transaction, `ROLLBACK`; **both calls raised, so no row was ever written** | none |
| `T8` | `has_table_privilege` matrix | **read-only** | none |
| `T9` | `service_role`, `set_config()`, `SET ROLE supabase_admin` privilege probes | transaction, `ROLLBACK` | none |
| `T10` | `session_replication_role` across session termination (two connections; not reset before the first exited) | session-scoped only | none |
| `T11` | `authenticated` writing `request.jwt.claim.sub` | transaction, `ROLLBACK` | none |
| `T12`–`T15` | policy/trigger/function/infrastructure inspection, `npx supabase db push --help`, container list | **read-only** | none |
| `T16` | baseline counts re-measured | **read-only** | none |

**No business row was created, modified or deleted. No schema, RPC, RLS policy, trigger, role, auth setting
or application file was touched. No demo data was seeded or cleaned. No destructive SQL was executed.** The
one variant that could have consumed a sequence value (`create_bmr` for the ADMIN actor) was deliberately
skipped (§24 limitation 1).

### 25.2 Database state after the batch (measured, `T16`)

```
admin_customers 12 | admin_bmrs 15 | admin_installments 750 | admin_payments 44 | admin_refunds 11 |
audit_logs 1091 | deleted_records 2 | staff_owned_bmrs 0 | projects_total 11 | bmrs_total 35
```

Identical to the Batch 4J baseline (`tests/batch4j/ownership-baseline.txt`). STAFF still owns 0 rows in
every business table; ADMIN demo data is untouched; RLS and profiles are unchanged.

### 25.3 Repository state

| Check | Result |
| --- | --- |
| Production source modified | **No.** `git status --short` after this batch differs from the Batch 4J capture (`tests/batch4j/git-status-final.txt`) by **exactly one entry** — the new `tests/batch4k/` directory. `Compare-Object` reports **0** differences apart from that (`tests/batch4k/git-status-after.txt`). The working tree does contain **pre-existing** modifications under `app/`, `components/`, `lib/`, `supabase/` etc. from earlier work; none of them were touched by Batch 4K |
| Schema / migration / RPC / RLS / auth / role changed | **No** |
| Seed files created or edited | **No** |
| Git state-changing command run (commit / reset / restore / stash / clean / checkout / switch / branch) | **No** |
| Files created by this batch | `tests/batch4k/REPORT.md`, `tests/batch4k/experiments.txt`, `tests/batch4k/git-status-after.txt` |
| Secrets exposed | **None** — key/secret/password values were withheld or truncated throughout; `git check-ignore` confirms `.env.local`, `supabase/.env` and `supabase/.temp/` are git-ignored |
| Ignored-secret evidence | `.gitignore:41:.env*` → `.env.local`, `supabase/.env`; `.gitignore:63:supabase/.temp/` → `project-ref` |
| TypeScript / ESLint gates | Not applicable: no application source was touched |

### 25.4 Verdict

**`NOT SAFE TO IMPLEMENT`** (§23). The unsafe property is intrinsic to the requested capability under the
current authorization model: any channel able to produce STAFF-owned canonical rows must first defeat
`public.require_admin()`, and none of the available mechanisms does so without either falsifying a
persistent authorization input or disabling the schema's integrity net — while no reliable production gate
exists for such a channel. **Batch 4K implements nothing**; the decision to change the model (options
C/D/E/F in §22) belongs to the maintainers.

### Batch 4K artifacts

| File | Purpose |
| --- | --- |
| `tests/batch4k/REPORT.md` | This report (the deliverable; 25 sections) |
| `tests/batch4k/experiments.txt` | Raw transcripts of every probe (`T1`–`T16`), including the rolled-back experiments |
| `tests/batch4k/git-status-after.txt` | `git status --short` after the batch (identical to the Batch 4J capture except this directory) |