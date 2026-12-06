"use server";

import { createClient } from "@/lib/supabase/server";
import { getAppOrigin } from "@/lib/server/app-origin";
import {
  AuthError,
  fail,
  LimitExceededError,
  mapError,
  ok,
  type ActionResult,
} from "@/lib/server/errors";
import { createLogger, newRequestId } from "@/lib/server/logger";
import { requireStaff } from "@/lib/server/auth";
import { requireString } from "@/lib/server/validation";
import { updateOwnProfile } from "@/lib/repositories/profile.repository";
import {
  findResendEligibleRequest,
  rotatePendingToken,
  upsertPendingPasswordChange,
  verifyCurrentPassword,
} from "@/lib/server/pending-password";
import {
  findResendEligibleRequest as findResendEligibleRecoveryRequest,
  rotatePendingToken as rotatePendingRecoveryToken,
  upsertPendingRecoveryEmail,
} from "@/lib/server/pending-recovery-email";
import { buildRecoveryEmailVerificationHtml, sendEmail } from "@/lib/server/email";
import { isEmailEnabled } from "@/lib/server/pending-recovery-email";

/** Route that completes a verified password change; must be allow-listed in the Supabase dashboard redirect list. */
const PASSWORD_VERIFY_PATH = "/auth/password-verify";

/** App route that consumes the `?pt` bearer token emailed during recovery-email setup (no GoTrue redirect-target needed). */
const RECOVERY_EMAIL_VERIFY_PATH = "/auth/recovery-email-verify";

/**
 * Build the email redirect target for recovery email verification. The opaque
 * pending-request token (`pt`) travels as a query parameter of the emailed link.
 */
function buildRecoveryEmailVerifyRedirectUrl(origin: string, token: string): string {
  return `${origin}${RECOVERY_EMAIL_VERIFY_PATH}?pt=${encodeURIComponent(token)}`;
}

/**
 * Build the email redirect target. The opaque pending-request token (`pt`)
 * travels as a query parameter of the emailed link — it is a single-use,
 * short-lived random secret designed to live in the URL (like Supabase's own
 * recovery token); its SHA-256 hash is what is stored server-side. No
 * password material ever enters any URL.
 */
function buildVerifyRedirectUrl(origin: string, token: string): string {
  return `${origin}${PASSWORD_VERIFY_PATH}?pt=${encodeURIComponent(token)}`;
}

/**
 * Read a password-like form field without trimming (passwords may contain
 * leading/trailing spaces) and without ever exposing its value in logs.
 */
function readSecret(value: FormDataEntryValue | null): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isAuthSessionMissing(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("auth session missing") ||
    lower.includes("auth session expired") ||
    lower.includes("refresh_token")
  );
}

/**
 * Begin an EMAIL-LINK VERIFIED password change:
 *
 *  1. Require an authenticated staff session.
 *  2. Validate current/new/confirm passwords.
 *  3. Verify the CURRENT password with Supabase Auth (no OTP).
 *  4. Store ONLY an encrypted copy of the NEW password as a pending request
 *     bound to the account (recipient derived server-side: session.user.email).
 *  5. Send the short-lived single-use verification link via
 *     supabase.auth.resetPasswordForEmail (official mechanism, PKCE).
 *
 * The plaintext current/new passwords exist only inside this function call and
 * are never logged, stored in plaintext, or reflected anywhere else.
 */
