import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getRequestOrigin } from "@/lib/server/app-origin";
import { safeAuthNextPath } from "@/lib/server/auth-redirect";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";

export const dynamic = "force-dynamic";

/**
 * Supabase OAuth callback. Supabase appends `?code=...` to the configured
 * redirect URL after the identity provider succeeds. We exchange the code
 * for a session cookie and then redirect to the SAFE same-origin `next`
 * path (/dashboard by default). safeNextPath() blocks off-origin and
 * malformed targets (https://evil.com, //evil.com, backslash/CR/LF tricks,
 * oversized values) so the redirect can never leave this app.
 *
 * Batch 4Z Phase 2 — two distinct OAuth outcomes arrive here:
 *
 *   A. Public Google signup, or any sign-in that did not start from an
 *      invitation link. `next` carries no invitation credential, the OAuth
 *      request carried none either, so public.handle_new_user() (migration
 *      00075) took its Case-B branch and provisioned a brand-new private
 *      company with this user as its ADMIN. Nothing is left to do.
 *
 *   B. OAuth started from an invitation link (/invite?token=…). The
 *      credential travels inside the same-origin `next` path and is redeemed
 *      HERE, after the session exists, by public.accept_staff_invitation().
 *      That RPC is the authority for both facts: it re-validates the token
 *      (unrevoked, unused, unexpired) and it derives company + STAFF role from
 *      the invitation ROW. It also refuses to touch an existing membership, so
 *      an account that already belongs to a company is rejected instead of
 *      being transferred. An invitation consumed while provisioning THIS
 *      account reports `already_used` from the safe preview and is treated as
 *      success, not failure.
 *
 *      Known gap, reported rather than papered over: GoTrue gives a brand-new
 *      OAuth user the PROVIDER's metadata only, so the invitation credential
 *      cannot reach handle_new_user() at INSERT time the way it does for
 *      email/password signup (see lib/server/auth.ts). A brand-new Google
 *      account that follows an invitation link is therefore first provisioned
 *      by Case B (its own workspace) and the accept call below then rightly
 *      refuses the transfer. Closing that case needs a database-side change
 *      and is deliberately NOT worked around here — the alternative (mutating
 *      membership from the application, or letting metadata decide company or
 *      role) would break the invariant this route exists to preserve.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = getRequestOrigin(request);
  const code = searchParams.get("code");
  // GoTrue/Google can report a failure with error, error_code and/or
  // error_description. Treat any non-empty value as a failure; never echo the
  // provider's description back to the browser.
  const oauthError =
    searchParams.get("error") ||
    searchParams.get("error_code") ||
    searchParams.get("error_description");
  // Strict post-auth destination allowlist. This rejects auth-flow targets
  // such as /auth/callback or /login (which would otherwise loop) and keeps
  // only real app sections plus the exact invitation shape.
  const next = safeAuthNextPath(searchParams.get("next") ?? "/dashboard");

  if (oauthError) {
    const codeParam = oauthError === "access_denied" ? "oauth_cancelled" : "oauth";
    return NextResponse.redirect(new URL(`/login?error=${codeParam}`, origin));
  }

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=oauth", origin));
  }

  const supabase = await createClient();
  // Newer GoTrue versions can stamp a flow id on the callback so a stale PKCE
  // verifier from another tab cannot be used by mistake. Pass it through when
  // present; older servers simply omit it.
  const flowId = searchParams.get("sb_flow_id");
  const { data: exchangeData, error } = await supabase.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined
  );
  if (error) {
    console.error(
      JSON.stringify({ level: "error", action: "auth:oauth-callback-exchange", message: error.message })
    );
    const isUpstream =
      error.name === "AuthRetryableFetchError" ||
      (typeof error.status === "number" && (error.status === 0 || error.status >= 500));
    return NextResponse.redirect(
      new URL(`/login?error=${isUpstream ? "server-error" : "oauth"}`, origin),
    );
  }

  // exchangeCodeForSession already returns the authenticated user. Calling
  // getUser() here would add a second /user round trip to every OAuth login.
  const user = exchangeData.user;

  if (!user) {
    return NextResponse.redirect(new URL("/login?error=oauth", origin));
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_active, mfa_enrolled_at")
    .eq("id", user.id)
    .maybeSingle();

  if (profileError) {
    console.error(
      JSON.stringify({ level: "error", action: "auth:oauth-callback-profile", code: profileError.code, message: profileError.message })
    );
    return NextResponse.redirect(new URL("/login?error=server-error", origin));
  }

  if (!profile || !profile.is_active) {
    let sessionCookieNames: string[] = [];
    try {
      sessionCookieNames = (await cookies())
        .getAll()
        .map((cookie) => cookie.name)
        .filter((name) => name.startsWith("sb-"));
    } catch {
      // Cookie context unavailable; upstream local sign-out still clears its own store.
    }
    try {
      await supabase.auth.signOut({ scope: "local" });
    } catch {
      // Fall through to explicit cookie cleanup on the redirect below.
    }
    const reason = profile ? "deactivated" : "no-profile";
    const redirect = NextResponse.redirect(new URL(`/login?error=${reason}`, origin));
    for (const name of sessionCookieNames) {
      try {
        (await cookies()).delete(name);
      } catch {
        // Best effort.
      }
      redirect.cookies.delete(name);
    }
    return redirect;
  }

  // Batch 4Z Phase 2: an OAuth sign-in reached through an invitation link
  // completes the invitation here. The credential (still in `next`) decides
  // nothing by itself — the DB RPC re-validates the token, derives company +
  // STAFF role from the invitation row, and re-checks that the caller is
  // company-less. Google metadata and URL parameters can never override it.
  //
  // The token is taken with the STRICT shape check below (exactly
  // `/invite?token=<64>`, nothing else) and every redirect this route composes
  // from it is rebuilt server-side. The looser general-purpose parser accepts
  // `?token=<64>` anywhere in a path, which would let a crafted
  // `/invite?token=<64>&role=ADMIN` (or any unrelated path carrying a token)
  // survive verbatim into this app's own `?error=` URL.
  let destination = next;
  const invitationToken = parseInvitationTokenFromNextPath(next);
  const invitePath = invitationToken ? `/invite?token=${invitationToken}` : null;
  if (invitationToken && invitePath) {
    try {
      const { error: acceptError } = await supabase.rpc("accept_staff_invitation", {
        p_token: invitationToken,
      });
      if (acceptError) {
        if (await alreadyJoinedThroughThisInvitation(supabase, invitationToken)) {
          // The invitation was consumed provisioning THIS account (the trigger's
          // Case A, which grants the membership in the same transaction). The
          // refusal is therefore "already applied", not a failure: enter the app.
          destination = "/dashboard";
        } else {
          return NextResponse.redirect(
            new URL(
              `${invitePath}&error=${encodeURIComponent(
                describeInvitationFailure(acceptError.message)
              )}`,
              origin,
            ),
          );
        }
      } else {
        destination = "/dashboard";
      }
    } catch {
      return NextResponse.redirect(new URL(`${invitePath}&error=server`, origin));
    }
  }

  // Route directly to MFA enrollment/challenge when required so the browser
  // doesn't take an extra redirect hop through /dashboard -> proxy.ts.
  if (profile.role === "ADMIN" && profile.mfa_enrolled_at === null) {
    return NextResponse.redirect(
      new URL(`/auth/mfa-enroll?next=${encodeURIComponent(destination)}`, origin)
    );
  }
  if (profile.mfa_enrolled_at !== null) {
    const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const grant = (await cookies()).get(MFA_RECOVERY_COOKIE_NAME)?.value;
    const mfaSatisfied =
      assurance?.currentLevel === "aal2" || (await verifyRecoveryGrantValue(grant, user.id));
    if (!mfaSatisfied) {
      return NextResponse.redirect(
        new URL(`/auth/mfa-challenge?next=${encodeURIComponent(destination)}`, origin)
      );
    }
  }

  return NextResponse.redirect(new URL(destination, origin));
}

/**
 * The invitation path this route bounces through Google, in its ONE valid
 * server-owned shape. Deliberately stricter than the shared
 * parseInvitationToken() helper: the whole value must be
 * `/invite?token=<64 alnum>` with nothing before, after or beside it, so the
 * path this route rebuilds can never inherit an attacker-supplied parameter
 * (e.g. `role=ADMIN`) from `next`.
 */
