"use server";

import { archiveDocument } from "@/lib/services/document.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function documentArchiveAction(input: {
  kind: "customer" | "bmr";
  documentId: string;
}): Promise<ActionResult<{ documentId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await archiveDocument({ kind: input.kind, id: input.documentId });
    logger.info("document-archive", { documentId: input.documentId, kind: input.kind });
    return ok({ documentId: input.documentId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("document-archive", mapped, { documentId: input.documentId, kind: input.kind });
    return fail(error);
  }
}
