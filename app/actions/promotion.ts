"use server";

import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { promoteStaffToAdmin } from "@/lib/services/profile.service";

/*
 * STAFF → ADMIN promotion Server Action (Batch 4Q).
 *
 * Deliberately minimal and fixed-direction: the action accepts ONLY the
 * target user id — never a role value. The destination (ADMIN) is encoded in
 * the promotion RPC (migration 00065). Authorization runs through the
 * existing application gate (requireAdmin() inside the service: authenticated
 * + active ADMIN + MFA enrolled + session MFA verified) and is re-verified in
 * the database before any write.
 */
export async function promoteStaffToAdminAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ targetUserId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const targetUserId = formData.get("targetUserId");
    const outcome = await promoteStaffToAdmin(targetUserId);
    logger.info("staff-promoted", { actorId: outcome.actorId, targetUserId: outcome.targetUserId });
    return ok({ targetUserId: outcome.targetUserId });
  } catch (error) {
    logger.error("staff-promoted", mapError(error));
    return fail(error);
  }
}
