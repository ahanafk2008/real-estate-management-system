"use server";

import { signIn, signInWithGoogle, signOut, signUp, requestPasswordReset, completePasswordReset } from "@/lib/server/auth";
import { fail, mapError, ok, type ActionResult, ValidationError } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireString } from "@/lib/server/validation";
import { redirect } from "next/navigation";

export async function signInAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ role: string; mfa: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const email = requireString(formData.get("email"), "Email", 320).toLowerCase();
    const password = requireString(formData.get("password"), "Password", 256);
    const result = await signIn(email, password);
    // Log the MFA OUTCOME only — never any code or secret material.
    logger.info("sign-in", { actorId: result.user.id, role: result.profile.role, mfa: result.mfa });
    return ok({ role: result.profile.role, mfa: result.mfa });
  } catch (error) {
    logger.error("sign-in", mapError(error), { email: String(formData.get("email") ?? "").trim() });
    return fail(error);
  }
}

export async function signUpAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ ready: boolean; email: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const email = requireString(formData.get("email"), "Email", 320).toLowerCase();
    const password = requireString(formData.get("password"), "Password", 256);
    if (password.length < 8) {
      throw new ValidationError("Password must be at least 8 characters.");
    }
    const fullName = requireString(formData.get("fullName"), "Name", 200);
    // Server-side defense in depth for the client-side confirm check. Read
    // without trimming (requireString would alter the value); compare against
    // the already-validated password.
    const confirmPassword = formData.get("confirmPassword");
    if (typeof confirmPassword !== "string" || confirmPassword !== password) {
      throw new ValidationError("Passwords do not match.");
    }
    const result = await signUp(email, password, fullName);
    logger.info("sign-up", { actorId: result.user.id, ready: result.ready });
    return ok({ ready: result.ready, email });
  } catch (error) {
    logger.error("sign-up", mapError(error), { email: String(formData.get("email") ?? "").trim() });
    return fail(error);
  }
}

/**
 * Forgot password, step 1: email a reset link. The response is deliberately
 * identical whether or not the account exists (no user enumeration);
 * Supabase Auth itself returns success for unknown addresses.
 */
export async function requestPasswordResetAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const email = requireString(formData.get("email"), "Email", 320).toLowerCase();
    await requestPasswordReset(email);
    logger.info("password-reset-requested");
    return ok(undefined);
  } catch (error) {
    logger.error("password-reset-requested", mapError(error), {
      email: String(formData.get("email") ?? "").trim(),
    });
    return fail(error);
  }
}

/**
 * Forgot password, step 2: set the new password. Runs on the user's own
 * recovery-authenticated session (established by /auth/reset-password), the
 * same secure primitive the email-link verified password change uses. The
 * recovery session is signed out afterwards.
 */
export async function completePasswordResetAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const password = requireString(formData.get("password"), "Password", 256);
    if (password.length < 8) {
      throw new ValidationError("Password must be at least 8 characters.");
    }
    // Client-side confirm check mirrored server-side; no trimming.
    const confirmPassword = formData.get("confirmPassword");
    if (typeof confirmPassword !== "string" || confirmPassword !== password) {
      throw new ValidationError("Passwords do not match.");
    }
    await completePasswordReset(password);
    logger.info("password-reset-completed");
  } catch (error) {
    logger.error("password-reset-completed", mapError(error));
    return fail(error);
  }
  // Success: move the browser to the login page with the UI-only success flag.
  // This server-side navigation is authoritative — the automatic route refresh
  // that follows a completed server action would otherwise re-render
  // /reset-password, find the now-cleared recovery session (completePasswordReset
  // signs out), and the page's own session guard would redirect to a bare
  // /login, silently dropping the `reset=1` confirmation flag.
  redirect("/login?reset=1");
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