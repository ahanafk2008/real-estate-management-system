import { cache } from "react";
import type { User, Session, AuthError as SupabaseAuthError } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import type { PostgrestError } from "@supabase/supabase-js";
import { AuthError, MfaRequiredError, NotActiveError, NotAdminError, NotCompanyMemberError } from "@/lib/server/errors";
import { getAppOrigin } from "@/lib/server/app-origin";
import { safeAuthNextPath } from "@/lib/server/auth-redirect";
import { hasSatisfiedMfa } from "@/lib/server/mfa";
import {
  MFA_RECOVERY_COOKIE_NAME,
  revokeAllRecoveryGrants,
  revokeCurrentSessionRecoveryGrant,
} from "@/lib/server/mfa-grant";
import { consumeRecoveryGrantAfterVerify } from "@/lib/server/mfa";

export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active" | "company_id" | "created_at" | "updated_at" | "recovery_email" | "recovery_email_verified_at" | "mfa_enrolled_at"
>;

/**
 * Columns every session gate needs. Kept in one place so the two profile
 * queries (getCurrentProfile, signIn) can never drift from the Profile type.
 */
const PROFILE_COLUMNS =
  "id, full_name, role, phone, is_active, company_id, created_at, updated_at, recovery_email, recovery_email_verified_at, mfa_enrolled_at";

export interface StaffSession {
  user: User;
  profile: Profile;
}

/**
 * Log a profile-query failure with SAFE details only (Postgres error code +
 * message — no user data, no secrets). Used by the auth session/sign-in paths
 * so database problems are observable instead of silently degrading into
 * "profile missing" / deleted sessions.
 */
function logProfileQueryError(scope: string, error: { code?: string; message: string }): void {
  console.error(
    JSON.stringify({ level: "error", action: "profile-query", scope, code: error.code, message: error.message })
  );
}

function isUpstreamAuthUnavailable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; status?: unknown; message?: unknown };
  if (err.name === "AuthRetryableFetchError") return true;
  if (typeof err.status === "number" && (err.status === 0 || err.status >= 500)) return true;
  if (typeof err.message === "string") {
    const lower = err.message.toLowerCase();
    return (
      lower.includes("fetch failed") ||
      lower.includes("econnrefused") ||
      lower.includes("etimedout") ||
      lower.includes("timed out") ||
      lower.includes("network") ||
      lower.includes("aborted")
    );
  }
  return false;
}

