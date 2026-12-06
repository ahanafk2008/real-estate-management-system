import os, re
root = r"e:\real-estate-management-system"
skip = {"node_modules", ".next", ".git", ".kilo", "tests", "test-results", ".freebuff"}
hits = []
for dp, dn, fn in os.walk(root):
    dn[:] = [d for d in dn if d not in skip]
    for f in fn:
        if not f.endswith((".tsx", ".ts")):
            continue
        p = os.path.join(dp, f)
        with open(p, encoding="utf-8", errors="ignore") as fh:
            for i, line in enumerate(fh, 1):
                for m in re.finditer(r"<select[\s>]", line):
                    before = line[:m.start()]
                    if before.strip().startswith(("*", "//", "/*")):
                        continue
                    if "native <select>" in line or "<select>" in line and line.strip().startswith("*"):
                        continue
                    hits.append(f"{p.replace(root + chr(92), '')}:{i}: {line.strip()[:110]}")
print("REAL JSX <select> TAGS:", len(hits))
for h in hits:
    print(h)
