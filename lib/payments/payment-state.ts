import type { BmrStatus, PaymentStatus } from "@/lib/supabase/types";
import { titleCase } from "@/utils/format";

/**
 * Derived presentation state for a payment — never persisted, never a DB
 * column, never a substitute for `payments.status`.
 *
 * `payments.status` is the authoritative financial record state:
 *   ACTIVE    = a valid, received payment (money collected, allocations applied)
 *   CANCELLED = cancelled; allocations reversed
 *   BOUNCED   = cheque bounced; allocations reversed
 * and CANCELLED / BOUNCED are final.
 *
 * Whether an ACTIVE payment can still be edited / cancelled / refunded is a
 * SEPARATE fact driven by the BMR lifecycle: every financial mutation RPC
 * (edit_payment, cancel_payment, bounce_cheque, refund_payment — migration
 * 00042) raises once the BMR is no longer ACTIVE, and migration 00045 freezes
 * the remaining obligation-adjustment functions. A payment on a COMPLETED (or
 * CANCELLED) BMR is therefore VALID but FINALIZED: the record stays ACTIVE,
 * but it is immutable unless the BMR reopens (settlement cancellation).
 *
 * The UI uses this helper to say BOTH things at once:
 *   "the payment was successfully received and remains a valid active record"
 *   AND "it cannot be edited/refunded because its BMR is completed".
 */
export type PaymentDerivedKey = "CANCELLED" | "BOUNCED" | "FINALIZED" | "ACTIVE";

export interface PaymentDerivedState {
  key: PaymentDerivedKey;
  /** Short badge label, e.g. "Finalized". */
  label: string;
  /** Full explanation of what the state means. */
  reason: string;
}

export function derivePaymentState(
  paymentStatus: PaymentStatus,
  bmrStatus: BmrStatus | null | undefined
): PaymentDerivedState {
  if (paymentStatus === "CANCELLED") {
    return {
      key: "CANCELLED",
      label: "Cancelled",
      reason: "This payment was cancelled and its allocations were reversed.",
    };
  }
  if (paymentStatus === "BOUNCED") {
    return {
      key: "BOUNCED",
      label: "Bounced",
      reason: "The cheque bounced and its allocations were reversed.",
    };
  }

  // ACTIVE payment = valid, received money. The BMR lifecycle decides whether
  // it is still actionable or locked.
  if (bmrStatus !== "ACTIVE") {
    return {
      key: "FINALIZED",
      label: "Finalized",
      reason:
        `BMR ${titleCase(bmrStatus ?? "unavailable")} — the payment is valid and ` +
        "recorded, but the BMR is closed: financial records are frozen and " +
        "editing / refunds are unavailable.",
    };
  }
  return {
    key: "ACTIVE",
    label: "Active",
    reason: "BMR active — normal payment operations apply (admin only).",
  };
}