/**
 * D-5 rule-level verification (no browser): the shared positive-amount
 * predicate used by the Record Payment wizard's Payment information step and
 * the server's authoritative isAmount / requireAmount must agree on every
 * fixture — they are now the same implementation (lib/payments/amount), so the
 * only way this test fails is if someone forks the rule again.
 *
 * Run:
 *   node --import ./tests/d5-alias-loader.mjs tests/d5-amount-rule-verify.mjs
 */
import assert from "node:assert/strict";
import { isPositiveAmount } from "@/lib/payments/amount.ts";
import { isAmount, requireAmount } from "@/lib/server/validation.ts";

const INVALID = [
  "", " ", "0", "0.00", "0.000", "000", "0.001", "0.0015",
  "1.001", "1500.005", "12.345", "1..2",
  "-1", "-0.01", "-1500",
  "1e3", "1E3", ".5", "1.", "+5", "1,500", "1500,50", "abc", "1 500",
  null, undefined, 1500, 1500.5,
];

const VALID = [
  "0.01", "0.1", "1", "1.5", "1500", "1500.5", "1500.50", "1500.00",
  "01.50", " 1500 ", "9999999999.99",
];

let passed = 0;
const failures = [];
function check(name, ok, detail = "") {
  if (ok) {
    passed += 1;
    console.log(`  PASS ${name}${detail ? `: ${detail}` : ""}`);
  } else {
    failures.push(name);
    console.log(`  FAIL ${name}: ${detail}`);
  }
}

for (const value of INVALID) {
  const label = JSON.stringify(value);
  check(`invalid rejected by shared rule: ${label}`, isPositiveAmount(value) === false);
  check(`invalid rejected by server isAmount: ${label}`, isAmount(value) === false);
  let threw = false;
  try {
    requireAmount(value, "Amount");
  } catch {
    threw = true;
  }
  check(`invalid rejected by requireAmount: ${label}`, threw);
}

for (const value of VALID) {
  const label = JSON.stringify(value);
  check(`valid accepted by shared rule: ${label}`, isPositiveAmount(value) === true);
  check(`valid accepted by server isAmount: ${label}`, isAmount(value) === true);
  if (typeof value === "string") {
    assert.equal(requireAmount(value, "Amount"), value.trim());
  } else {
    let threw = false;
    try {
      requireAmount(value, "Amount");
    } catch {
      threw = true;
    }
    check(`non-string rejected by requireAmount: ${label}`, threw);
  }
}

check(
  "server isAmount delegates to the shared predicate on every fixture",
  [...INVALID, ...VALID].every((v) => isAmount(v) === isPositiveAmount(v))
);

console.log(`\n${passed}/${passed + failures.length} rule checks passed`);
if (failures.length > 0) {
  console.log("FAILED: " + failures.join("; "));
  process.exit(1);
}
