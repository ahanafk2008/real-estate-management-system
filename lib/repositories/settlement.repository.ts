import { createClient } from "@/lib/supabase/server";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { PaymentRow } from "./payment.repository";
import { throwOnError } from "./common";

export interface SettleParams {
  bmrId: string;
  amount: number;
  paymentDate: string;
  method: PaymentMethod;
  actorId: string;
  notes?: string | null;
}

export async function earlySettlement(params: SettleParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("early_settlement", {
    p_bmr_id: params.bmrId,
    p_amount: params.amount,
    p_payment_date: params.paymentDate,
    p_method: params.method,
    p_actor_id: params.actorId,
    p_notes: params.notes ?? undefined,
  });
  if (error) throwOnError(error);
  return data as string;
}

// ---------------------------------------------------------------------------
// Read-only settlement identity (no settlement table exists).
//
// `early_settlement` runs in ONE transaction: it calls `record_payment` (the
// settlement payment; `payments.created_at` = DB default `now()`, which is the
// transaction timestamp) and then writes the audit row
// (STATUS_CHANGE / bmr_accounts / 'early settlement completed') whose
// `created_at` is the same `now()`. No financial RPC creates more than one
// payment per transaction and a BMR can only be settled once (it must be
// ACTIVE), so the settlement payment of a completed BMR is uniquely the
// payment whose `created_at` equals that audit row's `created_at` on the same
// `bmr_id`. These helpers read that existing relationship; they never guess.
// ---------------------------------------------------------------------------

const SETTLEMENT_AUDIT_FILTER = {
  entity_type: "bmr_accounts",
  action: "STATUS_CHANGE",
  summary: "early settlement completed",
} as const;

const SETTLEMENT_CANCEL_AUDIT_FILTER = {
  entity_type: "bmr_accounts",
  action: "STATUS_CHANGE",
  summary: "settlement cancelled - BMR reopened",
} as const;

/** The settlement-completion audit row for a payment's BMR, only if the payment was created in that same transaction (i.e. it IS the settlement payment). */
export async function getSettlementAuditForPayment(
  payment: Pick<PaymentRow, "bmr_id" | "created_at">
): Promise<{ id: string; entity_id: string; created_at: string } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_logs")
    .select("id, entity_id, created_at")
    .match(SETTLEMENT_AUDIT_FILTER)
    .eq("entity_id", payment.bmr_id)
    .eq("created_at", payment.created_at)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

