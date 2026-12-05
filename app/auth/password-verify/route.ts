import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getRequestOrigin } from "@/lib/server/app-origin";
import { mapError } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { claimPendingPasswordChange, deletePendingPasswordChange, type ClaimOutcome } from "@/lib/server/pending-password";
import { revokeAllRecoveryGrants } from "@/lib/server/mfa-grant";

export const dynamic = "force-dynamic";

const ACCOUNT_SECURITY_URL = "/account?section=security";
/** UI-only status flag in the redirect URL; carries no secrets and grants nothing. */
type VerifyStatus = "ok" | "invalid" | "used" | "expired" | "failed" | "weak";

function redirectTo(origin: string, status: VerifyStatus): NextResponse {
  return NextResponse.redirect(new URL(`${ACCOUNT_SECURITY_URL}&pwr=${status}`, origin));
}

/**
 * Email-link verification for password changes.
 *
 * The emailed link (issued by supabase.auth.resetPasswordForEmail with this
 * route as redirectTo) arrives as `{origin}/auth/password-verify?code=...&pt=...`:
 *
 *   - `code` — Supabase's own short-lived PKCE one-time code proving control
 *     of the email address (cryptographically validated below via
 *     exchangeCodeForSession; not a client-trustable token).
 *   - `pt`   — our opaque random pending-request token; only its SHA-256 hash
 *             is stored server-side. No password material ever appears here.
 *
 * The status query parameter on the final redirect exists ONLY to let the UI
 * display the right message. It is never used for authorization: everything
 * above is decided server-side.
 */
export async function GET(request: Request) {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const { searchParams } = new URL(request.url);
  const origin = getRequestOrigin(request);

  const code = searchParams.get("code");
  const pt = searchParams.get("pt");
  if (!code || !pt) return redirectTo(origin, "invalid");

  // 1. Validate the verification result cryptographically and establish the
  //    authenticated context (fresh recovery-authenticated session).
  const supabase = await createClient();
  const flowId = searchParams.get("sb_flow_id");
  const { data: exchangeData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined
  );
  if (exchangeError) return redirectTo(origin, "invalid");

  const user = exchangeData.user;
  if (!user) return redirectTo(origin, "invalid");

  // Re-check the staff profile gate that proxy.ts applies everywhere else —
  // this route runs outside the authenticated path.
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || !profile.is_active) {
    const reason = profile ? "deactivated" : "no-profile";
    return NextResponse.redirect(
      new URL(`/login?error=${reason}`, origin)
    );
  }

  // 2. Atomically claim the pending request: single-use + expiry enforced in
  //    one conditional UPDATE. Only the exact account that requested the
  //    change (same user id) can claim it; the raw token must match its hash.
  let outcome: ClaimOutcome;
  let newPassword: string | undefined;
  try {
    const claimed = await claimPendingPasswordChange(user.id, pt);
    outcome = claimed.outcome;
    newPassword = claimed.password;
  } catch {
    return redirectTo(origin, "failed");
  }
  if (outcome !== "CLAIMED" || !newPassword) {
    logger.info("password-verify-rejected", {
      requestId,
      actorId: user.id,
      outcome,
    });
    if (outcome === "NOT_FOUND") return redirectTo(origin, "invalid");
    if (outcome === "ALREADY_USED") return redirectTo(origin, "used");
    return redirectTo(origin, "expired");
  }

  // 3. Complete the pending change using Supabase Auth on the user's own,
  //    freshly-exchanged session (recovery AMR counts as recent auth).
  try {
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) {
      const msg = error.message.toLowerCase();
      if (msg.includes("password")) {
        await deletePendingPasswordChange(user.id);
        return redirectTo(origin, "weak");
      }
      throw error;
    }
  } catch (error) {
    // Do NOT leave a consumed row behind on transient failure: the token is
    // already spent, so drop the ciphertext too and ask for a new request.
    await deletePendingPasswordChange(user.id);
    logger.error("password-verify-failed", mapError(error));
    return redirectTo(origin, "failed");
  }

  // 4. Purge every trace of the pending payload immediately.
  await deletePendingPasswordChange(user.id);

  // 5. Revoke all recovery grants (password change is a security event)
  await revokeAllRecoveryGrants(user.id, "password_change_email_link");

  logger.info("password-changed-via-email-link", { requestId, actorId: user.id });
  return redirectTo(origin, "ok");
}
