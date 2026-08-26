"use server";

import { createClient } from "@/lib/supabase/server";
import { requireString } from "@/lib/server/validation";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireStaff } from "@/lib/server/auth";

/**
 * Change the current user's password. Supabase Auth handles the password
 * hashing server-side; this only forwards the new password to it. The user
 * must be signed in.
 *
 * Supabase may reject the change with "Auth session missing" or
 * "Auth session expired" if the session is older than ~5 minutes (the
 * "recently authenticated" guard for sensitive operations). We surface a
 * clearer message in that case so the user knows to sign out and back in.
 */
export async function changePasswordAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();
    const newPassword = requireString(formData.get("newPassword"), "New password", 256);
    const confirmPassword = requireString(formData.get("confirmPassword"), "Confirm password", 256);
    if (newPassword.length < 8) {
      return fail(new Error("Password must be at least 8 characters."));
    }
    if (newPassword !== confirmPassword) {
      return fail(new Error("Passwords do not match."));
    }
    const supabase = await createClient();
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("auth session missing") || msg.includes("auth session expired") || msg.includes("refresh_token")) {
        return fail(new Error("Your sign-in session has expired. Please sign out and sign in again, then change your password."));
      }
      return fail(error);
    }
    logger.info("change-password", { actorId: session.user.id });
    return ok(undefined);
  } catch (error) {
    logger.error("change-password", mapError(error));
    return fail(error);
  }
}

/**
 * Sign out every active session EXCEPT the one currently held by the caller.
 * Implemented with `auth.signOut({ scope: 'others' })` on the regular Supabase
 * client (no service role required). The current session's refresh token is
 * preserved, so the caller stays signed in.
 */
export async function signOutOtherSessionsAction(): Promise<ActionResult<{ signedOut: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "others" });
    if (error) return fail(error);
    logger.info("sign-out-other-sessions", { actorId: session.user.id });
    return ok({ signedOut: true });
  } catch (error) {
    logger.error("sign-out-other-sessions", mapError(error));
    return fail(error);
  }
}
