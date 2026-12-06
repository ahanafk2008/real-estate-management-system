# Batch 4O — Security & Product Contract for `STAFF → ADMIN` (Option B)

**Status:** `DESIGN / SECURITY AUDIT COMPLETE — NOTHING IMPLEMENTED, NOTHING CHANGED`
**Mode:** READ-ONLY design audit. No application code, UI, schema, migration, RPC, RLS, auth, role,
signup, MFA, ownership, seed, test-data or documentation change. No Git mutation (no
commit/reset/restore/stash/clean/checkout/switch). No database mutation (catalog + `SELECT` only).
No promotion performed. No ADMIN created. No role changed. No account created. No MFA touched.
No secret exposed. No privileged SQL executed.
**Date:** 2026-09-17
**Question under design:**

> What is the **minimum secure architecture** required to support the product model
> `new signup → STAFF → legitimate promotion/provisioning → ADMIN → full owner/operator of their own
> personal ERP` — and what must be true of the promotion path before it may ever be implemented?

**Headline answer:** the current system already contains a **complete, mechanically verified
anti-escalation boundary**: a `STAFF` session *cannot* promote itself (BEFORE-UPDATE guard trigger
`00043`, extended by `00063`), *cannot* touch another user's profile (`profiles_update_self` RLS,
`id = auth.uid()`), and *cannot* obtain a role-write path through any function, action, route or UI
(0 functions with `role` in their signature; 0 call sites; live catalog). The **only** working
role-write channel is the privileged one the guard deliberately exempts (table owner / `rolbypassrls`
/ superuser), i.e. SQL-editor or `service_role`. Option B is therefore **supportable today only as an
operator-provisioned state change**, and an *in-product* `ADMIN`-authorized promotion would require
exactly one new, narrowly-scoped privileged RPC — with **no** broadening of `profiles` RLS, **no**
ownership change, and **no** cross-user business-data visibility. The report below fixes that contract
and explicitly identifies the two decisions that remain outside security engineering (who may promote,
who provisions the first production `ADMIN`).

**Selected future architecture (recommendation, §22): D — Hybrid: initial manual/operator bootstrap +
ADMIN-authorized promotion** (whose stage 0 *is* model C, so nothing in D contradicts the current
mechanism).
**Final decision (§24): `PRODUCT DECISION REMAINS`** — the security design is complete; the delegation
question and the production bootstrap question are not answerable from the repository.

---

## 1. Previous Audits Read

Read in full before any work; used as verified prior evidence. **No experiment from 4I–4N was
repeated.** Only design dependencies required re-verification, and where I re-read live state I say so.

| Batch | Established (verified) — used here |
|---|---|
| `tests/batch4i/REPORT.md` | Personal-ERP per-user ownership (`00020`/`00022`/`00023`); 100 % of dev data owned by ADMIN profiles; STAFF owns 0 rows (proved under the real RLS engine); ADMIN browser QA blocked by MFA (TOTP secret unavailable). |
| `tests/batch4j/REPORT.md` | A STAFF-bound seed is impossible: every mutation RPC calls `require_admin()`, which rejects a STAFF actor. Status `BLOCKED — NO SEED IMPLEMENTED`. |
| `tests/batch4k/REPORT.md` | `require_admin()` is schema-qualified `SECURITY DEFINER` and binds to `auth.uid()`; "STAFF-owned rows" and "non-ADMIN actor" are mutually exclusive in this architecture. |
| `tests/batch4l/REPORT.md` | Classification **C — PRODUCT/ARCHITECTURE GAP**: `00022` replaced role-based reads with `owner_id = auth.uid()`; STAFF owns 0 rows and has no in-app creation path; older docs still describe STAFF as read-operational. |
| `tests/batch4m/REPORT.md` | Product-intent classification **A — PERSONAL ERP MODEL IS EXPLICIT**; `00062` makes every new signup `STAFF`; "Staff: read-only" is stale pre-pivot prose; no STAFF workflow exists anywhere. |
| `tests/batch4n/REPORT.md` | Implemented lifecycle is **single-step and terminal**; `ADMIN` is **operator-provisioned, not product-provisioned**; the *only* role-write channel is the privileged one `00043`/`00063` exempt; even an authenticated ADMIN cannot promote another user through the API (own-row-only UPDATE policy); STAFF is MFA-optional, ADMIN is MFA-mandatory at the *application* layer. |

**Design dependencies re-verified live in this batch** (read-only `SELECT`/catalog against the local
Supabase Postgres container, migrations applied through `00064`):

1. `public.profiles` policies — **exactly two** live policies (`profiles_select_own`,
   `profiles_update_self`); **no INSERT and no DELETE policy exists**.
2. `public.profiles` live grants — `authenticated` holds `SELECT, INSERT, UPDATE, DELETE, TRUNCATE,
   REFERENCES, TRIGGER`; `anon` holds the same **except SELECT** (revoked by `00052:60`); RLS (not
   privilege) is what filters.
3. Live body of `public.require_admin(uuid)` — checks **only** `role = 'ADMIN'` and `is_active`;
   **it does not consult MFA at all**.
4. Live body of `public.is_admin()` — `p.id = auth.uid() and p.is_active and p.role = 'ADMIN'`.
5. Live guard trigger = `CREATE TRIGGER trg_profiles_role_is_active_guard BEFORE UPDATE OF role,
   is_active, mfa_enrolled_at ON public.profiles FOR EACH ROW EXECUTE FUNCTION
   profiles_role_is_active_guard()` (the `00043` + `00063` union).
6. `count(*)` of public functions whose body references `require_admin` = **29**.
7. Live `SECURITY DEFINER` inventory — **46** functions, **all** owned by `postgres`, all with a pinned
   `search_path`; `postgres` is **not** a superuser but has `rolbypassrls = true` **and** owns
   `public.profiles`.
8. `has_schema_privilege('authenticated','public','CREATE') = false` (same for `anon`) — the
   `search_path` hijack precondition is absent.
9. `public.audit_logs` — `owner_id NOT NULL DEFAULT auth.uid()`, `actor_id → profiles(id)` nullable;
   policies `audit_logs_select_own (owner_id = auth.uid())` and `audit_logs_insert_own
   WITH CHECK (owner_id = auth.uid())`; `trg_audit_logs_immutable BEFORE UPDATE OR DELETE`.
10. `public.write_audit(...)` live body — raises unless `p_actor_id = auth.uid()` (actor is never
    caller-chosen).
11. Live role inventory — `ADMIN` = 4, `STAFF` = 1 in the local dev database (all ADMINs MFA-enrolled;
    the STAFF row has `mfa_enrolled_at IS NULL`).

---

## 2. Selected Product Model (Restated)

The model this batch designs against (established by 4M/4N and stated here as a **design assumption**
for Option B, not as newly discovered evidence):

```text
PERSONAL ERP  (explicit in product copy + migrations 00020–00029)
      │
      ▼
NEW SIGNUP
      │  auth.users INSERT
      ▼
handle_new_user()  →  profiles(role = 'STAFF', is_active = true, mfa_enrolled_at = NULL)
      │
      ▼
STAFF  ─ owns a PRIVATE workspace (owner_id = auth.uid(); empty at signup)
      │
      │  legitimate promotion / provisioning  ← THE SUBJECT OF THIS BATCH
      ▼
ADMIN  ── owns the SAME private workspace, now with the full operator toolset
      │
      ▼
OWN PRIVATE ERP WITH FULL BUSINESS OPERATIONS
```

Normative clarifications (all design assumptions for this batch):

