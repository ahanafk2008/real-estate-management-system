import { createNotificationForRecipient } from "@/lib/services/notification.service";
import { formatDate, formatTaka, titleCase, truncate } from "@/utils/format";

/**
 * Tier 1 synchronous notification producers.
 *
 * The missing producer layer: real business events (payment recorded, refund
 * created/cancelled, BMR cancelled) fan out to the existing per-user inbox
 * through `createNotificationForRecipient`, which is the single creation
 * choke point — the notification-preference gate (00060) and the
 * recipient === signed-in-user rule live there and are deliberately NOT
 * bypassed here.
 *
 * Invariants every producer keeps:
 *   * Callers invoke these ONLY AFTER the business mutation succeeded. Each
 *     business flow is a single Postgres RPC (record_payment, create_refund,
 *     cancel_refund, cancel_bmr) that has committed by the time it returns,
 *     so a notification is never created for an operation that rolls back,
 *     and the notification itself can never be rolled back with it.
 *   * The recipient is the signed-in user who performed the action (the
 *     per-user notification model — notifications are personal; there is no
 *     other legitimate recipient in this architecture).
 *   * Best-effort: a notification failure is logged and swallowed. The
 *     business mutation is already committed; surfacing an error would make
 *     the UI report failure for a completed operation and invite a duplicate
 *     resubmission.
 *   * Message content is built from data that already exists in the calling
 *     scope (or a single row read of the just-mutated entity) — no invented
 *     rules, no scheduler, no date-based categories (Tier 2+).
 */

/** Message cap is 500 chars; the reason gets a bounded slice of it. */
const REASON_MAX = 120;

function reasonSuffix(reason: string | null | undefined): string {
  const trimmed = reason?.trim();
  return trimmed ? ` Reason: ${truncate(trimmed, REASON_MAX)}` : "";
}

async function emit(params: {
  recipientId: string;
  type: string;
  title: string;
  message: string;
  entityType: string;
  entityId: string;
}): Promise<void> {
  try {
    await createNotificationForRecipient({
      recipientId: params.recipientId,
      type: params.type,
      title: params.title,
      message: params.message,
      entityType: params.entityType,
      entityId: params.entityId,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        action: "notification-producer",
        type: params.type,
        entityType: params.entityType,
        entityId: params.entityId,
        error: error instanceof Error ? error.message : String(error),
      })
    );
  }
}

export interface PaymentReceivedNotificationInput {
  recipientId: string;
  bmrId: string;
  paymentId: string;
  amount: number;
  method: string;
  paymentDate: string;
  receiptNumber?: string | null;
}

/** PAYMENT_RECEIVED — a payment was successfully recorded on a BMR. */
export async function notifyPaymentReceived(input: PaymentReceivedNotificationInput): Promise<void> {
  const receipt = input.receiptNumber ? ` Receipt ${input.receiptNumber}.` : "";
  await emit({
    recipientId: input.recipientId,
    type: "PAYMENT_RECEIVED",
    title: "Payment received",
    message: `${formatTaka(input.amount)} received via ${titleCase(input.method)} on ${formatDate(
      input.paymentDate
    )}.${receipt}`,
    entityType: "payments",
    entityId: input.paymentId,
  });
}

export interface RefundStatusChangedNotificationInput {
  recipientId: string;
  refundId: string;
  status: "CREATED" | "CANCELLED";
  /** Optional context of the just-mutated refund; omit when unavailable. */
  amount?: number | null;
  method?: string | null;
  reason?: string | null;
}

/** REFUND_STATUS_CHANGED — a refund was created or cancelled. */
export async function notifyRefundStatusChanged(
  input: RefundStatusChangedNotificationInput
): Promise<void> {
  const subject =
    input.amount != null
      ? `Refund of ${formatTaka(input.amount)}${input.method ? ` via ${titleCase(input.method)}` : ""}`
      : "A refund";
  const action =
    input.status === "CANCELLED"
      ? "was cancelled — the money returns to the payment's allocations."
      : "was recorded against the original payment.";
  await emit({
    recipientId: input.recipientId,
    type: "REFUND_STATUS_CHANGED",
    title: input.status === "CANCELLED" ? "Refund cancelled" : "Refund recorded",
    message: `${subject} ${action}${reasonSuffix(input.reason)}`,
    entityType: "refunds",
    entityId: input.refundId,
  });
}

export interface BmrStatusChangedNotificationInput {
  recipientId: string;
  bmrId: string;
  status: "CANCELLED";
  /** Optional context of the just-mutated BMR; omit when unavailable. */
  bmrNumber?: string | null;
  reason?: string | null;
}

/** BMR_STATUS_CHANGED — a BMR account was cancelled. */
export async function notifyBmrStatusChanged(
  input: BmrStatusChangedNotificationInput
): Promise<void> {
  const subject = input.bmrNumber != null ? `BMR #${input.bmrNumber}` : "A BMR account";
  await emit({
    recipientId: input.recipientId,
    type: "BMR_STATUS_CHANGED",
    title: "BMR cancelled",
    message: `${subject} was cancelled. Outstanding unpaid obligations were voided.${reasonSuffix(input.reason)}`,
    entityType: "bmr_accounts",
    entityId: input.bmrId,
  });
}
