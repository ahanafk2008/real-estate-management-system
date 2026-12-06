/**
 * Batch 4B — proof of the exact behavioural delta of the sidebar active-state fix.
 *
 * Reproduces the `isItemActive` predicate from components/layout/AppShell.tsx
 * BEFORE (line 33 = active.startsWith("/financial/")) and AFTER
 * (line 33 = active.startsWith("/financial/payments")) and evaluates both over a
 * corpus of real paths, split into "expected active item" per path.
 *
 * Read-only: no app code, no database, no network.
 */
const NAV = [
  { label: "Dashboard", href: "/dashboard" },
  { label: "Customers", href: "/customers" },
  { label: "BMR Accounts", href: "/bmrs" },
  { label: "Properties", href: "/properties" },
  { label: "Projects", href: "/projects" },
  { label: "Payments", href: "/financial/payments" },
  { label: "Installments", href: "/financial/installments" },
  { label: "Development Charges", href: "/financial/dev-charges" },
  { label: "Registration Charges", href: "/financial/registration-charges" },
  { label: "Refunds", href: "/financial/refunds" },
  { label: "Settlements", href: "/financial/settlements" },
  { label: "Land Registration", href: "/land-registration" },
  { label: "Documents", href: "/documents" },
  { label: "Audit Logs", href: "/audit-logs" },
  { label: "Trash", href: "/trash" },
  { label: "Settings", href: "/settings" },
];

function makeIsItemActive(paymentsPrefix) {
  return function isItemActive(active, item) {
    if (active === item.href) return true;
    if (item.href === "/dashboard" && active === "/dashboard") return true;
    if (item.href === "/financial/payments" && active.startsWith(paymentsPrefix)) return true;
    if (item.href === "/customers" && active.startsWith("/customers")) return true;
    if (item.href === "/bmrs" && active.startsWith("/bmrs")) return true;
    if (item.href === "/properties" && active.startsWith("/properties")) return true;
    if (item.href === "/projects" && active.startsWith("/projects")) return true;
    if (item.href === "/documents" && active.startsWith("/documents")) return true;
    if (item.href === "/settings" && active.startsWith("/settings")) return true;
    if (item.href === "/audit-logs" && active.startsWith("/audit-logs")) return true;
    if (item.href === "/trash" && active.startsWith("/trash")) return true;
    if (item.href === "/financial/installments" && active.startsWith("/financial/installments")) return true;
    if (item.href === "/financial/dev-charges" && active.startsWith("/financial/dev-charges")) return true;
    if (item.href === "/financial/refunds" && active.startsWith("/financial/refunds")) return true;
    if (item.href === "/financial/settlements" && active.startsWith("/financial/settlements")) return true;
    if (item.href === "/land-registration" && active.startsWith("/land-registration")) return true;
    return false;
  };
}

const before = makeIsItemActive("/financial/");
const after = makeIsItemActive("/financial/payments");

const corpora = [
  ["/dashboard", "Dashboard"],
  ["/customers", "Customers"],
  ["/customers/abc", "Customers"],
  ["/bmrs", "BMR Accounts"],
  ["/bmrs/123", "BMR Accounts"],
  ["/properties", "Properties"],
  ["/properties/new", "Properties"],
  ["/projects", "Projects"],
  ["/financial/payments", "Payments"],
  ["/financial/payments/new", "Payments"],
  ["/financial/payments/9f1c", "Payments"],
  ["/financial/payments/9f1c/edit", "Payments"],
  ["/financial/payments?status=ACTIVE", "Payments"],
  ["/financial/installments", "Installments"],
  ["/financial/installments/any-nested", "Installments"],
  ["/financial/dev-charges", "Development Charges"],
  ["/financial/dev-charges/any-nested", "Development Charges"],
  ["/financial/registration-charges", "Registration Charges"],
  ["/financial/registration-charges/any-nested", "Registration Charges"],
  ["/financial/refunds", "Refunds"],
  ["/financial/refunds/abc", "Refunds"],
  ["/financial/settlements", "Settlements"],
  ["/financial/settlements/abc", "Settlements"],
  ["/land-registration", "Land Registration"],
  ["/documents", "Documents"],
  ["/audit-logs", "Audit Logs"],
  ["/trash", "Trash"],
  ["/settings", "Settings"],
  ["/settings/notifications", "Settings"],
];

const activeFor = (fn, path) => NAV.filter((i) => fn(path, i)).map((i) => i.label);

let beforeFail = 0;
let afterFail = 0;
const changed = [];
const rows = [];
for (const [path, expected] of corpora) {
  const b = activeFor(before, path);
  const a = activeFor(after, path);
  const beforeOk = b.length === 1 && b[0] === expected;
  const afterOk = a.length === 1 && a[0] === expected;
  if (!beforeOk) beforeFail += 1;
  if (!afterOk) afterFail += 1;
  if (JSON.stringify(b) !== JSON.stringify(a)) changed.push({ path, before: b, after: a, expected });
  rows.push(`${beforeOk ? "PASS" : "FAIL"} -> ${afterOk ? "PASS" : "FAIL"}  ${path.padEnd(38)} expected=${expected.padEnd(21)} before=${JSON.stringify(b)} after=${JSON.stringify(a)}`);
}

console.log("Batch 4B — isItemActive behavioural diff (BEFORE line33=startsWith('/financial/') vs AFTER line33=startsWith('/financial/payments'))");
console.log("nav items evaluated:", NAV.length, "| corpus paths:", corpora.length);
console.log("");
console.log(...rows.map((r) => r + "\n"));
console.log("paths where behaviour changed:", changed.length);
for (const c of changed) console.log("  CHANGED", c.path, "before=", JSON.stringify(c.before), "after=", JSON.stringify(c.after));
console.log("");
console.log("BEFORE: failing paths =", beforeFail, "/", corpora.length);
console.log("AFTER : failing paths =", afterFail, "/", corpora.length);
console.log("");
console.log("Non-Payments items with changed behaviour:",
  changed.some((c) => !(c.before.includes("Payments") || c.after.includes("Payments"))) ? "SOME (regression!)" : "NONE (only Payments entries differ)");