export const getCurrentProfile = cache(async (): Promise<StaffSession | null> => {
  const supabase = await createClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  if (userError && isUpstreamAuthUnavailable(userError)) {
    logProfileQueryError("getCurrentProfile:auth", {
      code: String((userError as { status?: unknown }).status ?? "0"),
      message: userError.message,
    });
    throw new AuthError("Authentication service is temporarily unavailable. Please try again.");
  }
  if (!user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", user.id)
    .maybeSingle();
  if (profileError) {
    // A database failure must NEVER be mistaken for "profile missing" — that
    // would silently delete a valid session downstream. Log safe details and
    // fail the request as an authentication failure instead.
    logProfileQueryError("getCurrentProfile", profileError);
    throw new AuthError("Sign-in verification failed due to a temporary server error. Please try again.");
  }
  if (!profile) return null;
  return { user, profile };
});

/**
 * Session gate for the MFA flows themselves: the caller IS the second factor
 * being established (aal1 enrollment / sign-in challenge / recovery-code
 * verification), so the assurance-level requirement that requireStaff()
 * enforces must NOT apply here.
 */
export async function requireStaffForMfaFlow(): Promise<StaffSession> {
  const session = await getCurrentProfile();
  if (!session) throw new AuthError("You must be signed in.");
  if (!session.profile.is_active) throw new NotActiveError();
  return session;
}

export async function requireStaff(): Promise<StaffSession> {
  const session = await getCurrentProfile();
  if (!session) throw new AuthError("You must be signed in.");
  if (!session.profile.is_active) throw new NotActiveError();
  await assertMfaSatisfied(session);
  return session;
}

export async function requireAdmin(): Promise<StaffSession> {
  const session = await requireStaff();
  if (session.profile.role !== "ADMIN") throw new NotAdminError();
  // MFA is MANDATORY for ADMIN accounts: an admin without an enrolled TOTP
  // factor can never pass this gate (proxy.ts routes them to enrollment).
  if (!session.profile.mfa_enrolled_at) {
    throw new MfaRequiredError(
      "Two-factor authentication is mandatory for ADMIN accounts. Set up your authenticator app to continue."
    );
  }
  return session;
}

/**
 * Normal-operation gate (Batch 4W) — the application-layer twin of
 * `public.require_company_member()` (migration 00070).
 *
 * Authenticated + active profile + company membership, with NO role check:
 * STAFF and ADMIN both pass. Every service method that maps to a class-A
 * normal company operation (create/edit customers, create/link BMRs, edit
 * operational BMR data, create/edit properties and projects, record/edit
 * payments, edit installments and charges, early settlement, financial
 * corrections, land-registration creation) uses this gate.
 *
 * Destructive operations keep requireAdmin() — this function never weakens
 * them, and MFA obligations are unchanged because requireStaff() runs first
 * (enrolled accounts must satisfy the second factor).
 */
export async function requireCompanyMember(): Promise<StaffSession> {
  const session = await requireStaff();
  if (!session.profile.company_id) throw new NotCompanyMemberError();
  return session;
}

/**
 * Authoritative MFA gate for every server-side page/action — proxy.ts mirrors
 * it for routing, this is the enforcement layer. Sessions of MFA-enrolled
 * users must be at assurance level 2 (TOTP verified) or carry a valid
 * recovery grant (recovery-code sign-in).
 */
async function assertMfaSatisfied(session: StaffSession): Promise<void> {
  // STAFF enrollment is optional; only enrolled accounts are gated here.
  if (!session.profile.mfa_enrolled_at) return;
  if (await hasSatisfiedMfa(session.user.id)) {
    // Consume recovery grant if one was used (single-use enforcement)
    await consumeRecoveryGrantAfterVerify();
    return;
  }
  throw new MfaRequiredError(
    "Enter the verification code from your authenticator app to continue."
  );
}

export type MfaLoginOutcome = "ok" | "challenge" | "enroll";

export interface SignInResult {
  user: User;
  profile: Profile;
  /**
   * What must happen right after the password check: continue to the app
   * ("ok"), complete the TOTP challenge ("challenge"), or set up an
   * authenticator first ("enroll" — mandatory for ADMIN accounts).
   */
  mfa: MfaLoginOutcome;
}

export interface SignInOptions {
  /** Timeout for signInWithPassword in milliseconds. Default: 15000. Test-only override. */
  signInTimeoutMs?: number;
  /** Timeout for profile query in milliseconds. Default: 10000. Test-only override. */
  profileTimeoutMs?: number;
}

export async function signIn(email: string, password: string, options: SignInOptions = {}): Promise<SignInResult> {
  const supabase = await createClient();

  // Production defaults: 15s sign-in, 10s profile query.
  const signInTimeoutMs = options.signInTimeoutMs ?? 15_000;
  const profileTimeoutMs = options.profileTimeoutMs ?? 10_000;

  // Wrap signInWithPassword in a hard timeout.
  const signInPromise = supabase.auth.signInWithPassword({ email, password });
  let signInTimeoutId: ReturnType<typeof setTimeout>;
  const signInTimeoutPromise = new Promise<never>((_, reject) => {
    signInTimeoutId = setTimeout(() => reject(new Error("signInWithPassword timeout")), signInTimeoutMs);
  });
  type SignInResponse = { data: { user: User | null; session: Session | null }; error: SupabaseAuthError | null };
  let signInData: SignInResponse | null = null;
  try {
    signInData = await Promise.race([signInPromise, signInTimeoutPromise]);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "signIn:signInWithPassword-timeout", message: String(err) }));
    throw new AuthError("Sign-in timed out. Please try again.");
  } finally {
    clearTimeout(signInTimeoutId!);
  }

  const { data, error } = signInData!;
  if (error) throw new AuthError(mapAuthMessage(error.message, error));
  if (!data.user) {
    await supabase.auth.signOut({ scope: "local" });
    throw new AuthError("Sign-in failed: no user returned.");
  }

  // Wrap profile query in a hard timeout.
  const profilePromise = supabase
    .from("profiles")
    .select(PROFILE_COLUMNS)
    .eq("id", data.user.id)
    .maybeSingle();
  let profileTimeoutId: ReturnType<typeof setTimeout>;
  const profileTimeoutPromise = new Promise<never>((_, reject) => {
    profileTimeoutId = setTimeout(() => reject(new Error("profile query timeout")), profileTimeoutMs);
  });
  type ProfileResponse = { data: Profile | null; error: PostgrestError | null };
  let profileData: ProfileResponse | null = null;
  try {
    profileData = await Promise.race([profilePromise, profileTimeoutPromise]);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "signIn:profile-query-timeout", message: String(err) }));
    await supabase.auth.signOut({ scope: "local" });
    throw new AuthError("Sign-in failed due to a temporary server error. Please try again.");
  } finally {
    clearTimeout(profileTimeoutId!);
  }

  const { data: profile, error: profileError } = profileData!;
  if (profileError) {
    // Same rule: a schema/database problem must not surface as "no staff
    // profile". Drop the half-established session and fail the sign-in.
    logProfileQueryError("signIn", profileError);
    await supabase.auth.signOut({ scope: "local" });
    throw new AuthError("Sign-in failed due to a temporary server error. Please try again.");
  }
  if (!profile) {
    await supabase.auth.signOut({ scope: "local" });
    throw new AuthError("This account has no staff profile.");
  }
  if (!profile.is_active) {
    await supabase.auth.signOut({ scope: "local" });
    throw new NotActiveError("Your account has been deactivated.");
  }

  // The password check just established aal1. An enrolled account MUST now
  // pass the TOTP challenge before touching the app (proxy.ts enforces it);
  // ADMIN accounts without enrollment are routed to the enrollment flow.
  const mfa: MfaLoginOutcome = profile.mfa_enrolled_at
    ? "challenge"
    : profile.role === "ADMIN"
      ? "enroll"
      : "ok";

  return { user: data.user, profile, mfa };
}

