import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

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
}

export async function listDevCharges(options: ListDevChargesOptions = {}): Promise<PageResult<DevChargeRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("development_charges").select("*", { count: "exact" });
  if (options.status) query = query.eq("status", options.status);
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  const { data, count, error } = await query.order("created_at", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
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