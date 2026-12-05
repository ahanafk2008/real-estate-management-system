import "server-only";

import { cache } from "react";
import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";
import { writeAudit } from "@/lib/repositories/audit.repository";
import { AuthError, ConflictError, UnknownError } from "@/lib/server/errors";
import {
  MFA_RECOVERY_COOKIE_NAME,
  RECOVERY_GRANT_MAX_AGE_SECONDS,
  createRecoveryGrantValue,
  verifyRecoveryGrantValue,
  consumeRecoveryGrant,
  revokeAllRecoveryGrants,
} from "@/lib/server/mfa-grant";
import {
  notifyMfaDisabled,
  notifyMfaEnabled,
  notifyMfaRecoveryCodeUsed,
  notifyRecoveryCodesRegenerated,
} from "@/lib/server/security-emails";

/**
 * TOTP MFA on Supabase GoTrue's native MFA API (no email/SMS fallback, no
 * external providers).
 *
 * Where every secret lives:
 *   - TOTP secrets live ONLY inside GoTrue's own storage (created via
 *     auth.mfa.enroll). This app never persists a TOTP secret, and never
 *     writes one to the public schema.
 *   - Recovery codes exist as SHA-256 hashes in public.mfa_recovery_codes
 *     (service-role only). Plaintext codes exist once, in the response of the
 *     call that generated them, and are never stored or logged.
 *   - The grant cookie (rems_mfa_recovery) records "proved possession of a
 *     recovery code" for a limited time; see lib/server/mfa-grant.ts.
 *
 * The profiles.mfa_enrolled_at marker is server-maintained and is written
 * exclusively through the service-role client (migration 00061) so users can
 * never edit their own enrollment state.
 */

export const RECOVERY_CODE_COUNT = 10;

/** Safe same-origin redirect target (used by challenge/enroll flows). */
export function safeNextPath(raw: unknown): string {
  const value = typeof raw === "string" ? raw : "";
  if (!value || value.length > 512) return "/dashboard";
  if (
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("\r") ||
    value.includes("\n")
  ) {
    return "/dashboard";
  }
  return value;
}

export interface TotpFactor {
  id: string;
}

export interface TotpEnrollment {
  factorId: string;
  secret: string;
  uri: string;
  /** SVG data-URI QR code produced by GoTrue; render directly in an <img>. */
  qrCode: string;
}

export interface RecoveryCodeSet {
  /** Plaintext codes — returned exactly once, never stored or logged. */
  codes: string[];
}

/**
 * Enumerate the user's TOTP factors via the SSR session. Returns the
 * verified factor (to challenge) and whether an unverified leftover exists.
 */
export async function getTotpState(): Promise<{
  verifiedFactorId: string | null;
  hasUnverifiedLeftover: boolean;
}> {
  const supabase = await createClient();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error) throw new UnknownError(error.message);
  const totp = data?.totp ?? [];
  const verified = totp.find((factor) => factor.status === "verified");
  return {
    verifiedFactorId: verified?.id ?? null,
    hasUnverifiedLeftover: totp.some((factor) => factor.status !== "verified"),
  };
}

/**
 * True when the current SSR session satisfies MFA: either GoTrue stamped the
 * session as assurance level 2 (TOTP verified) or the request carries a valid
 * recovery-grant cookie (recovery-code sign-in).
 */
export const hasSatisfiedMfa = cache(async (userId: string): Promise<boolean> => {
  const supabase = await createClient();
  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (assurance?.currentLevel === "aal2") return true;

  const grant = (await cookies()).get(MFA_RECOVERY_COOKIE_NAME)?.value;
  const result = await verifyRecoveryGrantValue(grant, userId);
  return result.valid;
});

/**
 * Begin TOTP enrollment. Requires a password-authenticated session (aal1).
 * Abandoned unverified factors are removed first so exactly one live secret
 * exists at a time (GoTrue's max_enrolled_factors is 1).
 */
export async function beginTotpEnrollment(): Promise<TotpEnrollment> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  const { data: factors, error: listError } = await supabase.auth.mfa.listFactors();
  if (listError) throw new UnknownError(listError.message);
  const verified = (factors?.totp ?? []).find((factor) => factor.status === "verified");
  if (verified) {
    throw new ConflictError("Two-factor authentication is already enabled on this account.");
  }

  // Unenroll of an UNverified factor needs no aal2, so an abandoned
  // enrollment (page closed before entering the first code) can be cleaned
  // up and retried without admin intervention.
  for (const leftover of (factors?.totp ?? []).filter((factor) => factor.status !== "verified")) {
    await supabase.auth.mfa.unenroll({ factorId: leftover.id });
  }

  const { data, error } = await supabase.auth.mfa.enroll({
    factorType: "totp",
    friendlyName: "REMS authenticator",
  });
  if (error || !data?.totp) {
    throw new UnknownError(error?.message ?? "Authenticator enrollment failed.");
  }

  return {
    factorId: data.id,
    secret: data.totp.secret,
    uri: data.totp.uri,
    qrCode: data.totp.qr_code,
  };
}

