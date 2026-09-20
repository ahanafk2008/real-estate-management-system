import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import { clampPageToTotal, matchPattern, normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type AuditLogRow = Database["public"]["Tables"]["audit_logs"]["Row"];

export async function writeAudit(params: {
  actorId: string;
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
  oldValues: Json | null;
  newValues: Json | null;
}): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc("write_audit", {
    p_actor_id: params.actorId,
    p_action: params.action,
    p_entity_type: params.entityType,
    p_entity_id: params.entityId,
    p_summary: params.summary,
    p_old_values: params.oldValues,
    p_new_values: params.newValues,
  });
  if (error) throwOnError(error);
}

export interface ListAuditLogsOptions extends PageOptions {
  entityType?: string;
  entityId?: string;
  /** Match several entity ids at once (e.g. a BMR + its settlement payment + refunds). */
  entityIds?: string[];
  /** Only events performed by this actor (company activity feed "person" filter). */
  actorId?: string;
  /** Exact machine action match, e.g. "CREATE" (company activity feed "action" filter). */
  action?: string;
  /** Inclusive lower bound on created_at (ISO timestamp). */
  dateFrom?: string;
  /** Inclusive upper bound on created_at (ISO timestamp). */
  dateTo?: string;
  /** Free-text search over the columns the Audit Logs table renders as
   *  Activity/Description: action, entity_type, and summary. */
  q?: string;
}

export async function listAuditLogs(options: ListAuditLogsOptions = {}): Promise<PageResult<AuditLogRow>> {
  const { page, pageSize } = normalizePage(options);
  const supabase = await createClient();
  // Shared filter chain so the out-of-range pre-count and the final paginated
  // query always agree on the filtered total. Both branches select "*" so the
  // builder keeps one row type — PostgREST ignores the columns on a head:true
  // count query (it returns no body), so a single shape is all that is needed.
  const buildQuery = (head: boolean) => {
    let query = supabase.from("audit_logs").select("*", { count: "exact", head });
    if (options.entityType) query = query.eq("entity_type", options.entityType);
    if (options.entityId) query = query.eq("entity_id", options.entityId);
    if (options.entityIds && options.entityIds.length > 0) query = query.in("entity_id", options.entityIds);
    if (options.actorId) query = query.eq("actor_id", options.actorId);
    if (options.action) query = query.eq("action", options.action);
    if (options.dateFrom) query = query.gte("created_at", options.dateFrom);
    if (options.dateTo) query = query.lte("created_at", options.dateTo);
    if (options.q?.trim()) {
      // The or=(...) logic tree parses unquoted values on `(`, `)` and `,`, so
      // arbitrary user text would corrupt the tree (and raw `"` could hijack
      // parsing). Quote the pattern as a PostgREST quoted literal — the same
      // convention as searchPayments (payment.repository.ts) and searchRefunds
      // (refund.repository.ts) — doubling any embedded quote. Quotes are
      // stripped by PostgREST before ILIKE, so wildcard semantics and RLS are
      // unchanged.
      const orPattern = `"${matchPattern(options.q.trim()).replace(/"/g, '""')}"`;
      query = query.or(`action.ilike.${orPattern},entity_type.ilike.${orPattern},summary.ilike.${orPattern}`);
    }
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
  const { data, count, error } = await buildQuery(false)
    .order("created_at", { ascending: false })
    .range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page: effectivePage, pageSize };
}