const INVITE_NEXT_PATTERN = /^\/invite\?token=([A-Za-z0-9]{64})$/;

function parseInvitationTokenFromNextPath(next: string): string | null {
  const match = INVITE_NEXT_PATTERN.exec(next);
  return match ? match[1] : null;
}

/**
 * Distinguishes "this invitation was already applied to the signed-in account"
 * from "this account already belongs to a DIFFERENT company, so the invitation
 * was rightly refused".
 *
 * The database is the authority for both facts and the safe Phase 1 preview is
 * the only invitation view open to a non-admin, so the signal is its verdict:
 * an invitation consumed by the caller's own provisioning reports
 * `{ valid: false, reason: "already_used" }`. A live invitation that the accept
 * call refused (because the caller already belongs to another company) still
 * reports `valid: true`. The discarded case — a third party consuming the
 * invitation during this recipient's OAuth round trip while the recipient also
 * belongs to another company — resolves to the same refusal the database made
 * either way, with no membership change.
 *
 * No token, hash or internal column is read here: the preview exposes only the
 * invitation's status.
 */
async function alreadyJoinedThroughThisInvitation(
  supabase: Awaited<ReturnType<typeof createClient>>,
  invitationToken: string,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("get_staff_invitation_details", {
    p_token: invitationToken,
  });
  if (error || !data) return false;
  const details = data as { valid?: boolean; reason?: string } | null;
  return details?.valid === false && details?.reason === "already_used";
}

/**
 * Present the database's invitation verdict as user-facing copy. The database
 * remains the authority (it re-validates the token, decides company + role and
 * refuses an existing membership); this only keeps internal error wording and
 * schema details out of the browser.
 */
function describeInvitationFailure(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("company transfer") || text.includes("already belongs to a company")) {
    return "Your account already belongs to a company, so this invitation cannot be applied. An invitation never moves an existing membership.";
  }
  if (text.includes("revoked")) return "This invitation has been revoked. Ask an administrator for a new one.";
  if (text.includes("already been used") || text.includes("already used")) {
    return "This invitation has already been used. If it was yours, sign in to continue.";
  }
  if (text.includes("expired")) return "This invitation has expired. Ask an administrator for a new one.";
  if (text.includes("invalid invitation token")) return "This invitation link is invalid.";
  if (text.includes("profile not found")) return "This account has no staff profile.";
  if (text.includes("inactive")) return "Your account has been deactivated.";
  return "We could not apply this invitation. Please try again, or open the invitation link again to see its current status.";
}