| # | Statement | Justification in the existing model |
|---|---|---|
| 1 | **STAFF does not see ADMIN data.** | `00022` per-user RLS; STAFF owns 0 business rows (4I). |
| 2 | **ADMIN does not automatically see other users' data.** | `00022` predicates are `owner_id = auth.uid()` / parent-owner subqueries; no role term appears in any business-table policy. Live: `profiles` is the only related surface and even there ownership is the rule (`profiles_select_own`). |
| 3 | **There is no shared company dataset.** | `supabase/tests/security_rls_test.sql:15-17` ("there is no shared company dataset"), executable spec. |
| 4 | **`owner_id` remains tied to the user's own `auth.uid()`.** | `00020` (columns), `00021` (default `auth.uid()` + immutability), `00022` (policies), `00023` (`owns_*` helpers used inside RPCs). |
| 5 | **Promotion changes authorization state, not ownership.** | `profiles.role` is a `user_role` enum read by `require_admin()` / `is_admin()` and by app-layer role branches; **no RLS policy on any business table consults `role`**. |
| 6 | **Promotion must NOT move business records between users.** | There is no mechanism that re-points `owner_id`. The existing `transfer_ownership` RPC moves BMR ownership **within** one user's data; `00021:43-45` makes `bmr_accounts.owner_id` immutable: *"a BMR cannot be transferred between users"*. |

**Consequence used throughout this report:** "promotion" is a **single-column authorization-state
change on one `profiles` row**. It is not a data migration, not an ownership event, not a workspace
event.

## 3. Current Authority Model — Trace

All statements below come from live catalog reads and current source. Nothing was modified.

### 3.1 `profiles.role`

| Property | Value | Source |
|---|---|---|
| Type | `public.user_role` enum, values `ADMIN`, `STAFF` (sort order) | live `pg_enum` |
| Default | none (every writing path states it) | live |
| Live write paths | (a) `public.handle_new_user()` — literal `'STAFF'`; (b) dev seeds (`seed.sql`, `demo_seed.sql`), GUC-gated by `00027`; (c) privileged operator (`service_role` / SQL editor / table owner); (d) an authenticated **ADMIN acting on their own row only** | `00062:15-27`; `seed.sql:49-56`; `00043:63-77` |
| Read paths | `require_admin()`, `is_admin()`, app role branches (`app/**` `role === "ADMIN"` — 22 live call sites), `v_profile_directory.role`, Settings display | live + `lib/repositories/profile.repository.ts:29-39` |
| Column constraints | none beyond the enum type | live `pg_constraint` |

### 3.2 `require_admin()` — the authorization gate

Live body (verbatim; `language plpgsql security definer set search_path = public`; owner `postgres`):

```sql
v_session := auth.uid();
if v_session is null then raise exception 'no authenticated session …'; end if;
v_actor := coalesce(p_actor_id, v_session);
if v_actor is distinct from v_session then
  raise exception 'actor % does not match the authenticated session % (auth.uid() is authoritative)';
end if;
select role, is_active into r, act from public.profiles where id = v_actor;
if r is null or not act then raise exception 'actor % is not an active staff member'; end if;
if r <> 'ADMIN' then raise exception 'actor % does not have ADMIN role'; end if;
return v_actor;
```

**Facts derived:**

* the actor is always `auth.uid()` — a client can never pass another user's id;
* the gate is **role + `is_active` only**;
* **MFA is not part of this gate.** Confirmed: no file under `supabase/migrations/**` mentions MFA
  inside any authorization function (the only MFA occurrences are the `00061`/`00062`/`00063` comments
  and the marker guard);
* `require_admin` is referenced by **29** public functions and mirrored in `lib/server/auth.ts`.

### 3.3 `handle_new_user()`

Live body (verbatim; `security definer set search_path = public`):

```sql
insert into public.profiles (id, full_name, role, is_active)
values (new.id,
        coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email,'@',1)),
        'STAFF', true)
on conflict (id) do nothing;
return new;
```

Trigger: `on_auth_user_created AFTER INSERT ON auth.users` — the only non-internal trigger on
`auth.users`. The role is a **hard-coded literal**; no signup payload field can influence it.

### 3.4 MFA enforcement (application layer)

| Layer | Rule | Source |
|---|---|---|
| `proxy.ts` | `ADMIN && mfa_enrolled_at IS NULL` → redirect to `/auth/mfa-enroll`; `mfa_enrolled_at IS NOT NULL` and not (`aal2` ∨ valid recovery grant) → redirect to `/auth/mfa-challenge`; non-ADMIN blocked from `ADMIN_ONLY_PATHS` and dynamic admin mutations | `proxy.ts:11-30, 217-235, 252-259` |
| `requireStaff()` | session + `is_active` + `assertMfaSatisfied()` (only enforced when the marker is set) | `lib/server/auth.ts:65-71, 92-99` |
| `requireAdmin()` | `requireStaff()` + `role === "ADMIN"` + **`mfa_enrolled_at` mandatory** | `lib/server/auth.ts:73-83` |
| Marker integrity | `mfa_enrolled_at` may only be written by trusted infrastructure (no admin-actor exemption) | `00063:76-90`; live trigger |
| Enrollment / challenge / recovery | GoTrue TOTP; the app never stores a TOTP secret; recovery codes stored only as hashes in a table granted to `service_role` alone | `lib/server/mfa.ts:22-39, 156-169, 301-338`; `00061`; `00064:34-74` |
| Admin-side MFA management | **none** — `disableMfa()` is self-service only and requires a *fresh* TOTP code (`verifyFreshTotp`) | `lib/server/mfa.ts:301-311`; `app/actions/mfa.ts:151-154` |

**Critical architectural fact (pre-existing; unchanged by this batch):** MFA is enforced **only** in
the Next.js layer. A direct PostgREST call to any of the 29 `require_admin` RPCs with an **aal1**
ADMIN JWT still satisfies `require_admin()` — the JWT carries `sub` and `role=authenticated`, and
neither `mfa_enrolled_at` nor the assurance level is ever consulted. This is a property of the whole
system, not of promotion, and it is carried forward as a named design dependency in §8 and §12.

### 3.5 `profiles` RLS, grants, triggers

```sql
-- live policies (verbatim)
profiles_select_own   | SELECT | (id = auth.uid())                                   -- 00052:55-56
profiles_update_self  | UPDATE | (id = auth.uid()) WITH CHECK (id = auth.uid())      -- 00022:237-238
-- no INSERT policy, no DELETE policy exist
```

* `00016:16` granted `select, insert, update, delete on public.profiles to authenticated`; the Supabase
  platform default also granted `anon` DML (live), but `00052:60` revoked `anon` SELECT. **RLS, not
  privilege, is the boundary**: with no INSERT/DELETE policy, both roles get 0 rows for
  INSERT/DELETE.
* `v_profile_directory` (`00052:65-72`: `select id, full_name, role, is_active`) is the directory-safe
  read path, SELECT-granted to `authenticated`, with **all write privileges revoked** by `00053:32`
  (the auto-updatable view was a real write path around the intended boundary — closed).
* Guard trigger (live): `BEFORE UPDATE OF role, is_active, mfa_enrolled_at` →
  `profiles_role_is_active_guard()`. Fast path: no protected column changed ⇒ allowed. Privileged
  bypass: `rolsuper OR rolbypassrls OR oid = relowner(public.profiles)`. Otherwise `role`/`is_active`
  changes require `public.is_admin()` (actor = `auth.uid()`), and `mfa_enrolled_at` changes are
  **always** rejected.
* `trg_profiles_updated_at` maintains `updated_at`; `profiles.id` → `auth.users(id) ON DELETE RESTRICT`
  (a profile cannot outlive or precede its auth user).