/**
 * Complete enrollment by verifying the FIRST code from the new authenticator.
 * Only after GoTrue accepts the code do we: mark profiles.mfa_enrolled_at
 * (service role), issue recovery codes (hashes only), sign out every other
 * session, audit, and fire the security-notification hook.
 */
export async function completeTotpEnrollment(factorId: string, code: string): Promise<RecoveryCodeSet> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  await verifyFreshTotp(supabase, factorId, code);

  const service = createServiceClient();
  const { error: profileError } = await service
    .from("profiles")
    .update({ mfa_enrolled_at: new Date().toISOString() })
    .eq("id", user.id);
  if (profileError) throw new UnknownError(profileError.message);

  const recoveryCodes = await issueRecoveryCodes(user.id);

  // Defence in depth: a stolen older session cannot survive MFA enablement.
  await supabase.auth.signOut({ scope: "others" });
  await revokeAllRecoveryGrants(user.id, "mfa_enrolled");

  await writeAudit({
    actorId: user.id,
    action: "MFA_ENROLL",
    entityType: "profiles",
    entityId: user.id,
    summary: "Two-factor authentication enabled (TOTP authenticator app).",
    oldValues: null,
    newValues: null,
  });
  await notifyMfaEnabled({ userId: user.id, email: user.email ?? null });

  return { codes: recoveryCodes };
}

/**
 * Verify a TOTP code during a sign-in challenge (session already exists at
 * aal1 from the password step). GoTrue persists the upgraded aal2 session.
 * After successful TOTP verification, consume any recovery grant (single-use).
 */
export async function verifyTotpChallenge(factorId: string, code: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  await verifyFreshTotp(supabase, factorId, code);

  // Consume recovery grant after successful TOTP verification (single-use enforcement)
  await consumeRecoveryGrantAfterVerify();

  await writeAudit({
    actorId: user.id,
    action: "MFA_CHALLENGE_TOTP",
    entityType: "profiles",
    entityId: user.id,
    summary: "Signed in with the second factor (TOTP).",
    oldValues: null,
    newValues: null,
  });
}

/**
 * Consume a one-time recovery code: hash-lookup against unused codes via the
 * service role, atomically mark it used, then hand the session a short-lived
 * signed recovery-grant cookie (GoTrue cannot mint an aal2 JWT for recovery
 * codes, so the grant carries the proof instead).
 */
export async function consumeRecoveryCode(rawCode: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  const code = rawCode.trim();
  if (!code || code.length > 128) throw new AuthError("Enter a recovery code.");

  const service = createServiceClient();
  const codeHash = hashRecoveryCode(code);
  const { data: match, error } = await service
    .from("mfa_recovery_codes")
    .select("id")
    .eq("user_id", user.id)
    .eq("code_hash", codeHash)
    .is("used_at", null)
    .maybeSingle();
  if (error) throw new UnknownError(error.message);
  if (!match) throw new AuthError("That recovery code is not valid.");

  // Single-use: the conditional update only lands while the row is unused.
  // (The (user_id, code_hash) uniqueness guard plus this filter makes
  // double-consumption of the same code impossible.)
  const { error: usedError } = await service
    .from("mfa_recovery_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("id", match.id)
    .is("used_at", null);
  if (usedError) throw new UnknownError(usedError.message);

  await setRecoveryGrantCookie(user.id);

  await writeAudit({
    actorId: user.id,
    action: "MFA_RECOVERY_CODE_USED",
    entityType: "profiles",
    entityId: user.id,
    summary: "Signed in with an MFA recovery code.",
    oldValues: null,
    newValues: null,
  });
  await notifyMfaRecoveryCodeUsed({ userId: user.id, email: user.email ?? null });
}

/**
 * Replace the recovery-code set. Requires a FRESH TOTP verification inside
 * this call (the action receives a current code; "I'm logged in" is never
 * sufficient). Old codes are deleted; the new set is shown exactly once.
 */
export async function regenerateRecoveryCodes(factorId: string, code: string): Promise<RecoveryCodeSet> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  await verifyFreshTotp(supabase, factorId, code);

  const recoveryCodes = await issueRecoveryCodes(user.id);
  await revokeAllRecoveryGrants(user.id, "recovery_codes_regenerated");
  await writeAudit({
    actorId: user.id,
    action: "MFA_RECOVERY_CODES_REGENERATED",
    entityType: "profiles",
    entityId: user.id,
    summary: `MFA recovery codes regenerated (${RECOVERY_CODE_COUNT} new codes; previous set invalidated).`,
    oldValues: null,
    newValues: null,
  });
  await notifyRecoveryCodesRegenerated({ userId: user.id, email: user.email ?? null });

  return { codes: recoveryCodes };
}

/**
 * Disable MFA. Requires a FRESH TOTP verification inside this call, then
 * unenrolls the factor, clears the enrollment marker, deletes unused
 * recovery codes, and signs out every other session.
 */
