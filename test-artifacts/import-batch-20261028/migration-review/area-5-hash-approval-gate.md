# Area 5 — Deterministic payload hash and the final-preview approval gate

Decision (j), APPROVED. Draft: `drafts/00086_import_apply_gate.sql` · Rollback: `drafts/rollback/00086_rollback.sql` · Tests: `drafts/tests/00086_hash_gate_test.sql`

## 1. Current schema and behavior — (A) implemented evidence

| Fact | Reference |
|---|---|
| No approval/hash mechanism exists anywhere (no import layer at all) | catalog search, 0 matches |
| `pgcrypto` is installed (and PostgreSQL ≥ 11 provides builtin `sha256(bytea)`) → deterministic hashing needs no new extension | `supabase/migrations/00001_extensions.sql:6` |
| Destructive-operation authorization precedent: `require_admin()` anti-spoofing contract | `00012_financial_functions.sql:29` |
| Audit write path is `write_audit()` only; client DML on `audit_logs` revoked; row stamped with actor + company, same transaction | `00071_activity_history.sql:108-125` |
| State machine the gate must enforce | `../staging-import-plan.md` §6 (DRAFT → DRY_RUN_OK → APPROVED → IMPORTING → IMPORTED) |

## 2. Proposed behavior

**Canonical payload hash (deterministic, order-stable):**

```
record_line := import_ref || '|' || entity_type || '|' || parent_ref(coalesce '')
             || '|' || source_pages(text) || '|' || flags(text, sorted)
             || '|' || uncertain || '|' || status
             || '|' || payload::text        -- jsonb canonical text (sorted keys, stable)
             || '|' || raw_payload::text
hash        := encode(sha256(convert_to(
                 'IMPORT-BATCH-V1|' || batch_id || E'\n'
                 || string_agg(record_line, E'\n' ORDER BY import_ref, entity_type),
                 'utf8')), 'hex')
```

- `jsonb::text` is canonical (jsonb normalizes key order and whitespace), `ORDER BY import_ref, entity_type` is total for a batch (`import_ref` unique per batch), and the version prefix + field separators make the serialization unambiguous. Same records ⇒ same hash, byte-for-byte, on any run or host.
- The hash covers **everything that could influence apply**: payload, raw payload, flags, uncertainty, entity type, refs. A one-character change anywhere produces a different hash.

**Gate (all server-side, in one RPC each):**

1. **Preview** (`preview_import_batch`, area 4): returns every record with its exact payload + the computed hash. This document *is* the artifact presented to you for G2.
2. **Approve** (`approve_import_batch`): ADMIN-only; requires batch state `DRY_RUN_OK` (zero blocking errors); writes `approved_payload_hash`, `approved_by`, `approved_at` on the batch, then writes an audit row containing the hash. **Approval is of a specific hash, not of a batch label.**
3. **Apply** (`apply_import_batch`): ADMIN-only; requires state `APPROVED`; recomputes the hash over the *current* record set inside the apply transaction and **refuses with an explicit stale-approval error if it differs from `approved_payload_hash`**. Any payload change after approval therefore invalidates the approval — the batch must be re-validated, re-previewed, and re-approved. (Defense in depth: the staging RPCs also refuse to modify a record once the batch left `STAGED`, and direct DML is revoked — so reaching a hash mismatch requires an out-of-band write, which is exactly the situation the gate must catch.)
4. **Retry-safe:** the hash check, advisory lock, per-record skips, and single-transaction semantics come from area 4; this migration adds only the hash verification step on top.
5. **Approval history:** every approve/apply/rollback attempt (success or refusal) writes an audit row — decision (i)'s per-operation audit trail; the audit chain itself is immutable by the existing design.

**What invalidation looks like:** payload changed after approval → apply refuses (`stale approval: recomputed hash does not match approved hash`), batch state unchanged (`APPROVED`), audit row records the refusal; an ADMIN re-runs dry-run (which may re-open the batch to `DRAFT` if records were legitimately edited) and you re-approve a new hash. There is no path by which changed data is applied under an old approval.

