"use server";

import { remove } from "@/lib/services/document.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function documentRemoveAction(input: {
  kind: "customer" | "bmr";
  documentId: string;
}): Promise<ActionResult<{ documentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await remove({ kind: input.kind, id: input.documentId });
    logger.info("document-remove", { documentId: input.documentId, kind: input.kind });
    return ok({ documentId: input.documentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("document-remove", mapped, { documentId: input.documentId, kind: input.kind });
    return fail(error);
  }
}
