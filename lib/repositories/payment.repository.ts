import { createClient } from "@/lib/supabase/server";
import type { Database, Json, PaymentMethod, PaymentStatus } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type PaymentRow = Database["public"]["Tables"]["payments"]["Row"];
export type PaymentAllocationRow = Database["public"]["Tables"]["payment_allocations"]["Row"];
export type PaymentRefundRow = Database["public"]["Views"]["v_payment_refunds"]["Row"];

export async function getPaymentRefundSummary(paymentId: string): Promise<PaymentRefundRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_payment_refunds")
    .select("*")
    .eq("payment_id", paymentId)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export interface RecordPaymentParams {
  bmrId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  plan: Json[];
  actorId: string;
  receiptNumber?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
}

export async function recordPayment(params: RecordPaymentParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_payment", {
    p_bmr_id: params.bmrId,
    p_amount: params.amount,
    p_payment_date: params.paymentDate,
    p_method: params.method,
    p_plan: params.plan,
    p_actor_id: params.actorId,
    p_receipt_number: params.receiptNumber ?? undefined,
    p_cheque_number: params.chequeNumber ?? undefined,
    p_cheque_date: params.chequeDate ?? undefined,
    p_bank_name: params.bankName ?? undefined,
    p_mobile_banking_provider: params.mobileBankingProvider ?? undefined,
    p_transaction_reference: params.transactionReference ?? undefined,
    p_notes: params.notes ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}


export interface EditPaymentParams {
  paymentId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  plan: Json[];
  actorId: string;
  receiptNumber?: string | null;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
  notes?: string | null;
}

export async function editPayment(params: EditPaymentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_payment", {
    p_payment_id: params.paymentId,
    p_new_amount: params.amount,
    p_new_payment_date: params.paymentDate,
    p_new_method: params.method,
    p_new_plan: params.plan,
    p_actor_id: params.actorId,
    p_new_receipt_number: params.receiptNumber ?? undefined,
    p_new_cheque_number: params.chequeNumber ?? undefined,
    p_new_cheque_date: params.chequeDate ?? undefined,
    p_new_bank_name: params.bankName ?? undefined,
    p_new_mobile_banking_provider: params.mobileBankingProvider ?? undefined,
    p_new_transaction_reference: params.transactionReference ?? undefined,
    p_new_notes: params.notes ?? undefined,
  });
  if (error) throwOnError(error);
}

export interface BouncePaymentParams {
  paymentId: string;
  reason: string;
  actorId: string;
}