export interface SignUpResult {
  user: User;
  /**
   * True if the account is ready to use immediately (email verification is
   * not required or has already been completed by the identity provider).
   * False means the user must confirm their email before they can sign in.
   */
  ready: boolean;
}

export async function signUp(
  email: string,
  password: string,
  fullName: string,
  invitationToken?: string
): Promise<SignUpResult> {
  const supabase = await createClient();
  const trimmedName = fullName.trim();
  if (!trimmedName) throw new AuthError("Please provide your name.");

  // Batch 4Z Phase 2: an invited recipient must carry the invitation
  // credential in the SIGNUP METADATA ITSELF, because the authoritative
  // consumer is the AFTER INSERT trigger public.handle_new_user() (migration
  // 00075). Its invitation branch (Case A) reads
  // new.raw_user_meta_data->>'invitation_token' and, in the same transaction
  // that creates the account, provisions the profile as STAFF in the INVITING
  // company and consumes the invitation exactly once. The invitation row —
  // never the client — decides the company and the role; invalid, expired,
  // revoked and already-used tokens are rejected by the trigger.
  //
  // Passing it here (rather than in a follow-up updateUser() call) is load
  // bearing: a post-INSERT metadata write happens AFTER the trigger has
  // already run, so the token would be ignored and the recipient would be
  // provisioned as the ADMIN of a brand-new company instead of joining the
  // inviting one.
  //
  // Public signups (no token) keep the default Case-B provisioning: a brand
  // new private company with the caller as its ADMIN. The client can supply
  // neither company_name, nor role, nor company_id.
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: invitationToken
        ? { full_name: trimmedName, invitation_token: invitationToken }
        : { full_name: trimmedName },
      // The signup confirmation email's link must land on the APPLICATION's
      // own /auth/confirm route (same PKCE exchange pattern as
      // /auth/reset-password) — never on the Supabase API origin. This URL
      // must stay allow-listed in supabase/config.toml
      // (additional_redirect_urls) / the Supabase dashboard redirect list.
      emailRedirectTo: `${await getAppOrigin()}/auth/confirm`,
    },
  });
  if (error) throw new AuthError(describeSignUpError(error.message, !!invitationToken, error));
  if (!data.user) throw new AuthError("Account creation failed.");

  // The 00026/00075 trigger creates the matching profiles row automatically; if
  // the trigger is absent for any reason, the user is created without a profile
  // and sign-in will fail with a "no staff profile" error. The trigger is the
  // single source of truth; we do not create the profile here.
  return {
    user: data.user,
    ready: !!data.session,
  };
}

/**
 * Signup failure copy. A rejected invitation surfaces from the database as
 * GoTrue's opaque "Database error saving new user", so an invited signup is
 * pointed back at its invitation link, where the safe Phase 1 preview RPC
 * (get_staff_invitation_details) states the exact status — expired, revoked,
 * already used or unknown. No token, hash or database detail is echoed.
 */
function describeSignUpError(message: string, invited: boolean, error?: unknown): string {
  if (invited && message.toLowerCase().includes("database error saving new user")) {
    return "This invitation could not be applied to your new account. Open your invitation link again to check whether it has expired, been revoked, or already been used.";
  }
  return mapAuthMessage(message, error);
}

