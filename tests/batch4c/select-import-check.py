import os, re
root = r"e:\real-estate-management-system"
skip = {"node_modules", ".next", ".git", ".kilo", "tests", "test-results", ".freebuff"}
pat = re.compile(r"import\s*\{[^}]*\bSelect\b[^}]*\}\s*from\s*[\"'][^\"']*ui/input[\"']")
hits=[]
for dp,dn,fn in os.walk(root):
    dn[:] = [d for d in dn if d not in skip]
    for f in fn:
        if not f.endswith((".tsx",".ts")): continue
        p=os.path.join(dp,f)
        if p.endswith("components\\ui\\input.tsx"): continue
        with open(p, encoding="utf-8", errors="ignore") as fh:
            for i,l in enumerate(fh,1):
                if pat.search(l): hits.append(f"{p.replace(root+chr(92),'')}:{i}: {l.strip()[:110]}")
print("FILES IMPORTING Select FROM ui/input:", len(hits))
for h in hits: print(h)
# also: any import of Select from anywhere
import2=[]
pat2=re.compile(r"import\s*\{[^}]*\bSelect\b[^}]*\}")
for dp,dn,fn in os.walk(root):
    dn[:] = [d for d in dn if d not in skip]
    for f in fn:
        if not f.endswith((".tsx",".ts")): continue
        p=os.path.join(dp,f)
        if p.endswith("components\\ui\\input.tsx"): continue
        with open(p, encoding="utf-8", errors="ignore") as fh:
            for i,l in enumerate(fh,1):
                if pat2.search(l): import2.append(f"{p.replace(root+chr(92),'')}:{i}: {l.strip()[:110]}")
print("ANY FILE IMPORTING Select IDENTIFIER:", len(import2))
for h in import2: print(h)
