/**
 * The positive-Taka-amount rule, shared deliberately by the authoritative
 * server check (`lib/server/validation.ts` — `requireAmount`) and the Record
 * Payment wizard's Payment information step, so the client gate and the server
 * rule can never drift apart.
 *
 * Rule: the text must be digits, optionally followed by a fraction of at most
 * two decimal places, and its numeric value must be strictly positive.
 *
 *   valid:   "0.01"  "1"  "1.5"  "1500"  "1500.5"  "1500.50"  " 1500 " (trimmed)
 *   invalid: ""  "0"  "0.00"  "0.001"  "1.001"  "1500.005"  "-1"  "1e3"  ".5"
 *
 * The check runs on the raw string exactly as entered — no float round-trip —
 * so a malformed value can never be silently normalised into an accepted one.
 */
const AMOUNT_RE = /^\d+(\.\d{1,2})?$/;

export function isPositiveAmount(value: unknown): value is string {
  return typeof value === "string" && AMOUNT_RE.test(value.trim()) && Number(value) > 0;
}
