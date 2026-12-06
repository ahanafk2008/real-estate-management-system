import os
import re

# Whole-file, whitespace-tolerant, encoding-tolerant scan for the BAD grammar.
PATTERN = re.compile(r"could\s+not\s+been|been\s+recorded", re.IGNORECASE)
SKIP = {"node_modules", ".git", "__pycache__", ".next"}
hits = []
unreadable = 0
for root, dirs, files in os.walk("."):
    dirs[:] = [d for d in dirs if d not in SKIP]
    for name in files:
        path = os.path.join(root, name)
        try:
            if os.path.getsize(path) > 5_000_000:
                continue
            raw = open(path, "rb").read()
        except OSError:
            unreadable += 1
            continue
        text = None
        for enc in ("utf-8-sig", "utf-16", "utf-16-le", "latin-1"):
            try:
                text = raw.decode(enc)
                break
            except (UnicodeDecodeError, UnicodeError):
                continue
        if text is None:
            unreadable += 1
            continue
        m = PATTERN.search(text)
        if m:
            start = max(0, m.start() - 60)
            hits.append(f"{path}: ...{text[start:m.end() + 60]!r}")
for h in hits:
    print(h)
print(f"TOTAL-HITS: {len(hits)} (unreadable: {unreadable})")