### 3.6 Who can change a role today — the authoritative matrix

| Actor | Own `role` / `is_active` | Another user's `role` / `is_active` | Why |
|---|---|---|---|
| Anonymous (`anon`) | **No** | **No** | no `auth.uid()`; no INSERT/UPDATE/DELETE policy matches; no SELECT grant |
| `STAFF` (authenticated) | **No** — guard raises *"profiles: only an active ADMIN may change role or is_active"* | **No** — RLS: 0 rows | `00043` + `profiles_update_self` |
| `ADMIN` (authenticated) | **Yes** (own row; e.g. self-demotion — the guard admits an active ADMIN actor) | **No** — RLS: 0 rows (own-row-only UPDATE policy) | `00043:81-83`; `profiles_update_self` |
| `service_role` (BYPASSRLS) | **Yes** | **Yes** | guard bypass `00043:63-77` |
| `postgres` (table owner + BYPASSRLS) | **Yes** | **Yes** | guard bypass; also the owner of every SECURITY DEFINER function |
| SECURITY DEFINER function owned by `postgres` | **Yes** | **Yes** | inside the function `current_user` is `postgres` ⇒ the guard's privileged branch is taken |

**This last row is the single most important design fact in this report:** the `00043`/`00063` guard
**does not and cannot** stop a privileged function from changing a role. Any future promotion RPC is
therefore *itself* the authorization boundary and must perform its own check; the guard is a
self-service-escalation control, not a backstop for privileged code.

**Summary of §3:** *who can currently change roles* — only the privileged infrastructure channel
(operator / `service_role` / table owner). *Who cannot* — `anon` (nothing), `STAFF` (nothing),
`ADMIN` (only their own row). *What prevents STAFF self-promotion* — the column-aware
`BEFORE UPDATE OF role` trigger (RLS alone could not express an OLD↔NEW comparison). *What privileged
mechanisms can change roles* — `service_role`, the table owner, superusers, and any SECURITY DEFINER
function they own. *Which MFA conditions apply* — none at the DB layer; for ADMIN, `mfa_enrolled_at`
is mandatory at the application layer only.

## 4. Promotion Actor Models (evaluation only — not ranked, not implemented)

Four candidate models were evaluated against the verified current boundary (§3.6): the only working
role-write channel is the privileged one (table owner / BYPASSRLS / superuser ⇒ SQL editor,
`service_role`, or a `postgres`-owned SECURITY DEFINER function).

### Model A — Self-promotion

`STAFF` session promotes its own account (e.g. an RPC that flips own `role`).

| Property | Assessment |
|---|---|
| Security properties | Destroys the entire `00043`/`00063` anti-escalation boundary; converts every `STAFF` account into a latent `ADMIN` account. |
| Attack surface | Maximal: any stolen session, any future app bug, any misconfigured RLS becomes full ADMIN. |
| MFA dependency | Pointless — enrollment/verification is attacker-controllable within the same session. |
| Operational complexity | Lowest (no operator involved). |
| Personal-ERP compatibility | Compatible only if *every* user is *intended* to become an ADMIN — contradicting the STAFF/ADMIN distinction itself. |
| Cross-user access required | None. |
| Privilege-escalation risk | **Yes — total.** See §5. |

### Model B — Existing ADMIN promotes STAFF

An authenticated, MFA-verified ADMIN invokes a privileged narrow RPC targeting another user.

| Property | Assessment |
|---|---|
| Security properties | Single class of authorized granter; the RPC (not RLS) is the authorization boundary (§3.6 last row). Requires read-only target lookup + narrow role write, nothing more. |
| Attack surface | Compromised-ADMIN becomes a promotion oracle (bounded: grants ADMIN, not data). |
| MFA dependency | Strong — promoter should be MFA-enrolled *and* recently verified (§8). |
| Operational complexity | Medium: needs RPC + service + UI + audit + tests. |
| Personal-ERP compatibility | High: promotion changes authorization only; ADMIN B still owns only `owner_id = B`. No shared dataset introduced. |
| Cross-user access required | Profile-row write to the target only (inside a definer function); **no** business-data access. |
| Privilege-escalation risk | Contained iff the RPC is narrow (role-only), audited, and refuses self-targeting. |

### Model C — Initial/manual production provisioning

Trusted operator (SQL editor / migration / `service_role` script) creates or promotes ADMINs.

| Property | Assessment |
|---|---|
| Security properties | Exactly today's mechanism (§3.6): the guard deliberately exempts the privileged channel. No new attack surface added, because none is removed. |
| Attack surface | Operator channel only; **no audit trail by default** (SQL-editor changes bypass app-level audit). |
| MFA dependency | Cannot be enforced pre-hoc at the SQL layer; must be verified *after* (target enrolls MFA before first ADMIN session is trusted). |
| Operational complexity | Lowest technically; highest human-process risk (undocumented — §18). |
| Personal-ERP compatibility | Fully compatible — it is the current state of the world. |
| Cross-user access required | None (operator has platform-level access regardless). |
| Privilege-escalation risk | None *from within the product*; risk concentrates in operator process/documentation. |

### Model D — Two-stage model

Stage 0 = Model C for the *first* production ADMIN; stage 1 = Model B for all subsequent promotions.

| Property | Assessment |
|---|---|
| Security properties | Bootstrap stays in the operator channel; ongoing delegation moves behind MFA + audit. |
| Attack surface | Union of B and C, but C's surface shrinks to the bootstrap event only. |
| MFA dependency | Same as B for stage 1; bootstrap target must enroll MFA as a post-condition. |
| Operational complexity | B's complexity + a documented bootstrap runbook. |
| Personal-ERP compatibility | Highest: matches how ownership/authorization is already split (§3, §15). |
| Cross-user access required | Same as B. |
| Privilege-escalation risk | Same as B; C's risk is time-bounded to bootstrap. |

**Note:** D's stage 0 *is* Model C; D does not contradict any current mechanism — it is the only
model that both preserves the existing privileged-only boundary *and* gives it an audited successor.

---

## 5. Is `STAFF → ADMIN` Self-Promotion Compatible with the Current Security Model?

**Verdict: NO. Self-promotion would create a direct, total privilege-escalation concern under the
current security model.** Analysis against each named factor:

| Factor | Analysis |
|---|---|
| Account takeover | Session compromise is the most common real-world compromise. Today a stolen STAFF session yields that user's private ERP only. A self-promotion path converts *every* stolen STAFF session into full ADMIN — an unbounded capability jump. |
| Compromised STAFF credentials | Same as above at password level; MFA enrollment state is irrelevant because the attacker controls the session in which enrollment could be (re)done. |
| MFA state | Self-promotion gated on "target has MFA" is **self-defeating**: the same session that promotes itself can enroll a factor and pass the gate. §8 distinguishes enrollment vs verification; neither is attacker-independent in the self-promotion case. |
| Email verification | `auth.users.email_confirmed_at` proves mailbox control at signup, not present-session control. Anti-spam control, not an authorization control. |
| Recovery flows | Any "I lost access" flow touching role becomes the escalation path of least resistance; today no such flow exists (§19). |
| Role escalation | The `00043`/`00063` guard exists *specifically* to make this impossible for non-privileged actors; the live escalation test (`supabase/tests/profile_self_escalation_test.sql`) proves the rejection ("profiles: only an active ADMIN may change role or is_active"). A self-promotion RPC must be SECURITY DEFINER (§3.6 last row) — i.e. the only way to self-promote is to mint a new privileged function whose entire safety rests on its own self-written check. |
| Database trigger protections | Guard blocks `role`/`is_active` for RLS-context actors and *always* blocks `mfa_enrolled_at` writes (00063). Definer functions escape the guard — so a self-promotion RPC is simultaneously the hole and the only plug. |
| RLS | `profiles_update_self` (`id = auth.uid()`) deliberately scopes updates to one's own row — self-promotion would exploit exactly the one row RLS does grant. |
| Service-role boundaries | Legitimate role writes already exist via the privileged channel; a self-service duplicate adds no capability the operator lacks, while removing the human trust gate that is the boundary's entire point. |