## 3. Exact affected objects

- **Columns added to `import_batches`** (by 00086): `approved_payload_hash text`, plus the existing `approved_by`/`approved_at` are populated only by `approve_import_batch`.
- **New RPCs:** `approve_import_batch(p_batch_id, p_payload_hash, p_actor_id)` — double-checks the supplied hash equals the computed one (the approver confirms the exact preview they saw); `apply_import_batch(p_batch_id, p_actor_id)` — hash re-verification + area-4 apply; `rollback_import_batch(p_batch_id, p_actor_id)` — refusal-safe reverse-order deletion (area 4 §2).
- **No existing object changes.** No RLS policy change beyond area 4's staging tables. `write_audit`, `require_admin`, `current_company_id` are consumed, not modified.
- **Application/UI:** the approve action must display the preview hash it submits (staging plan §8: "the UI/driver must show the preview hash it is approving"). Specified now, built after G1.

## 4. Dependency and existing-data analysis

- Purely additive, depends only on area 4's tables. No existing data is read.
- The hash binds to `batch_id 'import-batch-20261028'`; a future re-extraction with a different source PDF is a different batch and a different hash — nothing about approval carries over.
- Held decisions (a, b, c, d) are enforced *through* the gate: their records cannot pass dry-run, so they can never enter an approved payload — the approval artifact covers only resolvable records, exactly as decision record §3 requires.

## 5. Ordering and rollback

Position: fifth and last. Full script: `drafts/rollback/00086_rollback.sql`.

- **Rollback is always safe:** drop the three RPCs and the two gate columns; the batch tables and staged rows remain (area 4's rollback handles those). No irreversibility of any kind — this layer stores no business data.
- After G2 approval, "rolling back" an *approval* is the explicit `batch → DRAFT` re-open (audited); an approved-then-imported batch is never silently un-approved.

## 6. Regression tests

Draft suite `drafts/tests/00086_hash_gate_test.sql` (12 assertions):
- **Determinism:** hash computed twice, and computed by two different sessions/orderings of insertion, is identical; changing one character in one payload changes the hash.
- **Gate:** apply on `DRAFT`/`DRY_RUN_OK` refused; apply with a mismatched hash refused and audited as a refusal; approve requires `DRY_RUN_OK`; approve with a hash different from the computed preview refused (approver must confirm the exact artifact).
- **Invalidation:** simulate a post-approval payload change via a trusted-infra write (the only possible channel) → apply refuses with the stale-approval error; batch stays `APPROVED`; refusal audited; after legitimate re-open → re-validate → re-approve → apply succeeds.
- **Authorization:** staff refused approve/apply/rollback (RPC gate + revoked DML + RLS); anon refused.
- **Audit integrity:** every gate event appears in `audit_logs` with actor, action, hash in `new_values`; direct `audit_logs` writes still denied.
- Existing suites unchanged (`company_isolation_test.sql`, `security_rls_test.sql`, `batch4z_staff_invitations_test.sql` run as-is).

## 7. Evidence classification

- **(A) Verified:** hashing primitives available (00001, pg15 builtin `sha256`); `require_admin`/`write_audit` contracts read in full; state machine from the approved staging plan; the jsonb canonical-text property is a documented PostgreSQL guarantee (jsonb stores a normalized representation; `::text` output is deterministic for a given value).
- **(B) Automated results:** none yet — draft suite never executed; existing suite not re-run this session.
- **(C) Untested assumptions:** (1) `string_agg(... ORDER BY ...)` + `jsonb::text` yields byte-identical results across runs in this environment — verified by the determinism assertions at Docker-run time before any real approval; (2) the trusted-infra simulation in the invalidation test is the only realistic mutation channel (RLS + revoked DML + RPC preconditions are the other three layers) — asserted by the authorization tests; (3) hash length/verification cost on ≤ 200 records is negligible (trivial volume).