export async function requestPasswordChangeAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ sentToEmail: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();

    const currentPassword = readSecret(formData.get("currentPassword"));
    const newPassword = readSecret(formData.get("newPassword"));
    const confirmPassword = readSecret(formData.get("confirmPassword"));

    if (!currentPassword) throw new AuthError("Current password is required.");
    if (!newPassword) throw new AuthError("New password is required.");
    if (currentPassword.length > 256 || newPassword.length > 256) {
      throw new AuthError("Passwords must be at most 256 characters.");
    }
    if (newPassword.length < 8) {
      throw new AuthError("New password must be at least 8 characters.");
    }
    if (!confirmPassword) throw new AuthError("Please confirm your new password.");
    if (newPassword !== confirmPassword) throw new AuthError("Passwords do not match.");

    // The destination email always comes from the authenticated user itself —
    // never from the browser request.
    const userEmail = session.user.email;
    if (!userEmail) {
      throw new AuthError(
        "Your account has no verified email address, so a verification link cannot be sent."
      );
    }

    // Step 1: prove knowledge of the current password. A wrong password aborts
    // before any pending state or email exists.
    const currentPasswordOk = await verifyCurrentPassword(userEmail, currentPassword);
    if (!currentPasswordOk) {
      throw new AuthError("Incorrect current password.");
    }

    // Step 2: persist the pending request (encrypted payload + hashed token),
    // then immediately drop our references to the plaintext secrets.
    let pending;
    try {
      pending = await upsertPendingPasswordChange(session.user.id, userEmail, newPassword);
    } finally {
      formData.set("currentPassword", "");
      formData.set("newPassword", "");
      formData.set("confirmPassword", "");
    }
    if (!pending.ok) {
      throw new LimitExceededError(
        "A verification email was just sent. Please wait a moment before requesting another."
      );
    }
    if (!pending.token) {
      throw new AuthError("Could not start the verification flow. Please try again.");
    }

    // Step 3: email the single-use link via Supabase Auth's official recovery
    // mechanism (cryptographically random, short-lived, single-use).
    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(userEmail, {
      redirectTo: buildVerifyRedirectUrl(await getAppOrigin(), pending.token),
    });
    if (error) {
      if (error.message.toLowerCase().includes("rate limit")) {
        throw new LimitExceededError(
          "Too many attempts. Please wait a few minutes and try again."
        );
      }
      throw error;
    }

    logger.info("password-change-requested", { actorId: session.user.id });
    return ok({ sentToEmail: userEmail });
  } catch (error) {
    logger.error("password-change-requested", mapError(error));
    return fail(error);
  }
}


/**
 * Resend the pending password-change verification email. Rotates the link
 * token so earlier links stop working, preserving the (encrypted) pending
 * payload whose creation already required the correct current password.
 */
export async function resendPasswordVerificationAction(): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();
    const userEmail = session.user.email;

    const eligibility = await findResendEligibleRequest(session.user.id);
    if (!eligibility.eligible) {
      throw new AuthError(
        "This verification request has expired or was already completed. Please submit the change-password form again."
      );
    }
    if (eligibility.cooldownActiveForMs > 0) {
      throw new LimitExceededError(
        "Please wait a moment before requesting another verification email."
      );
    }

    const rotated = await rotatePendingToken(session.user.id);
    if (!rotated.ok || !rotated.token) {
      throw new AuthError(
        "This verification request has expired or was already completed. Please submit the change-password form again."
      );
    }

    const supabase = await createClient();
    const { error } = await supabase.auth.resetPasswordForEmail(userEmail ?? "", {
      redirectTo: buildVerifyRedirectUrl(await getAppOrigin(), rotated.token),
    });
    if (error) {
      if (isAuthSessionMissing(error.message)) {
        throw new AuthError("Your sign-in session has expired. Please sign in again.");
      }
      if (error.message.toLowerCase().includes("rate limit")) {
        throw new LimitExceededError("Too many attempts. Please wait a few minutes and try again.");
      }
      throw error;
    }

    logger.info("password-change-verification-resent", { actorId: session.user.id });
    return ok(undefined);
  } catch (error) {
    logger.error("password-change-verification-resent", mapError(error));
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

/**
 * Begin an EMAIL-LINK VERIFIED recovery email setup:
 *
 *  1. Require an authenticated staff session.
 *  2. Validate the proposed recovery email (required, valid format, not equal to primary).
 *  3. Store the proposed recovery email as a pending request bound to the account.
  *  4. Send the verification link (single-use, bearer `pt` token only) to the proposed recovery address via the application's SMTP layer.
 *
 * The proposed recovery email is NOT trusted until the verification link is clicked.
 */
export async function requestRecoveryEmailAction(
  _prevState: unknown,
  formData: FormData
): Promise<ActionResult<{ sentToEmail: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();

    if (!isEmailEnabled()) {
      return fail(new AuthError("Email delivery is disabled in this environment"));
    }

    const rawEmail = formData.get("recoveryEmail");
    const recoveryEmail = typeof rawEmail === "string" ? rawEmail.trim() : "";
    const primaryEmail = session.user.email?.toLowerCase();

    if (!recoveryEmail) throw new AuthError("Recovery email is required.");
    if (recoveryEmail.length > 254) throw new AuthError("Recovery email must be at most 254 characters.");
    if (!/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(recoveryEmail)) {
      throw new AuthError("Please enter a valid email address.");
    }
    if (primaryEmail && recoveryEmail.toLowerCase() === primaryEmail) {
      throw new AuthError("Recovery email must be different from your primary email address.");
    }

    // Persist the pending request and get the raw token for the verification link.
    let pending;
    try {
      pending = await upsertPendingRecoveryEmail(session.user.id, recoveryEmail);
    } finally {
      formData.set("recoveryEmail", "");
    }
    if (!pending.ok) {
      throw new LimitExceededError(
        "A verification email was just sent. Please wait a moment before requesting another."
      );
    }
    if (!pending.token) {
      throw new AuthError("Could not start the verification flow. Please try again.");
    }

    // Send the verification email via SMTP (Mailpit in local dev).
    const verifyUrl = buildRecoveryEmailVerifyRedirectUrl(await getAppOrigin(), pending.token);
    const html = buildRecoveryEmailVerificationHtml(verifyUrl);
    const emailResult = await sendEmail({
      to: recoveryEmail,
      subject: "Verify your recovery email",
      html,
    });

    if (!emailResult.sent) {
      logger.warn("recovery-email-disabled", { actorId: session.user.id, reason: emailResult.reason });
      return fail(new AuthError("Email delivery is disabled in this environment"));
    }

    logger.info("recovery-email-requested", { actorId: session.user.id });
    return ok({ sentToEmail: recoveryEmail });
  } catch (error) {
    logger.error("recovery-email-requested", mapError(error));
    return fail(error);
  }
}

