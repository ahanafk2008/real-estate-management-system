import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type DevChargeRow = Database["public"]["Tables"]["development_charges"]["Row"];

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
  bmrId?: string;
  bmrIds?: string[];
}

export async function listDevCharges(options: ListDevChargesOptions = {}): Promise<PageResult<DevChargeRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  if (options.bmrIds && options.bmrIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }
  const supabase = await createClient();
  let query = supabase.from("development_charges").select("*", { count: "exact" });
  if (options.status) query = query.eq("status", options.status);
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  if (options.bmrIds) query = query.in("bmr_id", options.bmrIds);
  const { data, count, error } = await query.order("created_at", { ascending: false }).order("id").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

/**
 * Search development charges by BMR number (numeric query) or by customer name
 * (text query), then delegate the pagination/filtering to listDevCharges.
 */
export async function searchDevCharges(
  query: string,
  options: ListDevChargesOptions = {}
): Promise<PageResult<DevChargeRow>> {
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
}

export async function createDevCharge(params: CreateDevChargeParams): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("development_charges")
    .insert({ bmr_id: params.bmrId, label: params.label, amount_due: params.amountDue })
    .select("id")
    .single();
  if (error) throwOnError(error);
  return data.id;
}