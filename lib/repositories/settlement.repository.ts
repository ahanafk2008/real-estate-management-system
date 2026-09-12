import { createClient } from "@/lib/supabase/server";
import type { PaymentMethod } from "@/lib/supabase/types";
import type { PaymentRow } from "./payment.repository";
import { matchPattern, throwOnError } from "./common";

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
 * Active (not cancelled) settlements, read from the settlement identity: the
 * settlement-completion audit row paired with the payment written in the same
 * transaction. A settlement is active while that payment is ACTIVE;
 * `cancel_settlement` flips the payment to CANCELLED before reopening the BMR,
 * so a BMR has at most one active settlement at a time. This is the same
 * read-only identity mechanism `listCancelledSettlements` and the settlement
 * detail page use — no settlement table exists.
 *
 * Listed per audit row rather than per COMPLETED plot link, because a BMR
 * without linked plots is settled exactly the same way (the property-status
 * update in early_settlement simply has nothing to update).
 */
export interface ActiveSettlementRow {
  bmrId: string;
  bmrNumber: number;
  customerId: string | null;
  settlementPaymentId: string;
}

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Shared settlement search filter: numeric queries match the BMR number
 * exactly, text queries match the customer full_name (same convention as the
 * BMR/ledger search helpers). The customer lookup is a standalone
 * parameterized `ilike` — never a PostgREST `or=(...)` logic tree — so commas,
 * quotes and parentheses in the query are matched literally instead of being
 * parsed as logic-tree syntax. `%`/`_` keep their ILIKE wildcard semantics.
 */
async function filterSettlementsByQuery<T extends { bmrNumber: number; customerId: string | null }>(
  rows: T[],
  query: string | undefined,
  supabase: SupabaseClient
): Promise<T[]> {
  const trimmed = query?.trim() ?? "";
  if (!trimmed) return rows;
  if (/^\d+$/.test(trimmed)) {
    const number = Number(trimmed);
    return rows.filter((r) => r.bmrNumber === number);
  }
  const { data: customers, error: customersError } = await supabase
    .from("customers")
    .select("id")
    .ilike("full_name", matchPattern(trimmed));
  if (customersError) throwOnError(customersError);
  const ids = new Set((customers ?? []).map((c) => c.id));
  return rows.filter((r) => r.customerId != null && ids.has(r.customerId));
}

export async function listActiveSettlements(
  query: string | undefined,
  options: { page: number; pageSize: number }
): Promise<{ rows: ActiveSettlementRow[]; total: number }> {
  const { page, pageSize } = options;
  const supabase = await createClient();

  // All settlement-completion audit rows, newest first.
  const { data: audits, error: auditsError } = await supabase
    .from("audit_logs")
    .select("entity_id, created_at")
    .match(SETTLEMENT_AUDIT_FILTER)
    .order("created_at", { ascending: false });
  if (auditsError) throwOnError(auditsError);
  if (!audits || audits.length === 0) return { rows: [], total: 0 };

  // Pair every audit with the payment of its transaction (same bmr_id +
  // created_at); an audit whose payment is still ACTIVE is a live settlement.
  const allBmrIds = [...new Set(audits.map((a) => a.entity_id))];
  const { data: allPayments, error: allPaymentsError } = await supabase
    .from("payments")
    .select("id, bmr_id, created_at, status")
    .in("bmr_id", allBmrIds);
  if (allPaymentsError) throwOnError(allPaymentsError);

  const paymentKey = new Map(
    (allPayments ?? []).map((p) => [`${p.bmr_id}|${p.created_at}`, p])
  );
  const activeByBmr = new Map<string, string>();
  for (const a of audits) {
    const payment = paymentKey.get(`${a.entity_id}|${a.created_at}`);
    if (payment && payment.status === "ACTIVE") {
      // At most one ACTIVE settlement payment per BMR; the overwrite is
      // defensive only. Map insertion order keeps the newest-first ordering.
      activeByBmr.set(a.entity_id, payment.id);
    }
  }
  if (activeByBmr.size === 0) return { rows: [], total: 0 };

  // BMR numbers/customers for the settled BMRs (this read is RLS-scoped like
  // every other read; BMRs the caller cannot select are dropped).
  const { data: bmrs, error: bmrsError } = await supabase
    .from("bmr_accounts")
    .select("id, bmr_number, customer_id")
    .in("id", [...activeByBmr.keys()]);
  if (bmrsError) throwOnError(bmrsError);
  const bmrMap = new Map((bmrs ?? []).map((b) => [b.id, b]));

  let rows: ActiveSettlementRow[] = [];
  for (const [bmrId, paymentId] of activeByBmr) {
    const bmr = bmrMap.get(bmrId);
    if (bmr) {
      rows.push({
        bmrId,
        bmrNumber: bmr.bmr_number,
        customerId: bmr.customer_id,
        settlementPaymentId: paymentId,
      });
    }
  }

  rows = await filterSettlementsByQuery(rows, query, supabase);

  const from = (page - 1) * pageSize;
  return { rows: rows.slice(from, from + pageSize), total: rows.length };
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

export async function listCancelledSettlements(options: { page: number; pageSize: number; query?: string }): Promise<{ rows: CancelledSettlementRow[]; total: number }> {
  const { page, pageSize, query } = options;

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

  if (totalCancelled === 0) {
    return { rows: [], total: 0 };
  }

  // Build rows for ALL cancelled settlements (not just the page) so the
  // search filter below sees the full set and `total` is the filtered count.
  const cancelledAudits = cancelledIndices.map((i) => allAudits[i]);
  const cancelledBmrIds = cancelledAudits.map((a) => a.entity_id);

  // Get BMR numbers and customer IDs for the cancelled BMRs
  const { data: bmrs, error: bmrsError } = await supabase
    .from("bmr_accounts")
    .select("id, bmr_number, customer_id")
    .in("id", cancelledBmrIds);

  if (bmrsError) throwOnError(bmrsError);
  const bmrMap = new Map((bmrs ?? []).map((b) => [b.id, b]));

  // Get cancellation audit timestamps for these BMRs
  const { data: cancelAudits, error: cancelAuditsError } = await supabase
    .from("audit_logs")
    .select("entity_id, created_at")
    .match(SETTLEMENT_CANCEL_AUDIT_FILTER)
    .in("entity_id", cancelledBmrIds);

  if (cancelAuditsError) throwOnError(cancelAuditsError);
  const cancelAuditMap = new Map((cancelAudits ?? []).map((a) => [a.entity_id, a.created_at]));

  // Build the row list for every cancelled settlement
  const rows: CancelledSettlementRow[] = [];
  for (const a of cancelledAudits) {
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

  // Search filter — same convention as the active list (numeric → BMR number,
  // text → customer name). Without it the query was silently ignored here.
  const filtered = await filterSettlementsByQuery(rows, query, supabase);

  const total = filtered.length;
  return { rows: filtered.slice((page - 1) * pageSize, (page - 1) * pageSize + pageSize), total };
}
