"use server";

import { create, type CreateLandRegistrationInput } from "@/lib/services/landRegistration.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function landRegistrationCreateAction(
  input: CreateLandRegistrationInput
): Promise<ActionResult<{ registrationId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const registrationId = await create(input);
    logger.info("land-registration-create", { bmrId: input.bmrId, deedNumber: input.deedNumber });
    return ok({ registrationId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("land-registration-create", mapped, { bmrId: input.bmrId });
    return fail(error);
  }
}