/**
 * `loginHint` is a UI convenience ONLY: an optional email address that Google
 * may pre-select in its account chooser. It is never an authorization input —
 * the invitation credential (carried in `nextPath`) remains the only source of
 * company and role, and the DB asserts both regardless of which Google account
 * the browser eventually uses.
 */
export async function signInWithGoogle(nextPath?: string, loginHint?: string): Promise<string> {
  const supabase = await createClient();
  const hint = typeof loginHint === "string" ? loginHint.trim() : "";

  // Batch 4Z Phase 2 — why the invitation token is deliberately NOT attached
  // to this OAuth request: GoTrue forwards unrecognised /authorize query
  // parameters to the PROVIDER (Google), so adding `invitation_token` here
  // would hand a live, single-use invitation secret to Google's authorization
  // endpoint and into Google's logs. It would also be ineffective: GoTrue has
  // no channel that writes caller-supplied metadata into a brand-new OAuth
  // user (the provider profile is the only metadata source, and /authorize's
  // reserved `invite_token` is resolved as a GoTrue invitation confirmation
  // token in auth.users — never our public.company_invitations row).
  //
  // How the token actually travels: deliberately NOT as an /authorize query
  // parameter (see above), but it MAY be present in the OAuth redirect
  // state/URL flow — it sits inside the same-origin `redirectTo`/`next` path
  // (/auth/callback?next=/invite?token=...) that GoTrue carries through the
  // provider's redirect handoff, so the credential appears in the redirect URL
  // the provider bounces the browser through. It is redeemed AFTER the session
  // exists, by public.accept_staff_invitation() in /auth/callback.
  //
  // Authorization never comes from the OAuth side: the OAuth provider
  // (Google) performs authentication only. Nothing from the provider profile,
  // no Google metadata, and no OAuth state can determine company or role —
  // the server-side invitation ROW (re-validated in the database) remains the
  // sole authority for company + STAFF role, and the account must be
  // company-less (an existing membership is never transferred).
  const queryParams: Record<string, string> = { prompt: "select_account" };
  if (hint) queryParams.login_hint = hint;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: await buildOAuthCallbackUrl(nextPath),
      skipBrowserRedirect: true,
      // `prompt=select_account` stops a silent reuse of an unrelated Google
      // session so the recipient can pick the account they were invited with.
      queryParams,
    },
  });
  if (error) throw new AuthError(mapAuthMessage(error.message, error));
  if (!data?.url) throw new AuthError("Google sign-in could not be started.");
  return data.url;
}

/**
 * OAuth lands back on the APPLICATION callback route (/auth/callback), which
 * exchanges the PKCE code for a session cookie and redirects to the SAFE
 * same-origin `next` path (/dashboard by default). safeNextPath() blocks
 * off-origin and malformed targets (https://evil.com, //evil.com,
 * backslash/CR/LF tricks, oversized values) so the redirect can never leave
 * this app.
 *
 * Batch 4Z Phase 2: an invited recipient may authenticate with Google. The
 * invitation credential survives the OAuth round trip inside the same-origin
 * `next` path (/invite?token=...); the callback route re-validates it against
 * the invitation row after the session exists. Google metadata can never
 * determine company or role.
 */
async function buildOAuthCallbackUrl(nextPath?: string): Promise<string> {
  const next = safeAuthNextPath(nextPath ?? "/dashboard");
  return `${await getAppOrigin()}/auth/callback?next=${encodeURIComponent(next)}`;
}

/**
 * The one place that recognises an invitation credential in a same-origin path.
 *
 * Batch 4Z Phase 2: the invitation URL carries ONLY the token
 * (/invite?token=<64 hex chars>); it never carries a company_id or a role, so
 * parsing it can never confer authority — it only decides whether the
 * invitation flow is involved at all. The token is then re-validated in the
 * database (handle_new_user Case A, or public.accept_staff_invitation), which
 * derives company and role from the invitation ROW.
 */
const INVITATION_TOKEN_PATTERN = /[?&]token=([A-Za-z0-9]{64})(?:$|&)/;

export function parseInvitationToken(pathOrUrl: string | undefined | null): string | null {
  if (typeof pathOrUrl !== "string" || pathOrUrl.length === 0 || pathOrUrl.length > 512) {
    return null;
  }
  const match = INVITATION_TOKEN_PATTERN.exec(pathOrUrl);
  return match ? match[1] : null;
}

/**
 * State of an authenticated account that is NOT attached to a company yet.
 *
 * Batch 4Z Phase 2: in the final account model a company-less profile exists
 * only as the "invitation pending" interim state of a brand-new Google account
 * (public Google signup and invitation acceptance both attach a company in the
 * same breath). Reads the caller's OWN profile through RLS with the session
 * client; returns null when there is no session, no profile, or a company is
 * already attached.
 */