export async function disableMfa(factorId: string, code: string): Promise<void> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) throw new AuthError("You must be signed in.");

  await verifyFreshTotp(supabase, factorId, code);

  const { error: unenrollError } = await supabase.auth.mfa.unenroll({ factorId });
  if (unenrollError) throw new UnknownError(unenrollError.message);

  const service = createServiceClient();
  const { error: profileError } = await service
    .from("profiles")
    .update({ mfa_enrolled_at: null })
    .eq("id", user.id);
  if (profileError) throw new UnknownError(profileError.message);
  const { error: deleteError } = await service
    .from("mfa_recovery_codes")
    .delete()
    .eq("user_id", user.id);
  if (deleteError) throw new UnknownError(deleteError.message);

  await clearRecoveryGrantCookie();
  await revokeAllRecoveryGrants(user.id, "mfa_disabled");
  await supabase.auth.signOut({ scope: "others" });

  await writeAudit({
    actorId: user.id,
    action: "MFA_DISABLE",
    entityType: "profiles",
    entityId: user.id,
    summary: "Two-factor authentication disabled after TOTP verification.",
    oldValues: null,
    newValues: null,
  });
  await notifyMfaDisabled({ userId: user.id, email: user.email ?? null });
}

/** Number of unused recovery codes (for the account security card). */
export async function countUnusedRecoveryCodes(userId: string): Promise<number> {
  const service = createServiceClient();
  const { count, error } = await service
    .from("mfa_recovery_codes")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .is("used_at", null);
  if (error) throw new UnknownError(error.message);
  return count ?? 0;
}

/* -------------------------------------------------------------------------- */
/*  Internal helpers                                                          */
/* -------------------------------------------------------------------------- */

async function verifyFreshTotp(
  supabase: Awaited<ReturnType<typeof createClient>>,
  factorId: string,
  code: string
): Promise<void> {
  const normalized = code.trim();
  if (!/^\d{6}$/.test(normalized)) {
    throw new AuthError("Enter the 6-digit code from your authenticator app.");
  }
  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({ factorId });
  if (challengeError || !challenge) {
    throw new UnknownError(challengeError?.message ?? "Could not start verification.");
  }
  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.id,
    code: normalized,
  });
  if (verifyError) {
    // Never echo the code or any GoTrue internals; GoTrue rate-limits anyway.
    throw new AuthError(
      "Invalid or expired verification code. Check your authenticator app and try again."
    );
  }
}

async function issueRecoveryCodes(userId: string): Promise<string[]> {
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    // 10 random bytes -> 20 hex chars -> 5 readable groups of 4.
    const hex = randomBytes(10).toString("hex").toUpperCase();
    codes.push(`${hex.slice(0, 4)}-${hex.slice(4, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}`);
  }

  const service = createServiceClient();
  // Atomic replace of the whole set (migration 00064). The previous shape —
  // a separate PostgREST DELETE followed by INSERT — could fail between the
  // halves and leave the user with ZERO recovery codes. The single-statement
  // RPC commits or rolls back the delete and the insert together, so a failed
  // regeneration always keeps the previous set intact.
  const { data: issuedCount, error } = await service.rpc("mfa_regenerate_recovery_codes", {
    p_user_id: userId,
    p_code_hashes: codes.map((code) => hashRecoveryCode(code)),
  });
  if (error) throw new UnknownError(error.message);
  if (issuedCount !== RECOVERY_CODE_COUNT) {
    throw new UnknownError("Recovery code regeneration did not issue the expected code set.");
  }

  return codes;
}

/**
 * Hash of a recovery code as it is both stored and looked up. Normalized
 * (trim + uppercase) so entry is forgiving; the plaintext never lands
 * anywhere except this call and the one-time display.
 */
function hashRecoveryCode(code: string): string {
  return createHash("sha256").update(code.trim().toUpperCase()).digest("hex");
}

async function setRecoveryGrantCookie(userId: string): Promise<void> {
  const value = await createRecoveryGrantValue(userId);
  if (!value) {
    throw new UnknownError(
      "MFA recovery grant signing key is unavailable (SUPABASE_SERVICE_ROLE_KEY missing)."
    );
  }
  (await cookies()).set(MFA_RECOVERY_COOKIE_NAME, value, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: RECOVERY_GRANT_MAX_AGE_SECONDS,
  });
}

async function clearRecoveryGrantCookie(): Promise<void> {
  (await cookies()).set(MFA_RECOVERY_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

/** Consume the recovery grant after successful verification (single-use enforcement). */
export async function consumeRecoveryGrantAfterVerify(): Promise<void> {
  const cookieStore = await cookies();
  const grantCookie = cookieStore.get(MFA_RECOVERY_COOKIE_NAME)?.value;
  if (!grantCookie) return;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  // Parse grant ID from cookie
  const parts = grantCookie.split(".");
  if (parts.length !== 6) return;
  const grantId = parts[3];

  // Atomically consume the grant (gets verified session_id internally)
  const consumed = await consumeRecoveryGrant(grantId, user.id);
  if (consumed) {
    // Clear the cookie since grant is now consumed
    await clearRecoveryGrantCookie();
  }
}



