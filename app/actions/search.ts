"use server";

import { requireStaff } from "@/lib/server/auth";
import { searchLedger, getLedgersByIds } from "@/lib/repositories/ledger.repository";
import { searchCustomers } from "@/lib/repositories/customer.repository";
import { searchPayments } from "@/lib/repositories/payment.repository";
import { getBmrsByIds } from "@/lib/repositories/bmr.repository";
import { getCustomersByIds } from "@/lib/repositories/customer.repository";
import { getProjectsByIds } from "@/lib/repositories/project.repository";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import type { BmrStatus } from "@/lib/supabase/types";

export async function searchLedgerAction(
  query: string,
  options?: { pageSize?: number; bmrStatus?: BmrStatus }
): Promise<
  ActionResult<
    {
      bmr_id: string;
      bmr_number: number;
      remaining: number;
      customer_name: string | null;
      project_name: string | null;
      bmr_status: BmrStatus;
    }[]
  >
> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchLedger(query, { pageSize: options?.pageSize ?? 8, ...(options?.bmrStatus ? { bmrStatus: options.bmrStatus } : {}) });

    // v_bmr_ledger only carries the foreign keys; resolve identity fields so
    // pickers can display/disambiguate BMRs by customer and project (the same
    // enrichment the BMRs list page applies to ledger rows).
    const [customers, projects] = await Promise.all([
      getCustomersByIds([...new Set(result.rows.map((r) => r.customer_id))]),
      getProjectsByIds([...new Set(result.rows.map((r) => r.project_id))]),
    ]);
    const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
    const projectName = new Map(projects.map((p) => [p.id, p.name]));

    return ok(
      result.rows.map((r) => ({
        bmr_id: r.bmr_id,
        bmr_number: r.bmr_number,
        remaining: r.remaining,
        customer_name: customerName.get(r.customer_id) ?? null,
        project_name: projectName.get(r.project_id) ?? null,
        bmr_status: r.bmr_status,
      }))
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-ledger", mapped, { query });
    return fail(error);
  }
}

export async function searchCustomersAction(
  query: string,
  options?: { pageSize?: number }
): Promise<ActionResult<{ id: string; full_name: string; phone: string | null }[]>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchCustomers(query, { pageSize: options?.pageSize ?? 8 });
    return ok(result.rows.map((c) => ({ id: c.id, full_name: c.full_name, phone: c.phone })));
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-customers", mapped, { query });
    return fail(error);
  }
}

export async function searchPaymentsAction(
  query: string,
  options?: { pageSize?: number; refundEligible?: boolean }
): Promise<
  ActionResult<
    {
      payment_id: string;
      receipt_number: string | null;
      bmr_id: string;
      amount: number;
      bmr_number?: number;
      customer_name?: string | null;
    }[]
  >
> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    // refundEligible is pushed into the repository's SQL filters so the page
    // window cannot be filled by ineligible rows; the JS re-check below stays
    // as defense in depth (the refund_payment RPC remains the authority).
    const result = await searchPayments(query, { pageSize: options?.pageSize ?? 8, refundEligible: options?.refundEligible });
    let rows = result.rows;
    if (options?.refundEligible) {
      // Mirror the server-side refund_payment guard: refunds only against
      // ACTIVE payments on ACTIVE BMRs. Exclude everything else (e.g. a
      // cancelled settlement payment, or any payment of a COMPLETED BMR) so
      // the picker never offers a pick that is guaranteed to be rejected.
      rows = rows.filter((r) => r.status === "ACTIVE");
      const bmrIds = [...new Set(rows.map((r) => r.bmr_id))];
      const bmrs = await getBmrsByIds(bmrIds);
      const activeBmrIds = new Set(bmrs.filter((b) => b.status === "ACTIVE").map((b) => b.id));
      rows = rows.filter((r) => activeBmrIds.has(r.bmr_id));
    }
    // v_bmr_ledger only carries the foreign keys; resolve identity fields so
    // the picker can disambiguate payments across BMRs (the same enrichment
    // applied to the Record Payment BMR picker). Display-only — the refund
    // eligibility and amount computations above are untouched.
    const ledgers = await getLedgersByIds([...new Set(rows.map((r) => r.bmr_id))]);
    const customers = await getCustomersByIds([...new Set(ledgers.map((l) => l.customer_id))]);
    const bmrNumber = new Map(ledgers.map((l) => [l.bmr_id, l.bmr_number]));
    const customerOfBmr = new Map(ledgers.map((l) => [l.bmr_id, l.customer_id]));
    const customerName = new Map(customers.map((c) => [c.id, c.full_name]));
    return ok(
      rows.map((r) => {
        const ownerId = customerOfBmr.get(r.bmr_id);
        return {
          payment_id: r.id,
          receipt_number: r.receipt_number,
          bmr_id: r.bmr_id,
          amount: r.amount,
          bmr_number: bmrNumber.get(r.bmr_id),
          customer_name: ownerId ? customerName.get(ownerId) ?? null : null,
        };
      })
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-payments", mapped, { query });
    return fail(error);
  }
}