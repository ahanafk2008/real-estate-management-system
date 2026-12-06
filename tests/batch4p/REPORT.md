# Batch 4P — Product/Process Decision Audit: `STAFF → ADMIN` Lifecycle, Promotion Authority & First-Production-ADMIN Bootstrap

**Status:** `READ-ONLY PRODUCT/OPERATIONS DECISION AUDIT — NOTHING IMPLEMENTED, NOTHING CHANGED`
**Mode:** READ-ONLY. No application code, UI, schema, migration, RPC, RLS, auth, MFA, role logic,
signup, ownership, audit behavior, seed file, test data or documentation change. No ADMIN created.
No promotion performed. No database row changed. No privileged SQL executed. `.env.local` untouched.
No secret exposed. No MFA bypass. No Git mutation (no commit/reset/restore/stash/clean/checkout/switch).
**Date:** 2026-09-17
**Purpose:** Convert Batch 4O's two remaining unresolved product/process decisions — (1) whether the
product contract officially becomes `STAFF → ADMIN` via ADMIN-authorized promotion, and (2) the
production process for creating the first ADMIN — into explicit, precise decisions. Batch 4O
(`tests/batch4o/REPORT.md`) is treated as the authoritative security-design baseline and is **not**
re-investigated here; this batch only *decides*, it does not build.

**Headline result:** The lifecycle is **confirmed** (`new signup → STAFF → authorized promotion →
ADMIN → full owner/operator of their own personal ERP`); it is internally consistent with every
verified structural property of the system (personal-ERP ownership, `owner_id = auth.uid()`,
STAFF-default signup, owner-scoped RLS, `require_admin()` mutation architecture, four-concept MFA
model, guard triggers). Promotion authority is **Option D (hybrid)**: trusted operator bootstrap for
the first ADMIN, then ADMIN-authorized promotion via the narrow fixed-direction RPC designed in 4O.
Final status: **`READY FOR IMPLEMENTATION`** — with the explicit caveat that no external/client
approval for this lifecycle exists in the repository; this decision is made by this audit's
commission and must be ratified by the project owner alongside implementation.

## 1. Batch 4O Read (Authoritative Security-Design Baseline)

`tests/batch4o/REPORT.md` was read **in full** (921 lines) before any work in this batch. No 4O
investigation was repeated. What this batch inherits from it, as verified prior evidence:

| Batch 4O finding (verified live, read-only) | Inherited by 4P as |
|---|---|
| The **only** working role-write channel is the privileged one the `00043`/`00063` guard deliberately exempts (table owner / `rolbypassrls` / superuser ⇒ SQL editor / `service_role` / `postgres`-owned SECURITY DEFINER functions). | §5, §6, §8, §10, §11 |
| Self-promotion is a **privilege-escalation vulnerability, not a feature** (§5); live escalation test `supabase/tests/profile_self_escalation_test.sql` proves the guard rejects it. | §5 (PROHIBITED) |
| Promotion is a **single-column authorization-state change on one `profiles` row** — not ownership, not data, not a workspace event (§2, §15). `owner_id` is structurally immutable for every actor (`00021`). | §4, §5, §15, §18 |
| Business RLS keys on `owner_id = auth.uid()` (the *reader*), never on `role`; no business-table policy consults `role`. | §4, §17 |
| Four-concept MFA model: authentication ≠ enrollment ≠ session verification ≠ role authorization; `mfa_enrolled_at` writes are DB-rejected for everyone (`00063`); ADMIN routes are MFA-gated at the app layer. | §12, §13 |
| Narrow SECURITY DEFINER promotion RPC is the only in-product mechanism shape (§12–§14); RLS broadening rejected. | §22, §23 |
| Promotion audit: one row, in the same transaction as the role write (§16). | §14 |
| Model D (hybrid) recommended as the architecture (§4, §22); `PRODUCT DECISION REMAINS` on (a) delegation and (b) the production bootstrap story (§24). | §6, §7, §8, §24 |
| Dev seeds are environment-guarded (`00027`) conveniences; must never be the production provisioning story (§17). | §10 |
| `NO DOCUMENTED PRODUCTION ADMIN BREAK-GLASS PATH FOUND` (§19). | §11, §20 |

