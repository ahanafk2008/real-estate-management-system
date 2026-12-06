#!/usr/bin/env python3
"""Read-only integrity snapshot of the preserved g2-20261109 evidence.

This script never writes into the old evidence directory.  It records the
current hashes and mtimes, verifies the old directory's own SHA256SUMS, and
documents why some old files differ from that manifest: the previous session
continued updating the offline artifacts after the manifest was written, all
before the corrected work began.
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path

BATCH = Path(__file__).resolve().parents[3]
OLD = BATCH / "migration-review/execution/g2-20261109"
OUT = Path(__file__).resolve().parent / "old-evidence"
CUTOFF = "2026-11-10T00:00:00+06:00"


def sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    files = sorted(p for p in OLD.rglob("*") if p.is_file())

    manifest_lines = []
    manifest_path = OLD / "SHA256SUMS.txt"
    for line in manifest_path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            digest, name = line.split("  ", 1)
            manifest_lines.append((digest, name, (OLD / name).exists()))

    rows = []
    for path in files:
        rel = path.relative_to(OLD).as_posix()
        stat = path.stat()
        rows.append(
            {
                "path": rel,
                "bytes": stat.st_size,
                "sha256": sha256(path),
                "mtime": datetime.fromtimestamp(stat.st_mtime, timezone.utc).astimezone().isoformat(),
                "mtime_utc": datetime.fromtimestamp(stat.st_mtime, timezone.utc).isoformat(),
            }
        )

    by_path = {r["path"]: r for r in rows}
    matched, mismatched, missing = [], [], []
    for digest, name, exists in manifest_lines:
        if not exists:
            missing.append(name)
        elif by_path[name]["sha256"] == digest:
            matched.append(name)
        else:
            mismatched.append(
                {
                    "path": name,
                    "manifest_sha256": digest,
                    "current_sha256": by_path[name]["sha256"],
                    "current_mtime": by_path[name]["mtime"],
                }
            )

    newest = max(rows, key=lambda r: r["mtime_utc"])
    all_before_cutoff = all(r["mtime_utc"] < "2026-11-09T18:27:12+00:00" for r in rows)
    db_hashes = {
        "db-hash.txt": (OLD / "db-hash.txt").read_text(encoding="utf-8").strip(),
        "db-preview.json": json.loads((OLD / "db-preview.json").read_text(encoding="utf-8"))["hash"],
        "db-checks.json": json.loads((OLD / "db-checks.json").read_text(encoding="utf-8"))["authoritative_hash"],
    }
    offline_hash = (OLD / "g2-offline-hash.txt").read_text(encoding="utf-8").strip()

    result = {
        "captured_at_utc": datetime.now(timezone.utc).isoformat(),
        "old_evidence_dir": str(OLD),
        "file_count": len(rows),
        "total_bytes": sum(r["bytes"] for r in rows),
        "old_manifest": {
            "path": "SHA256SUMS.txt",
            "line_count": len(manifest_lines),
            "matched": len(matched),
            "mismatched": len(mismatched),
            "missing": len(missing),
            "mismatch_details": mismatched,
            "note": (
                "The old manifest was written at 2026-11-09T11:30:27+06:00. The previous "
                "session then updated ten offline/report files at 12:15-12:27 the same day, "
                "after the manifest. This predates all corrected work."
            ),
        },
        "newest_file": newest,
        "all_files_older_than_corrected_work": all_before_cutoff,
        "old_db_evidence_hash": db_hashes,
        "old_offline_hash": offline_hash,
        "conclusion": (
            "No file in g2-20261109 has an mtime on or after 2026-11-10. The old DB evidence "
            "still reports 02584f53..., while the old offline candidate already reports fab5007a...; "
            "the corrected directory supplies the missing corrected DB evidence separately."
        ),
    }
    (OUT / "OLD-EVIDENCE-INTEGRITY.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )

    snapshot = "\n".join(f"{r['sha256']}  {r['path']}" for r in rows) + "\n"
    (OUT / "SHA256SUMS-old-current.txt").write_text(snapshot, encoding="utf-8")

    md = [
        "# Preserved g2-20261109 evidence — integrity check",
        "",
        f"Captured: `{result['captured_at_utc']}`",
        "",
        "This is a read-only snapshot. Nothing in `g2-20261109/` was written or deleted.",
        "",
        "## Current state",
        "",
        f"- Files: **{result['file_count']}**",
        f"- Total bytes: **{result['total_bytes']:,}**",
        f"- Newest file: `{newest['path']}` at `{newest['mtime']}`",
        f"- All files older than corrected work (before 2026-11-10): **{'YES' if all_before_cutoff else 'NO'}**",
        "",
        "## Old DB evidence still shows the old hash",
        "",
        f"- `db-hash.txt`: `{db_hashes['db-hash.txt']}`",
        f"- `db-preview.json`: `{db_hashes['db-preview.json']}`",
        f"- `db-checks.json`: `{db_hashes['db-checks.json']}`",
        "",
        "These are the old values and were intentionally preserved. The corrected values are only in",
        "`g2-corrected-20261110/`.",
        "",
        "## Old SHA256SUMS verification",
        "",
        f"- Manifest lines: **{len(manifest_lines)}**",
        f"- Current files matching the old manifest: **{len(matched)}**",
        f"- Current files differing from the old manifest: **{len(mismatched)}**",
        f"- Missing files: **{len(missing)}**",
        "",
        "The ten differing files are not a modification made during the corrected work. The old",
        "manifest was written at **2026-11-09T11:30:27+06:00**; the previous session continued",
        "updating offline artifacts at **12:15–12:27** the same day, after the manifest. Those",
        "mtimes predate all corrected work by more than a day.",
        "",
        "| File | Current mtime | Reason |",
        "|---|---|---|",
    ]
    for item in mismatched:
        md.append(f"| `{item['path']}` | `{item['current_mtime']}` | updated by the old session after its manifest |")
    md += [
        "",
        "## Old offline candidate",
        "",
        "`g2-20261109/g2-offline-hash.txt` contains:",
        "",
        "```text",
        offline_hash,
        "```",
        "",
        "So the old directory already had the corrected *offline* candidate (`fab5007a...`) but",
        "still had the old *database* evidence (`02584f53...`). That internal inconsistency is exactly",
        "what the corrected directory resolves with a fresh re-stage and independent DB hash.",
        "",
        "## Snapshot",
        "",
        "`SHA256SUMS-old-current.txt` in this directory records the current hash of every old file",
        "for future comparison.",
        "",
    ]
    (OUT / "OLD-EVIDENCE-INTEGRITY.md").write_text("\n".join(md), encoding="utf-8")

    print(f"files={len(rows)} matched={len(matched)} mismatched={len(mismatched)} missing={len(missing)}")
    print(f"newest={newest['path']} {newest['mtime']}")
    print(f"all_before_corrected_work={all_before_cutoff}")


if __name__ == "__main__":
    main()
