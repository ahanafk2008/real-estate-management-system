import { NextResponse } from "next/server";
import { getRequestOrigin } from "@/lib/server/app-origin";
import { mapError } from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { createServiceClient } from "@/lib/supabase/service";
import {
  claimPendingRecoveryEmail,
  deletePendingRecoveryEmail,
  findUserIdByPendingToken,
  setVerifiedRecoveryEmail,
  type ClaimOutcome,
} from "@/lib/server/pending-recovery-email";

export const dynamic = "force-dynamic";

const ACCOUNT_SECURITY_URL = "/account?section=security";
/** UI-only status flag in the redirect URL; carries no secrets and grants nothing. */
type VerifyStatus = "ok" | "invalid" | "used" | "expired" | "failed";

function redirectTo(origin: string, status: VerifyStatus): NextResponse {
  return NextResponse.redirect(new URL(`${ACCOUNT_SECURITY_URL}&rev=${status}`, origin));
}

/**
 * Email-link verification for the recovery email.
 *
 * The verification email is sent by the application itself (see
 * `requestRecoveryEmailAction`) to the *proposed recovery address* — an inbox
 * that is deliberately NOT a Supabase Auth identity. The emailed link carries
 * only our opaque, single-use, short-lived bearer token as `?pt=<token>` (its
 * SHA-256 hash is what is persisted; no password material or PKCE code is ever
 * placed in a URL or stored as plaintext).
 *
 * The `pt` token is bearer-only: whoever holds the link — i.e. controls the
 * recovery inbox it was mailed to — is the one authorized to promote that
 * pending email. Because of this the route is intentionally **browser/session
 * independent**: there is no GoTrue `code`, no `exchangeCodeForSession`, and no
 * auth session cookie required. The account identity is resolved purely from
 * the pending row that maps the token's hash back to the `user_id` it was
 * issued for — that mapping is the proof of recovery-inbox ownership here.
 *
 * The leading `rev=<status>` query parameter on the final redirect exists ONLY
 * to let the UI show the right message; it carries no secrets and never grants
 * authorization. Everything above is decided server-side.
 */
export async function GET(request: Request) {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  const { searchParams } = new URL(request.url);
  const origin = getRequestOrigin(request);

  const pt = searchParams.get("pt");
  if (!pt) return redirectTo(origin, "invalid");

  // 1. Resolve the account purely from the bearer token (no session required).
  //    The pending row maps the token's hash to exactly the user that requested
  //    the change — that binding is the proof of recovery-inbox ownership here.
  const service = createServiceClient();
  const userId = await findUserIdByPendingToken(pt);
  if (!userId) return redirectTo(origin, "invalid");

  // Re-check the staff profile gate that proxy.ts applies everywhere else —
  // this route runs outside the authenticated path.
  const { data: profile } = await service
    .from("profiles")
    .select("is_active")
    .eq("id", userId)
    .maybeSingle();
  if (!profile || !profile.is_active) {
    const reason = profile ? "deactivated" : "no-profile";
    return NextResponse.redirect(new URL(`/login?error=${reason}`, origin));
  }

  // 2. Atomically claim the pending request: single-use + expiry enforced in
  //    one conditional UPDATE. Only the exact account that requested the
  //    change (same user id) can claim it; the raw token must match its hash.
  let outcome: ClaimOutcome;
  let verifiedEmail: string | undefined;
  try {
    const claimed = await claimPendingRecoveryEmail(userId, pt);
    outcome = claimed.outcome;
    verifiedEmail = claimed.email;
  } catch {
    return redirectTo(origin, "failed");
  }
  if (outcome !== "CLAIMED" || !verifiedEmail) {
    logger.info("recovery-email-verify-rejected", {
      requestId,
      actorId: userId,
      outcome,
    });
    if (outcome === "NOT_FOUND") return redirectTo(origin, "invalid");
    if (outcome === "ALREADY_USED") return redirectTo(origin, "used");
    return redirectTo(origin, "expired");
  }

  // 3. Promote the verified recovery email on the user's profile.
  try {
    await setVerifiedRecoveryEmail(userId, verifiedEmail);
  } catch (error) {
    // Do NOT leave a consumed row behind on transient failure: the token is
    // already spent, so drop the ciphertext too and ask for a new request.
    await deletePendingRecoveryEmail(userId);
    logger.error("recovery-email-verify-failed", mapError(error));
    return redirectTo(origin, "failed");
  }

  // 4. Retain the consumed pending row as a single-use audit record:
  //    claimPendingRecoveryEmail already set consumed_at and rejected the
  //    bearer token forevermore, so this row can never redeem again. A future
  //    request simply upserts a fresh row on the (user_id, token_hash) conflict,
  //    so keeping the spent record here is harmless and lets callers/auditors
  //    confirm a successful claim happened. (deletePendingRecoveryEmail is still
  //    used above on transient failure to clear a half-promoted row.)
  logger.info("recovery-email-verified", { requestId, actorId: userId });
  return redirectTo(origin, "ok");
}