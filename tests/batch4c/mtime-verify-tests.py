import os, time, datetime
root = r"e:\real-estate-management-system"
# audit window in local mtime terms: batch4c dir was created during this session
# This batch's FIRST artifact (tests/batch4c/select-sweep.py) was written at 22:51 local,
# so 22:50 is the tightest defensible start-of-session cutoff.
cutoff = time.mktime(time.strptime("2026-09-16 22:50:00", "%Y-%m-%d %H:%M:%S"))
skip_dirs = {"node_modules", ".next", ".git", ".kilo", "__pycache__", ".playwright-mcp", "test-results"}
hits = []
for dirpath, dirnames, filenames in os.walk(os.path.join(root, "tests")):
    dirnames[:] = [d for d in dirnames if d not in skip_dirs]
    for fn in filenames:
        p = os.path.join(dirpath, fn)
        try:
            m = os.path.getmtime(p)
        except OSError:
            continue
        if m > cutoff:
            rel = p.replace(root + os.sep, "")
            if rel.startswith(os.path.join("tests", "batch4c")):
                continue
            hits.append((datetime.datetime.fromtimestamp(m).strftime("%H:%M:%S"), rel))
print("tests/ files written after 22:50 local, EXCLUDING tests/batch4c:", len(hits))
for t, r in sorted(hits):
    print(" ", t, r)
