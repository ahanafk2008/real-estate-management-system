"use server";

import { create } from "@/lib/services/devCharge.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function devChargeCreateAction(
  prevState: ActionResult<{ chargeId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ chargeId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    bmrId: String(formData.get("bmrId") ?? ""),
    label: String(formData.get("label") ?? ""),
    amountDue: String(formData.get("amountDue") ?? ""),
  };
  try {
    const chargeId = await create(input);
    logger.info("dev-charge-create", { bmrId: input.bmrId, chargeId });
    return ok({ chargeId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("dev-charge-create", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}