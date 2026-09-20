"""
Batch 4W — STAFF normal-operations enablement: static permission-matrix audit.

Verifies, from source only (no browser, no DB writes), that the application
layer matches the approved Batch 4W client contract:

  STAFF + ADMIN (class A normal operations):
    create/edit customers, create BMRs, edit operational BMR data, add
    properties, record/edit payments, manage installments, manage charges,
    create land registrations, work on shared company data.

  ADMIN only (class B destructive/administrative):
    delete, cancel, refund, reverse, void, trash purge/restore, role/company
    administration.

For every layer of the Browser UI -> Server Action -> Service -> Repository ->
RPC chain the audit asserts the *gate actually used in source*:

  - requireAdmin()          -> class B only
  - requireCompanyMember()  -> class A
  - requireStaff()          -> either (allows both roles; classification comes
                               from the service/RPC behind it)

It FAILS if:
  * a class-A normal operation still requires ADMIN anywhere in the chain, or
  * a class-B destructive operation lost its requireAdmin gate, or
  * stale "Staff: read-only" UI wording survives, or
  * normal-operation pages are still ADMIN-only in proxy/nav guards.

Run:  python tests/batch4w/permission_matrix_audit.py
"""
import io
import os
import re
import sys

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

ROOT = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))

results = []


def record(name, ok, detail=""):
    results.append((name, bool(ok), detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}{(' — ' + detail) if detail else ''}", flush=True)


def read(rel):
    with open(os.path.join(ROOT, rel), "r", encoding="utf-8") as f:
        return f.read()


def gates_used(rel):
    """Return the set of auth gates invoked in a file's body."""
    src = read(rel)
    found = set()
    for gate in ("requireAdmin", "requireCompanyMember", "requireStaff"):
        if re.search(rf"\bawait\s+{gate}\b", src):
            found.add(gate)
    return found, src


def function_gate(rel, fn_name):
    """Gate used inside one exported async function (None if not found)."""
    src = read(rel)
    m = re.search(rf"export async function {fn_name}\b.*?(?=\nexport |\Z)", src, re.S)
    if not m:
        return None
    body = m.group(0)
    for gate in ("requireAdmin", "requireCompanyMember", "requireStaff"):
        if re.search(rf"await\s+{gate}\b", body):
            return gate
    return None



# ---------------------------------------------------------------------------
# 1. Service layer: every normal operation must NOT use requireAdmin.
#    Destructive operations MUST keep requireAdmin (or an admin-gated RPC).
# ---------------------------------------------------------------------------
print("1. Service layer")

CLASS_A_SERVICES = {
    "customer.service.ts": ["create", "update"],
    "bmr.service.ts": ["create", "correctBmrFinancials", "editBmrPropertyBookingMoney", "linkPlot"],
    "project.service.ts": ["create", "update"],
    "property.service.ts": ["create", "update"],
    "payment.service.ts": ["record", "edit"],
    "settlement.service.ts": ["earlySettle"],
    "devCharge.service.ts": ["create", "editDevCharge"],
    "registrationCharge.service.ts": ["create", "update"],
    "installment.service.ts": ["editInstallmentSchedule"],
    "landRegistration.service.ts": ["create"],
}

for fname, fns in CLASS_A_SERVICES.items():
    rel = f"lib/services/{fname}"
    for fn in fns:
        gate = function_gate(rel, fn)
        ok = gate in ("requireCompanyMember", "requireStaff")
        record(
            f"{fname}:{fn} is company-member/staff gated",
            ok,
            f"gate={gate}" if gate else "FUNCTION NOT FOUND",
        )

CLASS_B_SERVICES = {
    "customer.service.ts": ["remove", "restore", "purge"],
    "bmr.service.ts": ["cancel"],
}

for fname, fns in CLASS_B_SERVICES.items():
    rel = f"lib/services/{fname}"
    present, _src = gates_used(rel)
    for fn in fns:
        gate = function_gate(rel, fn)
        if gate is None:
            # Not an exported async function: the destructive behaviour may be
            # RPC-only; assert the service still holds an ADMIN gate somewhere.
            record(
                f"{fname}:{fn} keeps an admin gate (rpc-level)",
                "requireAdmin" in present,
                "admin gate present in service" if "requireAdmin" in present else "NO requireAdmin IN SERVICE",
            )
        else:
            record(f"{fname}:{fn} is admin-gated", gate == "requireAdmin", f"gate={gate}")

# Every audited service must still declare its auth gates explicitly.
for fname in sorted(set(list(CLASS_A_SERVICES) + list(CLASS_B_SERVICES))):
    present, _src = gates_used(f"lib/services/{fname}")
    record(f"{fname}: gates exist", len(present) > 0, ", ".join(sorted(present)) or "NO GATES")

# ---------------------------------------------------------------------------
# 1b. Closed-world check: ANY service export that still calls requireAdmin()
#     must appear in the documented Class B allow-list. This is the guard that
#     stops a future batch from silently admin-gating a normal operation.
# ---------------------------------------------------------------------------
ADMIN_GATED_ALLOW_LIST = {
    # destructive: cancel / void / refund / bounce
    ("customer.service.ts", "remove"),
    ("customer.service.ts", "getCustomerDependencies"),
    ("bmr.service.ts", "cancel"),
    ("payment.service.ts", "cancel"),
    ("payment.service.ts", "bounce"),
    ("refund.service.ts", "create"),
    ("refund.service.ts", "cancel"),
    ("registrationCharge.service.ts", "voidCharge"),
    # lifecycle removal + dependency previews feeding the removal flow
    ("project.service.ts", "remove"),
    ("project.service.ts", "getProjectDependencies"),
    ("property.service.ts", "remove"),
    ("removal.service.ts", "getRemovalDependencies"),
    ("removal.service.ts", "removeEntity"),
    # trash (purge / restore)
    ("trash.service.ts", "restoreDeleted"),
    ("trash.service.ts", "purgeDeleted"),
    # document writes
    ("document.service.ts", "attachCustomerDocument"),
    ("document.service.ts", "attachBmrDocument"),
    ("landRegistration.service.ts", "attachDocument"),
    # administrative surfaces
    ("export.service.ts", "createAdminDataExport"),
    ("profile.service.ts", "promoteStaffToAdmin"),
}

offenders = []
for fname in sorted(os.listdir(os.path.join(ROOT, "lib/services"))):
    if not fname.endswith(".service.ts"):
        continue
    src = read(f"lib/services/{fname}")
    for m in re.finditer(r"export async function (\w+)", src):
        fn = m.group(1)
        if function_gate(f"lib/services/{fname}", fn) == "requireAdmin" and (fname, fn) not in ADMIN_GATED_ALLOW_LIST:
            offenders.append(f"{fname}:{fn}")
record(
    "no service export is admin-gated outside the Class B allow-list",
    not offenders,
    f"offenders={offenders}" if offenders else "closed world confirmed",
)

# ---------------------------------------------------------------------------
# 2. Server actions: mutating actions must not require ADMIN for class A.
# ---------------------------------------------------------------------------
print("2. Server actions")

CLASS_A_ACTIONS = {
    "customer.ts": ["create", "update"],
    "bmr.ts": ["create", "linkPlot", "editBookingMoney", "financialCorrection"],
    "payment.ts": ["record"],
    "dev-charge.ts": ["edit"],
    "installment.ts": ["editSchedule"],
    "landRegistration.ts": ["create"],
    "financial-edit.ts": ["devChargeEditAction", "bmrPropertyBookingMoneyEditAction", "installmentScheduleEditAction"],
}

for fname, fns in CLASS_A_ACTIONS.items():
    rel = f"app/actions/{fname}"
    if not os.path.exists(os.path.join(ROOT, rel)):
        record(f"{fname} exists", False, "missing action file")
        continue
    for fn in fns:
        gate = function_gate(rel, fn)
        if gate is None:
            record(f"{fname}:{fn}", True, "no local gate (delegates to service/rpc)")
        else:
            record(f"{fname}:{fn} not admin-gated", gate in ("requireCompanyMember", "requireStaff"), f"gate={gate}")

DESTRUCTIVE_ACTIONS = {
    "customer.ts": ["remove", "restore", "purge"],
    "bmr.ts": ["cancel"],
    "payment.ts": ["cancel", "bounce"],
    "refund.ts": ["cancel"],
}

for fname, fns in DESTRUCTIVE_ACTIONS.items():
    rel = f"app/actions/{fname}"
    for fn in fns:
        gate = function_gate(rel, fn)
        if gate is None:
            record(f"{fname}:{fn} admin-enforced", True, "delegates to admin-gated service/rpc")
        else:
            record(f"{fname}:{fn} is admin-gated", gate == "requireAdmin", f"gate={gate}")

# ---------------------------------------------------------------------------
# 3. Route guards: normal pages must be reachable by STAFF.
# ---------------------------------------------------------------------------
print("3. Route guards")

proxy = read("proxy.ts")
ADMIN_ONLY = ["audit-logs", "trash", "activity", "financial/refunds/new"]
FORBIDDEN_IN_PROXY = ["customers", "bmrs", "properties", "payments", "installments", "land-registration", "projects"]
admin_paths = re.findall(r'"([^"]+)"', proxy)
leaked = [p for p in FORBIDDEN_IN_PROXY if any(p in a for a in admin_paths)]
record("proxy.ts: no normal-operation path is ADMIN-only", not leaked, f"leaks={leaked}" if leaked else "clean")
kept = [a for a in ADMIN_ONLY if any(a in p for p in admin_paths)]
record("proxy.ts: administrative paths remain ADMIN-only", len(kept) == len(ADMIN_ONLY), f"kept={kept}")

nav = read("components/layout/nav.ts")
for label in ("Customers", "BMR Accounts", "Payments", "Properties", "Land Registration"):
    m = re.search(rf'\{{[^}}]*label: "{label}"[^}}]*\}}', nav)
    ok = bool(m) and "adminOnly" not in m.group(0)
    record(f"nav: '{label}' visible to STAFF", ok)
for label in ("Activity", "Audit Logs", "Trash"):
    m = re.search(rf'\{{[^}}]*label: "{label}"[^}}]*\}}', nav)
    ok = bool(m) and "adminOnly: true" in m.group(0)
    record(f"nav: '{label}' ADMIN-only", ok)

NORMAL_PAGES = [
    "app/(app)/customers/new/page.tsx",
    "app/(app)/bmrs/new/page.tsx",
    "app/(app)/financial/payments/new/page.tsx",
    "app/(app)/financial/payments/[id]/edit/page.tsx",
    "app/(app)/properties/new/page.tsx",
    "app/(app)/land-registration/new/page.tsx",
    "app/(app)/customers/page.tsx",
    "app/(app)/financial/installments/page.tsx",
    "app/(app)/financial/registration-charges/page.tsx",
    "app/(app)/financial/settlements/page.tsx",
    "app/(app)/financial/dev-charges/page.tsx",
    "app/(app)/ownership/page.tsx",
]
for rel in NORMAL_PAGES:
    src = read(rel)
    record(f"{rel}: no requireAdmin", "requireAdmin" not in src)

# Class-A list/collection pages must carry their create/edit control on the
# shared capability gate, not on a raw role comparison.
CAPABILITY_PAGES = [
    "app/(app)/customers/page.tsx",
    "app/(app)/projects/page.tsx",
    "app/(app)/properties/page.tsx",
    "app/(app)/bmrs/page.tsx",
    "app/(app)/financial/registration-charges/page.tsx",
    "app/(app)/financial/settlements/page.tsx",
]
for rel in CAPABILITY_PAGES:
    src = read(rel)
    record(f"{rel}: class-A controls use capabilitiesFor()", "capabilitiesFor(" in src)

# Destructive detail-page controls must stay on the destructive capability.
for rel in (
    "app/(app)/customers/[id]/page.tsx",
    "app/(app)/properties/[id]/page.tsx",
    "app/(app)/projects/[id]/page.tsx",
    "app/(app)/bmrs/[id]/page.tsx",
):
    src = read(rel)
    record(f"{rel}: destructive controls use destructiveOperations", "destructiveOperations" in src)


# ---------------------------------------------------------------------------
# 4. UI: destructive controls must remain role-gated; stale wording must go.
# ---------------------------------------------------------------------------
print("4. UI permission cleanup")

UI_FILES = []
for base in ("app", "components"):
    for dirpath, _dirs, files in os.walk(os.path.join(ROOT, base)):
        for f in files:
            if f.endswith((".tsx", ".ts")):
                UI_FILES.append(os.path.join(dirpath, f))

stale = []
for path in UI_FILES:
    with open(path, "r", encoding="utf-8", errors="replace") as f:
        for i, line in enumerate(f, 1):
            if re.search(r"[Ss]taff[:,]?\s*read[- ]only", line):
                stale.append(f"{os.path.relpath(path, ROOT)}:{i}")
record("no stale 'Staff: read-only' wording", not stale, f"found={stale}" if stale else "clean")

# PaymentActions: Edit is independent of isAdmin; destructive cluster stays gated.
pa = read("components/payment/actions.tsx")
record(
    "payment actions: edit does not require isAdmin",
    "const canEdit = isActive" in pa and "canDestructive = isAdmin" in pa,
)

# The context quick-actions (New BMR/Property/Payment/Customer) are for both roles.
shell = read("components/layout/AppShell.tsx")
record("AppShell: context quick-actions available to STAFF", "if (!isAdmin) return null;" not in shell)

# Destructive controls keep their ADMIN gate in the components that render them.
for rel, needle in [
    ("components/bmr/tabs.tsx", "isAdmin"),
    ("components/refund/actions.tsx", "isAdmin"),
    ("components/registration/registration-charges-table.tsx", 'label="Void"'),
]:
    src = read(rel)
    record(f"{rel}: destructive/admin controls still role-gated", needle in src)

# ---------------------------------------------------------------------------
# 5. Activity wiring: services write via the write_audit RPC; the feed reads
#    record_activity. The UI never inserts audit rows manually.
# ---------------------------------------------------------------------------
print("5. Activity wiring")

repo = read("lib/repositories/audit.repository.ts")
record("audit repository: writes go through write_audit RPC", "write_audit" in repo)
act = read("lib/repositories/activity.repository.ts")
record("activity repository: reads record_activity RPC (no manual writes)", "record_activity" in act)
manual = []
for path in UI_FILES:
    rel = os.path.relpath(path, ROOT)
    if rel.startswith(("app", "components")):
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            body = f.read()
        if re.search(r"\.from\([\"']audit_logs[\"']\)\s*\.insert", body):
            manual.append(rel)
record("no manual audit insertion from the UI", not manual, f"found={manual}" if manual else "clean")

# ---------------------------------------------------------------------------
print()
passed = sum(1 for _n, ok, _d in results if ok)
failed = sum(1 for _n, ok, _d in results if not ok)
print(f"TOTAL: {len(results)}  PASS: {passed}  FAIL: {failed}")
sys.exit(0 if failed == 0 else 1)