**Explicit statement (required by this batch):** under the current security model, a
`STAFF → ADMIN` self-promotion path would constitute a privilege-escalation vulnerability, not a
feature. The existing architecture (guard trigger + own-row RLS + `require_admin()` + zero in-app
role-write call sites) was built to exclude exactly this transition for non-privileged actors.

---

## 6. ADMIN→User Promotion — Capability Decomposition

The technical shape of `ADMIN A promotes STAFF B ⇒ ADMIN B` is: one privileged, role-only write to
`profiles[B]`. `require_admin()` already gives the app layer the ADMIN-A actor check; the target
write must happen inside a definer function because RLS gives A zero rows on B's profile (§3.6).

This is **NOT an ownership transfer**: after promotion, B's profile row and every business row
remain `owner_id = B`. That is structurally guaranteed today — `00021_owner_id_immutable.sql`
makes `owner_id` immutable on all business tables, and no promotion mechanism touches `owner_id`.

The five capabilities must be treated **independently**; promotion implies none of the others:

| Capability | Should an ADMIN have it? | Current state | Design note |
|---|---|---|---|
| View another user's profile | Limited, directory-grade only | Already exists: `v_profile_directory` (`id, full_name, role, is_active`), read-only after `00053` revoked view DML | Sufficient for a promotion picker. Full profile reads remain `id = auth.uid()` (`00052`). |
| Change another user's role | **Yes — this IS promotion** | Does not exist | Requires the new narrow RPC (§12); no RLS broadening (§14). |
| Disable another user (`is_active = false`) | Arguably yes, but **separate decision** | Guard admits an active-ADMIN actor, but RLS yields 0 rows on others' rows → impossible in-app today | Same privileged-RPC shape; independent batch. NOT part of promotion. |
| Reset another user's MFA | **Strongly discouraged** | Impossible in-app; `mfa_enrolled_at` writes are rejected even for ADMIN-actor context (00063); factor storage lives in `auth` schema (platform-managed) | MFA reset is account-takeover-enabling (attacker-with-ADMIN strips victim's factor). If ever needed, it belongs to an operator/platform flow, not an ADMIN RPC. |
| View another user's business data | **No — must not exist** | Blocked by `owner_id = auth.uid()` RLS on every business table (00022) and `owner_id` immutability (00021) | Hard requirement (§15). Promotion must not create any such path. |

**Conclusion:** the only capability promotion strictly requires beyond today is *role-change on
another user's profile row*, delivered exclusively via a privileged narrow RPC. Directory-grade
read already exists. Disable / MFA-reset / business-data access are out of scope and must not ride
along.

---

## 7. Minimum Promotion Permission

Enumerated actors and their compatibility with the existing model:

| Candidate actor | Can it change a role today? | Fits existing model? | Assessment |
|---|---|---|---|
| Current ADMIN (authenticated) | No (RLS: 0 rows on others) | Not yet — needs the RPC | The *only* in-product actor compatible with the security model **if** the RPC performs its own ADMIN + MFA check (§3.6: the guard is not a backstop for definer code). |
| System operator | Yes (privileged channel) | Yes — today's reality | Works, but unaudited and unscalable; human-process risk. |
| Database owner / `postgres` | Yes | Yes | Same as operator; acceptable for bootstrap only (§18). |
| Deployment operator | Yes (via migration or SQL step) | Yes | Same class as operator; runbook-dependent. |
| `service_role` | Yes (BYPASSRLS) | Yes | Appropriate for server-side *invocation transport*, but service-role keys must never be client-exposed; as an *authority*, it is the operator's proxy. |
| Dedicated provisioning function (SECURITY DEFINER) | Yes (would, once created) | Yes — this is how Model B/D is realized | The mechanism, not the authority: it must internally bind its check to an authenticated `auth.uid()` actor with `is_admin()` + MFA state, or be restricted to operator invocation only. |

**Minimum authorization to promote a STAFF account** (derived, not implemented):

1. Actor is an authenticated human with `profiles.role = 'ADMIN'` **and** `is_active = true`
   (verifiable in-context via `public.is_admin()` / `require_admin()` semantics, `auth.uid()`-bound);
2. Actor's MFA is enrolled and the current session is MFA-verified (§8);
3. Target exists, is active, is `STAFF`, and is not the actor;
4. The write is a role-only write to a single profile row inside a definer function + audit row.

For the *initial* ADMIN the minimum authority is the operator/database-owner channel that already
exists — no product surface needed.

---

## 8. MFA Requirement Analysis (no MFA change; concepts only)

Current architecture (from `00061_mfa_foundation.sql`, `00063`, `00064`, `lib/server/mfa.ts`,
`lib/server/auth.ts`, `proxy.ts`): MFA uses Supabase platform factors (TOTP + recovery codes);
`profiles.mfa_enrolled_at` records enrollment (written only at enrollment time via the app flow —
DB layer rejects all other writes); the app layer requires `mfa_enrolled_at` for ADMIN routes
(AAL-style assurance enforced in middleware/`require_admin` chain); per-request factor verification
is a separate, explicit challenge/verify step (`lib/server/mfa.ts`). Batch 4N confirmed: ADMIN
browser QA remains `NOT VERIFIABLE` only because a TOTP *secret* was unavailable in the test
harness — the enforcement chain itself is verified.

Four distinct concepts, deliberately not conflated:

| Concept | Meaning | Current enforcement |
|---|---|---|
| Authentication | Valid session exists | Supabase auth |
| MFA **enrollment** | A verified factor is registered (`mfa_enrolled_at` set) | DB guard prevents forgery; app flow sets it |
| MFA **verification** | The *current session* recently passed a factor challenge | App layer per-request step; **not persisted in `profiles`** |
| Role authorization | Actor is active ADMIN | `require_admin()` / guard trigger |

### Promoter MFA?

**Required — enrolled AND recently verified.** The person granting ADMIN is the highest-value
target; the whole value of delegation via an RPC (Model B/D) is that a stolen *password* cannot
mint ADMINs. Enrollment is a *stored* state (server-checkable); *verification recency* must be
enforced the same way the app layer already enforces ADMIN assurance (challenge/verify before
invoking the RPC). If only enrollment were required, a stolen-session attacker who completes
enrollment once would qualify.

### Target MFA?

**Required as enrollment, at promotion time.** Rationale: ADMIN routes are MFA-gated at the app
layer today; promoting a user who could never pass that gate produces a broken or (worse) pressure
to weaken the gate. Requiring *enrolled* target MFA keeps the invariant "every ADMIN has a verified
factor." Requiring *recent verification by the target* is **not** possible to mean anything
security-relevant here (the target is not the session performing the action) and would additionally
require the target to be involved — unnecessary for the invariant. Bootstrap exception (§18): the
first production ADMIN may be provisioned before enrollment, with "target enrolls MFA before first
trusted ADMIN use" as an operational post-condition — a documented process step, not a DB
enforcement.

### Both / Neither

- **Both** (promoter verified + target enrolled) is the coherent contract; adopted in §21/§24.
- **Neither** is equivalent to Model A with extra steps — rejected (§5).

