import { requireAdmin } from "@/lib/server/auth";
import {
  cancelRefund,
  createRefund,
  getRefund,
  type CancelRefundParams,
  type CreateRefundParams,
} from "@/lib/repositories/refund.repository";
import { notifyRefundStatusChanged } from "@/lib/services/notification-producers";
import type { PaymentMethod } from "@/lib/supabase/types";
import { ValidationError } from "@/lib/server/errors";
import {
  requireAmount,
  requireDate,
  requireMethodDetails,
  requireOneOf,
  requireString,
  requireUuid,
} from "@/lib/server/validation";

export interface CreateRefundInput {
  bmrId: string;
  paymentId: string;
  amount: string;
  refundDate: string;
  method: PaymentMethod;
  reason: string;
  approvedBy: string;
  targetAllocationIds: string[];
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
}

const METHODS = ["CASH", "CHEQUE", "BANK", "MOBILE_BANKING"] as const;

export async function create(input: CreateRefundInput): Promise<string> {
  const session = await requireAdmin();
  const bmrId = requireUuid(input.bmrId, "BMR id");
  const paymentId = requireUuid(input.paymentId, "Payment id");
  const amount = requireAmount(input.amount, "Refund amount");
  const refundDate = requireDate(input.refundDate, "Refund date");
  const method = requireOneOf(input.method, "Method", METHODS);
  const reason = requireString(input.reason, "Refund reason", 1000);
  const approvedBy = requireUuid(input.approvedBy, "Approving admin id");
  if (!Array.isArray(input.targetAllocationIds) || input.targetAllocationIds.length === 0) {
    throw new ValidationError("At least one target allocation id is required.");
  }
  const targetAllocationIds = input.targetAllocationIds.map((id) =>
    requireUuid(id, "Target allocation id")
  );
  const { chequeNumber, chequeDate, bankName, mobileBankingProvider, transactionReference } =
    requireMethodDetails(method, input);

  const params: CreateRefundParams = {
    bmrId,
    paymentId,
    amount: Number(amount),
    refundDate,
    method,
    reason,
    approvedBy,
    targetAllocationIds,
    actorId: session.user.id,
    chequeNumber,
    chequeDate,
    bankName,
    mobileBankingProvider,
    transactionReference,
  };
  const refundId = await createRefund(params);
  // Notification producer: runs only after create_refund committed, and never
  // fails the completed refund.
  await notifyRefundStatusChanged({
    recipientId: session.user.id,
    refundId,
    status: "CREATED",
    amount: Number(amount),
    method,
    reason,
  });
  return refundId;
}

export interface CancelRefundInput {
  refundId: string;
  reason: string;
}

export async function cancel(input: CancelRefundInput): Promise<void> {
  const session = await requireAdmin();
  const refundId = requireUuid(input.refundId, "Refund id");
  const reason = requireString(input.reason, "Cancellation reason", 1000);

  const params: CancelRefundParams = { refundId, reason, actorId: session.user.id };
  await cancelRefund(params);
  // Notification producer: runs only after cancel_refund committed, and never
  // fails the completed cancellation. The refund row read is context for the
  // message only — its absence degrades the text, never the notification.
  let refund: Awaited<ReturnType<typeof getRefund>> = null;
  try {
    refund = await getRefund(refundId);
  } catch (error) {
    console.error(
      JSON.stringify({
        level: "error",
        action: "notification-producer-context",
        entityType: "refunds",
        entityId: refundId,
        error: error instanceof Error ? error.message : String(error),
      })
    );
  }
  await notifyRefundStatusChanged({
    recipientId: session.user.id,
    refundId,
    status: "CANCELLED",
    amount: refund?.amount ?? null,
    method: refund?.method ?? null,
    reason,
  });
}