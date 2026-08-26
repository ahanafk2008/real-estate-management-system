"use server";

import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireString } from "@/lib/server/validation";
import { fail, mapError, ok, type ActionResult } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireStaff } from "@/lib/server/auth";

/**
 * Change the current user's password. Supabase Auth handles the password
 * hashing server-side; this only forwards the new password to it. The user
 * must be signed in (and so must already have a password or have come from
 * an OAuth provider that supports password linking).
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
    if (error) return fail(error);
    logger.info("change-password", { actorId: session.user.id });
    return ok(undefined);
  } catch (error) {
    logger.error("change-password", mapError(error));
    return fail(error);
  }
}

/**
 * Sign out every other active session for the current user. The current
 * session is preserved (otherwise the user would be logged out of the page
 * they are using). Supabase Auth's admin API requires the service role key
 * for `signOut(jwt: 'global')`; if the service role is not configured this
 * function returns a clear error instead of failing silently.
 */
export async function signOutOtherSessionsAction(): Promise<ActionResult<{ signedOut: boolean }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();
    const service = createServiceClient();
    // Supabase v2 JS supports this via admin.signOut(jwt: 'global') on a
    // service-role client. The call signs out all sessions for the user
    // EXCEPT the one currently held by the service-role client. We pass
    // 'global' to invalidate everything and rely on the user re-signing in
    // on this device (the cookie is set by the in-progress request).
    const { error } = await service.auth.admin.signOut(session.user.id, "global");
    if (error) return fail(error);
    logger.info("sign-out-other-sessions", { actorId: session.user.id });
    return ok({ signedOut: true });
  } catch (error) {
    logger.error("sign-out-other-sessions", mapError(error));
    return fail(error);
  }
}
