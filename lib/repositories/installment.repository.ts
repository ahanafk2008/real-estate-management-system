import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type InstallmentRow = Database["public"]["Tables"]["installments"]["Row"];

export async function getInstallmentSchedule(bmrId: string): Promise<InstallmentRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("installments")
    .select("*")
    .eq("bmr_id", bmrId)
    .order("installment_no");
  if (error) throwOnError(error);
  return data ?? [];
}

export async function getInstallmentsByIds(ids: string[]): Promise<InstallmentRow[]> {
  if (ids.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("installments").select("*").in("id", ids);
  if (error) throwOnError(error);
  return data ?? [];
}

export interface ListInstallmentsOptions extends PageOptions {
  status?: InstallmentRow["status"];
  bmrId?: string;
}

export async function listInstallments(options: ListInstallmentsOptions = {}): Promise<PageResult<InstallmentRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("installments").select("*", { count: "exact" });
  if (options.status) query = query.eq("status", options.status);
  if (options.bmrId) query = query.eq("bmr_id", options.bmrId);
  const { data, count, error } = await query.order("installment_no").range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}