"use server";

import { signIn, signOut } from "@/lib/server/auth";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireString } from "@/lib/server/validation";

export async function signInAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ role: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const email = requireString(formData.get("email"), "Email", 320).toLowerCase();
    const password = requireString(formData.get("password"), "Password", 256);
    const session = await signIn(email, password);
    logger.info("sign-in", { actorId: session.user.id, role: session.profile.role });
    return ok({ role: session.profile.role });
  } catch (error) {
    logger.error("sign-in", mapError(error), { email: String(formData.get("email") ?? "").trim() });
    return fail(error);
  }
}

export async function signOutAction(): Promise<void> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    await signOut();
    logger.info("sign-out");
  } catch (error) {
    logger.error("sign-out", mapError(error));
  }
}