/** The settlement-cancellation audit row for a BMR, if its settlement was cancelled (Phase 5 cancellation path writes "settlement cancelled - BMR reopened"). */
export async function getSettlementCancelAuditForBmr(bmrId: string): Promise<{ id: string; created_at: string } | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_logs")
    .select("id, created_at")
    .match(SETTLEMENT_CANCEL_AUDIT_FILTER)
    .eq("entity_id", bmrId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

/**
 * Settlement payment id per BMR id, resolved from the settlement-completion
 * audit rows joined to the payments of the same transactions. One batched
 * query per table for the whole page of BMRs.
 */
export async function getSettlementPaymentIds(bmrIds: string[]): Promise<Map<string, string>> {
  if (bmrIds.length === 0) return new Map();
  const supabase = await createClient();
  const [audits, payments] = await Promise.all([
    supabase
      .from("audit_logs")
      .select("entity_id, created_at")
      .match(SETTLEMENT_AUDIT_FILTER)
      .in("entity_id", bmrIds),
    supabase.from("payments").select("id, bmr_id, created_at").in("bmr_id", bmrIds),
  ]);
  if (audits.error) throwOnError(audits.error);
  if (payments.error) throwOnError(payments.error);
  const paymentKey = new Map((payments.data ?? []).map((p) => [`${p.bmr_id}|${p.created_at}`, p.id]));
  const out = new Map<string, string>();
  for (const a of audits.data ?? []) {
    const paymentId = paymentKey.get(`${a.entity_id}|${a.created_at}`);
    if (paymentId) out.set(a.entity_id, paymentId);
  }
  return out;
}

/**
 * BMRs that had a settlement which was later cancelled.
 * Finds BMRs with an 'early settlement completed' audit row whose
 * settlement payment is now CANCELLED.
 */
export interface CancelledSettlementRow {
  bmrId: string;
  bmrNumber: number;
  customerId: string | null;
  settlementPaymentId: string;
  settlementPaymentDate: string;
  cancelledAt: string; // audit log timestamp for 'settlement cancelled - BMR reopened'
}

export async function listCancelledSettlements(options: { page: number; pageSize: number }): Promise<{ rows: CancelledSettlementRow[]; total: number }> {
  const { page, pageSize } = options;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;

  const supabase = await createClient();

  // First, get ALL audit rows for completed settlements (for accurate total count)
  const { data: allAudits, error: allAuditsError, count: totalCount } = await supabase
    .from("audit_logs")
    .select("entity_id, created_at", { count: "exact" })
    .match(SETTLEMENT_AUDIT_FILTER)
    .order("created_at", { ascending: false });

  if (allAuditsError) throwOnError(allAuditsError);

  if (!allAudits || allAudits.length === 0) {
    return { rows: [], total: totalCount ?? 0 };
  }

  // Get settlement payments for ALL these BMRs to determine which are cancelled
  const allBmrIds = allAudits.map((a) => a.entity_id);
  const { data: allPayments, error: allPaymentsError } = await supabase
    .from("payments")
    .select("id, bmr_id, created_at, payment_date, status")
    .in("bmr_id", allBmrIds);

  if (allPaymentsError) throwOnError(allPaymentsError);

  const allPaymentKey = new Map(
    (allPayments ?? []).map((p) => [`${p.bmr_id}|${p.created_at}`, p])
  );

  // Identify cancelled settlement audit indices
  const cancelledIndices: number[] = [];
  for (let i = 0; i < allAudits.length; i++) {
    const a = allAudits[i];
    const payment = allPaymentKey.get(`${a.entity_id}|${a.created_at}`);
    if (payment && payment.status === "CANCELLED") {
      cancelledIndices.push(i);
    }
  }

  const totalCancelled = cancelledIndices.length;
  const pageCancelledIndices = cancelledIndices.slice(from, to + 1);

  if (pageCancelledIndices.length === 0) {
    return { rows: [], total: totalCancelled };
  }

  // Get data only for the cancelled settlements on this page
  const pageAudits = pageCancelledIndices.map((i) => allAudits[i]);
  const pageBmrIds = pageAudits.map((a) => a.entity_id);

  // Get BMR numbers and customer IDs for this page's BMRs
  const { data: bmrs, error: bmrsError } = await supabase
    .from("bmr_accounts")
    .select("id, bmr_number, customer_id")
    .in("id", pageBmrIds);

  if (bmrsError) throwOnError(bmrsError);
  const bmrMap = new Map((bmrs ?? []).map((b) => [b.id, b]));

  // Get cancellation audit timestamps for these BMRs
  const { data: cancelAudits, error: cancelAuditsError } = await supabase
    .from("audit_logs")
    .select("entity_id, created_at")
    .match(SETTLEMENT_CANCEL_AUDIT_FILTER)
    .in("entity_id", pageBmrIds);

  if (cancelAuditsError) throwOnError(cancelAuditsError);
  const cancelAuditMap = new Map((cancelAudits ?? []).map((a) => [a.entity_id, a.created_at]));

  // Build rows for this page
  const rows: CancelledSettlementRow[] = [];
  for (const a of pageAudits) {
    const payment = allPaymentKey.get(`${a.entity_id}|${a.created_at}`);
    if (payment && payment.status === "CANCELLED") {
      const bmr = bmrMap.get(a.entity_id);
      if (bmr) {
        rows.push({
          bmrId: a.entity_id,
          bmrNumber: bmr.bmr_number,
          customerId: bmr.customer_id,
          settlementPaymentId: payment.id,
          settlementPaymentDate: payment.payment_date,
          cancelledAt: cancelAuditMap.get(a.entity_id) ?? a.created_at,
        });
      }
    }
  }

  return { rows, total: totalCancelled };
}
