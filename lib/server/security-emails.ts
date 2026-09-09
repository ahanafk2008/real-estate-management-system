import "server-only";

/**
 * SECURITY NOTIFICATION EMAIL HOOKS (prepared, intentionally inert).
 *
 * MFA in this application deliberately has NO email fallback: a lost
 * authenticator is recovered with one-time recovery codes only. These hooks
 * exist so a future release can add security notification emails without
 * re-touching the MFA flows — every MFA state change already calls the right
 * hook with exactly the data a notification needs (user id + email, never a
 * code or secret).
 *
 * To activate a hook later: build an HTML body (see
 * buildRecoveryEmailVerificationHtml in "@/lib/server/email" for the house
 * style) and hand it to `sendEmail()` from "@/lib/server/email". Keep the
 * hook signatures stable; keep them non-blocking for the MFA flow itself.
 */

export interface SecurityNotification {
  userId: string;
  /** Primary account email — the only recipient a notification may use. */
  email: string | null;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function notifyMfaEnabled(_notification: SecurityNotification): Promise<void> {
  // TODO(future): "Two-factor authentication enabled" notification email.
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function notifyMfaDisabled(_notification: SecurityNotification): Promise<void> {
  // TODO(future): "Two-factor authentication disabled" notification email.
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function notifyRecoveryCodesRegenerated(_notification: SecurityNotification): Promise<void> {
  // TODO(future): "Your MFA recovery codes were regenerated" notification email.
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function notifyMfaRecoveryCodeUsed(_notification: SecurityNotification): Promise<void> {
  // TODO(future): "A recovery code was used to sign in to your account" email.
}
