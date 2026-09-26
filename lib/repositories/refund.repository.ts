import { createClient } from "@/lib/supabase/server";
import type { Database, PaymentMethod } from "@/lib/supabase/types";
import { clampPageToTotal, matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type RefundRow = Database["public"]["Tables"]["refunds"]["Row"];
export type RefundAllocationRow = Database["public"]["Tables"]["refund_allocations"]["Row"];

export interface ListRefundsOptions extends PageOptions {
  bmrId?: string;
  bmrIds?: string[];
  paymentId?: string;
  paymentIds?: string[];
  status?: RefundRow["status"];
}

export async function listRefunds(options: ListRefundsOptions = {}): Promise<PageResult<RefundRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total (same convention as listAuditLogs
  // in audit.repository.ts and listLedger in ledger.repository.ts).
  const buildQuery = (head: boolean) => {
    let query = supabase.from("refunds").select("*", { count: "exact", head });
    if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
    if (options.paymentId) query = query.eq("payment_id", options.paymentId);
    if (options.status) query = query.eq("status", options.status);
    const orParts: string[] = [];
    if (options.bmrIds && options.bmrIds.length > 0) orParts.push(`bmr_id.in.(${options.bmrIds.join(",")})`);
    if (options.paymentIds && options.paymentIds.length > 0) orParts.push(`payment_id.in.(${options.paymentIds.join(",")})`);
    if (orParts.length > 0) query = query.or(orParts.join(","));
    return query;
  };
  // An offset past the row count makes PostgREST reject the Range header with
  // PGRST103 / HTTP 416 ("Requested range not satisfiable"). Pages beyond the
  // first therefore resolve the filtered total via a cheap head-only count and
  // clamp down to the final page. Page 1 keeps its original single-query path.
  let effectivePage = page;
  if (page > 1) {
    const { count: filteredTotal, error: countError } = await buildQuery(true);
    if (countError) throwOnError(countError);
    effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
  }
  const { from, to } = pageRange(effectivePage, pageSize);
  const { data, count, error } = await buildQuery(false)
    .order("refund_date", { ascending: false })
    .order("id")
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}

/**
 * Search refunds by the source payment's receipt / transaction reference, and
 * (for numeric queries) also by exact BMR number. Both axes are combined as a
 * flat OR; the active status filter is delegated to listRefunds.
 */
export async function searchRefunds(query: string, options: ListRefundsOptions = {}): Promise<PageResult<RefundRow>> {
  const { page, pageSize } = normalizePage(options);
  const trimmed = query.trim();
  const pattern = matchPattern(trimmed);
  // Quote as PostgREST literal so commas, parentheses, and quotes in user input
  // cannot corrupt the or=(...) logic tree. PostgREST strips the quotes before ILIKE.
  const orPattern = `"${pattern.replace(/"/g, '""')}"`;
  const supabase = await createClient();

  const paymentIds = new Set<string>();
  const bmrIds = new Set<string>();

  const { data: payments, error: payError } = await supabase
    .from("payments")
    .select("id")
    .or(`receipt_number.ilike.${orPattern},transaction_reference.ilike.${orPattern}`);
  if (payError) throwOnError(payError);
  for (const p of payments ?? []) paymentIds.add(p.id);

  if (/^\d+$/.test(trimmed)) {
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .eq("bmr_number", Number(trimmed));
    if (bmrError) throwOnError(bmrError);
    for (const b of bmrs ?? []) bmrIds.add(b.id);
    if (bmrIds.size > 0) {
      const { data: bmrPayments, error: bmrPayError } = await supabase
        .from("payments")
        .select("id")
        .in("bmr_id", [...bmrIds]);
      if (bmrPayError) throwOnError(bmrPayError);
      for (const p of bmrPayments ?? []) paymentIds.add(p.id);
    }
  }

  if (paymentIds.size === 0 && bmrIds.size === 0) {
    return { rows: [], total: 0, page, pageSize };
  }

  return listRefunds({
    ...options,
    paymentIds: [...paymentIds],
    bmrIds: [...bmrIds],
  });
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