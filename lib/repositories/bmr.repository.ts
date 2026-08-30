import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type BmrRow = Database["public"]["Tables"]["bmr_accounts"]["Row"];
export type BmrPropertyRow = Database["public"]["Tables"]["bmr_properties"]["Row"];

export async function getBmr(id: string): Promise<BmrRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("bmr_accounts").select("*").eq("id", id).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function getBmrsByIds(ids: string[]): Promise<BmrRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("bmr_accounts").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export async function listBmrProperties(bmrId: string): Promise<BmrPropertyRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_properties")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("booking_date");
  if (error) throwOnError(error);
  return data ?? [];
}

export async function listBmrPropertiesByProperties(propertyIds: string[]): Promise<BmrPropertyRow[]> {
  if (propertyIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_properties")
    .select("*")
    .in("property_id", propertyIds);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface BmrSelectorItem {
  id: string;
  bmr_number: number;
  status: BmrRow["status"];
  customer_name: string | null;
}

export async function listBmrsForSelector(limit = 12): Promise<BmrSelectorItem[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_accounts")
    .select("id, bmr_number, status, customer_id, customers(full_name)")
    .order("bmr_number", { ascending: false })
    .limit(limit);
  if (error) throwOnError(error);
  return (data ?? []).map((row) => {
    const customer = Array.isArray(row.customers) ? row.customers[0] : row.customers;
    return {
      id: row.id,
      bmr_number: row.bmr_number,
      status: row.status,
      customer_name: customer?.full_name ?? null,
    };
  });
}

export async function getBmrPropertiesByIds(ids: string[]): Promise<BmrPropertyRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("bmr_properties").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getBmrPropertyByProperty(propertyId: string): Promise<BmrPropertyRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("bmr_properties")
    .select("*")
    .eq("property_id", propertyId)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export interface ListCompletedBmrsOptions extends PageOptions {
  bmrNumber?: number;
  customerIds?: string[];
}

/**
 * BMRs that have at least one COMPLETED bmr_properties link (i.e. settlements).
 * Paginated on the authoritative parent table (bmr_accounts) with an inner
 * join against the COMPLETED property links, so the result count is per-BMR
 * and deterministic, and no unbounded id list is ever fetched into the app.
 */
export async function listCompletedBmrIds(options: ListCompletedBmrsOptions = {}): Promise<PageResult<string>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase
    .from("bmr_accounts")
    .select("id, bmr_properties!inner(id)", { count: "exact" })
    .eq("bmr_properties.status", "COMPLETED");
  if (options.bmrNumber != null) query = query.eq("bmr_number", options.bmrNumber);
  if (options.customerIds && options.customerIds.length > 0) query = query.in("customer_id", options.customerIds);
  const { data, count, error } = await query.order("bmr_number").range(from, to);
  if (error) throwOnError(error);
  return { rows: (data ?? []).map((r) => r.id), total: count ?? 0, page, pageSize };
}

export async function searchCompletedBmrIds(
  query: string,
  options: ListCompletedBmrsOptions = {}
): Promise<PageResult<string>> {
  const { page, pageSize } = normalizePage(options);
  const trimmed = query.trim();

  if (/^\d+$/.test(trimmed)) {
    return listCompletedBmrIds({ ...options, bmrNumber: Number(trimmed) });
  }

  const supabase = await createClient();
  const { data: customers, error } = await supabase.from("customers").select("id").ilike("full_name", matchPattern(trimmed));
  if (error) throwOnError(error);
  const customerIds = customers?.map((c) => c.id) ?? [];
  if (customerIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  return listCompletedBmrIds({ ...options, customerIds });
}

export interface CreateBmrParams {
  customerId: string;
  projectId: string;
  installmentAmount: number;
  actorId: string;
}

export async function createBmr(params: CreateBmrParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_bmr", {
    p_customer_id: params.customerId,
    p_project_id: params.projectId,
    p_installment_amount: params.installmentAmount,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
  return data as string;
}

export interface LinkPlotParams {
  bmrId: string;
  propertyId: string;
  bookingDate: string;
  bookingMoneyAmount: number;
  actorId: string;
}

export async function linkPlotToBmr(params: LinkPlotParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("link_plot_to_bmr", {
    p_bmr_id: params.bmrId,
    p_property_id: params.propertyId,
    p_booking_date: params.bookingDate,
    p_booking_money_amount: params.bookingMoneyAmount,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
  return data as string;
}

export interface CancelBmrParams {
  bmrId: string;
  reason: string;
  actorId: string;
}

export async function cancelBmr(params: CancelBmrParams): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_bmr", {
    p_bmr_id: params.bmrId,
    p_reason: params.reason,
    p_actor_id: params.actorId,
  });
  if (error) throwOnError(error);
}
