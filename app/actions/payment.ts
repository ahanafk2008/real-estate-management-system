"use server";

import {
  bounce,
  cancel,
  edit,
  record,
  type BouncePaymentInput,
  type CancelPaymentInput,
  type EditPaymentInput,
  type RecordPaymentInput,
} from "@/lib/services/payment.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function paymentRecordAction(
  input: RecordPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const paymentId = await record(input);
    logger.info("payment-record", { bmrId: input.bmrId });
    return ok({ paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-record", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}

export async function paymentEditAction(
  input: EditPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await edit(input);
    logger.info("payment-edit", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-edit", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function paymentCancelAction(
  input: CancelPaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await cancel(input);
    logger.info("payment-cancel", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-cancel", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}

export async function paymentBounceAction(
  input: BouncePaymentInput
): Promise<ActionResult<{ paymentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await bounce(input);
    logger.info("payment-bounce", { paymentId: input.paymentId });
    return ok({ paymentId: input.paymentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("payment-bounce", mapped, { paymentId: input.paymentId });
    return fail(error);
  }
}