/**
 * Resend the pending recovery-email verification email. Rotates the link
 * token so earlier links stop working.
 */
export async function resendRecoveryEmailAction(): Promise<ActionResult<undefined>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();

    if (!isEmailEnabled()) {
      return fail(new AuthError("Email delivery is disabled in this environment"));
    }

    const eligibility = await findResendEligibleRecoveryRequest(session.user.id);
    if (!eligibility.eligible) {
      throw new AuthError(
        "This verification request has expired or was already completed. Please submit the recovery email form again."
      );
    }
    if (eligibility.cooldownActiveForMs > 0) {
      throw new LimitExceededError("Please wait a moment before requesting another verification email.");
    }

    const rotated = await rotatePendingRecoveryToken(session.user.id);
    if (!rotated.ok || !rotated.token) {
      throw new AuthError(
        "This verification request has expired or was already completed. Please submit the recovery email form again."
      );
    }

    // Send the verification email via SMTP (Mailpit in local dev).
    // We need the pending email to send to; fetch it via service role since RLS denies access.
    const { createServiceClient } = await import("@/lib/supabase/service");
    const serviceClient = createServiceClient();
    const { data: pendingRow } = await serviceClient
      .from("recovery_email_verifications")
      .select("email")
      .eq("user_id", session.user.id)
      .is("consumed_at", null)
      .maybeSingle();
    const pendingEmail = (pendingRow as { email: string } | null)?.email ?? session.user.email ?? "";

    const verifyUrl = buildRecoveryEmailVerifyRedirectUrl(await getAppOrigin(), rotated.token);
    const html = buildRecoveryEmailVerificationHtml(verifyUrl);
    const emailResult = await sendEmail({
      to: pendingEmail,
      subject: "Verify your recovery email",
      html,
    });

    if (!emailResult.sent) {
      logger.warn("recovery-email-disabled", { actorId: session.user.id, reason: emailResult.reason });
      return fail(new AuthError("Email delivery is disabled in this environment"));
    }

    logger.info("recovery-email-verification-resent", { actorId: session.user.id });
    return ok(undefined);
  } catch (error) {
    logger.error("recovery-email-verification-resent", mapError(error));
    return fail(error);
  }
}

/**
 * Update the authenticated user's OWN account profile (name + phone only).
 *
 * The identity is resolved server-side from the session via `requireStaff()` —
 * the browser never supplies a user id, so the caller can only ever edit their
 * own profile. Only the editable fields are accepted; email, role, id, and all
 * timestamps are non-editable. Persisting relies on the existing
 * `profiles_update_self` RLS policy; no service-role key is ever used.
 */
export async function updateProfileAction(input: {
  fullName: string;
  phone: string;
}): Promise<ActionResult<{ fullName: string; phone: string }>> {
  const requestId = newRequestId();
  const logger = createLogger(requestId);
  try {
    const session = await requireStaff();

    // Validate + trim on the server (primary source of truth).
    const fullName = requireString(input.fullName, "Name", 200);
    const phone = requireString(input.phone, "Phone", 30);

    await updateOwnProfile({ id: session.user.id, fullName, phone });

    logger.info("profile-update", { actorId: session.user.id });
    return ok({ fullName, phone });
  } catch (error) {
    logger.error("profile-update", mapError(error), { actorId: undefined });
    return fail(error);
  }
}
