"use server";

import { restoreDeleted, purgeDeleted } from "@/lib/services/trash.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function trashRestoreAction(input: {
  recordId: string;
}): Promise<ActionResult<{ restored: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await restoreDeleted(input.recordId);
    logger.info("trash-restore", { recordId: input.recordId });
    return ok({ restored: true });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("trash-restore", mapped, { recordId: input.recordId });
    return fail(error);
  }
}

export async function trashPurgeAction(input: {
  recordId: string;
}): Promise<ActionResult<{ purged: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await purgeDeleted(input.recordId);
    logger.info("trash-purge", { recordId: input.recordId });
    return ok({ purged: true });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("trash-purge", mapped, { recordId: input.recordId });
    return fail(error);
  }
}
