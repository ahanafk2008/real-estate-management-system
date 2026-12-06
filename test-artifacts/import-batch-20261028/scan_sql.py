"""Read-only scan: SQL functions/views that reference bmr_number."""
import glob
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
for path in sorted(glob.glob(os.path.join(ROOT, "supabase", "migrations", "*.sql"))):
    text = open(path, encoding="utf-8").read()
    lines = text.splitlines()
    current = None
    current_start = None
    for idx, line in enumerate(lines, 1):
        m = re.search(r"create\s+(?:or\s+replace\s+)?function\s+(public\.[a-zA-Z0-9_]+)", line, re.I)
        if m:
            current = m.group(1)
            current_start = idx
        if re.search(r"create\s+(?:or\s+replace\s+)?view\s+(public\.[a-zA-Z0-9_]+)", line, re.I):
            current = None
        if current and "bmr_number" in line:
            print(f"{os.path.basename(path)}:{idx}  {current}  ::  {line.strip()}")
            current = None
