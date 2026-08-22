import { requireAdmin } from "@/lib/server/auth";
import {
  cancelRefund,
  createRefund,
  type CancelRefundParams,
  type CreateRefundParams,
} from "@/lib/repositories/refund.repository";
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
  return createRefund(params);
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
}