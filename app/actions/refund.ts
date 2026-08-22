"use server";

import { cancel, create, type CancelRefundInput, type CreateRefundInput } from "@/lib/services/refund.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function refundCreateAction(
  input: CreateRefundInput
): Promise<ActionResult<{ refundId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const refundId = await create(input);
    logger.info("refund-create", { paymentId: input.paymentId });
    return ok({ refundId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("refund-create", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function refundCancelAction(
  input: CancelRefundInput
): Promise<ActionResult<{ refundId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await cancel(input);
    logger.info("refund-cancel", { refundId: input.refundId });
    return ok({ refundId: input.refundId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("refund-cancel", mapped, { refundId: input.refundId });
    return fail(error);
  }
}