export async function bouncePayment(params: BouncePaymentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("bounce_cheque", {
    p_payment_id: params.paymentId,
    p_reason: params.reason,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}

export interface CancelPaymentParams {
  paymentId: string;
  reason: string;
  actorId: string;
}

export async function cancelPayment(params: CancelPaymentParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_payment", {
    p_payment_id: params.paymentId,
    p_reason: params.reason,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}

export interface ListPaymentsOptions extends PageOptions {
  bmrId?: string;
  status?: PaymentStatus;
}

export async function listPayments(options: ListPaymentsOptions = {}): Promise<PageResult<PaymentRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("payments").select("*", { count: "exact" });
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  if (options.status) query = query.eq("status", options.status);
  const { data, count, error } = await query.order("payment_date", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function getPayment(id: string): Promise<PaymentRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getPaymentsByIds(ids: string[]): Promise<PaymentRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * Batch refund summary (net received) for a set of payments — the authoritative
 * v_payment_refunds view, fetched in one query instead of per payment.
 */
export async function listPaymentRefundSummaries(paymentIds: string[]): Promise<PaymentRefundRow[]> {
  if (paymentIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_payment_refunds").select("*").in("payment_id", paymentIds);
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * Payment ids (from the given set) that currently hold at least one ACTIVE
 * allocation. This is the same source the refund wizard reads: refundable
 * amount for a payment is Σ its ACTIVE payment_allocations (refunded
 * allocations are REVERSED and drop out), so a payment with none has nothing
 * to refund. One batched query instead of per-payment reads.
 */
export async function listPaymentIdsWithActiveAllocations(paymentIds: string[]): Promise<string[]> {
  if (paymentIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_allocations")
    .select("payment_id")
    .in("payment_id", paymentIds)
    .eq("status", "ACTIVE");
  if (error) throwOnError(error);
  return [...new Set((data ?? []).map((row) => row.payment_id))];
}

export async function listPaymentAllocations(paymentId: string): Promise<PaymentAllocationRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_allocations")
    .select("*")
    .eq("payment_id", paymentId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
}

export interface InstallmentAllocationWithPayment {
  id: string;
  amount: number;
  status: PaymentAllocationRow["status"];
  createdAt: string;
  payment: {
    id: string;
    receiptNumber: string | null;
    chequeNumber: string | null;
    transactionReference: string | null;
    method: PaymentRow["method"];
    paymentDate: string;
    status: PaymentRow["status"];
  } | null;
}

/**
 * All payment allocations that fund a single installment, with the parent
 * payment joined in the same query (no N+1). Reversed allocations are included
 * so the history stays honest; callers decide how to present them.
 */
export async function listInstallmentAllocations(installmentId: string): Promise<InstallmentAllocationWithPayment[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_allocations")
    .select(
      "id, amount, status, created_at, payment:payments (id, receipt_number, cheque_number, transaction_reference, method, payment_date, status)"
    )
    .eq("installment_id", installmentId)
    .order("created_at");
  if (error) throwOnError(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    amount: row.amount,
    status: row.status,
    createdAt: row.created_at,
    payment: row.payment
      ? {
          id: row.payment.id,
          receiptNumber: row.payment.receipt_number,
          chequeNumber: row.payment.cheque_number,
          transactionReference: row.payment.transaction_reference,
          method: row.payment.method,
          paymentDate: row.payment.payment_date,
          status: row.payment.status,
        }
      : null,
  }));
}

export interface DevChargeAllocationWithPayment {
  id: string;
  amount: number;
  status: PaymentAllocationRow["status"];
  createdAt: string;
  payment: {
    id: string;
    receiptNumber: string | null;
    chequeNumber: string | null;
    transactionReference: string | null;
    method: PaymentRow["method"];
    paymentDate: string;
    status: PaymentRow["status"];
  } | null;
}

/**
 * All payment allocations that fund a single development charge, with the
 * parent payment joined in the same query (no N+1). Reversed allocations are
 * included so the history stays honest; callers decide how to present them.
 */
export async function listDevChargeAllocations(devChargeId: string): Promise<DevChargeAllocationWithPayment[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_allocations")
    .select(
      "id, amount, status, created_at, payment:payments (id, receipt_number, cheque_number, transaction_reference, method, payment_date, status)"
    )
    .eq("development_charge_id", devChargeId)
    .order("created_at");
  if (error) throwOnError(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    amount: row.amount,
    status: row.status,
    createdAt: row.created_at,
    payment: row.payment
      ? {
          id: row.payment.id,
          receiptNumber: row.payment.receipt_number,
          chequeNumber: row.payment.cheque_number,
          transactionReference: row.payment.transaction_reference,
          method: row.payment.method,
          paymentDate: row.payment.payment_date,
          status: row.payment.status,
        }
      : null,
  }));
}

/**
 * All payment allocations that fund a single registration charge, with the
 * parent payment joined in the same query (no N+1). Reversed allocations are
 * included so the history stays honest; callers decide how to present them.
 */
export async function listRegistrationChargeAllocations(
  registrationChargeId: string
): Promise<DevChargeAllocationWithPayment[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("payment_allocations")
    .select(
      "id, amount, status, created_at, payment:payments (id, receipt_number, cheque_number, transaction_reference, method, payment_date, status)"
    )
    .eq("registration_charge_id", registrationChargeId)
    .order("created_at");
  if (error) throwOnError(error);
  return (data ?? []).map((row) => ({
    id: row.id,
    amount: row.amount,
    status: row.status,
    createdAt: row.created_at,
    payment: row.payment
      ? {
          id: row.payment.id,
          receiptNumber: row.payment.receipt_number,
          chequeNumber: row.payment.cheque_number,
          transactionReference: row.payment.transaction_reference,
          method: row.payment.method,
          paymentDate: row.payment.payment_date,
          status: row.payment.status,
        }
      : null,
  }));
}

/**
 * Search payments by receipt / cheque / transaction reference, and (for
 * numeric queries) by exact BMR number. The reference matches and the BMR
 * match are combined as one flat OR so numeric queries return payments of that
 * BMR even when their references do not contain the number. Active status
 * filters are applied so a search never silently drops the selected filter.
 */
export async function searchPayments(query: string, options: ListPaymentsOptions = {}): Promise<PageResult<PaymentRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const trimmed = query.trim();
  const pattern = matchPattern(trimmed);
  const supabase = await createClient();

  let builder = supabase.from("payments").select("*", { count: "exact" });
  if (options.status) builder = builder.eq("status", options.status);

  const orParts: string[] = [
    `receipt_number.ilike.${pattern}`,
    `cheque_number.ilike.${pattern}`,
    `transaction_reference.ilike.${pattern}`,
  ];

  if (/^\d+$/.test(trimmed)) {
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", Number(trimmed));
    if (bmrError) throwOnError(bmrError);
    const bmrIds = bmrs?.map((b) => b.id) ?? [];
    if (bmrIds.length > 0) orParts.push(`bmr_id.in.(${bmrIds.join(",")})`);
  }

  const { data, count, error } = await builder.or(orParts.join(",")).order("payment_date", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}