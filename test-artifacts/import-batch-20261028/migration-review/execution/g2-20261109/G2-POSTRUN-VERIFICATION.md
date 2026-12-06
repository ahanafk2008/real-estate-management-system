# G2 post-run verification note

**Read-only post-run verification. No approval, no apply, no business write.**

## Result

- Authoritative SHA-256: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`
- Independent Python hash: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`
- Corrected offline candidate: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`
- Canonical bytes: 369534
- Database checks: 33/33 passed
- Batch status: `DRAFT`
- Dry run: 300 records, 204 VALIDATED, 96 ERROR
- Blocking errors: 1 project-name error, 95 held-record errors

## Initial mismatch and correction

The first staging run produced the authoritative hash `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`. The initial offline candidate was `1c9f1a52adc5b2cf2a06ef2e59549ec9dcedef95629b3c1c640947b25e705f20` and the initial database checks were 24/26.

Root cause: the approved hash function builds the canonical `flags` array with `array_agg(distinct f order by f)`. PostgreSQL orders that text under the database collation, which is `en_US.UTF-8` here. The offline builder initially used Python's codepoint sort, which places uppercase flags before lowercase flags. The staged records were correct; only the offline prediction text differed.

Correction: the exact database flag order (76 distinct flags) was embedded in `g2_build.py`, the offline artifacts were rebuilt, and the corrected canonical text was compared to the database export byte-for-byte. It matches. The corrected offline candidate now equals the authoritative hash. No staged row and no business row was changed.

The initial 24/26 checks file is preserved as `db-checks-initial-offline-order.json`. The final 33/33 checks are in `db-checks.json`.

The `g2-stage.sql` artifact was regenerated with the corrected flag order after the initial staging. It stages the same 300 semantic records; the exact executed flag arrays are preserved in `db-staged-records.json`.

The `flags` column is an unordered set. The database stores the stage input order, while the canonical hash and the final reports render it in the database collation order. No flag membership changed.