**Boundary statement:** authentication ≠ enrollment ≠ verification ≠ role authorization. The
promotion contract must check *all four independently*, exactly as the rest of the codebase already
does for ADMIN sessions.

---

## 9. Role Transition State Machine (design only)

Intended machine over `profiles.role ∈ {STAFF, ADMIN}` (with `is_active` as an orthogonal flag):

```text
STAFF ── authorized promotion (actor ≠ target) ──► ADMIN
ADMIN ── authorized demotion (see below) ────────► STAFF
STAFF ── promotion ──► STAFF   : NO-OP (not an error) or reject; must never create ADMIN
ADMIN ── promotion ──► ADMIN   : idempotent NO-OP, MUST still audit as no-op or reject loudly
```

**Reverse transition (`ADMIN → STAFF`)?** It *should exist in the contract* (an ADMIN cannot be
locked in forever; off-boarding and mistake recovery need it), but with constraints: never
self-demote silently below the last-ADMIN floor; audited identically to promotion; and it is a
**separate capability from disable** (`is_active` stays orthogonal). Note the asymmetry already in
the guard: an active ADMIN may change **their own** role today (so self-demotion is technically
already possible via direct own-row update) — the future mechanism should channel demotion through
the same audited path rather than leave the un-audited direct route as the only option. Implementation
is deferred; if the future batch does not implement demotion, the direct own-row route remains and
must be documented.

**Validity matrix (target state):**

| From \ To | STAFF | ADMIN |
|---|---|---|
| STAFF | valid no-op | valid via authorized promotion only |
| ADMIN | valid via authorized demotion only | valid no-op / idempotent |

Prohibited: any transition where the *actor* equals the *target* for the escalating direction
(STAFF self-promotion, §5); any transition that also writes `owner_id`, `mfa_enrolled_at`, or
business rows (§15).

---

## 10. Failure / Safety Requirements (expected behavior, no code)

For a future promotion operation, each condition must fail **closed** with a typed, specific error:

| Condition | Expected behavior |
|---|---|
| Nonexistent user | Reject: target profile row not found. Never silently succeed. |
| Deleted user | Reject: `profiles.id → auth.users ON DELETE RESTRICT` means an orphan profile cannot exist; absence = not found. |
| Already ADMIN | Idempotent no-op (return current state) **or** typed rejection — either is safe; must not be treated as a fresh promotion. Audit as no-op or rejection, not as a transition. |
| Already STAFF (targeting STAFF for promotion) | This is the *normal* promotion case — succeed (subject to all gates). Distinguish from "already ADMIN". |
| Inactive user (`is_active = false`) | Reject: never (re)activate implicitly; `is_active` is orthogonal (§9). |
| Unverified email | Reject (defense-in-depth): require `auth.users.email_confirmed_at IS NOT NULL` even though signup already enforces it. |
| MFA not enrolled (target) | Reject: contract requires target enrollment (§8). |
| MFA not recently verified (promoter) | Reject: app layer must have passed a factor challenge for the promoter's current session before the RPC call (§8). |
| Unauthorized actor | Reject: actor is not active ADMIN (or not authenticated). Same class of error as `require_admin()` raises today. |
| Missing actor | Reject: `auth.uid()` null (anon/service-context without a bound user) → reject. A service-role *transport* must still carry a bound promoter identity — promotion is never key-authorized. |
| Self-promotion attempt | Reject unconditionally (`target_id = auth.uid()`), regardless of actor role — an ADMIN promoting themselves is a no-op at best, a guard-evasion probe at worst. |
| Cross-owner business data | Not reachable: promotion performs zero business-table access; `owner_id` immutability (00021) is the structural backstop. Any proposed design touching business tables is out of contract. |
| Concurrent promotion requests | Two concurrent promotions of the same target must both complete safely: the second observes `role = 'ADMIN'` and becomes a no-op/rejection. Serialize via a single-row `UPDATE ... WHERE role = 'STAFF'` predicate (affected-rows check) or transactional lock — no duplicate ADMIN creation is possible anyway since role is a single column, but the *audit trail* must not record two "STAFF→ADMIN" transitions for one account. |

General safety posture: every failure returns without partial mutation (single transaction; see §12).

---

## 11. Database Design Impact (no migration created)

Inspected: `profiles` (00026/00062/00063), role constraints (`00062` CHECK `role IN ('STAFF','ADMIN')`),
guard trigger (00043/00063), functions (00012/00013), RLS (00022/00052), audit infrastructure
(00010: `audit_log`-class tables + `lib/repositories/audit.repository.ts` writes), grants (00016),
owner-id immutability (00020/00021), seed guard (00027).

**Verdict: existing schema can support promotion with NO structural schema change.** `profiles.role`
already holds both states; the CHECK constraint already admits both; the guard trigger already
admits a privileged (definer) write; audit infrastructure already exists with the right event shape.

| Option | Assessment |
|---|---|
| No schema change | **Sufficient for promotion itself.** Role column + constraint + trigger + audit table all exist. |
| Existing schema can support it | ✅ Selected. At most: an *index* on `profiles(role, is_active)` for the directory picker (performance nicety, not security), and *documentation* of the bootstrap runbook. |
| New schema/RPC required | A **new function** (RPC) is required for Model B/D — but that is an object addition, not a schema/migration of existing structures. If the implementation batch wants promotion *reason/context* captured, a nullable `reason` argument on the RPC persisted into the existing audit row (JSONB) suffices — no new column. |

Conceptually-only schema-adjacent items (NOT created here): none mandatory. A future migration
would be needed only if the team chooses to (a) persist MFA-verification recency server-side
(currently app-layer), or (b) add a dedicated `role_change` audit event type — both are optional
and described in §12/§16.

---

## 12. RPC Design Analysis (no SQL written)

| Option | Assessment |
|---|---|
| Existing function extended | **Rejected.** Existing functions (`00012`/`00013`) are business-operation scoped; widening `require_admin()` or mutating an existing definer function to write roles couples two trust domains and violates the "do not weaken `require_admin()`" rule. |
| New dedicated RPC | ✅ **Selected for Model B/D.** One function, one purpose: a fixed STAFF→ADMIN transition. Narrow surface, independently testable, independently revocable (`REVOKE EXECUTE`). |
| Server Action calling existing privileged mechanism | Partially viable as *transport* only: a Server Action could call the new RPC; it must **not** be the authorization boundary itself and must not hold `service_role` credentials. |
| Manual provisioning only | ✅ **Selected for bootstrap (stage 0)** and remains the always-available fallback. Not acceptable as the only long-term path if delegation is wanted (unaudited, human-process risk). |

**Conceptual contract for the future RPC (no SQL):**

- **Input:** target user id (UUID); optional free-text reason (length-capped, treated as data);
  **never** the desired role as a client-supplied value — the function *is* the STAFF→ADMIN
  transition (fixed direction), eliminating arbitrary-role injection by construction.
- **Authorization requirement (inside the function, first statements):** `auth.uid()` non-null;
  actor profile `role = 'ADMIN' AND is_active` (same semantics as `require_admin()` — may reuse it,
  not weaken it); promoter's MFA verified for this session per app-layer contract (§8); reject
  `target_id = auth.uid()`.
- **Target-user validation:** target row exists, `is_active`, `role = 'STAFF'`, email confirmed
  (§10); all gates fail closed.
- **Role transition:** single-row conditional update equivalent to
  `UPDATE profiles SET role='ADMIN' WHERE id = target AND role='STAFF' AND is_active` + affected-row
  check for concurrency safety (§10).
- **Transaction behavior:** role write + audit insert in one transaction; both or neither.
- **Audit behavior:** one audit row per §16 (actor, target, previous role, new role, reason,
  metadata). Rejections SHOULD also be audited (unauthorized-attempt signal) — left to the
  implementation batch.
