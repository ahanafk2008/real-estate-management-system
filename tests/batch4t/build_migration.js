// build_migration.js — assembles supabase/migrations/00070 from the hand-written
// parts plus the live RPC definitions dump (tests/batch4t/_functiondefs_dump.sql,
// extracted from the running dev database at Batch 4T time via pg_get_functiondef).
// The ONLY transformation applied to each RPC body is the authorization-gate
// swap require_admin -> require_company_member; everything else is byte-identical
// to the live function so no financial/logic drift can be introduced.
const fs = require("fs");
const path = require("path");

const dir = __dirname;
const root = path.resolve(dir, "..", "..");
const outFile = path.join(root, "supabase", "migrations", "00070_company_staff_normal_operations.sql");

const parts = [
  "_part1_header.sql",
  "_part2_gate.sql",
  "_part3_triggers.sql",
  "_part4_rls.sql",
  "_part5_rls_delete.sql",
  "_part6_signup.sql",
];

let sql = parts.map((p) => fs.readFileSync(path.join(dir, p), "utf8").replace(/\r\n/g, "\n")).join("\n");

// --- Generated RPC redefinitions -------------------------------------------
const dump = fs.readFileSync(path.join(dir, "_functiondefs_dump.sql"), "utf8").replace(/\r\n/g, "\n");

// pg_get_functiondef output is one CREATE OR REPLACE FUNCTION statement per
// function, separated by ";\n" (we appended the trailing semicolon + newline
// at dump time).
const defs = dump
  .split("\n;\n")
  .map((s) => s.replace(/^\s*\n/, "").replace(/\n+$/, ""))
  .filter((s) => s.trim().length > 0);

const order = [
  "create_bmr",
  "generate_installments",
  "link_plot_to_bmr",
  "record_payment",
  "apply_allocation_plan",
  "edit_payment",
  "early_settlement",
  "create_development_charge",
  "edit_development_charge",
  "create_registration_charge",
  "edit_registration_charge",
  "edit_bmr_property_booking_money",
  "edit_installment_schedule",
  "correct_bmr_financials",
  "create_land_registration",
];

const byName = new Map();
for (const def of defs) {
  const m = def.match(/CREATE OR REPLACE FUNCTION public\.([a-z_]+)\(/);
  if (!m) throw new Error("cannot parse function name from dump");
  if (byName.has(m[1])) throw new Error("duplicate function in dump: " + m[1]);
  byName.set(m[1], def);
}

for (const name of order) {
  if (!byName.has(name)) throw new Error("missing function in dump: " + name);
  let def = byName.get(name);
  const occurrences = (def.match(/public\.require_admin\(p_actor_id\)/g) || []).length;
  if (occurrences !== 1) {
    throw new Error(`${name}: expected exactly 1 require_admin gate, found ${occurrences}`);
  }
  def = def.replace(
    "public.require_admin(p_actor_id)",
    "public.require_company_member(p_actor_id)"
  );
  sql += `\n-- ${name}: NORMAL company operation — ADMIN wall -> company-member wall.\n${def}\n;\n`;
}

fs.writeFileSync(outFile, sql, "utf8");
console.log(`wrote ${outFile} (${sql.length} chars, ${defs.length} RPC redefinitions)`);
