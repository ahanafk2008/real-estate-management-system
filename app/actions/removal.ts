"use server";

import { getRemovalDependencies, removeEntity, type RemoveEntityInput, type RemoveEntityResult } from "@/lib/services/removal.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function getRemovalDependenciesAction(input: RemoveEntityInput): Promise<ActionResult<{ dependencies: RemoveEntityResult["dependencies"] }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const dependencies = await getRemovalDependencies(input);
    logger.info("get-removal-dependencies", { entityType: input.entityType, entityId: input.entityId });
    return ok({ dependencies });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("get-removal-dependencies", mapped, { entityType: input.entityType, entityId: input.entityId });
    return fail(error);
  }
}

export async function removeEntityAction(input: RemoveEntityInput): Promise<ActionResult<RemoveEntityResult>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const result = await removeEntity(input);
    logger.info("remove-entity", { entityType: input.entityType, entityId: input.entityId, removed: result.removed });
    return ok(result);
  } catch (error) {
    const mapped = mapError(error);
    logger.error("remove-entity", mapped, { entityType: input.entityType, entityId: input.entityId });
    return fail(error);
  }
}