- **Failure behavior:** typed `RAISE EXCEPTION` per condition in §10; zero partial writes.

---

## 13. SECURITY DEFINER Analysis (no function created)

The guard-trigger reality (§3.6 last row) makes SECURITY DEFINER *unavoidable* for any in-product
role write: only a definer-owned (`postgres`) function escapes the RLS own-row restriction while
passing the guard's privileged branch. Required properties:

| Property | Requirement |
|---|---|
| Owner | `postgres` (table owner) — mandatory, else the guard's privileged branch is not taken and the write is rejected. |
| `SECURITY DEFINER` | Yes — the definer elevation is *the entire risk surface*; the function's first statements must be the authorization checks (§12), before any target read. |
| `search_path` | Fixed `SET search_path` (empty or explicitly qualified) — mandatory to prevent search-path hijacking of `is_admin()`, `auth.uid()`, table refs (matches the convention already used by `require_admin()`, per batch 4K). |
| Authorization check | Self-contained: do **not** rely on the guard trigger as backstop (it is a self-service-escalation control, §3.6). Bind to the *invoking* user's `auth.uid()` — definer context preserves `auth.uid()` because it derives from the JWT/GUC, not `current_user` (verified pattern, 4K). |
| `auth.uid()` | Used only for actor identity and self-target rejection; never trusted as target. |
| Target profile lookup | By primary key, inside the conditional update; no fuzzy/directory lookup inside the definer. |
| Role mutation | Exactly one column, one row, fixed target value `'ADMIN'`; `is_active`, `mfa_enrolled_at`, `owner_id` untouched (00063 rejects those anyway; 00021 covers `owner_id`). |
| Privilege boundary | `REVOKE EXECUTE FROM public, anon`; `GRANT EXECUTE TO authenticated` only; no `service_role`-only grant for the user-delegation variant. |
| SQL injection | Eliminated by design: no dynamic SQL, no string-built identifiers, target passed as typed UUID parameter. |
| Direct invocation risk | Any authenticated user can call the RPC — that is why the in-function ADMIN + MFA + self-rejection checks are load-bearing, not decorative. Failure mode is a typed error, never "success with weaker checks". |

---

## 14. RLS Analysis (no policy created or broadened)

What RLS would need to permit for promotion: **nothing.** This is the pivotal finding:

- A SECURITY DEFINER RPC performs the target-row read/write **bypassing RLS by ownership**
  (definer = table owner ⇒ guard privileged branch). No policy change is required or desired.
- Direct profile `UPDATE` by ADMIN on others' rows would require broadening `profiles_update_self`
  from `id = auth.uid()` to something like `id = auth.uid() OR is_admin()`. **Rejected:** that one
  policy change hands every ADMIN (and every future bug in `is_admin()`) the ability to rewrite
  *all* profile columns of *all* users, and converts "role change" from an audited event into an
  untraceable raw table write.

**Comparison (architecture options):**

| | Direct profile UPDATE (broadened RLS) | Privileged narrow RPC |
|---|---|---|
| RLS change required | Yes — weakens a load-bearing policy | **None** |
| Columns writable | All (policy is table-wide) | Role only |
| Rows writable | All profiles | One, by id, gated |
| Audit trail | None | Mandatory, transactional |
| MFA state expressible | No | Yes (§8) |
| Self-target rejection | No | Yes |
| Concurrency control | No | Yes (§10) |
| Revocability | Only by re-tightening RLS | `REVOKE EXECUTE` |
| Verdict | **Rejected** | **Selected** |

Existing `profiles` RLS (`profiles_select_own`, `profiles_update_self`) must remain exactly as is;
the read-side need (promoter picks a target) is already served by the read-only
`v_profile_directory` (00052/00053) without any broadening.

---

## 15. Ownership Analysis (hard requirement — verified, not changed)

Verified structurally against the live schema and migrations:

- `00020_owner_id_columns.sql` / `00021_owner_id_immutable.sql`: every business table carries
  `owner_id`, defaulted to `auth.uid()` at insert, and an immutable-column trigger **rejects any
  UPDATE of `owner_id` for any actor** — including table owner and definer functions. This is the
  strongest possible structural guarantee: *no future mechanism, privileged or otherwise, can move
  a business row to a different owner without dropping the immutability trigger itself* (an act far
  outside the promotion contract and detectable in migration review).
- Batch 4I/4L evidence: 100% of dev data is owned by ADMIN profiles; STAFF owns 0 rows; business
  RLS is `owner_id = auth.uid()` (00022).

Therefore, explicitly:

```text
STAFF user B    →  owner_id = B  (profile + all business rows)
      │ promotion (role-only write to profiles.role)
ADMIN user B    →  owner_id = B  (unchanged, byte-for-byte)
```

- **Promotion does not transfer ownership.** ✅ (structurally impossible without a destructive
  schema change)
- **No ADMIN gains access to B's business rows because B was promoted.** ✅ Business RLS keys on
  `auth.uid()` (the *reader*), not on the target's role; ADMIN A's token still yields
  `owner_id = A` predicates only.
- **No cross-user data visibility is introduced.** ✅ The promotion RPC touches exactly one column
  of one `profiles` row (§13); it performs zero reads or writes on business tables.
- Consequence worth stating: after promotion, B's own historical records are *already* theirs
  (they created them as STAFF... in practice STAFF owns 0 rows per 4L, so typically there is
  nothing to inherit — which makes "promotion moves records between users" a non-issue by
  construction).

---

## 16. Audit Logging Requirements (no rows inserted, no code changed)

Existing audit architecture: `00010_audit_and_deleted_records.sql` defines audit-log (and
deleted-records) infrastructure; app-side `lib/repositories/audit.repository.ts` persists events;
financial functions (00012) write audit rows inside their own transactions — the codebase
convention is *audit-in-transaction*.

**Determination: a future role promotion MUST produce an audit event, in the same transaction as
the role write.** Role change is a security-boundary event; today's operator channel leaves no
trace, which is itself a gap the future mechanism must close (§18).

Minimum event information (conformed to the existing audit event shape):

| Field | Source |
|---|---|
| Actor | `auth.uid()` of the promoter |
| Target user | The promoted profile id |
| Previous role | `'STAFF'` (read within the transaction, not assumed) |
| New role | `'ADMIN'` |
| Timestamp | Row default (`now()`), consistent with existing audit rows |
| Reason/context | Optional RPC argument, stored as data (existing JSONB/detail field if present) |
| Request/session metadata | Only what is already available to the audit path today (e.g. user agent / IP if the existing repository captures it); do not invent new collection |

Rejection events (unauthorized actor, self-promotion attempt) are recommended-but-optional; the
implementation batch decides. Nothing is implemented or inserted in this batch.

---

## 17. Account Provisioning Analysis (concepts separated)

| Concept | Answer (from verified evidence) |
|---|---|
| **Initial production ADMIN** | **Unresolved.** No documented production provisioning story exists (git search for bootstrap/first-admin/provisioning: zero hits in docs, migrations, scripts). Today the only mechanism is ad-hoc privileged SQL (§18). |
| **Normal signup** | `handle_new_user()` (00062) inserts the profile with `role = 'STAFF'` — the verified default. **Do not change.** |
| **Promotion** | Per this contract: stage 0 = operator (bootstrap); ongoing = authorized ADMIN via the future narrow RPC (Model D, §22). |
| **Recovery (all ADMINs unavailable)** | Today: **no documented path** (§19). The future mechanism must consider that an "ADMIN promotes" model cannot help once the last ADMIN is lost — only the operator channel can, which is why Model D (operator retained as stage-0 authority) is the resilient choice. |
| **Development** | Local/test ADMINs come from seed files guarded by `00027_seed_guard.sql` (dev-environment guard) — e.g. the seeded ADMIN profiles verified in 4I. **Seeds must never be used as the production provisioning story**, and production must never run the seed path. |

