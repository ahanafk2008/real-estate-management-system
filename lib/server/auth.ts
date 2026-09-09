import type { User } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/supabase/types";
import { AuthError, MfaRequiredError, NotActiveError, NotAdminError } from "@/lib/server/errors";
import { getAppOrigin } from "@/lib/server/app-origin";
import { hasSatisfiedMfa } from "@/lib/server/mfa";
import { MFA_RECOVERY_COOKIE_NAME } from "@/lib/server/mfa-grant";

export type Profile = Pick<
  Database["public"]["Tables"]["profiles"]["Row"],
  "id" | "full_name" | "role" | "phone" | "is_active" | "created_at" | "updated_at" | "recovery_email" | "recovery_email_verified_at" | "mfa_enrolled_at"
>;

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

export async function getCurrentProfile(): Promise<StaffSession | null> {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at, recovery_email, recovery_email_verified_at, mfa_enrolled_at")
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
}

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
 * Authoritative MFA gate for every server-side page/action — proxy.ts mirrors
 * it for routing, this is the enforcement layer. Sessions of MFA-enrolled
 * users must be at assurance level 2 (TOTP verified) or carry a valid
 * recovery grant (recovery-code sign-in).
 */
async function assertMfaSatisfied(session: StaffSession): Promise<void> {
  // STAFF enrollment is optional; only enrolled accounts are gated here.
  if (!session.profile.mfa_enrolled_at) return;
  if (await hasSatisfiedMfa(session.user.id)) return;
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

export async function signIn(email: string, password: string): Promise<SignInResult> {
  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new AuthError(mapAuthMessage(error.message));

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, full_name, role, phone, is_active, created_at, updated_at, recovery_email, recovery_email_verified_at, mfa_enrolled_at")
    .eq("id", data.user.id)
    .maybeSingle();
  if (profileError) {
    // Same rule: a schema/database problem must not surface as "no staff
    // profile". Drop the half-established session and fail the sign-in.
    logProfileQueryError("signIn", profileError);
    await supabase.auth.signOut();
    throw new AuthError("Sign-in failed due to a temporary server error. Please try again.");
  }
  if (!profile) {
    await supabase.auth.signOut();
    throw new AuthError("This account has no staff profile.");
  }
  if (!profile.is_active) {
    await supabase.auth.signOut();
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

export async function signUp(email: string, password: string, fullName: string): Promise<SignUpResult> {
  const supabase = await createClient();
  const trimmedName = fullName.trim();
  if (!trimmedName) throw new AuthError("Please provide your name.");

  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: trimmedName },
      // The signup confirmation email's link must land on the APPLICATION's
      // own /auth/confirm route (same PKCE exchange pattern as
      // /auth/reset-password) — never on the Supabase API origin. This URL
      // must stay allow-listed in supabase/config.toml
      // (additional_redirect_urls) / the Supabase dashboard redirect list.
      emailRedirectTo: `${await getAppOrigin()}/auth/confirm`,
    },
  });
  if (error) throw new AuthError(mapAuthMessage(error.message));
  if (!data.user) throw new AuthError("Account creation failed.");

  // The 00026 trigger creates the matching profiles row automatically; if the
  // trigger is absent for any reason, the user is created without a profile
  // and sign-in will fail with a "no staff profile" error. The trigger is the
  // single source of truth; we do not create the profile here.
  return {
    user: data.user,
    ready: !!data.session,
  };
}

export async function signInWithGoogle(): Promise<string> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: await buildOAuthCallbackUrl(),
    },
  });
  if (error) throw new AuthError(mapAuthMessage(error.message));
  if (!data?.url) throw new AuthError("Google sign-in could not be started.");
  return data.url;
}

/**
 * OAuth lands back on the APPLICATION callback route (/auth/callback), which
 * exchanges the PKCE code for a session cookie and redirects to /dashboard.
 * It must never point at the Supabase API origin: the local Kong gateway has
 * no such route and answers with {"message":"no Route matched with those
 * values"}. The URL must be allow-listed in supabase/config.toml
 * (additional_redirect_urls) / the Supabase dashboard redirect list.
 */
async function buildOAuthCallbackUrl(): Promise<string> {
  return `${await getAppOrigin()}/auth/callback`;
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
  if (error) throw new AuthError(mapAuthMessage(error.message));
}

/**
 * Complete the forgot-password flow: apply the new password with
 * supabase.auth.updateUser() on the user's own recovery-authenticated session
 * (identical primitive to the email-link verified password change), then
 * sign out so the recovery session never becomes a full login.
 */
export async function completePasswordReset(newPassword: string): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) throw new AuthError(mapAuthMessage(error.message));
  await supabase.auth.signOut();
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Drop any recovery-grant marker alongside the session (ignored outside
  // mutable-cookie contexts such as server actions).
  try {
    const { cookies } = await import("next/headers");
    (await cookies()).set(MFA_RECOVERY_COOKIE_NAME, "", {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 0,
    });
  } catch {
    // Not in a request scope that allows cookie writes; proxy/session cleanup
    // already removed the Supabase cookies, and the grant expires on its own.
  }
}

function mapAuthMessage(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("invalid login credentials")) return "Invalid email or password.";
  if (lower.includes("email not confirmed")) return "Please confirm your email address first.";
  if (lower.includes("user already registered")) return "An account with this email already exists.";
  if (lower.includes("password should be")) return "Password is too weak. Use at least 8 characters.";
  if (lower.includes("rate limit")) return "Too many attempts. Please try again in a few minutes.";
  return message;
}