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

export async function getLedgersByIds(bmrIds: string[]): Promise<LedgerRow[]> {
  if (bmrIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_bmr_ledger").select("*").in("bmr_id", bmrIds);
  if (error) throwOnError(error);
  return data ?? [];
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

  // One search box matches either the BMR number or the customer name:
  //   * "243" / "BMR 243" / "bmr#243"  -> exact BMR-number match
  //   * anything else ("Tasnim Akter") -> every BMR of the matching customers
  const trimmedQuery = query.trim().replace(/^bmr\s*#?\s*/i, "");
  if (trimmedQuery.length === 0) return { rows: [], total: 0, page, pageSize };

  if (/^\d+$/.test(trimmedQuery)) {
    let builder = supabase.from("v_bmr_ledger").select("*", { count: "exact" });
    builder = builder.eq("bmr_number", Number(trimmedQuery));
    if (options.projectId) builder = builder.eq("project_id", options.projectId);
    if (options.bmrStatus) builder = builder.eq("bmr_status", options.bmrStatus);
    const { data, count, error } = await builder.order("bmr_number", { ascending: false }).range(from, to);
    if (error) throwOnError(error);
    return { rows: data ?? [], total: count ?? 0, page, pageSize };
  }

  const pattern = `%${trimmedQuery}%`;
  // Match only live customers, mirroring the customers list semantics
  // (listCustomers/searchCustomers exclude soft-deleted rows).
  const { data: matchingCustomers, error: custError } = await supabase
    .from("customers")
    .select("id")
    .ilike("full_name", pattern)
    .is("deleted_at", null);
  if (custError) throwOnError(custError);

  const customerIds = matchingCustomers?.map((r) => r.id) ?? [];
  if (customerIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }

  const { data: bmrAccounts, error: bmrError } = await supabase
    .from("bmr_accounts")
    .select("id")
    .in("customer_id", customerIds);
  if (bmrError) throwOnError(bmrError);

  const bmrIds = bmrAccounts?.map((r) => r.id) ?? [];
  if (bmrIds.length === 0) {
    return { rows: [], total: 0, page, pageSize };
  }

  let builder = supabase.from("v_bmr_ledger").select("*", { count: "exact" }).in("bmr_id", bmrIds);
  if (options.projectId) builder = builder.eq("project_id", options.projectId);
  if (options.bmrStatus) builder = builder.eq("bmr_status", options.bmrStatus);
  const { data, count, error } = await builder.order("bmr_number", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}