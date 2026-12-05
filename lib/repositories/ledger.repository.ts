import { createClient } from "@/lib/supabase/server";
import type { BmrStatus, Database } from "@/lib/supabase/types";
import { clampPageToTotal, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";
import { cache } from "react";

export type LedgerRow = Database["public"]["Views"]["v_bmr_ledger"]["Row"];

export interface ListLedgerOptions extends PageOptions {
  projectId?: string;
  bmrStatus?: BmrStatus;
  customerId?: string;
  bmrNumber?: string;
}

// Request-scoped caching for ledger data to eliminate duplicate queries
// within a single request (dashboard + BMR detail pages).
const getLedgerCached = cache(async (bmrId: string): Promise<LedgerRow | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_bmr_ledger").select("*").eq("bmr_id", bmrId).maybeSingle();
  if (error) throwOnError(error);
  return data;
});

const getLedgersByIdsCached = cache(async (bmrIds: string[]): Promise<LedgerRow[]> => {
  if (bmrIds.length === 0) return [];
  const supabase = await createClient();
  const { data, error } = await supabase.from("v_bmr_ledger").select("*").in("bmr_id", bmrIds);
  if (error) throwOnError(error);
  return data ?? [];
});

export async function getLedger(bmrId: string): Promise<LedgerRow | null> {
  return getLedgerCached(bmrId);
}

export async function getLedgersByIds(bmrIds: string[]): Promise<LedgerRow[]> {
  // Sort ids to ensure consistent cache keys regardless of input order
  const sortedIds = [...bmrIds].sort();
  return getLedgersByIdsCached(sortedIds);
}

export async function listLedger(options: ListLedgerOptions = {}): Promise<PageResult<LedgerRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total.
  const buildQuery = (head: boolean) => {
    let query = supabase.from("v_bmr_ledger").select("*", { count: "exact", head });
    if (options.projectId) query = query.eq("project_id", options.projectId);
    if (options.bmrStatus) query = query.eq("bmr_status", options.bmrStatus);
    if (options.customerId) query = query.eq("customer_id", options.customerId);
    if (options.bmrNumber != null) query = query.eq("bmr_number", options.bmrNumber);
    return query;
  };
  // An offset past the row count makes PostgREST reject the Range header with
  // PGRST103 / HTTP 416 ("Requested range not satisfiable"). Pages beyond the
  // first therefore resolve the filtered total via a cheap head-only count and
  // clamp down to the final page (same convention as listAuditLogs in
  // audit.repository.ts). Page 1 keeps its original single-query path.
  let effectivePage = page;
  if (page > 1) {
    const { count: filteredTotal, error: countError } = await buildQuery(true);
    if (countError) throwOnError(countError);
    effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
  }
  const { from, to } = pageRange(effectivePage, pageSize);
  const { data, count, error } = await buildQuery(false).order("bmr_number", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}

export async function searchLedger(query: string, options: ListLedgerOptions = {}): Promise<PageResult<LedgerRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();

  // One search box matches either the BMR number or the customer name:
  //   * "243" / "BMR 243" / "bmr#243"  -> exact BMR-number match
  //   * anything else ("Tasnim Akter") -> every BMR of the matching customers
  const trimmedQuery = query.trim().replace(/^bmr\s*#?\s*/i, "");
  if (trimmedQuery.length === 0) return { rows: [], total: 0, page, pageSize };

  if (/^\d+$/.test(trimmedQuery)) {
    const buildNumberQuery = (head: boolean) => {
      let builder = supabase.from("v_bmr_ledger").select("*", { count: "exact", head });
      builder = builder.eq("bmr_number", trimmedQuery);
      if (options.projectId) builder = builder.eq("project_id", options.projectId);
      if (options.bmrStatus) builder = builder.eq("bmr_status", options.bmrStatus);
      return builder;
    };
    // Same out-of-range clamp as listLedger above (an exact number matches at
    // most one row, so a stale page param would otherwise hit PGRST103).
    let effectivePage = page;
    if (page > 1) {
      const { count: filteredTotal, error: countError } = await buildNumberQuery(true);
      if (countError) throwOnError(countError);
      effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
    }
    const { from, to } = pageRange(effectivePage, pageSize);
    const { data, count, error } = await buildNumberQuery(false)
      .order("bmr_number", { ascending: false })
      .range(from, to);
    if (error) throwOnError(error);
    return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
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

  const buildCustomerQuery = (head: boolean) => {
    let builder = supabase.from("v_bmr_ledger").select("*", { count: "exact", head }).in("bmr_id", bmrIds);
    if (options.projectId) builder = builder.eq("project_id", options.projectId);
    if (options.bmrStatus) builder = builder.eq("bmr_status", options.bmrStatus);
    return builder;
  };
  // Same out-of-range clamp as listLedger above.
  let effectivePage = page;
  if (page > 1) {
    const { count: filteredTotal, error: countError } = await buildCustomerQuery(true);
    if (countError) throwOnError(countError);
    effectivePage = clampPageToTotal(page, filteredTotal ?? 0, pageSize);
  }
  const { from, to } = pageRange(effectivePage, pageSize);
  const { data, count, error } = await buildCustomerQuery(false)
    .order("bmr_number", { ascending: false })
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}