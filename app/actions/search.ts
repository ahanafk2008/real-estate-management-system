"use server";

import { requireStaff } from "@/lib/server/auth";
import { searchLedger } from "@/lib/repositories/ledger.repository";
import { searchCustomers } from "@/lib/repositories/customer.repository";
import { searchPayments } from "@/lib/repositories/payment.repository";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import type { BmrStatus } from "@/lib/supabase/types";

export async function searchLedgerAction(
  query: string,
  options?: { pageSize?: number; bmrStatus?: BmrStatus }
): Promise<ActionResult<{ bmr_id: string; bmr_number: number; remaining: number }[]>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchLedger(query, { pageSize: options?.pageSize ?? 8, ...(options?.bmrStatus ? { bmrStatus: options.bmrStatus } : {}) });
    return ok(
      result.rows.map((r) => ({ bmr_id: r.bmr_id, bmr_number: r.bmr_number, remaining: r.remaining }))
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
  options?: { pageSize?: number }
): Promise<ActionResult<{ payment_id: string; receipt_number: string | null; bmr_id: string; amount: number }[]>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await requireStaff();
    const result = await searchPayments(query, { pageSize: options?.pageSize ?? 8 });
    return ok(
      result.rows.map((r) => ({ payment_id: r.id, receipt_number: r.receipt_number, bmr_id: r.bmr_id, amount: r.amount }))
    );
  } catch (error) {
    const mapped = mapError(error);
    logger.error("search-payments", mapped, { query });
    return fail(error);
  }
}