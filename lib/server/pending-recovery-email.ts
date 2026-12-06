import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServiceClient } from "@/lib/supabase/service";

const EMAIL_ENABLED = process.env.EMAIL_ENABLED === "true";

/**
 * Server-only helpers for the email-link verified recovery-email flow
 * (Account Settings → Privacy & Security → Recovery Email).
 *
 * Flow recap:
 *  1. requestRecoveryEmailAction stores the proposed recovery email and
 *     sends a single-use verification link.
 *  2. A random opaque token is generated; its SHA-256 hash is stored. The
 *     RAW token appears ONLY inside the emailed verification link.
  *  3. /auth/recovery-email-verify resolves the account purely from the bearer
 *     token (no session/PKCE code — the route is browser- and session
 *     independent), claims the pending row atomically (single-use), and
 *     promotes the pending email to the user's verified recovery_email in
 *     profiles.
 *
 * The verification token exists only transiently: client → HTTPS POST body
 * → hash stored in DB → raw token only in email link. It is never logged,
 * persisted as plaintext, or placed in URLs/cookies/storage/analytics
 * beyond the single verification link.
 */

/** How long a verification link stays usable. */
export const PENDING_RECOVERY_EMAIL_TTL_MS = 30 * 60 * 1000;

/**
 * Server-enforced cooldown between issuing verification emails. The UI uses a
 * longer cooldown; this one protects against non-UI clients and races.
 */
export const PENDING_RECOVERY_EMAIL_COOLDOWN_MS = 45 * 1000;

// ---------------------------------------------------------------------------
// Token handling
// ---------------------------------------------------------------------------

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function safeTokenEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function generatePendingToken(): string {
  return randomBytes(32).toString("base64url");
}

export function isEmailEnabled(): boolean {
  return EMAIL_ENABLED;
}

// ---------------------------------------------------------------------------
// Pending-row persistence (service role; table is RLS-deny-all)
// ---------------------------------------------------------------------------

interface PendingRow {
  id: string;
  user_id: string;
  email: string;
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
  updated_at: string;
}

async function listRow(userId: string): Promise<PendingRow | null> {
  const client = createServiceClient();
  const { data } = await client
    .from("recovery_email_verifications")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as PendingRow | null) ?? null;
}

/** Delete expired rows so old tokens do not linger. */
async function purgeExpired(): Promise<void> {
  const client = createServiceClient();
  await client
    .from("recovery_email_verifications")
    .delete()
    .lt("expires_at", new Date().toISOString());
}

export interface CreatePendingResult {
  ok: boolean;
  /** Set when the previous request was issued too recently. */
  cooldownActiveForMs?: number;
  token?: string;
}

/**
 * Store (or rotate) the pending recovery-email payload for a user and return
 * the raw token to embed in the verification link. Issuing a new request
 * invalidates earlier links because the single row per user is overwritten.
 */
