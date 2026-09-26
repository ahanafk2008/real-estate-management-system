import type { AppError } from "@/lib/server/errors";

/**
 * Record Payment submission failure copy (defects D-1 + D-3).
 *
 * `paymentRecordAction` logs the raw error (logger.error keeps the actual
 * Postgres / RPC text for diagnostics) but returns only what this module
 * produces, so raw database wording — table, constraint and column names,
 * RPC implementation text — can never reach the browser. Every message is
 * self-contained: it states that the payment was NOT recorded and what the
 * user should do next, which is exactly what the Review-step alert needs.
 *
 * Imported by the client wizard (network-rejection fallback), so it must
 * stay free of server-only imports — types from lib/server/errors only.
 */
export const PAYMENT_RECORD_FAILURE = {
  /** Validation-shaped failures: the submitted input needs fixing. */
  inputCheck:
    "This payment could not be recorded. Check the payment amount and allocation, then try again.",
  /** Integrity/allocation rejections: the reviewed state no longer holds. */
  allocationInvalid:
    "This payment could not be recorded because the allocation is no longer valid. Please review the allocation and try again.",
  /** Unexpected or server-side failures: never reveal how they happened. */
  unexpected:
    "We couldn't record this payment right now. No payment was recorded. Please review the details and try again.",
} as const;

/* --- Failure classification ------------------------------------------------
 * mapError() preserves the original message inside the AppError, so at this
 * point the text is either app-authored gate/validation copy (safe) or raw
 * Postgres / plpgsql-raised wording (never safe). The patterns below separate
 * the two by provenance; only app-authored gate copy may pass through.
 */

/* RPC business rejections (migration 00070) keep their function-name prefix. */
const RPC_ALLOCATION_RE = /^apply_allocation_plan:/;
const RPC_RECORD_RE = /^record_payment:/;
/* The record_payment rejections the user can actually fix by re-checking the
   payment; the BMR-state ones (not owned / not active / does not exist) are
   stale-page conditions a retry cannot fix, so they fall through to the
   generic message. */
const RPC_RECORD_INPUT_RE =
  /^record_payment:.*(amount must|payment_date and|allocation plan|plan total)/;

/* Postgres families: constraint/unique rejections mean the committed state
   changed underneath the wizard (stale allocation, double submission) — the
   allocation story; input-syntax rejections are fixable input. */
const DB_CONSTRAINT_RE =
  /violates (?:check|unique|foreign key|not-null) constraint|duplicate key value|null value in column|insert or update on table|conflicting key value/i;
const DB_INPUT_RE =
  /invalid input syntax|value too long|value out of range|numeric field overflow/i;
/* Anything else Postgres-shaped names relations, columns or functions —
   implementation detail, never shown. */
const DB_INTERNAL_RE =
  /relation "|table "|column "|\bconstraint "|permission denied|syntax error|SQLSTATE|does not exist/i;

type FailureKind = "input" | "allocation" | "internal";

function classify(message: string): FailureKind | null {
  if (RPC_ALLOCATION_RE.test(message)) return "allocation";
  if (RPC_RECORD_RE.test(message)) {
    return RPC_RECORD_INPUT_RE.test(message) ? "input" : "internal";
  }
  if (DB_CONSTRAINT_RE.test(message)) return "allocation";
  if (DB_INPUT_RE.test(message)) return "input";
  if (DB_INTERNAL_RE.test(message)) return "internal";
  return null;
}

/**
 * Sanitized, user-facing message for a failed Record Payment submission.
 * Runs server-side only: the raw error stays in the log, the client receives
 * this. Codes that mapError only ever produces from app-authored errors
 * (AUTH, MFA_REQUIRED, …) keep their original message; everything carrying
 * database provenance — or none of the known safe codes — collapses to one
 * of PAYMENT_RECORD_FAILURE's canonical strings.
 */
export function paymentRecordFailureMessage(error: AppError): string {
  const kind = classify(error.message);
  if (kind === "allocation") return PAYMENT_RECORD_FAILURE.allocationInvalid;
  if (kind === "input") return PAYMENT_RECORD_FAILURE.inputCheck;
  if (kind === "internal") return PAYMENT_RECORD_FAILURE.unexpected;

  switch (error.code) {
    case "VALIDATION":
      return PAYMENT_RECORD_FAILURE.inputCheck;
    case "CONFLICT":
      // 40001 serialization failure (23505 text is caught by classify above):
      // a concurrent writer changed what this submission reviewed.
      return PAYMENT_RECORD_FAILURE.allocationInvalid;
    // Gate copy written by the application (lib/server/auth.ts and friends):
    // already user-facing, actionable, and free of internals — safe as-is.
    case "AUTH":
    case "MFA_REQUIRED":
    case "NOT_ACTIVE":
    case "NOT_COMPANY_MEMBER":
    case "NOT_FOUND":
    case "LIMIT_EXCEEDED":
      return error.message;
    // NOT_ADMIN carries database 42501 text ("permission denied for …") when
    // it comes from the database, and UNKNOWN is anything unrecognized —
    // neither message may pass through.
    case "NOT_ADMIN":
    case "UNKNOWN":
    default:
      return PAYMENT_RECORD_FAILURE.unexpected;
  }
}