export async function getCompanylessProfile(): Promise<{ id: string; role: string } | null> {
  const session = await getCurrentProfile();
  if (!session) return null;
  if (!session.profile.is_active || session.profile.company_id !== null) return null;
  return { id: session.user.id, role: session.profile.role };
}

/**
 * Begin the forgot-password flow: ask Supabase Auth to email a recovery link
 * (the same secure resetPasswordForEmail + PKCE mechanism the email-link
 * verified password change uses). The link lands on /auth/reset-password,
 * which exchanges the code for a fresh recovery-authenticated session.
 */
export async function requestPasswordReset(email: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: `${await getAppOrigin()}/auth/reset-password`,
  });
  if (error) throw new AuthError(mapAuthMessage(error.message, error));
}

/**
 * Complete the forgot-password flow: apply the new password with
 * supabase.auth.updateUser() on the user's own recovery-authenticated session
 * (identical primitive to the email-link verified password change), then
 * sign out so the recovery session never becomes a full login.
 */
/**
 * Drop any recovery-grant marker and leftover Supabase session cookies.
 * Safe to call outside a mutable-cookie context (the call is then ignored);
 * callers still perform best-effort upstream cleanup first.
 */
async function clearLocalAuthCookies(): Promise<void> {
  try {
    const { cookies } = await import("next/headers");
    const cookieStore = await cookies();
    cookieStore.set(MFA_RECOVERY_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
    for (const cookie of cookieStore.getAll()) {
      if (cookie.name.startsWith("sb-")) {
        cookieStore.delete(cookie.name);
      }
    }
  } catch {
    // Not in a request scope that allows cookie writes; proxy/session cleanup
    // already removed the Supabase cookies, and the grant expires on its own.
  }
}

export async function completePasswordReset(newPassword: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: updated, error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new AuthError(mapAuthMessage(error.message, error));
  const userId = user?.id ?? updated.user?.id;
  if (userId) {
    // A password reset is a security event: invalidate every recovery grant,
    // not just the recovery session that completed the reset.
    await revokeAllRecoveryGrants(userId, "password_reset");
  }
  try {
    // A password reset is intentionally account-wide: invalidate every other
    // device session too (unlike ordinary local logout). Do not weaken this to
    // scope: "local".
    await supabase.auth.signOut({ scope: "global" });
  } catch (err) {
    console.error(
      JSON.stringify({ level: "error", action: "password_reset:global-signout-failed", message: String(err) })
    );
  } finally {
    // Never leave recovery-session cookies behind if upstream logout fails.
    await clearLocalAuthCookies();
  }
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  let user: User | null = null;
  try {
    const {
      data: { user: currentUser },
    } = await supabase.auth.getUser();
    user = currentUser;
  } catch (err) {
    // If session inspection fails (network outage), still attempt local
    // sign-out and cookie cleanup below instead of leaving the session behind.
    console.error(JSON.stringify({ level: "error", action: "signOut:getUser-failed", message: String(err) }));
  }
  if (user) {
    // Revoke only THIS session's recovery grant. Other devices signed into
    // the same account must keep their own sessions and grants.
    await revokeCurrentSessionRecoveryGrant(user.id, "explicit_logout");
  }
  try {
    // scope: "local" ends only this device's session. GoTrue's default
    // ("global") would sign out every device on the account.
    await supabase.auth.signOut({ scope: "local" });
  } catch {
    // Even if the upstream GoTrue logout request fails (network outage / expired
    // session), always clear local session cookies below so the user is never
    // trapped in a broken signed-in state.
  }
  await clearLocalAuthCookies();
}

function mapAuthMessage(message: string, error?: unknown): string {
  if (isUpstreamAuthUnavailable(error)) {
    return "Unable to reach the authentication service. Please check your connection and try again.";
  }
  const lower = message.toLowerCase();
  if (lower.includes("fetch failed") || lower.includes("econnrefused") || lower.includes("timed out")) {
    return "Unable to reach the authentication service. Please check your connection and try again.";
  }
  if (lower.includes("invalid login credentials")) return "Invalid email or password.";
  if (lower.includes("email not confirmed")) return "Please confirm your email address first.";
  if (lower.includes("user already registered")) return "An account with this email already exists.";
  if (lower.includes("password should be")) return "Password is too weak. Use at least 8 characters.";
  if (lower.includes("rate limit")) return "Too many attempts. Please try again in a few minutes.";
  return message;
}