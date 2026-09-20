import { createClient } from "@/lib/supabase/server";
import type { AuditLogRow } from "./audit.repository";
import { throwOnError } from "./common";

/**
 * Row shape of public.record_activity (migration 00071): a setof audit_logs.
 * The company-scoped SELECT policy (also 00071) is what makes this company-safe:
 * a STAFF or ADMIN session only ever receives activity rows of its own company
 * (or rows it owns), and the SECURITY INVOKER RPC resolves the record's
 * related-entity graph under the caller's RLS, so a foreign record id yields an
 * empty timeline rather than an error or a leak.
 */
export type ActivityRow = AuditLogRow;

/**
 * Timeline for one record: the audit events of the record AND its related
 * entities (e.g. a BMR timeline includes its payments, refunds, charges, plot
 * links, documents, ownership periods and land registrations), newest first.
 */
export async function getRecordActivity(
  entityType: string,
  entityId: string,
  limit = 50
): Promise<ActivityRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("record_activity", {
    p_entity_type: entityType,
    p_entity_id: entityId,
    p_limit: limit,
    p_offset: 0,
  });
  if (error) throwOnError(error);
  return (data ?? []) as ActivityRow[];
}
