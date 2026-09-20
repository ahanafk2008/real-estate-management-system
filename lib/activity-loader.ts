import { createClient } from "@/lib/supabase/server";
import { getProfilesByIds } from "@/lib/repositories/profile.repository";
import type { AuditLogRow } from "@/lib/repositories/audit.repository";
import { getRecordActivity } from "@/lib/repositories/activity.repository";
import { buildActivityEntries, type ActivityEntry } from "@/lib/activity-display";

/**
 * Server-side activity loader (Batch 4U).
 *
 * Shared by the five record-timeline pages and the ADMIN company feed. All
 * reads run under the caller's session and the company-scoped RLS added by
 * migration 00071, so a returned row is by construction visible to this
 * company — the loader adds name resolution and display shaping only.
 */

export async function loadRecordActivity(
  entityType: string,
  entityId: string,
  limit = 50
): Promise<ActivityEntry[]> {
  const rows = await getRecordActivity(entityType, entityId, limit);
  return shapeActivity(rows, entityId);
}

export async function shapeActivity(rows: AuditLogRow[], primaryKey?: string): Promise<ActivityEntry[]> {
  if (rows.length === 0) return [];
  const actorIds = [...new Set(rows.map((r) => r.actor_id).filter((v): v is string => !!v))];
  const profiles = await getProfilesByIds(actorIds);
  const nameMap = new Map(profiles.map((p) => [p.id, { full_name: p.full_name, role: p.role }]));
  return buildActivityEntries(rows, nameMap, primaryKey);
}

/**
 * ADMINS: the last company actions for the feed default view. Mirrors the
 * dashboard activity widget's access pattern — a direct, policy-filtered read
 * of audit_logs (no RPC), capped at one page.
 */
export async function listRecentCompanyActivity(limit = 50): Promise<AuditLogRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AuditLogRow[];
}
