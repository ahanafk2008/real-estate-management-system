import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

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
}

export async function listAuditLogs(options: ListAuditLogsOptions = {}): Promise<PageResult<AuditLogRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase.from("audit_logs").select("*", { count: "exact" });
  if (options.entityType) query = query.eq("entity_type", options.entityType);
  if (options.entityId) query = query.eq("entity_id", options.entityId);
  if (options.entityIds && options.entityIds.length > 0) query = query.in("entity_id", options.entityIds);
  const { data, count, error } = await query.order("created_at", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}