The critical separation: development seeds are environment-guarded conveniences; production
provisioning is an operator process. Mixing them (e.g. shipping a seed-like "make me admin" path to
production) would be equivalent to Model A (§5) and is forbidden by this contract.

---

## 18. Initial ADMIN Bootstrap (analyzed, NOT executed)

Current evidence: there is **no documented production provisioning story** (git-wide search over
docs, migrations, scripts, and app code for bootstrap / first-admin / provisioning: zero relevant
hits). Today's *de facto* mechanism is ad-hoc privileged SQL (SQL editor / `service_role`) —
exactly the channel the `00043` guard deliberately exempts.

Conceptual mechanisms (each with requirements/implications — none implemented or executed):

| Mechanism | Security requirements | Operational implications |
|---|---|---|
| Deployment-time bootstrap | Migration/script gated to a protected environment (like 00027's env guard); target user pre-existing; idempotent; secrets never in repo | Automatic and repeatable, but a migration that grants ADMIN is itself a target; must be reviewable and must not fire in CI/dev-to-prod copy paths. |
| Trusted operator | Documented runbook; operator uses platform SQL editor; post-condition: target enrolls MFA before first trusted use (§8) | Simplest, matches today's reality; unaudited unless the operator also inserts an audit row; process-dependent. |
| One-time bootstrap token | High-complexity: token generation/storage/expiry; single-use; bound to a specific user id; generated out-of-band | Becomes an attack surface of its own; overkill for a single-admin personal-ERP product. |
| Manual Supabase administration | Same as trusted operator (dashboard role edit / SQL) | Current de-facto state; must be *documented* to count as a provisioning story. |
| Environment-controlled provisioning | Env-guarded function/routine enabled only in the target environment | Requires §13-grade privileged-function rigor plus env discipline; adds a permanent(ish) privileged surface. |
| Existing privileged infrastructure | The already-present SQL-editor/service-role channel — no new surface | Zero new attack surface; merely needs a runbook. ✅ recommended for stage 0. |

**Recommendation (recorded, not implemented):** stage 0 = *manual trusted operator via the existing
privileged channel, documented as a runbook, with mandatory MFA-enrollment post-condition and an
optional operator-inserted audit row*. Preserves the current security boundary exactly; adds only
documentation.

---

## 19. Break-Glass / Admin Loss (analyzed, NOT created)

Scenario: **all ADMIN accounts unavailable** (lost MFA factors, disabled, off-boarded, credentials
lost).

**Current state:** recovery would require the privileged channel (SQL editor / `service_role` /
database owner) to reset a role — but there is **no documented procedure, no runbook, no
automation, and no tested path** for this. The MFA layer compounds it: an ADMIN with
`mfa_enrolled_at` set but a lost TOTP device cannot self-recover through any documented flow
(recovery codes exist per 00064, but if all factors and codes are lost the account is locked at the
app layer, and no in-product flow exists to demote or restore anyone).

**Determination:**

> `NO DOCUMENTED PRODUCTION ADMIN BREAK-GLASS PATH FOUND`

What *exists* incidentally: the platform-level privileged channel (Supabase dashboard / SQL editor)
can always technically change a role — so recovery is *possible*, but *undocumented* and
*unrehearsed*, which for a security boundary is the difference between break-glass and outage.

Contract requirement (future batch, not implemented here): the §18 operator runbook must include
the break-glass procedure (which account, which SQL, which post-conditions: MFA re-enrollment
before trusted use, audit row insertion, incident note). **Do not create an automated break-glass
path** — any self-service "recover my ADMIN" flow is a Model-A-class escalation hole.

---

## 20. Threat Model (concrete threats only)

| Threat | Attack | Current protection | Future requirement |
|---|---|---|---|
| STAFF self-promotion | STAFF calls an RPC / crafts an UPDATE on own profile to set `role='ADMIN'` | Guard trigger 00043 (rejects non-privileged role write; live-verified in `profile_self_escalation_test.sql`) | Promotion RPC must reject `target_id = auth.uid()` unconditionally; no self-service path ever shipped |
| Client-controlled role update | Tampered request sets `role` via REST/PostgREST with anon/authenticated key | RLS: no matching UPDATE policy for other users; guard rejects own-row role writes for non-privileged actors | Role never accepted as client input; fixed-direction RPC only |
| Compromised ADMIN | Stolen ADMIN session promotes attacker-controlled accounts (or disables users) | Password-only theft insufficient for ADMIN routes: app layer requires MFA (`mfa_enrolled_at` + verified session) | Promoter MFA-verified session (§8); audited promotion rows enable detection; audited demotion for off-boarding |
| Unauthorized cross-user promotion | Non-ADMIN authenticated user invokes the future promotion RPC directly | Nothing yet (RPC does not exist) | In-function ADMIN + active + MFA + self-rejection checks; `REVOKE` from anon; fail-closed typed errors |
| Cross-owner data access | ADMIN (or promoted user) reads another user's business rows | Business RLS `owner_id = auth.uid()` (00022) + `owner_id` immutability (00021) | Contract: promotion RPC touches zero business tables; §15 hard requirement |
| Production ADMIN bootstrap abuse | Impersonation of operator; seed-like path shipped to prod; bootstrap grant left in a migration that runs everywhere | Seed guard 00027 blocks non-dev seed execution; **no documented production provisioning** (gap) | Documented operator runbook; env-guarded artifacts; MFA post-condition; audit row for the bootstrap event |
| MFA bypass during promotion | Attacker with stolen ADMIN password calls the RPC without passing a factor challenge | Guard trigger rejects `mfa_enrolled_at` writes (00063) — cannot be stripped to satisfy the gate; app layer enforces ADMIN MFA | RPC-side contract that promoter session is MFA-verified (§8); no recovery flow may clear `mfa_enrolled_at` to bypass |
| Direct RPC invocation | Any authenticated user invokes privileged definer functions directly | Existing definer functions perform their own `require_admin()`-equivalent checks (4K); grants restricted | New RPC: authorization as first statements, fixed transition, typed failures, execution grant to `authenticated` only |

---

## 21. Future Promotion Contract (conceptual, smallest form)

```text
Who may promote?              An active ADMIN (role='ADMIN', is_active=true) with an MFA-verified
                              current session; or the trusted operator via the documented
                              bootstrap/break-glass runbook (stage 0 only).
Who may be promoted?          An existing, active, email-confirmed STAFF who is not the actor.
What authentication is        Valid authenticated session for the actor (never anon, never
  required?                   key-only service transport without a bound human actor).
What MFA state is required?   Promoter: enrolled AND session-verified at invocation time.
                              Target: enrolled (mfa_enrolled_at set) at promotion time.
What role transition is       Exactly STAFF → ADMIN (fixed direction; no client-supplied role).
  allowed?                    ADMIN → STAFF (demotion) is a separate, audited, optional capability;
                              self-demote/self-promote never via the RPC.
Can users promote themselves? NO — unconditional rejection on target_id = auth.uid().
Does ownership change?        NO — owner_id remains auth.uid() of the target; promotion is a
                              role-only write (owner_id is structurally immutable, 00021).
Does data visibility change?  NO — zero business-table access in the promotion path; RLS unchanged.
What gets audited?            One audit row in the same transaction: actor, target, previous role,
                              new role, timestamp, optional reason; rejections optionally logged.
What happens on failure?      Fail closed: typed error per §10; zero partial mutation; the target's
                              role is byte-identical after any failure.
```

---

## 22. Recommended Architecture (security recommendation, not preference)

**Selected: D — Hybrid: initial manual bootstrap (Model C) + ADMIN-authorized promotion (Model B).**

Why D is the correct fit for this codebase, in security terms:

1. **It is the only model that changes nothing that is already proven.** Stage 0 *is* today's
   working mechanism (operator via the privileged channel, §3.6); stage 1 is the single new
   privileged narrow RPC (§12–§14). No RLS broadening, no `require_admin()` change, no ownership
   or visibility change anywhere (§15).
2. **Personal-ERP alignment:** promotion changes *authorization only* (§9, §15). A (D-stage-1)
   promoted ADMIN B still sees exactly their own `owner_id = B` dataset. There is no step at which
   D requires cross-user business access — unlike any model that would need shared datasets.
3. **Resilience:** keeping the operator as the standing stage-0 authority is what makes the
   "all ADMINs lost" scenario recoverable (§19). A pure Model-B world has no answer to admin loss;
   a pure Model-C world never gets auditability or delegation.
4. **Escalation containment:** Model A is rejected outright (§5). Model D's stage-1 surface is one
   revocable, auditable, fixed-direction function whose risks are enumerated and closed in §13.
5. **MFA coherence:** D maps naturally onto the four-concept MFA analysis (§8) — promoter
   verified, target enrolled, bootstrap as documented exception with enrollment post-condition.

---

## 23. Implementation Scope for a Future Batch (defined, not executed)

Smallest justifiable future batch ("promotion, stage 1"):

| Artifact | Required? | Scope note |
|---|---|---|
| Migration | **No** (per §11) — unless the batch also adds the optional `profiles(role, is_active)` index; audit reuses existing tables. | If a migration is added, it must contain only object additions; no policy, guard, or constraint edits. |
| RPC (new function) | **Yes** | One definer function per §12/§13; grants per §13; no SQL in repo besides the migration file. |
| Service layer | **Yes** | Thin wrapper invoking the RPC with the promoter's session; no `service_role` key use; typed errors surfaced. |
| Repository | Optional | If audit-in-transaction is done DB-side (recommended), no app-side audit write needed. |
| Server Action | **Yes** | Promoter MFA-verified-session check before invoking (§8); action never a substitute for the in-function check. |
| UI | **Yes** (minimal) | Directory-picker list from `v_profile_directory` + single confirm action; no role-edit fields anywhere. |
| Audit event | **Yes** | Per §16, DB-side, same transaction. |
| Tests | **Yes** | Replicate `profile_self_escalation_test.sql` rigor: self-target rejection, non-ADMIN rejection, inactive/missing/already-ADMIN targets, idempotency, audit-row presence, zero business-row impact. |
| Documentation | **Yes** | Operator runbook (bootstrap + break-glass) from §18/§19; this contract referenced. |

**Must NOT be changed in the future batch:** `handle_new_user()` and the STAFF default (00062);
`require_admin()`; the `00043`/`00063` guard triggers; any RLS policy (`00022`, `00052`,
`00053` revocations); `owner_id` columns and immutability triggers (`00020`/`00021`); MFA
enforcement (`00061`, `00064`, `lib/server/mfa.ts`, `proxy.ts`); grants on `profiles` (`00016`);
the seed guard (`00027`); seed files; any business table or its RLS.

---

## 24. Final Decision

### Selected product lifecycle

```text
new signup ──► STAFF (handle_new_user, 00062 — unchanged)
                 │
                 │ authorized promotion/provisioning (stage 0 = operator bootstrap;
                 │ stage 1 = future ADMIN-authorized narrow RPC)
                 ▼
               ADMIN ──► full owner/operator of their own personal ERP
                 (owner_id = auth.uid() throughout; no shared dataset; no cross-user visibility)
```

### Selected promotion authority

**Model D (hybrid).** Stage 0: trusted operator via the existing privileged channel (documented
runbook). Stage 1: an active, MFA-verified ADMIN invoking a single fixed-direction, role-only
SECURITY DEFINER RPC (§12–§13). Self-promotion: never (§5).

### MFA requirement

Promoter: MFA **enrolled and session-verified** at invocation. Target: MFA **enrolled** at
promotion time. Bootstrap exception: operator-provisioned first ADMIN must enroll MFA before first
trusted ADMIN use (operational post-condition). No MFA mechanism is created, changed, or bypassed
by this contract.

### Ownership rule

> **Promotion does not transfer ownership.** `owner_id` remains the target user's own `auth.uid()`
> before and after promotion; `owner_id` is structurally immutable (00021) for every actor.

### Data visibility rule

> **Promotion does not grant access to another user's ERP.** The promotion path touches exactly one
> column of one `profiles` row and zero business tables; all RLS (`owner_id = auth.uid()`, 00022)
> remains unchanged.

### Initial production ADMIN

**Remains unresolved as a documented process.** The architecture *expects* it to come from the
operator runbook (§18 recommendation: trusted operator via the existing privileged channel with
MFA-enrollment post-condition), but no such runbook exists in the repository today — this is a
documentation/process decision, not a security-engineering one.

### Break-glass

> `NO DOCUMENTED PRODUCTION ADMIN BREAK-GLASS PATH FOUND` (§19). Recovery is *technically possible*
> via the platform privileged channel but undocumented and unrehearsed.

### Implementation readiness

> **`PRODUCT DECISION REMAINS`**

Two non-security decisions block implementation: (1) *who may promote in steady state* — the
product must confirm ADMIN-delegated promotion is wanted at all (this report recommends it); (2)
*the production bootstrap story* — the operator runbook must be written and accepted. All security
engineering questions required to implement stage 1 are answered above (`DESIGN COMPLETE` on the
security axis).

---

## 25. Final Verification

Run during this batch (final check): `git status --short` — result:

- Branch: `master`, HEAD `20f1e2130d9ad904aa152e24f6a5950f3992028a` — **unchanged** from the start
  of this batch (no commit/reset/restore/stash/clean/checkout/switch performed).
- The only artifact attributable to this batch is the **untracked** directory `tests/batch4o/`
  (this report). Every other modified/deleted/untracked entry in `git status --short` pre-dates
  this batch (working-tree state left by earlier batches — 4A–4N and prior work); none was created,
  modified, or reverted by Batch 4O.

Checklist:

| Check | Result |
|---|---|
| No production files modified | ✅ (no tracked file touched by this batch) |
| No UI modified | ✅ |
| No schema modified | ✅ (catalog + `SELECT` inspection only) |
| No migration modified | ✅ (no migration file created or edited) |
| No RPC modified | ✅ |
| No RLS modified | ✅ |
| No auth modified | ✅ |
| No role changed | ✅ |
| No ownership changed | ✅ |
| No database rows modified | ✅ (read-only `SELECT`/catalog queries only) |
| No accounts created | ✅ |
| No MFA bypass | ✅ (no MFA interaction at all) |
| No secrets exposed | ✅ (no TOTP secret generated or requested; no keys printed) |
| No privileged SQL executed | ✅ |
| No seed data created | ✅ |
| No Git mutations | ✅ |

**Batch 4O is complete.** It produced exactly one artifact: this report
(`e:\real-estate-management-system\tests\batch4o\REPORT.md`), containing the 25 sections above —
the implementation-ready security contract for `STAFF → ADMIN` under Option B, with
`PRODUCT DECISION REMAINS` as the final readiness state. No further batch is started
automatically.
