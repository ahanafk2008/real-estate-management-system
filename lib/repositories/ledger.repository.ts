import { createClient } from "@/lib/supabase/server";
import type { BmrStatus, Database } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type LedgerRow = Database["public"]["Views"]["v_bmr_ledger"]["Row"];

export interface ListLedgerOptions extends PageOptions {
  projectId?: string;
  bmrStatus?: BmrStatus;
  customerId?: string;
  bmrNumber?: number;
}

export async function getLedger(bmrId: string): Promise<LedgerRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_bmr_ledger").select("*").eq("bmr_id", bmrId).maybeSingle();
  if (error) throwOnError(error);
  return data;
}

export async function listLedger(options: ListLedgerOptions = {}): Promise<PageResult<LedgerRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("v_bmr_ledger").select("*", { count: "exact" });
  if (options.projectId) query = query.eq("project_id", options.projectId);
  if (options.bmrStatus) query = query.eq("bmr_status", options.bmrStatus);
  if (options.customerId) query = query.eq("customer_id", options.customerId);
  if (options.bmrNumber != null) query = query.eq("bmr_number", options.bmrNumber);
  const { data, count, error } = await query.order("bmr_number", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function searchLedger(query: string, options: ListLedgerOptions = {}): Promise<PageResult<LedgerRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let builder = supabase.from("v_bmr_ledger").select("*", { count: "exact" });
  if (/^\d+$/.test(query.trim())) {
    builder = builder.eq("bmr_number", Number(query.trim()));
  } else {
    builder = builder.ilike("bmr_number", `%${query.trim()}%`);
  }
  if (options.projectId) builder = builder.eq("project_id", options.projectId);
  if (options.bmrStatus) builder = builder.eq("bmr_status", options.bmrStatus);
  const { data, count, error } = await builder.order("bmr_number", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}