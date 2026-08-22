"use server";

import { archive, create, update } from "@/lib/services/project.service";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";

export async function projectCreateAction(
  prevState: ActionResult<{ projectId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ projectId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const input = {
    name: String(formData.get("name") ?? ""),
    location: String(formData.get("location") ?? ""),
    status: String(formData.get("status") ?? "ACTIVE"),
  };
  try {
    const projectId = await create(input);
    logger.info("project-create", { projectId });
    return ok({ projectId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("project-create", mapped, { name: input.name });
    return fail(error);
  }
}

export async function projectUpdateAction(
  prevState: ActionResult<{ projectId: string }> | null,
  formData: FormData
): Promise<ActionResult<{ projectId: string }>> {
  void prevState;
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const id = String(formData.get("id") ?? "");
  const input = {
    id,
    name: String(formData.get("name") ?? ""),
    location: String(formData.get("location") ?? ""),
    status: String(formData.get("status") ?? "ACTIVE"),
  };
  try {
    await update(input);
    logger.info("project-update", { projectId: id });
    return ok({ projectId: id });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("project-update", mapped, { projectId: id });
    return fail(error);
  }
}

export async function projectArchiveAction(input: { projectId: string }): Promise<ActionResult<{ projectId: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await archive({ id: input.projectId });
    logger.info("project-archive", { projectId: input.projectId });
    return ok({ projectId: input.projectId });
  } catch (error) {
    const mapped = mapError(error);
    logger.error("project-archive", mapped, { projectId: input.projectId });
    return fail(error);
  }
}
