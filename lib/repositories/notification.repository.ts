import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/supabase/types";
import { throwOnError } from "./common";

export type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

export interface CreateNotificationParams {
  recipientId: string;
  type: string;
  title: string;
  message: string;
  linkPath?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Json | null;
}

export async function createNotification(params: CreateNotificationParams): Promise<NotificationRow> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .insert({
      recipient_id: params.recipientId,
      type: params.type,
      title: params.title,
      message: params.message,
      link_path: params.linkPath ?? null,
      entity_type: params.entityType ?? null,
      entity_id: params.entityId ?? null,
      metadata: params.metadata ?? null,
    })
    .select("*")
    .single();
  if (error) throwOnError(error);
  return data;
}

/** Newest-first inbox page for one recipient (RLS also scopes this to self). */
export async function listNotifications(recipientId: string, limit = 20): Promise<NotificationRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .select("*")
    .eq("recipient_id", recipientId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throwOnError(error);
  return data ?? [];
}

export async function countUnreadNotifications(recipientId: string): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("recipient_id", recipientId)
    .is("read_at", null);
  if (error) throwOnError(error);
  return count ?? 0;
}

/** Marks one unread notification read; returns whether a row changed. */
export async function markNotificationRead(id: string, recipientId: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("id", id)
    .eq("recipient_id", recipientId)
    .is("read_at", null)
    .select("id");
  if (error) throwOnError(error);
  return (data?.length ?? 0) > 0;
}

/** Marks every unread notification of the recipient read; returns rows changed. */
export async function markAllNotificationsRead(recipientId: string): Promise<number> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notifications")
    .update({ read_at: new Date().toISOString() })
    .eq("recipient_id", recipientId)
    .is("read_at", null)
    .select("id");
  if (error) throwOnError(error);
  return data?.length ?? 0;
}

export type NotificationPreferenceRow = Database["public"]["Tables"]["notification_preferences"]["Row"];

/** Lists the signed-in user's stored preference overrides (RLS scopes to self). */
export async function listNotificationPreferences(userId: string): Promise<NotificationPreferenceRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notification_preferences")
    .select("*")
    .eq("user_id", userId);
  if (error) throwOnError(error);
  return data ?? [];
}

/**
 * Reads one category's effective enablement. A missing override row means
 * ENABLED (default-on), so producers behave unchanged until the user opts out.
 */
export async function getNotificationPreference(userId: string, type: string): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("notification_preferences")
    .select("enabled")
    .eq("user_id", userId)
    .eq("type", type)
    .maybeSingle();
  if (error) throwOnError(error);
  return data?.enabled ?? true;
}

/** Upserts one category override for the user (PK user_id + type). */
export async function upsertNotificationPreference(
  userId: string,
  type: string,
  enabled: boolean
): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.from("notification_preferences").upsert(
    {
      user_id: userId,
      type,
      enabled,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,type" }
  );
  if (error) throwOnError(error);
}
