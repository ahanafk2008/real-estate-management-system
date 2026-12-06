# Preserved g2-20261109 evidence — integrity check

Captured: `2026-11-11T14:32:25.456338+00:00`

This is a read-only snapshot. Nothing in `g2-20261109/` was written or deleted.

## Current state

- Files: **58**
- Total bytes: **7,941,919**
- Newest file: `g2_verify.py` at `2026-11-09T12:27:11.715982+06:00`
- All files older than corrected work (before 2026-11-10): **YES**

## Old DB evidence still shows the old hash

- `db-hash.txt`: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`
- `db-preview.json`: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`
- `db-checks.json`: `02584f53e2f7f1bc35f62555eeaf5c13610b45aba0f4d8414092d3315f3cc2aa`

These are the old values and were intentionally preserved. The corrected values are only in
`g2-corrected-20261110/`.

## Old SHA256SUMS verification

- Manifest lines: **47**
- Current files matching the old manifest: **37**
- Current files differing from the old manifest: **10**
- Missing files: **0**

The ten differing files are not a modification made during the corrected work. The old
manifest was written at **2026-11-09T11:30:27+06:00**; the previous session continued
updating offline artifacts at **12:15–12:27** the same day, after the manifest. Those
mtimes predate all corrected work by more than a day.

| File | Current mtime | Reason |
|---|---|---|
| `G2-RECORD-PREVIEW.md` | `2026-11-09T12:20:38.277968+06:00` | updated by the old session after its manifest |
| `g2-canonical-payload.json` | `2026-11-09T12:20:38.277968+06:00` | updated by the old session after its manifest |
| `g2-checks.json` | `2026-11-09T12:20:38.266234+06:00` | updated by the old session after its manifest |
| `g2-offline-hash.txt` | `2026-11-09T12:20:38.279480+06:00` | updated by the old session after its manifest |
| `g2-preview.json` | `2026-11-09T12:20:38.254668+06:00` | updated by the old session after its manifest |
| `g2-reconciliation.json` | `2026-11-09T12:20:38.266234+06:00` | updated by the old session after its manifest |
| `g2-records.csv` | `2026-11-09T12:20:38.276461+06:00` | updated by the old session after its manifest |
| `g2-records.json` | `2026-11-09T12:20:38.266234+06:00` | updated by the old session after its manifest |
| `g2-stage.sql` | `2026-11-09T12:20:38.295648+06:00` | updated by the old session after its manifest |
| `g2_build.py` | `2026-11-09T12:15:48.449854+06:00` | updated by the old session after its manifest |

## Old offline candidate

`g2-20261109/g2-offline-hash.txt` contains:

```text
BATCH|import-batch-20261028
OFFLINE_CANDIDATE_SHA256|fab5007a2a77b9d245d0580f63cd8086c9b31de35bfd59dd6779353a0252d20a
CANONICAL_BYTES|369534
```

So the old directory already had the corrected *offline* candidate (`fab5007a...`) but
still had the old *database* evidence (`02584f53...`). That internal inconsistency is exactly
what the corrected directory resolves with a fresh re-stage and independent DB hash.

## Snapshot

`SHA256SUMS-old-current.txt` in this directory records the current hash of every old file
for future comparison.
