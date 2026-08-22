import { createClient } from "@/lib/supabase/server";
import type { Database, PaymentMethod } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type RefundRow = Database["public"]["Tables"]["refunds"]["Row"];
export type RefundAllocationRow = Database["public"]["Tables"]["refund_allocations"]["Row"];

export interface ListRefundsOptions extends PageOptions {
  bmrId?: string;
  paymentId?: string;
  status?: RefundRow["status"];
}

export async function listRefunds(options: ListRefundsOptions = {}): Promise<PageResult<RefundRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("refunds").select("*", { count: "exact" });
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  if (options.paymentId) query = query.eq("payment_id", options.paymentId);
  if (options.status) query = query.eq("status", options.status);
  const { data, count, error } = await query.order("refund_date", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function getRefund(id: string): Promise<RefundRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("refunds").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function listRefundAllocations(refundId: string): Promise<RefundAllocationRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("refund_allocations")
    .select("*")
    .eq("refund_id", refundId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
}

export type BmrRefundSummary = Database["public"]["Views"]["v_bmr_refunds"]["Row"];

export async function getBmrRefundSummary(bmrId: string): Promise<BmrRefundSummary | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("v_bmr_refunds")
    .select("*")
    .eq("bmr_id", bmrId)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export interface CreateRefundParams {
  bmrId: string;
  paymentId: string;
  amount: number;
  refundDate: string;
  method: PaymentMethod;
  reason: string;
  approvedBy: string;
  targetAllocationIds: string[];
  actorId: string;
  chequeNumber?: string | null;
  chequeDate?: string | null;
  bankName?: string | null;
  mobileBankingProvider?: string | null;
  transactionReference?: string | null;
}

export async function createRefund(params: CreateRefundParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("refund_payment", {
    p_bmr_id: params.bmrId,
    p_payment_id: params.paymentId,
    p_amount: params.amount,
    p_refund_date: params.refundDate,
    p_method: params.method,
    p_reason: params.reason,
    p_approved_by: params.approvedBy,
    p_target_allocation_ids: params.targetAllocationIds,
    p_actor_id: params.actorId,
    p_cheque_number: params.chequeNumber ?? undefined,
    p_cheque_date: params.chequeDate ?? undefined,
    p_bank_name: params.bankName ?? undefined,
    p_mobile_banking_provider: params.mobileBankingProvider ?? undefined,
    p_transaction_reference: params.transactionReference ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}

export interface CancelRefundParams {
  refundId: string;
  reason: string;
  actorId: string;
}

export async function cancelRefund(params: CancelRefundParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_refund", {
    p_refund_id: params.refundId,
    p_reason: params.reason,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}