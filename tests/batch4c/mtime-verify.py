import os, time, datetime
root = r"e:\real-estate-management-system"
skip = {"node_modules", ".next", ".git", ".kilo", "test-results", "__pycache__", ".freebuff", "playwright-report"}
now = time.time()
hits = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in skip]
    for fn in filenames:
        p = os.path.join(dirpath, fn)
        try:
            m = os.path.getmtime(p)
        except OSError:
            continue
        if (now - m) < 3600:
            rel = p.replace(root + chr(92), "")
            hits.append((datetime.datetime.fromtimestamp(m).strftime("%H:%M:%S"), rel))
prod = [h for h in hits if not h[1].lower().startswith("tests")]
print("recent files (last 60 min, all):", len(hits))
print("recent files OUTSIDE tests/ :", len(prod))
for t, r in sorted(prod)[:20]:
    print("  ", t, r)
print("recent files INSIDE tests/ :", len(hits) - len(prod))
for t, r in sorted(hits)[:25]:
    if r.lower().startswith("tests"):
        print("  ", t, r)
