"use server";

import {
  cancel,
  create,
  linkPlot,
  type CancelBmrInput,
  type CreateBmrInput,
  type LinkPlotInput,
} from "@/lib/services/bmr.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function bmrCreateAction(
  input: CreateBmrInput
): Promise<ActionResult<{ bmrId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const bmrId = await create(input);
    logger.info("bmr-create", { customerId: input.customerId, projectId: input.projectId });
    return ok({ bmrId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-create", mapped, { customerId: input.customerId, projectId: input.projectId });
    return fail(error);
  }
}

export async function bmrLinkPlotAction(
  input: LinkPlotInput
): Promise<ActionResult<{ linkId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const linkId = await linkPlot(input);
    logger.info("bmr-link-plot", { bmrId: input.bmrId, propertyId: input.propertyId });
    return ok({ linkId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-link-plot", mapped, { bmrId: input.bmrId, propertyId: input.propertyId });
    return fail(error);
  }
}

export async function bmrCancelAction(
  input: CancelBmrInput
): Promise<ActionResult<{ bmrId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await cancel(input);
    logger.info("bmr-cancel", { bmrId: input.bmrId });
    return ok({ bmrId: input.bmrId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("bmr-cancel", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}
