import os, re
root = r"e:\real-estate-management-system"
skip = {"node_modules", ".next", ".git", ".kilo", "tests", "test-results", "__pycache__", ".freebuff"}
hits = []
for dirpath, dirnames, filenames in os.walk(root):
    dirnames[:] = [d for d in dirnames if d not in skip]
    for fn in filenames:
        if not fn.endswith((".tsx", ".ts", ".jsx", ".js")) or fn.endswith(".d.ts"):
            continue
        p = os.path.join(dirpath, fn)
        try:
            with open(p, encoding="utf-8", errors="ignore") as f:
                for i, line in enumerate(f, 1):
                    s = line.strip()
                    if re.search(r"<select[\s>]", s) and not s.startswith(("*", "//", "/*")):
                        hits.append(f"{p}:{i}: {s[:120]}")
        except OSError:
            pass
print("LIVE SELECT HITS:", len(hits))
for h in hits:
    print(h)
