import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import type { PostgrestError, SupabaseClient } from "@supabase/supabase-js";
import { normalizePage, pageRange, throwOnError, type PageOptions, type PageResult } from "./common";

export type DeletedRecordRow = Database["public"]["Tables"]["deleted_records"]["Row"];

/** Human-readable labels for the entity types that can be sent to the trash. */
export const ENTITY_LABELS: Record<string, string> = {
  customers: "Customer",
  projects: "Project",
  properties: "Property",
  customer_documents: "Customer Document",
  bmr_documents: "BMR Document",
};

export function entityLabel(entityType: string): string {
  return ENTITY_LABELS[entityType] ?? entityType;
}

/**
 * Returns a human-readable identifier for a trashed record, derived from its
 * stored restore payload (the live record was archived before the payload was
 * captured, so the payload holds the meaningful business identity).
 */
export function recordIdentifier(entityType: string, payload: unknown): string {
  if (payload && typeof payload === "object") {
    const p = payload as Record<string, unknown>;
    switch (entityType) {
      case "customers":
        return (p.full_name as string) || (p.nid as string) || "—";
      case "projects":
        return (p.name as string) || "—";
      case "properties":
        return (p.plot_number as string) || "—";
      case "customer_documents":
      case "bmr_documents":
        return (p.original_filename as string) || "—";
      default:
        return (p.id as string) || "—";
    }
  }
  return "—";
}

export async function addDeletedRecord(params: {
  entityType: string;
  entityId: string;
  restorePayload: Json;
  deletedBy: string;
}): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.from("deleted_records").insert({
    entity_type: params.entityType,
    entity_id: params.entityId,
    restore_payload: params.restorePayload,
    deleted_by: params.deletedBy,
  });
  if (error) throwOnError(error);
}

export interface ListDeletedRecordsOptions extends PageOptions {
  /** Restrict to a single entity type (e.g. "customers"). */
  entityType?: string;
  /** Free-text search across the stored restore payload JSON. */
  query?: string;
}

export async function listDeletedRecords(
  options: ListDeletedRecordsOptions = {}
): Promise<PageResult<DeletedRecordRow>> {
  const { page, pageSize } = normalizePage(options);
  const { from, to } = pageRange(page, pageSize);
  const supabase = await createClient();
  let query = supabase
    .from("deleted_records")
    .select("*", { count: "exact" })
    .is("purged_at", null);
  if (options.entityType) query = query.eq("entity_type", options.entityType);
  if (options.query && options.query.trim()) {
    // jsonb has no ILIKE; search the identifier keys stored in the payload
    // (same fields recordIdentifier displays) via PostgREST's or= syntax.
    // Quotes inside the value MUST be backslash-escaped: PostgREST's
    // logic-tree parser accepts `\"` as a literal quote, but the doubling
    // idiom (`""`) still fails with PGRST100 whenever the value also
    // contains a comma (e.g. searching `a,b"` breaks the whole page).
    const pattern = `"*${options.query.trim().replace(/"/g, '\\"')}*"`;
    query = query.or(
      ["full_name", "phone", "nid", "name", "plot_number", "original_filename"]
        .map((key) => `restore_payload->>${key}.ilike.${pattern}`)
        .join(","),
    );
  }
  const { data, count, error } = await query.order("deleted_at", { ascending: false }).range(from, to);
  if (error) throwOnError(error);
  return { rows: data ?? [], total: count ?? 0, page, pageSize };
}

export async function getDeletedRecord(id: string): Promise<DeletedRecordRow | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("deleted_records")
    .select("*")
    .eq("id", id)
    .is("purged_at", null)
    .maybeSingle();
  if (error) throwOnError(error);
  return data;
}

/** A supabase client shape loose enough to target any table by name. */
interface LooseChain {
  select: () => Promise<{ data: unknown; error: PostgrestError | null }>;
}
interface LooseTable {
  update: (values: Record<string, unknown>) => { eq: (col: string, val: unknown) => LooseChain };
  delete: () => { eq: (col: string, val: unknown) => Promise<{ data: unknown; error: PostgrestError | null }> };
}
type LooseClient = { from: (table: string) => LooseTable };

function looseClient(client: SupabaseClient<Database>): LooseClient {
  return client as unknown as LooseClient;
}

/**
 * Restores a trashed record to its previous state.
 *
 * The source row still exists (archiving is a soft UPDATE), so we simply
 * overwrite it in place from the stored restore payload. Because the row id is
 * unchanged, every foreign key that referenced it is preserved automatically.
 * A restore only fails (23505) if a live sibling now holds the same business
 * identity (e.g. an equal NID or plot number) — in which case the trash entry is
 * left intact so the admin can resolve the clash.
 */
export async function restoreDeletedRecord(record: DeletedRecordRow): Promise<void> {
  const supabase = await createClient();
  const payload = record.restore_payload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Restore data is missing for this record.");
  }
  const values: Record<string, unknown> = { ...(payload as Record<string, unknown>) };
  delete values.id;

  const { data, error } = await looseClient(supabase)
    .from(record.entity_type)
    .update(values)
    .eq("id", record.entity_id)
    .select();
  if (error) throwOnError(error);
  if (!data || (Array.isArray(data) && data.length === 0)) {
    throw new Error("The underlying record is gone; it cannot be restored.");
  }

  const { error: delError } = await supabase.from("deleted_records").delete().eq("id", record.id);
  if (delError) throwOnError(delError);
}

/**
 * Permanently deletes a trashed record: physically removes the source row and
 * clears its trash entry. The hard DELETE is blocked by the schema (ON DELETE
 * RESTRICT foreign keys or the financial no-delete triggers) whenever the record
 * still has dependents, so this can never orphan money or identity.
 */
export async function purgeDeletedRecord(record: DeletedRecordRow): Promise<void> {
  const supabase = await createClient();
  const { error } = await looseClient(supabase)
    .from(record.entity_type)
    .delete()
    .eq("id", record.entity_id);
  if (error) throwOnError(error);

  const { error: delError } = await supabase.from("deleted_records").delete().eq("id", record.id);
  if (delError) throwOnError(delError);
}
