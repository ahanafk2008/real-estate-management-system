"use server";

import { archive, update } from "@/lib/services/property.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function propertyUpdateAction(
  prevState: ActionResult<{ propertyId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ propertyId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const id = String(formData.get("id") ?? "");
  const input = {
    id,
    size: String(formData.get("size") ?? ""),
    sizeUnit: String(formData.get("sizeUnit") ?? ""),
    price: String(formData.get("price") ?? ""),
    notes: String(formData.get("notes") ?? ""),
  };
  try {
    await update(input);
    logger.info("property-update", { propertyId: id });
    return ok({ propertyId: id });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("property-update", mapped, { propertyId: id });
    return fail(error);
  }
}

export async function propertyArchiveAction(input: { propertyId: string }): Promise<ActionResult<{ propertyId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await archive({ id: input.propertyId });
    logger.info("property-archive", { propertyId: input.propertyId });
    return ok({ propertyId: input.propertyId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("property-archive", mapped, { propertyId: input.propertyId });
    return fail(error);
  }
}
