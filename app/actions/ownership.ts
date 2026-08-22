"use server";

import { transfer, type TransferOwnershipInput } from "@/lib/services/ownership.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function ownershipTransferAction(
  input: TransferOwnershipInput
): Promise<ActionResult<{ historyId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const historyId = await transfer(input);
    logger.info("ownership-transfer", { bmrId: input.bmrId });
    return ok({ historyId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("ownership-transfer", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}