"use server";

import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import {
  markAllMyNotificationsRead,
  markMyNotificationRead,
  setMyNotificationPreference,
} from "@/lib/services/notification.service";

export async function markNotificationReadAction(input: {
  notificationId: string;
}): Promise<ActionResult<{ updated: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await markMyNotificationRead(input.notificationId);
    logger.info("notification-read", { notificationId: input.notificationId });
    return ok({ updated: true });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("notification-read", mapped, { notificationId: input.notificationId });
    return fail(error);
  }
}

export async function markAllNotificationsReadAction(): Promise<ActionResult<{ updated: number }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const updated = await markAllMyNotificationsRead();
    logger.info("notification-read-all", { updated });
    return ok({ updated });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("notification-read-all", mapped);
    return fail(error);
  }
}

export async function updateNotificationPreferenceAction(input: {
  type: string;
  enabled: boolean;
}): Promise<ActionResult<{ saved: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await setMyNotificationPreference(input.type, input.enabled);
    logger.info("notification-preference-updated", { type: input.type, enabled: input.enabled });
    return ok({ saved: true });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("notification-preference-updated", mapped, { type: input.type, enabled: input.enabled });
    return fail(error);
  }
}
