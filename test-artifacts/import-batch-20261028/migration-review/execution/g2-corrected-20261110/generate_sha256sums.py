#!/usr/bin/env python3
"""Generate and verify SHA256SUMS.txt for the corrected G2 evidence directory.

The checksum file covers every regular file in this directory except itself and
generated __pycache__ content.  Paths are relative, with forward slashes, so the
file is portable across the evidence tree.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

BASE = Path(__file__).resolve().parent


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    files = []
    for path in BASE.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(BASE).as_posix()
        if rel == "SHA256SUMS.txt" or rel.startswith("__pycache__/") or "/__pycache__/" in rel:
            continue
        if path.suffix == ".pyc":
            continue
        files.append((rel, path))

    files.sort(key=lambda item: item[0])
    lines = [f"{sha256(path)}  {rel}" for rel, path in files]
    sums = BASE / "SHA256SUMS.txt"
    sums.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")

    failures = []
    for line in sums.read_text(encoding="utf-8").splitlines():
        if not line.strip():
            continue
        expected, rel = line.split("  ", 1)
        actual = sha256(BASE / rel)
        if actual != expected:
            failures.append((rel, expected, actual))
    if failures:
        raise SystemExit(f"checksum verification failed: {failures}")

    print(f"files={len(files)}")
    print(f"checksums={sums}")
    print("verification=PASS")


if __name__ == "__main__":
    main()
