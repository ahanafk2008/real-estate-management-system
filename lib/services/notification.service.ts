import { requireStaff } from "@/lib/server/auth";
import { NotFoundError, ValidationError } from "@/lib/server/errors";
import { requireString, requireUuid } from "@/lib/server/validation";
import type { Json } from "@/lib/supabase/types";
import {
  countUnreadNotifications,
  createNotification,
  getNotificationPreference,
  listNotificationPreferences,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  upsertNotificationPreference,
  type NotificationRow,
} from "@/lib/repositories/notification.repository";

/**
 * Candidate notification event types. These mirror the client's requested
 * event list only — NO timing rules, recipients, or enablement have been
 * approved yet (see "Business rules requiring client approval"), so nothing
 * in the codebase generates notifications automatically. The database column
 * is deliberately free text; this allowlist is enforced at the service boundary
 * so new approved events are a one-line change here.
 */
export const NOTIFICATION_TYPES = [
  "INSTALLMENT_DUE_SOON",
  "INSTALLMENT_DUE_TOMORROW",
  "INSTALLMENT_OVERDUE",
  "REGISTRATION_DEADLINE_APPROACHING",
  "BMR_STATUS_CHANGED",
  "PAYMENT_RECEIVED",
  "REFUND_STATUS_CHANGED",
  "DOCUMENT_DEADLINE",
] as const;

export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** Existing ERP pages a notification may deep-link to. */
const LINK_PATHS: Record<string, (id: string) => string> = {
  bmr_accounts: (id) => `/bmrs/${id}`,
  installments: (id) => `/bmrs/${id}`, // installments render inside the BMR page
  payments: (id) => `/financial/payments/${id}`,
  refunds: (id) => `/financial/refunds/${id}`,
  properties: (id) => `/properties/${id}`,
  customers: (id) => `/customers/${id}`,
  projects: (id) => `/projects/${id}`,
};

/**
 * Resolves the app route for a source entity using ONLY existing pages.
 * Entities without a detail page today (e.g. land_registrations, which is
 * list-only) resolve to null and callers must pass an explicit link_path.
 */
export function resolveNotificationLinkPath(entityType: string, entityId: string): string | null {
  const builder = LINK_PATHS[entityType];
  return builder ? builder(entityId) : null;
}

/**
 * Appends one notification. Trusted-server/admin-only by design (RLS gates
 * inserts to the recipient; service role bypasses RLS): automatic generation
 * stays DISABLED until the client approves trigger conditions and recipients.
 *
 * Returns the created row, or null when the recipient has DISABLED this
 * notification category in their preferences (00060) — suppression is enforced
 * here, at the single creation choke point, so the bell needs no filtering.
 */
export async function createNotificationForRecipient(params: {
  recipientId: string;
  type: string;
  title: string;
  message: string;
  linkPath?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Json | null;
}): Promise<NotificationRow | null> {
  const session = await requireStaff();
  if (params.recipientId !== session.user.id) {
    // In the per-user model, notifications are personal; the recipient is
    // always the signed-in user. Cross-user creation is not a supported
    // workflow.
    throw new ValidationError("Notifications can only be created for the signed-in user.");
  }
  const recipientId = requireUuid(params.recipientId, "Recipient id");
  if (!(NOTIFICATION_TYPES as readonly string[]).includes(params.type)) {
    throw new ValidationError(`Notification type must be one of: ${NOTIFICATION_TYPES.join(", ")}.`);
  }
  // Category-level suppression (notification_preferences): disabled categories
  // are silently skipped — no row is appended to the inbox.
  if (!(await getNotificationPreference(recipientId, params.type))) {
    return null;
  }
  const title = requireString(params.title, "Title", 200);
  const message = requireString(params.message, "Message", 500);
  let linkPath: string | null = null;
  if (params.linkPath != null && params.linkPath !== "") {
    linkPath = params.linkPath;
    if (!linkPath.startsWith("/")) throw new ValidationError("Link path must be an app-relative URL.");
  }
  let entityType = params.entityType ?? null;
  const entityId =
    params.entityId != null && params.entityId !== "" ? requireUuid(params.entityId, "Entity id") : null;
  if (entityId != null) {
    if (!entityType) throw new ValidationError("Entity type is required when entity id is given.");
    linkPath ??= resolveNotificationLinkPath(entityType, entityId);
  } else {
    entityType = null;
  }
  return createNotification({
    recipientId,
    type: params.type,
    title,
    message,
    linkPath,
    entityType,
    entityId,
    metadata: params.metadata ?? null,
  });
}

export async function listMyNotifications(limit = 20): Promise<NotificationRow[]> {
  const session = await requireStaff();
  return listNotifications(session.user.id, limit);
}

export async function getMyUnreadCount(): Promise<number> {
  const session = await requireStaff();
  return countUnreadNotifications(session.user.id);
}

export async function markMyNotificationRead(id: string): Promise<void> {
  const session = await requireStaff();
  const notificationId = requireUuid(id, "Notification id");
  const updated = await markNotificationRead(notificationId, session.user.id);
  if (!updated) {
    const rows = await listNotifications(session.user.id, 1000);
    if (!rows.some((n) => n.id === notificationId)) {
      throw new NotFoundError("Notification not found.");
    }
  }
}

export async function markAllMyNotificationsRead(): Promise<number> {
  const session = await requireStaff();
  return markAllNotificationsRead(session.user.id);
}

export interface NotificationPreferenceState {
  type: NotificationType;
  enabled: boolean;
}

/**
 * Effective preference for every category in the existing taxonomy: stored
 * overrides (00060) merged over the default-on semantics — a missing row
 * means the category is enabled.
 */
export async function getMyNotificationPreferences(): Promise<NotificationPreferenceState[]> {
  const session = await requireStaff();
  const rows = await listNotificationPreferences(session.user.id);
  const disabled = new Set(rows.filter((r) => !r.enabled).map((r) => r.type));
  return NOTIFICATION_TYPES.map((type) => ({
    type,
    enabled: !disabled.has(type),
  }));
}

/**
 * Enables/disables one notification category for the signed-in user. The type
 * must be in the existing allowlist; RLS additionally scopes the write to the
 * user's own row (server-side authorization is the session identity here, and
 * the per-user policy is the second enforcement layer).
 */
export async function setMyNotificationPreference(type: string, enabled: boolean): Promise<void> {
  const session = await requireStaff();
  if (!(NOTIFICATION_TYPES as readonly string[]).includes(type)) {
    throw new ValidationError(`Notification type must be one of: ${NOTIFICATION_TYPES.join(", ")}.`);
  }
  if (typeof enabled !== "boolean") {
    throw new ValidationError("Enabled must be a boolean.");
  }
  await upsertNotificationPreference(session.user.id, type, enabled);
}
