import { createClient } from "@/lib/supabase/server";
import type { Database, Json, PaymentMethod, PaymentStatus } from "@/lib/supabase/types";
import { clampPageToTotal, matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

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
  /** Search-layer pre-filter for the refund picker: restrict matches to ACTIVE
   * payments on ACTIVE BMRs so the page window cannot be filled by ineligible
   * rows (e.g. payments of a customer's CANCELLED/COMPLETED BMRs crowding out
   * refundable ones under a customer-name search). Mirrors — never replaces —
   * the refund_payment guard, which stays the authority. */
  refundEligible?: boolean;
}

export async function listPayments(options: ListPaymentsOptions = {}): Promise<PageResult<PaymentRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total (same convention as listAuditLogs
  // in audit.repository.ts and listLedger in ledger.repository.ts).
  const buildQuery = (head: boolean) => {
    let query = supabase.from("payments").select("*", { count: "exact", head });
    if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
    if (options.status) query = query.eq("status", options.status);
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
  const { data, count, error } = await buildQuery(false).order("payment_date", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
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
 * Search payments by receipt / cheque / transaction reference, by exact BMR
 * number (numeric queries), and by customer name. The reference matches are
 * combined as one flat OR so numeric queries return payments of that BMR even
 * when their references do not contain the number; similarly a customer-name
 * query adds every BMR owned by the matching customer(s) — including several
 * BMRs under one customer — so the picker can aggregate across them. The
 * customer resolution mirrors the verified BMR picker on Record Payment
 * (searchLedger): customers.full_name ILIKE -> customers.id ->
 * bmr_accounts.customer_id -> all BMR ids. With `refundEligible`, the same
 * eligibility the refund RPC enforces (ACTIVE payment on an ACTIVE BMR) is
 * pushed into the SQL filters so the page window only holds refundable rows —
 * otherwise payments of a customer's CANCELLED/COMPLETED BMRs could crowd
 * eligible ones out of the window. The refund_payment RPC remains the sole
 * authority on refund eligibility; this is display filtering only. Active
 * status filters are applied so a search never silently drops the selected
 * filter.
 */
export async function searchPayments(query: string, options: ListPaymentsOptions = {}): Promise<PageResult<PaymentRow>> {
  const { page, pageSize } = normalizePage(options);
  const trimmed = query.trim();
  const pattern = matchPattern(trimmed);
  // The or=(...) logic tree below parses unquoted values on `(`, `)` and `,`,
  // so arbitrary user text would corrupt the tree (and raw `"` could hijack
  // parsing). Quote each value as a PostgREST quoted literal — the same
  // convention as listDeletedRecords (trash.repository.ts) — doubling any
  // embedded quote. Quotes are stripped by PostgREST before ILIKE, so the
  // %...% wildcard semantics and RLS are unchanged.
  const orPattern = `"${pattern.replace(/"/g, '""')}"`;
  const supabase = await createClient();

  const orParts: string[] = [
    `receipt_number.ilike.${orPattern}`,
    `cheque_number.ilike.${orPattern}`,
    `transaction_reference.ilike.${orPattern}`,
  ];
  // When pre-filtering for refund eligibility, only ACTIVE BMRs may contribute
  // their ids below — otherwise ineligible rows consume the page window.
  const bmrQuery = () => {
    let q = supabase.from("bmr_accounts").select("id");
    if (options.refundEligible) q = q.eq("status", "ACTIVE");
    return q;
  };

  if (/^\d+$/.test(trimmed)) {
    const { data: bmrs, error: bmrError } = await bmrQuery().eq("bmr_number", Number(trimmed));
    if (bmrError) throwOnError(bmrError);
    const bmrIds = bmrs?.map((b) => b.id) ?? [];
    if (bmrIds.length > 0) orParts.push(`bmr_id.in.(${bmrIds.join(",")})`);
  } else {
    // Customer-name search: every BMR of every customer whose full_name
    // matches the query (partial names included). Multiple BMRs under one
    // customer are all added, so their refundable payments surface together.
    const { data: matchingCustomers, error: custError } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", pattern);
    if (custError) throwOnError(custError);
    const customerIds = matchingCustomers?.map((c) => c.id) ?? [];
    if (customerIds.length > 0) {
      const { data: bmrAccounts, error: bmrError } = await bmrQuery().in("customer_id", customerIds);
      if (bmrError) throwOnError(bmrError);
      const bmrIds = bmrAccounts?.map((b) => b.id) ?? [];
      if (bmrIds.length > 0) orParts.push(`bmr_id.in.(${bmrIds.join(",")})`);
    }
  }

  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total (same convention as listPayments
  // above). The BMR/customer id resolution above runs first so both branches
  // share the identical OR tree.
  const buildQuery = (head: boolean) => {
    let builder = supabase.from("payments").select("*", { count: "exact", head });
    if (options.status) builder = builder.eq("status", options.status);
    if (options.refundEligible) builder = builder.eq("status", "ACTIVE");
    return builder.or(orParts.join(","));
  };
  // Same PGRST103 / HTTP 416 guard as listPayments: pages beyond the first
  // resolve the filtered total via a head-only count and clamp to the final
  // page instead of issuing an unsatisfiable Range.
  let effectivePage = page;
  if (page > 1) {
    const { count: filteredTotal, error: countError } = await buildQuery(true);
    if (countError) throwOnError(countError);
    effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
  }
  const { from, to } = pageRange(effectivePage, pageSize);
  const { data, count, error } = await buildQuery(false).order("payment_date", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}