export async function upsertPendingRecoveryEmail(
  userId: string,
  email: string
): Promise<CreatePendingResult> {
  if (!EMAIL_ENABLED) {
    return { ok: false, cooldownActiveForMs: 0 };
  }

  await purgeExpired();

  const existing = await listRow(userId);

  // Rate-limit: reject requests fired too soon after the previous email.
  if (
    existing &&
    Date.now() - new Date(existing.updated_at).getTime() < PENDING_RECOVERY_EMAIL_COOLDOWN_MS
  ) {
    const elapsed = Date.now() - new Date(existing.updated_at).getTime();
    return { ok: false, cooldownActiveForMs: Math.max(PENDING_RECOVERY_EMAIL_COOLDOWN_MS - elapsed, 0) };
  }

  const token = generatePendingToken();
  const expiresAt = new Date(Date.now() + PENDING_RECOVERY_EMAIL_TTL_MS).toISOString();

  const client = createServiceClient();
  const { error } = await client.from("recovery_email_verifications").upsert(
    {
      user_id: userId,
      email,
      token_hash: hashToken(token),
      expires_at: expiresAt,
      consumed_at: null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" }
  );

  if (error) throw error;
  return { ok: true, token };
}

/**
 * Check whether a fresh, unconsumed pending request exists (used by the resend
 * action). Does not consume anything.
 */
export async function findResendEligibleRequest(
  userId: string
): Promise<{ eligible: false } | { eligible: true; cooldownActiveForMs: number }> {
  const row = await listRow(userId);
  if (!row || row.consumed_at) return { eligible: false };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { eligible: false };

  const elapsed = Date.now() - new Date(row.updated_at).getTime();
  if (elapsed < PENDING_RECOVERY_EMAIL_COOLDOWN_MS) {
    return { eligible: true, cooldownActiveForMs: PENDING_RECOVERY_EMAIL_COOLDOWN_MS - elapsed };
  }
  return { eligible: true, cooldownActiveForMs: 0 };
}

/** Rotate the link token for an existing pending request (resend flow). */
export async function rotatePendingToken(userId: string): Promise<CreatePendingResult> {
  if (!EMAIL_ENABLED) {
    return { ok: false };
  }

  const row = await listRow(userId);
  if (!row || row.consumed_at) return { ok: false };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { ok: false };

  const token = generatePendingToken();
  const client = createServiceClient();
  const { data, error } = await client
    .from("recovery_email_verifications")
    .update({
      token_hash: hashToken(token),
      expires_at: new Date(Date.now() + PENDING_RECOVERY_EMAIL_TTL_MS).toISOString(),
      updated_at: new Date().toISOString(),
      consumed_at: null,
    })
    .eq("id", row.id)
    .is("consumed_at", null)
    .select("id");

  if (error || !data || data.length !== 1) return { ok: false };
  return { ok: true, token };
}

export type ClaimOutcome = "CLAIMED" | "NOT_FOUND" | "ALREADY_USED" | "EXPIRED";

/**
 * Classify + atomically claim a pending recovery email for the given user and
 * raw link token. Returns the pending email exactly once; every other
 * call with the same token yields ALREADY_USED or NOT_FOUND afterwards. The
 * claim itself must not fail on a stale lookup, hence the conditional UPDATE.
 */
export async function claimPendingRecoveryEmail(
  userId: string,
  rawToken: string
): Promise<{ outcome: ClaimOutcome; email?: string }> {
  const client = createServiceClient();
  const tokenHash = hashToken(rawToken);

  // Classify first so expired vs used vs unknown produce accurate messages.
  let row = await listRow(userId);
  if (!row || !safeTokenEqual(row.token_hash, tokenHash)) return { outcome: "NOT_FOUND" };
  if (row.consumed_at) return { outcome: "ALREADY_USED" };

  // Atomic single-use claim: the UPDATE only matches while consumed_at is
  // still NULL and expiry has not passed, so concurrent clicks cannot both win
  // (a single UPDATE statement is atomic in Postgres).
  const nowIso = new Date().toISOString();
  const { data, error } = await client
    .from("recovery_email_verifications")
    .update({ consumed_at: nowIso })
    .eq("user_id", userId)
    .eq("token_hash", tokenHash)
    .is("consumed_at", null)
    .gt("expires_at", nowIso)
    .select("id, email");

  if (error || !data || data.length !== 1) {
    row = await listRow(userId);
    if (!row || !safeTokenEqual(row.token_hash, tokenHash)) return { outcome: "NOT_FOUND" };
    return row.consumed_at ? { outcome: "ALREADY_USED" } : { outcome: "EXPIRED" };
  }

  return { outcome: "CLAIMED", email: data[0].email };
}

/**
 * Resolve the account that owns a pending recovery-email token.
 *
 * The opaque raw `pt` token is bearer-only: control of the recovery inbox it
 * was mailed to is the authorization. We therefore do NOT trust any session
 * here — the account identity is derived solely from the pending row that maps
 * the token's hash back to the `user_id` it was issued for. Returns null when no
 * matching row exists; consumed/expired rows are intentionally NOT pre-filtered
 * so `claimPendingRecoveryEmail` can still classify them as used vs expired.
 */
export async function findUserIdByPendingToken(rawToken: string): Promise<string | null> {
  const client = createServiceClient();
  const { data } = await client
    .from("recovery_email_verifications")
    .select("user_id")
    .eq("token_hash", hashToken(rawToken))
    .maybeSingle();
  return (data as { user_id: string } | null)?.user_id ?? null;
}

/** Remove any remaining pending state for a user. */
export async function deletePendingRecoveryEmail(userId: string): Promise<void> {
  const client = createServiceClient();
  await client.from("recovery_email_verifications").delete().eq("user_id", userId);
}

/** Promote the verified recovery email on the user's profile. */
export async function setVerifiedRecoveryEmail(userId: string, email: string): Promise<void> {
  const client = createServiceClient();
  const { error } = await client
    .from("profiles")
    .update({
      recovery_email: email,
      recovery_email_verified_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (error) throw error;
}

/** Remove the verified recovery email from the user's profile. */
export async function clearVerifiedRecoveryEmail(userId: string): Promise<void> {
  const client = createServiceClient();
  const { error } = await client
    .from("profiles")
    .update({
      recovery_email: null,
      recovery_email_verified_at: null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", userId);
  if (error) throw error;
}

/**
 * Recovery email status for the current authenticated user.
 * Safe to return to the UI — never exposes token_hash.
 */
export interface RecoveryEmailStatus {
  /** Whether a recovery email is configured and verified. */
  configured: boolean;
  /** Masked recovery email (e.g., "j***@example.com") or null. */
  maskedEmail: string | null;
  /** ISO timestamp when the recovery email was verified, or null. */
  verifiedAt: string | null;
  /** Whether a pending verification is in progress. */
  pending: boolean;
  /** ISO expiry of the pending verification token, if any. */
  pendingExpiresAt: string | null;
}

/**
 * Read the recovery email status for a user.
 * Identity is resolved server-side (never accepted from the client).
 */
export async function getRecoveryEmailStatus(userId: string): Promise<RecoveryEmailStatus> {
  const serviceClient = createServiceClient();

  // Fetch verified recovery email from profile
  const { data: profile, error: profileError } = await serviceClient
    .from("profiles")
    .select("recovery_email, recovery_email_verified_at")
    .eq("id", userId)
    .maybeSingle();

  if (profileError) throw profileError;

  const verifiedEmail = profile?.recovery_email ?? null;
  const verifiedAt = profile?.recovery_email_verified_at ?? null;

  // Check for pending verification
  const { data: pendingRow } = await serviceClient
    .from("recovery_email_verifications")
    .select("expires_at")
    .eq("user_id", userId)
    .is("consumed_at", null)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  const hasPending = !!pendingRow;
  const pendingExpiresAt = pendingRow?.expires_at ?? null;

  // Mask email for display (show first char + *** + domain)
  function maskEmail(email: string | null): string | null {
    if (!email) return null;
    const atIndex = email.indexOf("@");
    if (atIndex <= 0) return "***";
    const firstChar = email[0];
    const domain = email.slice(atIndex);
    return `${firstChar}***${domain}`;
  }

  return {
    configured: !!verifiedEmail,
    maskedEmail: maskEmail(verifiedEmail),
    verifiedAt,
    pending: hasPending,
    pendingExpiresAt,
  };
}