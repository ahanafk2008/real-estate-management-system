import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { clampPageToTotal, matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type DevChargeRow = Database["public"]["Tables"]["development_charges"]["Row"];

/**
 * Row shape returned by the server-side listing/search path. Queries the
 * `v_development_charges_with_payment_state` view (security_invoker) which
 * exposes every development_charges column plus `outstanding`, the derived
 * `payment_state` (mirroring lib/devcharges/display.ts::devChargePaymentState)
 * and the BMR/customer fields, so payment-state filtering happens entirely
 * server-side.
 */
export type DevChargeListRow = Database["public"]["Views"]["v_development_charges_with_payment_state"]["Row"];

export type DevChargePaymentStateFilter = "PAID" | "PARTIALLY_PAID" | "UNPAID";


export async function listDevelopmentCharges(bmrId: string): Promise<DevChargeRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("development_charges")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("created_at");
  if (error) throwOnError(error);
  return data ?? [];
}

export interface ListDevChargesOptions extends PageOptions {
  status?: DevChargeRow["status"];
  /** Server-side payment-state filter against the view's payment_state column. */
  paymentState?: DevChargePaymentStateFilter;
  bmrId?: string;
  bmrIds?: string[];
}

export async function listDevCharges(
  options: ListDevChargesOptions = {}
): Promise<PageResult<DevChargeListRow>> {
  const { page, pageSize } = normalizePage(options);
  if (options.bmrIds && options.bmrIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total (same convention as listInstallments
  // in installment.repository.ts and listPayments in payment.repository.ts).
  const buildQuery = (head: boolean) => {
    let query = supabase.from("v_development_charges_with_payment_state").select("*", { count: "exact", head });
    if (options.status) query = query.eq("status", options.status);
    if (options.paymentState) query = query.eq("payment_state", options.paymentState);
    if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
    if (options.bmrIds) query = query.in("bmr_id", options.bmrIds);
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
  const { data, count, error } = await buildQuery(false).order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}

/**
 * Search development charges by BMR number (numeric query) or by customer name
 * (text query), then delegate the pagination/filtering to listDevCharges.
 */
export async function searchDevCharges(
  query: string,
  options: ListDevChargesOptions = {}
): Promise<PageResult<DevChargeListRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  const trimmed = query.trim();

  let bmrIds: string[];
  if (/^\d+$/.test(trimmed)) {
    const { data, error } = await supabase.from("bmr_accounts").select("id").eq("bmr_number", Number(trimmed));
    if (error) throwOnError(error);
    bmrIds = data?.map((r) => r.id) ?? [];
    if (bmrIds.length === 0) return { rows: [], total: 0, page, pageSize };
  } else {
    const pattern = matchPattern(trimmed);
    const { data: customers, error: custError } = await supabase
      .from("customers")
      .select("id")
      .ilike("full_name", pattern);
    if (custError) throwOnError(custError);
    const customerIds = customers?.map((r) => r.id) ?? [];
    if (customerIds.length === 0) return { rows: [], total: 0, page, pageSize };
    const { data: bmrs, error: bmrError } = await supabase
      .from("bmr_accounts")
      .select("id")
      .in("customer_id", customerIds);
    if (bmrError) throwOnError(bmrError);
    bmrIds = bmrs?.map((r) => r.id) ?? [];
    if (bmrIds.length === 0) return { rows: [], total: 0, page, pageSize };
  }

  return listDevCharges({ ...options, bmrIds });
}

export async function getDevCharge(id: string): Promise<DevChargeRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("development_charges").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getDevChargesByIds(ids: string[]): Promise<DevChargeRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("development_charges").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface CreateDevChargeParams {
  bmrId: string;
  label: string | null;
  amountDue: number;
  /** Authenticated ADMIN actor (bound to auth.uid() inside the RPC). */
  actorId: string;
}

/**
 * Create a development charge through the SECURITY DEFINER
 * `create_development_charge` RPC (00058) — the ONLY application write path.
 * The RPC validates require_admin + owns_bmr + ACTIVE-BMR status, performs the
 * INSERT and writes the audit row atomically in ONE transaction, so a COMPLETED
 * (or CANCELLED) BMR can never acquire a new development charge through the
 * application, and a financial row can never appear without its audit event.
 */
export async function createDevCharge(params: CreateDevChargeParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_development_charge", {
    p_bmr_id: params.bmrId,
    p_label: params.label ?? null,
    p_amount_due: params.amountDue,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
  return data as string;
}