**Supplementary evidence gathered by this batch (read-only; no repetition of 4O's live-catalog
work):** `supabase/migrations/00062_signup_default_role_staff.sql` (STAFF default re-confirmed at
source: `handle_new_user()` inserts `role = 'STAFF'`, "MFA optional, promoted explicitly");
`supabase/migrations/00027_seed_guard.sql` and `supabase/seed/seed.sql` / `demo_seed_expansion.sql`
(dev-only seed mechanics, §10); a repository-wide search for client/stakeholder approval language
(§7 — result: none found); the root documentation set (`ARCHITECTURE.md`, `SECURITY_PRINCIPLES.md`,
etc. — no bootstrap/promotion runbook exists anywhere, consistent with 4O §18's zero-hit search).

## 2. Product Lifecycle — CONFIRMED

The evaluated lifecycle:

```text
New account
    ↓  handle_new_user() (00062): role = 'STAFF', is_active = true, mfa_enrolled_at = NULL
STAFF   — private personal workspace (owner_id = auth.uid(); empty at signup)
    ↓  authorized promotion (stage 0 = operator bootstrap; stage 1 = ADMIN-authorized narrow RPC)
ADMIN   — SAME private workspace, now with the full operator toolset
    ↓
full owner/operator ERP — own data only
```

**Determination: the lifecycle is internally consistent with every verified structural property of
the system.** Consistency check against each named dimension:

| Dimension | Verified property (from 4O / migrations) | Consistency with the lifecycle |
|---|---|---|
| Personal ERP ownership | `00020`/`00021`/`00022`/`00023`: every business row carries immutable `owner_id`; RLS predicates are `owner_id = auth.uid()`; "there is no shared company dataset" (`security_rls_test.sql:15-17`). | ✅ The lifecycle creates *more* owners; it never creates shared data. Promotion changes authorization only. |
| `owner_id = auth.uid()` | `00021` immutability trigger rejects any `owner_id` UPDATE for **any** actor, including privileged ones. | ✅ Promotion cannot move data even if it wanted to. |
| Current signup behavior | `00062`: every signup is `STAFF`, active, MFA-optional. | ✅ The lifecycle *is* the implemented default; 00062's own comment says "promoted explicitly". |
| Current RLS | Exactly two `profiles` policies (select own, update self); business policies owner-scoped; no `role` term anywhere. | ✅ No policy change is required or desired for the lifecycle (4O §14). |
| Current mutation architecture | All 29 mutation-capable functions call `require_admin()`; `require_admin()` checks `role = 'ADMIN'` and `is_active` only. | ✅ STAFF is intentionally inert operationally; ADMIN unlocks the existing canonical paths. No new mutation surface needed. |
| Current MFA model | `00061`/`00063`/`00064` + `lib/server/mfa.ts` + `proxy.ts`: ADMIN routes MFA-gated at the app layer; enrollment DB-guarded. | ✅ STAFF may enroll voluntarily; ADMIN requires it (app layer) — matches §12/§13. |
| Current role guards | `00043` + `00063` guard trigger: non-privileged actors cannot write `role`/`is_active`/`mfa_enrolled_at`; live-verified rejection. | ✅ The lifecycle's only transition is exactly the one the guard reserves for the privileged channel — which stage 0 uses today and stage 1 will use via a definer RPC. |

**Conclusion:** the lifecycle is not a new architecture — it is the *named* contract for behavior the
system already implements and already guards. It is adopted as the official product lifecycle.

## 3. STAFF Semantics — CONFIRMED

> **STAFF (official definition):** *A registered personal-ERP user who has not yet been granted
> ADMIN-level operational authority.*

| Capability | STAFF allowed? | Basis (current behavior — unchanged) |
|---|---|---|
| Log in | **Yes** | Supabase auth; STAFF accounts are active profiles. |
| Maintain their own account | **Yes** | `profiles_update_self` (`id = auth.uid()`); account settings workspace. |
| Enroll MFA | **Yes** | MFA enrollment flow is role-agnostic; `mfa_enrolled_at` set only via the app flow (`00063` DB guard). Enrolling early is encouraged — it is a promotion precondition (§13). |
| View their own workspace | **Yes** | `owner_id = auth.uid()` RLS on all business tables. |
| Create/manage their own business data | **No (via canonical paths)** | Every mutation RPC calls `require_admin()`, which rejects a STAFF actor (4J/4K); STAFF has no in-app creation path (4L). Behavior unchanged by this decision. |
| Perform canonical financial mutations | **No** | Same `require_admin()` gate on all 29 financial/business functions. |
| Perform administrative operations | **No** | ADMIN app branches (`role === "ADMIN"`), `require_admin()`, guard trigger. |

**Separation of concerns (explicit):**

```text
ACCOUNT OWNERSHIP   = auth identity + own profile row + own (empty) workspace + MFA enrollment
ADMIN AUTHORIZATION = profiles.role = 'ADMIN' — the key that unlocks canonical business
                      operations on ONE'S OWN workspace only
```

Account ownership is acquired at signup; ADMIN authorization is *granted* (§5–§6). They are
independent axes and must never be conflated: owning an account confers no operational authority,
and ADMIN authorization confers no new ownership (§4, §18). **No behavior is changed by this
section** — it ratifies what the architecture already enforces.

---

## 4. ADMIN Semantics — CONFIRMED

> **ADMIN (official definition):** *The fully authorized operator of their own personal ERP workspace.*

| ADMIN status **means** | ADMIN status does **NOT** automatically mean |
|---|---|
| Full canonical business operations for their own workspace (all 29 `require_admin()`-gated functions unlocked for `owner_id = auth.uid()` data). | Access to other users' business data — no business policy consults `role`; RLS keys on the reader's `auth.uid()` (00022). |
| Financial mutation capability (payments, installments, settlements, refunds, dev charges, registration charges). | Ability to change another user's ownership — `owner_id` is immutable for every actor (00021); BMR ownership transfer RPC operates within one user's data only. |
| Administrative capabilities already protected by ADMIN checks (app-layer `role === "ADMIN"` branches, settings, directory-grade profile read via `v_profile_directory`). | Ability to reset another user's MFA — impossible in-app; `mfa_enrolled_at` writes are rejected even in ADMIN-actor context (00063); factors are platform-managed in the `auth` schema. |
| Ability to promote a STAFF to ADMIN — via the authorized mechanism only (§5–§6). | Ability to disable arbitrary accounts — `is_active` change on another user's row is impossible in-app today (RLS: 0 rows on others); disablement is a separate decision (4O §6), never bundled with promotion. |
| MFA obligation: ADMIN routes are MFA-gated at the app layer; an enrolled factor is required for operational ADMIN access (§12). | Organization-wide administrator — there is no organization, no shared dataset, and no tenant dimension in the schema (4M). |

---

## 5. Promotion Workflow — CONFIRMED

```text
STAFF A
   ↓  authorized ADMIN (active, MFA-enrolled, session MFA-verified; stage 0: trusted operator)
ADMIN A
```

**The intended production behavior is:**

| Property | Decision |
|---|---|
| Direction | **One-directional `STAFF → ADMIN` only** for the promotion mechanism; no client-supplied role, no arbitrary-role injection (the mechanism *is* the transition). Reverse demotion is a separate, audited capability (§15), not part of promotion. |
| Authorization | **Explicit** — an authorized actor performs it deliberately (§6); never implied, never self-granted, never time-scheduled. |
| MFA protection | **Yes** — promoter enrolled + session-verified; target enrolled before ADMIN activation (§13). |
| Auditable | **Yes** — one audit row in the same transaction as the role write (§14). |
| Ownership change | **None** — `owner_id` remains the target's own `auth.uid()` before and after; structurally immutable (00021). |
| Data visibility change | **None** — the promotion path touches exactly one column of one `profiles` row and zero business tables; RLS unchanged. |

**Self-promotion remains PROHIBITED.** Confirmed against 4O §5: under the current security model a
self-promotion path would constitute a privilege-escalation vulnerability, not a feature. The
`00043`/`00063` guard, own-row-only RLS, `require_admin()` and zero in-app role-write call sites
were built to exclude exactly this transition for non-privileged actors, and the live
`profile_self_escalation_test.sql` proves the rejection. The future RPC must reject
`target_id = auth.uid()` unconditionally — including an ADMIN targeting themselves.

## 6. Who May Promote — PROMOTION AUTHORITY DECIDED

Each option was evaluated against the verified current boundary (only the privileged channel can
write roles today), the personal-ERP model, MFA coherence, and resilience:

| Option | Assessment | Verdict |
|---|---|---|
| **A — Any ADMIN may promote another STAFF** (pure in-product) | Lowest operational friction; but a pure-B world has **no answer to "all ADMINs lost"** (4O §19) and no documented bootstrap story for the first ADMIN. | Rejected as the *complete* answer; retained as stage 1. |
| **B — Only a designated provisioning ADMIN may promote** | Adds a "super-ADMIN" tier the schema does not have (`user_role` has only `ADMIN`/`STAFF`); would require new schema or out-of-band bookkeeping; single point of failure. | Rejected — no schema support, adds failure modes. |
| **C — Only trusted production operators may promote** | Exactly today's mechanism; zero new attack surface; but unaudited by default, unscalable, and pure human-process risk forever. | Retained for stage 0 (bootstrap/break-glass) only. |
| **D — Hybrid: trusted bootstrap creates initial ADMIN, then ADMINs may promote STAFF** | Stage 0 *is* Model C (nothing already proven changes); stage 1 adds the audited, revocable, MFA-gated narrow RPC (4O §12–§14); operator retained as standing stage-0 authority makes admin-loss recoverable (4O §22.3). | ✅ **Selected.** |

**Decision:**

```text
PROMOTION AUTHORITY = Option D (hybrid):
  Stage 0 — a trusted production operator provisions the FIRST ADMIN via the documented
            operator runbook through the existing privileged channel (§8).
  Stage 1 — thereafter, ANY active ADMIN (role='ADMIN', is_active=true) with an
            MFA-enrolled, session-MFA-verified profile may promote an eligible STAFF
            via the dedicated fixed-direction promotion RPC (4O §12–§14).
```

Rationale: D is the only model that changes nothing already proven, preserves the operator channel
for bootstrap and break-glass, and gives ongoing delegation the audit trail and MFA gate the
operator channel lacks. No per-ADMIN privilege tiers are introduced.

---

## 7. Is ADMIN Promotion Actually Wanted? — CONFIRMED

**Determination: `CONFIRMED`.** The product contract officially becomes:

```text
STAFF → ADMIN   (via an ADMIN-authorized promotion workflow, per §5/§6)
```

Evidence supporting the confirmation:

1. The implemented system already *is* a two-role lifecycle with a terminal STAFF state (`00062`,
   Batch 4N: "single-step and terminal; ADMIN is operator-provisioned, not product-provisioned") —
   the promotion workflow gives the existing lifecycle its missing, auditable transition.
2. The security architecture was completed in 4O precisely so this transition could be supported:
   guard triggers, own-row RLS, `require_admin()`, MFA gating, audit infrastructure — all verified
   compatible with a narrow authorized promotion, all hostile to unauthorized promotion.
3. `00062`'s own design comment states new users are "MFA optional, **promoted explicitly**" — the
   shipped intent already anticipates promotion.
4. The alternative (no promotion ever) would make ADMIN provisioning a permanent manual SQL-editor
   operation — unaudited, undocumented, and dependent on platform access for every onboarding, which
   4O §7 classified as unacceptable as the only long-term path if delegation is wanted.

**Approval caveat (required statement):** **No explicit external/client approval for the
`STAFF → ADMIN` lifecycle exists in the repository.** A repository-wide search for
client/stakeholder/sign-off language found no approval of this lifecycle; Batch 4M explicitly
recorded that the final product decision "remains with the client/project owner." `CONFIRMED` here
therefore means: this decision is made by the Batch 4P audit commission on behalf of the project
owner and must be **ratified by the project owner** when implementation is scheduled. No client
consent has been invented.

## 8. First Production ADMIN — PROCESS DEFINED

The first production ADMIN is created by a **trusted operator executing the documented bootstrap
runbook through the existing privileged channel** (Supabase project dashboard / SQL editor, or
equivalently a controlled one-time `psql`/`service_role` script run by the operator from a controlled
environment). This is Model C — the channel the `00043` guard deliberately exempts — chosen because
it adds **zero new attack surface** (4O §18) and needs only documentation to become a real
provisioning story.

The process answers, explicitly:

| Question | Answer |
|---|---|
| **Who performs it?** | A single named, trusted production operator (the project/platform owner or an explicitly delegated operator). Never an application user, never a client-side actor. |
| **Where is it performed?** | In the production Supabase project's privileged surface (dashboard SQL editor) or a controlled operator workstation with direct database access — never via the product UI, never via a public endpoint, never in CI. |
| **What credentials are required?** | Platform-level database-owner credentials (or the service-role key, used server-side only, never client-exposed, never stored in the repo). |
| **How is MFA established?** | The provisioned account enrolls a TOTP factor through the normal app MFA-enrollment flow **before first trusted ADMIN use** (mandatory post-condition, §12). The bootstrap SQL never touches `mfa_enrolled_at` (00063 rejects such writes; the app flow is the only legitimate writer). |
| **How is the operation verified?** | Post-conditions checked and recorded: (a) `SELECT role, is_active FROM profiles WHERE id = <target>` shows `ADMIN`/`true` for exactly the intended account; (b) the target has enrolled MFA; (c) the target's workspace still resolves to `owner_id = <target>`; (d) no other row changed. |
| **How is the result audited?** | The operator inserts one audit row (same transaction as the role update if possible, immediately after otherwise) recording the operator attribution note, target, previous role, new role `ADMIN`, timestamp, and a bootstrap reason — closing the audit gap 4O §16/§18 identified for operator-channel changes. |
| **What happens afterward?** | The account enrolls MFA → performs a first MFA-verified login → is spot-checked for canonical ADMIN operations on its own workspace → the operator confirms no temporary credentials/scripts remain (§20 runbook steps 7–12). |

**Mechanisms evaluated (none executed):**

| Mechanism | Verdict |
|---|---|
| Supabase dashboard / manual operator action (SQL editor or dashboard role edit) | ✅ **Selected** — simplest, zero new surface, matches today's reality; becomes acceptable once documented with audit + MFA post-conditions. |
| Trusted SQL / operator procedure (runbook script) | ✅ **Selected as the documented form of the above** — the runbook (§20) fixes the exact statements and post-checks. |
| Deployment-time bootstrap (migration fires in prod) | Rejected — a migration that grants ADMIN is itself a target and must not fire in dev/CI/copy paths; violates the dev/prod separation (§10). |
| One-time provisioning script (service_role, server-side, controlled environment) | Acceptable as an operator *transport* for the same statements; the service-role key must never be client-exposed and the script must be single-run and removed afterward. |
| One-time bootstrap token | Rejected — overkill for a single-admin personal-ERP product; becomes its own attack surface (4O §18). |
| In-product bootstrap RPC ("first user becomes ADMIN") | **Forbidden** — equivalent to Model A self-promotion (4O §5). |

## 9. Bootstrap Security Requirements — MINIMUM DEFINED

No bootstrap mechanism is created. These are the minimum requirements any future bootstrap must
satisfy, derived from 4O §13/§18/§20:

1. **Trusted operator identity** — a named, accountable human; operator actions attributable in the
   audit note; no shared/anonymized operator accounts.
2. **Strong authentication** — the operator authenticates to the platform (Supabase account with its
   own MFA enabled); the database-owner credentials are never shared via chat/email.
3. **MFA enrollment (post-condition)** — the provisioned ADMIN must enroll MFA before first trusted
   use; bootstrap without this post-condition is incomplete.
4. **Service-role protection** — the service-role key (if used) stays server-side/secret; never in
   client bundles, never committed, never logged.
5. **Secret handling** — no secrets in the repository, migrations, or seed files; operator secrets
   live in a controlled secret store; rotate any credential used during bootstrap afterward.
6. **Least privilege** — use the narrowest statement possible: a single conditional
   `UPDATE profiles SET role='ADMIN' WHERE id=<target>` (plus audit row); no broad grants, no
   policy edits, no trigger changes, no column other than `role`.
7. **One-time use** — bootstrap statements/scripts are single-run and removed afterward; no
   persistent "provisioning script" is left on any machine or in the repo.
8. **Verification** — explicit post-condition checks (role, is_active, MFA enrollment, owner
   isolation, absence of collateral changes) recorded before the operation is declared complete.
9. **Auditability** — one audit row for the bootstrap event (actor note, target, previous role, new
   role, timestamp, reason); the operator channel's historic audit gap is closed by convention.
10. **Accidental re-bootstrap prevention** — the statement is conditional on the target currently
    being STAFF (or having no profile row) so a re-run is a no-op/rejection, never a silent re-grant;
    re-running against an existing ADMIN must not be treated as a fresh grant.
11. **Rollback/recovery** — the inverse operation (single-column `role='STAFF'` write, audited) is
    documented in the same runbook; because `owner_id` is immutable and RLS untouched, rollback is
    a pure role write with no data consequences.
12. **Dev/prod separation** — bootstrap is never shipped as seed data or as an auto-running
    migration (§10); `00027`'s seed guard remains untouched.

---

## 10. Production vs Development — SEPARATED

| Axis | **Development** (local/dev only) | **Production** (real-world) |
|---|---|---|
| ADMIN creation | `supabase/seed/seed.sql` (creates the dev admin profile), `supabase/seed/demo_seed_expansion.sql` (binds to the seeded admin `…0001` for demo data), applied locally against the dev database. | Documented operator runbook (§8/§20) via the privileged channel. |
| Guard mechanism | `00027_seed_guard.sql` — dev seed safety guard blocks non-dev seed execution; **must remain exactly as is**. | The `00043`/`00063` guard's privileged exemption — used only by the operator. |
| Repeatability | Seeds are idempotent, GUC/environment-gated, freely re-runnable. | Single-run, verified, audited, then cleaned up. |
| Audit | Not required (dev convenience). | Mandatory audit row per §8. |
| Credentials | Dev-only throwaway accounts. | Platform-owner credentials from a controlled secret store; rotated after use. |

**Hard rule:** development seed data is **never** the production bootstrap. Seeded ADMIN accounts,
`demo_seed_expansion.sql`'s admin binding, and any future seed convenience are **development-only
mechanisms** that must remain development-only:

- `supabase/seed/seed.sql` — local dev ADMIN profile creation (kept only by the `00027` guard).
- `supabase/seed/demo_seed_expansion.sql` — demo-data expansion bound to the seeded dev admin.
- `supabase/seed/demo_documents.ps1`, `demo_cleanup.sql`, `demo_verify.sql` — demo-data tooling.
- Any hypothetical seed-like "make me admin" path shipped to production is **forbidden** — it would
  be equivalent to Model A self-promotion (4O §5/§17).

Production must never run the seed path, and the `00027` guard must never be weakened to allow it.

## 11. ADMIN Loss / Break-Glass — RESOLVED (process defined; nothing created)

Resolves 4O's finding: `NO DOCUMENTED PRODUCTION ADMIN BREAK-GLASS PATH FOUND`.

**Intended production recovery process when all ADMIN accounts are unavailable:**

```text
Trusted operator recovery via the platform/database-administrator privileged channel,
executed as the documented manual promotion/demotion runbook (the same operator channel
as §8, documented in §20), with mandatory post-conditions:
  1. A specific target account is identified and its identity verified out-of-band
     with the account owner.
  2. The operator performs a single-column role write (ADMIN → STAFF demotion or
     STAFF/ADMIN promotion as the scenario requires) via the privileged channel.
  3. One audit row records the break-glass event (operator note, target, roles,
     timestamp, incident reference).
  4. MFA post-condition: the recovered/re-provisioned account enrolls (or re-enrolls)
     MFA before first trusted ADMIN use.
  5. An incident note documents cause, scope, and any credential rotation performed.
```

| Category considered | Decision |
|---|---|
| Trusted operator recovery | ✅ **Selected** — the only mechanism that works when the last ADMIN is gone (an "ADMIN promotes" model cannot help once no ADMIN exists; 4O §19). |
| Database/platform administrator recovery | ✅ **Selected** — this *is* the operator channel (Supabase dashboard/SQL editor); formalized in the runbook rather than left ad-hoc. |
| Documented manual promotion | ✅ **Selected** — the runbook (§20) documents the exact statements and post-checks; documentation is what converts "technically possible" (4O §19) into a real break-glass path. |
| Secondary emergency ADMIN | **Recommended policy:** keep ≥ 2 active ADMINs per production deployment so single-ADMIN loss is recoverable in-product via §5 promotion. Not a separate hidden account (hidden recovery accounts violate auditability). |
| Automated/self-service break-glass | **Forbidden** — any self-service "recover my ADMIN" flow is a Model-A-class escalation hole (4O §19). |
| Recovery via MFA reset | **Forbidden in-product** — MFA reset is account-takeover-enabling; factors are platform-managed and only the operator/platform channel may ever touch them. |

**No mechanism is created, no recovery account is created, no credentials are exposed.** The
deliverable is that the runbook (§20) *must* include this procedure when written.

---

## 12. MFA Bootstrap — FIRST-ADMIN MFA LIFECYCLE DEFINED

```text
account provisioned (operator, privileged channel; role=ADMIN, mfa_enrolled_at=NULL)
      ↓
MFA enrollment   (target logs in; normal app MFA-enrollment flow sets mfa_enrolled_at —
                  the only legitimate writer; DB guard 00063 rejects every other write)
      ↓
MFA verification (first ADMIN session passes the factor challenge; app layer per-request)
      ↓
ADMIN operational access (ADMIN routes unlock; canonical operations verified, §8)
```

**Determination: an account MAY become ADMIN before MFA enrollment — as the documented bootstrap
exception only.** The security condition that makes this acceptable:

- The gap is **inert, not exploitable**: the app layer already fails closed — ADMIN routes are
  MFA-gated (`mfa_enrolled_at` required + session verification), so a provisioned-but-unenrolled
  ADMIN can log in, enroll, and do nothing else of consequence. A stolen *password* of such an
  account still cannot operate ADMIN routes without the factor.
- The gap is **time-bounded and process-enforced**: enrollment before first trusted use is a
  mandatory runbook post-condition (§8, §20 step 5), verified by the operator before completion.
- The gap is **not closable any other way**: enrollment requires the account owner's interactive
  TOTP setup, which cannot be performed by SQL. Forging `mfa_enrolled_at` via SQL is both rejected
  by the DB guard (00063) and forbidden by this contract.
- **No permanent gap**: if the post-condition is never met, the account simply remains
  non-operational (fail-closed) and the operator demotes/removes it.

For subsequent (stage-1) promotions, no such exception exists: target enrollment is required at
promotion time (§13).

## 13. ADMIN Promotion MFA — CONTRACT CONFIRMED

The previously designed requirement (4O §8) **remains the intended contract**:

### Promoter
- **Authenticated** — valid session bound to a human `auth.uid()`; never anon; never key-only
  service transport without a bound actor.
- **MFA enrolled** — `profiles.mfa_enrolled_at` is set (server-checkable stored state).
- **Session MFA verified** — the promoter's *current session* has recently passed a factor
  challenge, enforced the same way the app layer already enforces ADMIN assurance
  (`lib/server/mfa.ts` / `proxy.ts` pattern) before the RPC is invoked. Enrollment alone is
  insufficient: a stolen session that completes enrollment once must not qualify.

### Target
- **Authenticated account exists** — profile row present, `is_active = true`, email confirmed
  (defense-in-depth over signup enforcement).
- **MFA enrollment requirement satisfied before ADMIN activation** — `mfa_enrolled_at` set at
  promotion time; the invariant "every ADMIN has a verified factor" is preserved. Requiring
  recent *verification by the target* is deliberately not required (the target is not the session
  performing the action — 4O §8).

Not modified in this batch: no MFA mechanism, no factor, no enrollment state, no challenge flow.

---

## 14. Promotion Audit — MINIMUM EVENT DEFINED (nothing recorded)

A future `STAFF → ADMIN` promotion **must** produce one audit event **in the same transaction** as
the role write (codebase convention: audit-in-transaction, per 00012/00013 financial functions and
`lib/repositories/audit.repository.ts`):

| Field | Source |
|---|---|
| Actor | `auth.uid()` of the promoter (for the stage-0 operator bootstrap, the attribution is the operator note in the reason/context field) |
| Target user | The promoted profile id |
| Previous role | `'STAFF'` — read within the transaction, never assumed |
| New role | `'ADMIN'` |
| Timestamp | Row default (`now()`), consistent with existing audit rows |
| Reason/context | Optional length-capped RPC argument stored as data; request/session metadata **only where the existing audit infrastructure already captures it** (e.g. user agent/IP if the repository does) — no new collection is invented |

Rejection events (unauthorized actor, self-promotion attempt, ineligible target) are
**recommended-but-optional** for the implementation batch to decide. No audit record is created in
this batch.

---

## 15. ADMIN Revocation — NEEDED, DECOMPOSED

**Determination: production needs an `ADMIN → STAFF` revocation path** (off-boarding, mistake
recovery, compromise response). Constraints:

- **Audited identically to promotion** (same event shape, §14, with previous/new role inverted).
- **Authorized identically**: never self-demote below the last-ADMIN floor silently; performed by
  an authorized ADMIN or the operator runbook.
- **Fixed direction within the mechanism**: the demotion mechanism is as narrow as promotion.
  Note the existing asymmetry (4O §9): an active ADMIN may already change their **own** role via the
  direct own-row UPDATE — the future mechanism should channel demotion through the audited path
  rather than leave the un-audited direct route as the only option; if demotion is not implemented
  in the first batch, the direct route must be documented.

The four related capabilities are **independent and never combined automatically**:

| Capability | What it changes | Coupled to others? |
|---|---|---|
| **Role revocation** (`ADMIN → STAFF`) | `profiles.role` only | Never |
| **Account disablement** (`is_active = false`) | `profiles.is_active` only — separate decision (4O §6), impossible in-app on others today | Never |
| **MFA reset** | Platform-managed factors; DB-rejected for in-app actors (00063) — operator/platform channel only | Never |
| **Ownership transfer** | Structurally impossible between users (`00021` owner-id immutability); the existing `transfer_ownership` RPC moves BMR ownership only **within** one user's data | Never |

## 16. Compromised ADMIN — OPERATIONAL RESPONSE DEFINED (nothing executed)

If an ADMIN account is compromised (stolen session, phished credentials, lost device, malicious
insider), the response decomposes along §15's independent axes:

| Question | Answer |
|---|---|
| **Who can revoke ADMIN?** | Another active ADMIN (via the audited demotion path once implemented) or the trusted operator (privileged channel / runbook, §11). A compromised ADMIN cannot protect itself by self-demoting an attacker's account; audit rows (§14) are the detection surface for abuse. |
| **Who can disable the account?** | The trusted operator only (`is_active = false` via the privileged channel) — disablement of another user is impossible in-app today (4O §6) and remains a separate, operator-held capability. |
| **Who can recover ownership?** | Nobody needs to: ownership never changed. `owner_id` is immutable (00021); the compromised ADMIN's workspace data remains theirs, untouched by any response action. No recovery/transfer step exists or is needed. |
| **Who can restore access?** | The trusted operator (§11 break-glass): role re-grant and/or platform-side credential/factor reset, followed by mandatory MFA re-enrollment before trusted use. MFA reset itself is platform-channel-only (§15). |

Response sequence (conceptual, not executed): demote or disable the compromised account →
rotate affected credentials → review the audit log for promotions/mutations performed during the
compromise window → re-provision a clean account via §8 with MFA post-condition → record an
incident note in the audit trail.

---

## 17. Multiple ADMIN Accounts — SUPPORTED, ISOLATION CONFIRMED

**Determination: yes, the product supports simultaneous ADMINs.** Nothing in the schema limits
`profiles.role = 'ADMIN'` to one row (the dev database already holds 4 ADMIN profiles — 4O §1.11),
and the architecture's guarantees are per-user, not per-role-count.

**Why multiple ADMINs do not create shared ERP data:**

- Business RLS predicates are `owner_id = auth.uid()` — the *reader's* identity, not their role.
  ADMIN A's token yields `owner_id = A` predicates; ADMIN B's token yields `owner_id = B`; no policy
  contains a `role` term (4O §2, verified live).
- `owner_id` is immutable per row for every actor (00021), so no ADMIN can move another's rows into
  their own workspace.
- Promotion writes only `profiles.role`; it never touches business tables (4O §15), so no promotion
  or demotion can change what any workspace contains.

Confirmed mapping:

```text
ADMIN A → owner_id A   (sees only A's workspace)
ADMIN B → owner_id B   (sees only B's workspace)
ADMIN C → owner_id C   (sees only C's workspace)
```

Multiple ADMINs *do* increase the count of MFA-privileged accounts — mitigated by §13 (every ADMIN
MFA-enrolled), §14 (every promotion audited), and §15 (revocation available). The §11
"keep ≥ 2 ADMINs" policy intentionally relies on this support.

---

## 18. ADMIN Promotion Boundary — WHAT MAY AND MAY NOT CHANGE

```text
ALLOWED to change by a future promotion:
  profiles.role                    (single column, single row, fixed value 'ADMIN')

MUST NOT be changed by promotion (and is structurally/contractually blocked):
  owner_id                         — immutable for every actor (00021)
  business rows                    — promotion performs zero business-table access (4O §15)
  RLS                              — no policy created, altered, or broadened (4O §14)
  permissions outside the role transition — no new grants/policies ride along;
                                     RPC grants are limited to EXECUTE for `authenticated`
  MFA enrollment state             — mfa_enrolled_at writes rejected even in privileged app
                                     context (00063); enrollment stays with the app flow
  another user's business data    — no read, no write, no visibility change; the promoted
                                     user's token still yields only their own owner_id data
  is_active                        — orthogonal flag, never modified by promotion (4O §10)
  auth.users rows                  — promotion never touches the auth schema
```

---

## 19. Product Copy / UX Contract — CONCEPTUAL ONLY (no UI modified)

Future UX **must communicate** (wording is up to the implementation batch; the semantics below are
the contract):

| Surface | Required communication |
|---|---|
| STAFF status | The user's account is active and is a personal workspace; role shown as STAFF. |
| Why ADMIN access is unavailable | Business/financial operations are unavailable until the account is authorized as ADMIN — phrased as "not yet authorized", never as an error or a lock-out. |
| How promotion is requested/authorized | A clear, human path: contact the operator/administrator; no self-service promotion affordance of any kind (no button, no API, no "request role" that implies self-grant). |
| MFA requirements | STAFF: MFA optional but recommended (and required before promotion). ADMIN: MFA enrollment and periodic session verification required. |
| What ADMIN status means | Full operation of **your own** workspace — nothing more. |
| No implication of shared/company-wide access | Never imply "team", "organization", "company data", or that any ADMIN can see another user's data. There is no shared dataset (executable spec: `security_rls_test.sql:15-17`). |

Additionally: promotion/demotion confirmations should state explicitly that ownership and existing
data are unaffected (§18), and the directory surface used for promotion remains the read-only
`v_profile_directory` grade (id, full_name, role, is_active — 00052/00053).

## 20. Production Runbook Requirements — CONCEPTUAL OUTLINE (not executed)

The operator runbook (bootstrap §8 and break-glass §11) must contain, at minimum:

1. **Preconditions** — production Supabase project access; operator identity recorded; target
   account exists (or will be created via normal signup); maintenance/communication plan; the
   statements below are the only authorized statements for this procedure.
2. **Identify trusted operator** — a named individual; platform account with its own MFA; no
   shared credentials.
3. **Identify target account** — by primary key (UUID) from `profiles`/`v_profile_directory`;
   confirm `role = 'STAFF'`, `is_active = true`, email confirmed; record the id.
4. **Verify target identity** — out-of-band confirmation with the account owner (separate channel
   from any request that triggered the promotion); for break-glass, two-person verification if
   available.
5. **Establish MFA** — the target logs in and completes TOTP enrollment via the app flow
   (bootstrap) / enrollment is confirmed present (promotion); for break-glass with lost factors,
   platform-side factor reset followed by re-enrollment.
6. **Perform bootstrap/promotion** — the single conditional role write
   (`UPDATE profiles SET role='ADMIN' WHERE id=<target> [AND role='STAFF' AND is_active]`) via the
   SQL editor or a controlled server-side script; audit row inserted (§14/§8).
7. **Verify role** — `SELECT role, is_active FROM profiles WHERE id=<target>` returns
   `ADMIN`/`true` for exactly the intended account; no other row changed.
8. **Verify MFA** — `mfa_enrolled_at` is set via the app flow; the target completes an
   MFA-verified login.
9. **Verify owner isolation** — the target's workspace resolves to `owner_id = <target>`;
   spot-check that no business row of another user is reachable with the target's session.
10. **Verify canonical ADMIN operations** — the target performs one representative canonical
    operation (e.g. create a property/customer) on their own workspace and one MFA-gated ADMIN
    route loads correctly.
11. **Record audit evidence** — audit row present with actor attribution (operator note for
    stage 0), target, roles, timestamp, reason/incident reference; screenshot/log excerpt archived
    per project convention.
12. **Secure/remove temporary credentials** — rotate any platform/service credential used; delete
    any one-time script; confirm nothing was committed to the repo; confirm `.env.local` untouched.
13. **Recovery procedure** — the §11 break-glass process, the inverse single-column role write, and
    the "≥ 2 active ADMINs" policy reference.

---

## 21. Product Decision Matrix

| Decision | Proposed answer | Evidence | Status |
|---|---|---|---|
| New signup role | STAFF | Batch 4N/4O; `00062_signup_default_role_staff.sql` | **CONFIRMED** (implemented; unchanged) |
| Self-promotion | No | Batch 4O §5 (guard `00043`/`00063` + live escalation test) | **CONFIRMED — PROHIBITED** |
| ADMIN promotion (`STAFF → ADMIN` as product contract) | ADMIN-authorized promotion workflow adopted | Batch 4O + 4P (§5–§7 of this report) | **CONFIRMED** (no client sign-off in repo — owner ratification required) |
| Promotion authority | Option D (hybrid): operator bootstrap for first ADMIN, then any active MFA-verified ADMIN may promote | Batch 4O §4/§22 + 4P §6 | **CONFIRMED** |
| Ownership change | No | Batch 4O §15; `00021` owner-id immutability | **CONFIRMED** |
| Cross-user data access | No | Batch 4O §2/§15; `00022` owner-scoped RLS | **CONFIRMED** |
| First ADMIN bootstrap | Trusted operator via documented runbook over the existing privileged channel (dashboard/SQL editor), with audit row + MFA-enrollment post-condition | 4O §18 + 4P §8–§9 | **CONFIRMED** (runbook itself to be written at implementation) |
| MFA requirement | Promoter: enrolled + session-verified. Target: enrolled before ADMIN activation. Bootstrap exception: first ADMIN enrolls before first trusted use | Batch 4O §8 + 4P §12–§13 | **CONFIRMED** |
| Break-glass | Documented trusted-operator/platform recovery via the privileged channel; ≥ 2 ADMINs policy; no self-service or automated path | 4O §19 + 4P §11 | **CONFIRMED** (process defined; mechanism already exists) |
| ADMIN revocation | `ADMIN → STAFF` needed; audited; role/disable/MFA-reset/ownership kept independent | 4O §6/§9 + 4P §15 | **CONFIRMED** (capability; implementation optional/deferred) |

## 22. Implementation Contract — FUTURE SCOPE (nothing implemented)

With the product decisions resolved (§21) and the security design complete (4O), the future
implementation batch ("promotion, stage 1" + documentation) is scoped as follows (per 4O §23,
ratified here):

| Component | Needed? | Scope |
|---|---|---|
| Migration | Optional only | Solely for the performance nicety `profiles(role, is_active)` index — object additions only; no policy/guard/constraint edits. Otherwise none. |
| Dedicated promotion RPC (SECURITY DEFINER function) | **Yes** | One fixed-direction `STAFF → ADMIN` transition per 4O §12–§14: `postgres`-owned, pinned `search_path`, in-function authorization as first statements (active ADMIN actor, `auth.uid()`-bound, self-target rejection), typed fail-closed errors, single-row conditional update, `REVOKE` from `public, anon` / `GRANT` to `authenticated`. |
| Authorization check | **Yes** | Inside the RPC (load-bearing) — never rely on the guard trigger as backstop; mirrored in the service/Server Action layer for UX. |
| MFA/session verification | **Yes** | Promoter session MFA-verified before invocation (app layer, existing `lib/server/mfa.ts` pattern); target enrollment checked in-function. |
| Role transition | **Yes** | Single column, single row, fixed target value `'ADMIN'`; concurrency-safe (`WHERE role='STAFF'` + affected-rows check). |
| Audit event | **Yes** | One row per §14, same transaction as the role write; rejection logging optional. |
| Service layer | **Yes** | Thin wrapper invoking the RPC with the promoter's session; no `service_role` key; typed errors surfaced. |
| Repository layer | Optional | Only if audit is written app-side — DB-side audit-in-transaction is recommended, making this unnecessary. |
| Server Action | **Yes** | Transport + promoter MFA-session check; never the authorization boundary; never holds service credentials. |
| Minimal UI | **Yes** | Directory picker from read-only `v_profile_directory` + single confirm action; §19 copy contract; no role-edit fields anywhere. |
| Tests | **Yes** | Replicate `profile_self_escalation_test.sql` rigor: self-target rejection, non-ADMIN rejection, inactive/missing/already-ADMIN targets, MFA gates, idempotency/concurrency, audit-row presence, zero business-row impact. |
| Documentation | **Yes** | The §20 operator runbook (bootstrap + break-glass) and this decision record. |

**Explicitly NOT needed (must not be built):** any RLS policy change; any broadening of
`profiles_update_self`; changes to `require_admin()` or `is_admin()`; changes to the
`00043`/`00063` guard triggers; changes to `handle_new_user()` or the STAFF default; any MFA
mechanism change; ownership-transfer machinery; new audit tables or columns; a super-ADMIN tier or
designated-provisioner schema; an in-product bootstrap RPC; a self-service or automated break-glass
path; seed changes; a persistent provisioning script.

---

## 23. Security Non-Negotiables — HARD REQUIREMENTS FOR FUTURE IMPLEMENTATION

1. **No self-promotion** — `target_id = auth.uid()` rejected unconditionally, in-function.
2. **No RLS weakening** — zero policy changes; `profiles_update_self` stays `id = auth.uid()`.
3. **No direct client role update** — `role` is never accepted as client input; the mechanism *is*
   the fixed transition.
4. **No ownership transfer** — promotion touches only `profiles.role`; `owner_id` immutability
   (00021) untouched and unrelied-upon for behavior change.
5. **No cross-owner access** — zero business-table reads/writes in the promotion path.
6. **No MFA bypass** — promoter enrolled + session-verified; target enrolled; no flow may clear or
   forge `mfa_enrolled_at` (00063 stands).
7. **No service-role exposure** — service keys never reach the client; a bound human actor is
   required for promotion transport.
8. **Fixed-direction promotion** — `STAFF → ADMIN` only; no client-supplied role value; demotion is
   a separate audited capability if implemented.
9. **Explicit authorization** — active ADMIN actor (`role='ADMIN'`, `is_active=true`),
   `auth.uid()`-bound, checked as the RPC's first statements.
10. **Audited transition** — one audit row in the same transaction; failures write nothing.
11. **Transactionally safe role change** — conditional update + affected-rows check; no partial
    writes; concurrent promotions cannot double-record a transition.
12. **Production bootstrap separated from dev seed mechanisms** — no seed path in production;
    `00027` guard untouched; no auto-running bootstrap migration.

Additional non-negotiables discovered in this audit:

13. **Fail-closed typed errors** — every gate rejects with a specific typed error; never "success
    with weaker checks".
14. **SECURITY DEFINER hygiene** — `postgres` owner, pinned `search_path`, grants `REVOKE`d from
    `public`/`anon`, `EXECUTE` for `authenticated` only (4O §13).
15. **Least-privilege scope** — exactly one column of one row; `is_active` never modified by
    promotion; disablement/MFA-reset remain separate operator-held capabilities.
16. **No automated or self-service break-glass** — recovery is operator-runbook-only (§11).
17. **Runbook-first operations** — the bootstrap/break-glass runbook (§20) must exist before any
    production ADMIN is provisioned or promoted in production.
18. **Audit the operator channel** — even stage-0 privileged operations insert an audit row,
    closing the historic unaudited-operator gap (4O §16/§18).
19. **Bootstrap idempotence** — re-running bootstrap against an existing ADMIN is a no-op/rejection,
    never a fresh grant (§9.10).

## 24. Final Product Decision

### Product lifecycle

```text
CONFIRMED:  new signup → STAFF (00062) → authorized promotion → ADMIN → full owner/operator ERP
```

The lifecycle is adopted as the official product contract. It requires no change to signup, RLS,
`require_admin()`, ownership, MFA, or the mutation architecture — it names the transition the
system already reserves a privileged channel for and adds the audited successor mechanism (4O §12).

### Promotion authority

```text
PROMOTION AUTHORITY = Option D (hybrid).
Stage 0: trusted production operator provisions the FIRST ADMIN via the documented runbook
         over the existing privileged channel.
Stage 1: thereafter, any active ADMIN with an MFA-enrolled, session-MFA-verified profile may
         promote an eligible STAFF via the dedicated fixed-direction promotion RPC.
```

### Self-promotion

```text
PROHIBITED
```

No compelling evidence to the contrary exists; 4O §5 establishes that a self-promotion path would be
a privilege-escalation vulnerability, and the live guard/RLS/tests enforce the prohibition.

### First production ADMIN

A named, trusted production operator provisions it via the documented runbook (§20) using the
existing privileged channel (Supabase dashboard / SQL editor, or a controlled one-time server-side
script): a single conditional role write on the target profile, an audit row, verified
post-conditions (role, MFA enrollment, owner isolation), credential rotation, and a mandatory
MFA-enrollment-before-first-trusted-use post-condition. No in-product bootstrap path, no
deployment-time migration, no seed-based provisioning (§8–§10).

### MFA

- **Bootstrap:** the first ADMIN may be provisioned before MFA enrollment (documented exception);
  the account is non-operational until enrollment (app layer fails closed), and enrollment before
  first trusted use is a mandatory, operator-verified runbook post-condition (§12).
- **Promotion:** promoter must be authenticated, MFA-enrolled, and session-MFA-verified; the target
  must have MFA enrolled before ADMIN activation (§13).

### Ownership

```text
Promotion does not transfer ownership.
```

`owner_id` remains the target's own `auth.uid()` before and after promotion; it is structurally
immutable for every actor (`00021`).

### Cross-user access

```text
Promotion does not grant cross-user business-data access.
```

The promotion path touches exactly one column of one `profiles` row and zero business tables; all
RLS remains `owner_id = auth.uid()` (`00022`), unchanged.

### Break-glass

The intended recovery process for "all ADMIN accounts unavailable" is trusted-operator /
platform-administrator recovery through the documented runbook (§11, §20 step 13): identity
verification out-of-band, a single audited role write via the privileged channel, MFA
re-enrollment before trusted use, credential rotation, and an incident note. A "keep ≥ 2 active
ADMINs" policy is adopted so single-ADMIN loss is recoverable in-product. No automated or
self-service break-glass path is permitted.

### Final status

```text
READY FOR IMPLEMENTATION
```

Both decisions Batch 4O declared unresolved are now resolved by this audit: (1) the product contract
is officially `STAFF → ADMIN` with Option-D promotion authority, and (2) the first-production-ADMIN
bootstrap is a documented operator runbook over the existing privileged channel. All security
engineering prerequisites were already complete (4O). **Caveat (stated, not invented):** no explicit
external/client approval for this lifecycle exists in the repository — Batch 4P's commissioning
constitutes the project owner's decision authority, and formal ratification should accompany the
implementation kickoff. The runbook document itself (§20) is part of the implementation batch's
deliverables, not a remaining design dependency.

## 25. Final Verification

Run during this batch (final check): `git status --short` — result:

- Branch: `master`, HEAD `20f1e2130d9ad904aa152e24f6a5950f3992028a` — **unchanged** from the start
  of this batch (no commit/reset/restore/stash/clean/checkout/switch performed).
- The only artifact attributable to this batch is the **untracked** directory `tests/batch4p/`
  (this report). The working tree contains 191 status entries (modified/deleted/untracked files),
  all of which pre-date Batch 4P — left by earlier batches (4A–4O and prior work); none was
  created, modified, or reverted by Batch 4P.

Checklist:

| Check | Result |
|---|---|
| No application files modified | ✅ (no tracked file touched by this batch) |
| No UI modified | ✅ |
| No schema modified | ✅ (file reads + `git status` only; no DB access at all) |
| No migration modified | ✅ |
| No RPC modified | ✅ |
| No RLS modified | ✅ |
| No auth modified | ✅ |
| No MFA modified | ✅ |
| No roles changed | ✅ |
| No accounts created | ✅ |
| No promotion performed | ✅ |
| No database rows modified | ✅ |
| No secrets exposed | ✅ |
| No privileged SQL executed | ✅ |
| No seed changes | ✅ |
| No `.env.local` change | ✅ |
| No Git mutations | ✅ |

**Batch 4P is complete.** It produced exactly one artifact: this report
(`e:\real-estate-management-system\tests\batch4p\REPORT.md`), containing the 25 sections above —
the explicit product/process decision record that converts Batch 4O's remaining uncertainties into
`READY FOR IMPLEMENTATION`. Per the batch charter, work stops here: the promotion implementation
has NOT begun, no first ADMIN has been created, no account has been promoted, signup,
`handle_new_user()`, `require_admin()`, RLS, and MFA are untouched, and no bootstrap RPC or
break-glass mechanism has been created. No further batch is started automatically.