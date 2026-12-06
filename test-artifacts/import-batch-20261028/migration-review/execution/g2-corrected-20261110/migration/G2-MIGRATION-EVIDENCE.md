# G2 migration evidence — `00087_import_identity_and_booking_safety`

**Scope: forward migration only. `00086` was not edited. The real batch was not approved or applied.**

## 1. Forward migration

| Item | Value |
|---|---|
| File | `supabase/migrations/00087_import_identity_and_booking_safety.sql` |
| Evidence copy | `migration/00087_import_identity_and_booking_safety.sql` |
| Bytes | 56,527 |
| SHA-256 | `D2337BE46E9E08CD183F9FD2C2B2E683C92D4BC8646D08F2A1ED8721AE9E3B5D` |
| Local migration version | `00087` — `import_identity_and_booking_safety` |
| Statement count recorded locally | 25 |

The migration is additive and replaces functions; it does not approve, apply, or mutate `import-batch-20261028`. It makes four changes:

1. Adds `APPLY_CUSTOMERS_ONLY` to the `import_runs.mode` check constraint.
2. Adds `import_records.entity_origin` (`CREATED` / `REUSED`, nullable, constrained) for rollback provenance.
3. Adds identity normalization and `classify_import_customer(owner_id, company_id, payload)`, which returns:
   - `CREATE` when no existing customer matches the identity;
   - `REUSE` only when the phone and identity are compatible, or the full identity matches and the phone is compatible;
   - `HOLD` for a phone/name conflict, a phone/father conflict, a phone/address conflict, an identity match carrying a different phone, a name-only match with no phone, or **multiple matching candidates**.
4. Replaces `preview_import_batch`, `apply_import_batch`, `apply_import_batch_customers_only`, and `rollback_import_batch` so that:
   - a `HOLD` is a blocking preview error;
   - customers-only apply marks held records `DEFERRED` with an explanatory error and no arbitrary customer ID;
   - a multi-plot BOOKING distributes the single account-level booking amount across its property links and preserves the sum;
   - rollback soft-deletes only `CREATED` customers, preserves `REUSED` customers, and cancels every link of a multi-plot booking.

The live function identity and definition hashes are recorded in `migration/migration-state.json`:

| Function | Identity arguments | Definition MD5 |
|---|---|---|
| `import_normalize_identity_text` | `p_value text` | `15bb0e3f23a36592feddc0f44c187bfc` |
| `import_normalize_phone` | `p_value text` | `fdb28e392ae29f2a33f891cfafaa166d` |
| `classify_import_customer` | `p_owner_id uuid, p_company_id uuid, p_payload jsonb` | `e6809c8536b868478bd33a9b9c5e1dff` |
| `preview_import_batch` | `p_batch_id text, p_actor_id uuid` | `020ff3cf8b00052c979656d18ee32da7` |
| `apply_import_batch` | `p_batch_id text, p_actor_id uuid` | `3fde8ce7a07ad570f823f4a7c2b8de60` |
| `apply_import_batch_customers_only` | `p_batch_id text, p_actor_id uuid` | `b58887664d85425fb5d11a70009c0cf9` |
| `rollback_import_batch` | `p_batch_id text, p_actor_id uuid` | `2b4a80bb53888999a8e0d39dd8644cfb` |
| `approve_import_batch` | `p_batch_id text, p_payload_hash text, p_actor_id uuid` | `9030e053b7ca33ccc543e3aecc428fd0` |
| `import_batch_payload_hash` | `p_batch_id text` | `73de4f38438928de621c537b130edbcc` |

## 2. Local application proof

The migration is present in the main local database's migration history:

```text
version | name
00086   | import_apply_gate
00087   | import_identity_and_booking_safety
```

`npx supabase migration list` reports `00087` as both local and remote in the local stack (see `migration-list-local.log`):

```json
{"local":"00087","remote":"00087","time":"00087"}
```

`npx supabase migration up` then reports that nothing remains to apply (see `migration-up-local.log`):

```json
{"applied":[],"message":"Migrations applied","target":{"kind":"local","host":"127.0.0.1","port":54998}}
```

The local database also exposes the new objects:

- `classify_import_customer` exists;
- `import_records.entity_origin` exists (`text`, nullable);
- `import_runs_mode_check` is:

```text
CHECK ((mode = ANY (ARRAY['DRY_RUN'::text, 'APPLY'::text,
  'APPLY_CUSTOMERS_ONLY'::text, 'ROLLBACK'::text])))
```

- `migration/migration-state.json` records the batch as `DRAFT`, 300 records, all approval fields null, and the authoritative hash `fab5007a…`.

## 3. `00086` was not edited

| Item | Value |
|---|---|
| File | `supabase/migrations/00086_import_apply_gate.sql` |
| Evidence copy | `migration/00086_import_apply_gate.sql` |
| Bytes | 36,108 |
| SHA-256 | `4B02DBC56136ACBAD1A2A9CC498D0A54B02592D085BCC93253EDB1BCCE266125` |
| Last modified | `2026-11-09T12:20:32.7471018+06:00` |
| `00087` last modified | `2026-11-10T10:35:19.0809598+06:00` |
| Repository copy equals evidence copy | yes (same SHA-256) |

`migration/migration-file-proof.txt` records:

```text
00086_mtime_precedes_00087_creation=True
repo_00086_sha256=4B02DBC56136ACBAD1A2A9CC498D0A54B02592D085BCC93253EDB1BCCE266125
repo_00087_sha256=D2337BE46E9E08CD183F9FD2C2B2E683C92D4BC8646D08F2A1ED8721AE9E3B5D
git_status_00086=?? supabase/migrations/00086_import_apply_gate.sql
git_status_00087=?? supabase/migrations/00087_import_identity_and_booking_safety.sql
```

Both migration files are untracked in this working tree, so a Git diff cannot establish history. The hash and modification-time proof instead shows that `00086` was last changed on 2026-11-09, before `00087` was created on 2026-11-10, and that the repository copy is byte-identical to the evidence copy.

## 4. Disposable database state

The apply tests ran on `g2_disposable_20261110`, a disposable copy. The migration objects were applied there directly with `psql`; therefore the disposable database has the new schema and functions but **no `schema_migrations` row for `00087`**. This is expected and does not affect the main local database's migration history.

Disposable database checks:

```json
{
  "database": "g2_disposable_20261110",
  "classify_import_customer": true,
  "entity_origin": true,
  "migration_history_00087": 0,
  "run_mode_check": "CHECK ((mode = ANY (ARRAY['DRY_RUN'::text, 'APPLY'::text, 'APPLY_CUSTOMERS_ONLY'::text, 'ROLLBACK'::text])))"
}
```

The disposable apply suite then produced 50/50 passing checks; see `apply-tests/G2-APPLY-TESTS.md` and `apply-tests/g2-apply-tests-output.json`.

## 5. Files

- `migration/00087_import_identity_and_booking_safety.sql` — exact forward migration source.
- `migration/00086_import_apply_gate.sql` — exact unchanged predecessor copy.
- `migration/migration-state.json` — migration history, function hashes, constraint, column and batch state.
- `migration/migration-file-proof.txt` — file sizes, hashes, mtimes, and Git status.
- `migration-list-local.log` — `supabase migration list` output (UTF-16 PowerShell transcript).
- `migration-up-local.log` — `supabase migration up` output (UTF-16 PowerShell transcript).
