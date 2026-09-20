import { requireAdmin, requireCompanyMember } from "@/lib/server/auth";
import { notifyPaymentReceived } from "@/lib/services/notification-producers";
import {
  bouncePayment,
  cancelPayment,
  editPayment,
  recordPayment,
  type BouncePaymentParams,
  type CancelPaymentParams,
  type EditPaymentParams,
  type RecordPaymentParams,
} from "@/lib/repositories/payment.repository";
import type { AllocationType, Json, PaymentMethod } from "@/lib/supabase/types";
import {
  requireAllocationPlan,
  requireAmount,
  requireDate,
  requireMethodDetails,
  requireOneOf,
  requireOptionalString,
  requireString,
  requireUuid,
} from "@/lib/server/validation";

export interface AllocationInput {
  type: AllocationType;
  targetId: string;
  amount: string;
  bmrPropertyId?: string | null;
}

export interface RecordPaymentInput {
  bmrId: string;
  amount: string;
  paymentDate: string;
  method: PaymentMethod;
  plan: AllocationInput[];
  receiptNumber?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
}

const METHODS = ["CASH", "CHEQUE", "BANK", "MOBILE_BANKING"] as const;

export async function record(input: RecordPaymentInput): Promise<string> {
  // Class A (normal operation): record_payment runs require_company_member (00070).
  const session = await requireCompanyMember();

  const bmrId = requireUuid(input.bmrId, "BMR id");
  const amount = requireAmount(input.amount, "Amount");
  const paymentDate = requireDate(input.paymentDate, "Payment date");
  const method = requireOneOf(input.method, "Method", METHODS);
  const receiptNumber = requireOptionalString(input.receiptNumber, 100);
  const notes = requireOptionalString(input.notes, 1000);
  const { chequeNumber, chequeDate, bankName, mobileBankingProvider, transactionReference } =
    requireMethodDetails(method, input);

  const plan: Json[] = requireAllocationPlan(input.plan, amount).map((e) => ({
    type: e.type,
    target_id: e.target_id,
    amount: e.amount,
    bmr_property_id: e.bmr_property_id,
  }));

  const params: RecordPaymentParams = {
    bmrId,
    amount: Number(amount),
    paymentDate,
    method,
    plan,
    actorId: session.user.id,
    receiptNumber,
    chequeNumber,
    chequeDate,
    bankName,
    mobileBankingProvider,
    transactionReference,
    notes,
  };
  const paymentId = await recordPayment(params);
  // Notification producer: runs only after record_payment committed (the RPC
  // returns the payment id), and never fails the completed payment.
  await notifyPaymentReceived({
    recipientId: session.user.id,
    bmrId,
    paymentId,
    amount: Number(amount),
    method,
    paymentDate,
    receiptNumber,
  });
  return paymentId;
}

export interface EditPaymentInput {
  paymentId: string;
  amount: string;
  paymentDate: string;
  method: PaymentMethod;
  plan: AllocationInput[];
  receiptNumber?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
}

export async function edit(input: EditPaymentInput): Promise<void> {
  // Class A (normal operation): edit_payment runs require_company_member (00070).
  const session = await requireCompanyMember();

  const paymentId = requireUuid(input.paymentId, "Payment id");
  const amount = requireAmount(input.amount, "Amount");
  const paymentDate = requireDate(input.paymentDate, "Payment date");
  const method = requireOneOf(input.method, "Method", METHODS);
  const receiptNumber = requireOptionalString(input.receiptNumber, 100);
  const notes = requireOptionalString(input.notes, 1000);
  const { chequeNumber, chequeDate, bankName, mobileBankingProvider, transactionReference } =
    requireMethodDetails(method, input);

  const plan: Json[] = requireAllocationPlan(input.plan, amount).map((e) => ({
    type: e.type,
    target_id: e.target_id,
    amount: e.amount,
    bmr_property_id: e.bmr_property_id,
  }));

  const params: EditPaymentParams = {
    paymentId,
    amount: Number(amount),
    paymentDate,
    method,
    plan,
    actorId: session.user.id,
    receiptNumber,
    chequeNumber,
    chequeDate,
    bankName,
    mobileBankingProvider,
    transactionReference,
    notes,
  };
  await editPayment(params);
}

export interface CancelPaymentInput {
  paymentId: string;
  reason: string;
}

/** Class B (destructive): reversing a payment stays ADMIN-only (cancel_payment). */
export async function cancel(input: CancelPaymentInput): Promise<void> {
  const session = await requireAdmin();
  const paymentId = requireUuid(input.paymentId, "Payment id");
  const reason = requireString(input.reason, "Cancellation reason", 1000);

  const params: CancelPaymentParams = { paymentId, reason, actorId: session.user.id };
  await cancelPayment(params);
}

export interface BouncePaymentInput {
  paymentId: string;
  reason: string;
}

/** Class B (destructive): reversing a receipt stays ADMIN-only (bounce_cheque). */
export async function bounce(input: BouncePaymentInput): Promise<void> {
  const session = await requireAdmin();
  const paymentId = requireUuid(input.paymentId, "Payment id");
  const reason = requireString(input.reason, "Bounce reason", 1000);

  const params: BouncePaymentParams = { paymentId, reason, actorId: session.user.id };
  await bouncePayment(params);
}
