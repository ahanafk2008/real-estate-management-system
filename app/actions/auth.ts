"use server";

import { signIn, signInWithGoogle, signOut, signUp } from "@/lib/server/auth";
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

export async function signUpAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ ready: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const email = requireString(formData.get("email"), "Email", 320).toLowerCase();
    const password = requireString(formData.get("password"), "Password", 256);
    const fullName = requireString(formData.get("fullName"), "Name", 200);
    const result = await signUp(email, password, fullName);
    logger.info("sign-up", { actorId: result.user.id, ready: result.ready });
    return ok({ ready: result.ready });
  } catch (error) {
    logger.error("sign-up", mapError(error), { email: String(formData.get("email") ?? "").trim() });
    return fail(error);
  }
}

export async function signInWithGoogleAction(): Promise<ActionResult<{ url: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const url = await signInWithGoogle();
    return ok({ url });
  } catch (error) {
    logger.error("google sign-in", mapError(error));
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