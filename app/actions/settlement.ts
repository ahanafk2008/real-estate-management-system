"use server";

import { earlySettle, type EarlySettlementInput } from "@/lib/services/settlement.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function earlySettlementAction(
  input: EarlySettlementInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const paymentId = await earlySettle(input);
    logger.info("early-settlement", { bmrId: input.bmrId });
    return ok({ paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("early-settlement", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}