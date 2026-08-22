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

export async function searchPayments(query: string, options: PageOptions = {}): Promise<PageResult<PaymentRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const pattern = matchPattern(query);
  const supabase = await createClient();

  let queryBuilder = supabase
    .from("payments")
    .select("*", { count: "exact" })
    .or(`receipt_number.ilike.${pattern},cheque_number.ilike.${pattern},transaction_reference.ilike.${pattern}`);
  if (/^\d+$/.test(query.trim())) {
    queryBuilder = queryBuilder.or(`bmr_accounts.bmr_number.eq.${query.trim()}`, { foreignTable: "bmr_accounts" });
  }
  const { data, count, error } = await queryBuilder.order("payment_date", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}