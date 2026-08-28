import "server-only";

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { createServerClient } from "@supabase/ssr";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Server-only helpers for the email-link verified password-change flow
 * (Account Settings → Privacy & Security → Change Password).
 *
 * Flow recap:
 *  1. requestPasswordChangeAction verifies the CURRENT password with a
 *     throwaway Supabase sign-in (see verifyCurrentPassword) and stores an
 *     AES-256-GCM ENCRYPTED copy of the new password in
 *     pending_password_changes (service-role access; RLS denies everyone else).
 *  2. A random opaque token is generated; its SHA-256 hash is stored. The RAW
 *     token appears ONLY inside the emailed verification link.
 *  3. /auth/password-verify exchanges Supabase's PKCE code for a fresh
 *     recovery-authenticated session, claims the pending row atomically
 *     (single-use), decrypts the stored password and applies it via
 *     supabase.auth.updateUser() on the user's own session.
 *
 * The plaintext password exists only transiently: client → HTTPS POST body →
 * encrypt (or decrypt+updateUser) → gone. It is never logged, persisted as
 * plaintext, or placed in URLs/cookies/storage/analytics.
 */

/** How long a verification link stays usable. */
export const PENDING_PASSWORD_TTL_MS = 30 * 60 * 1000;

/**
 * Server-enforced cooldown between issuing verification emails. The UI uses a
 * longer cooldown; this one protects against non-UI clients and races.
 */
export const PENDING_PASSWORD_COOLDOWN_MS = 45 * 1000;

// ---------------------------------------------------------------------------
// Key derivation + symmetric encryption
// ---------------------------------------------------------------------------

/**
 * Derive a dedicated AES-256 key from the existing server secret using HKDF.
 * This avoids adding a new configuration variable while guaranteeing the key
 * can never be reconstructed from database rows alone.
 */
function derivedAesKey(): Buffer {
  const ikm = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!ikm) {
    throw new Error(
      "Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY. Check .env.local."
    );
  }
  return Buffer.from(
    hkdfSync("sha256", ikm, "rems/pending-password-changes", "aes-256-gcm", 32)
  );
}

export function encryptPendingValue(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", derivedAesKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decryptPendingValue(encrypted: string): string | null {
  try {
    const raw = Buffer.from(encrypted, "base64");
    if (raw.length <= 28) return null;
    const iv = raw.subarray(0, 12);
    const authTag = raw.subarray(12, 28);
    const decipher = createDecipheriv("aes-256-gcm", derivedAesKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
  } catch {
    // Wrong tag / corrupted row / wrong key: treat as undecryptable.
    return null;
  }
}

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

// ---------------------------------------------------------------------------
// Pending-row persistence (service role; table is RLS-deny-all)
// ---------------------------------------------------------------------------

interface PendingRow {
  id: string;
  user_id: string;
  email: string;
  encrypted_new_password: string;
  token_hash: string;
  expires_at: string;
  consumed_at: string | null;
  created_at: string;
  updated_at: string;
}

async function listRow(userId: string): Promise<PendingRow | null> {
  const client = createServiceClient();
  const { data } = await client
    .from("pending_password_changes")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  return (data as PendingRow | null) ?? null;
}

/** Delete expired rows so old ciphertext does not linger. */
async function purgeExpired(): Promise<void> {
  const client = createServiceClient();
  await client
    .from("pending_password_changes")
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
 * Store (or rotate) the pending password-change payload for a user and return
 * the raw token to embed in the verification link. Issuing a new request
 * invalidates earlier links because the single row per user is overwritten.
 */
export async function upsertPendingPasswordChange(
  userId: string,
  email: string,
  newPassword: string
): Promise<CreatePendingResult> {
  await purgeExpired();

  const existing = await listRow(userId);

  // Rate-limit: reject requests fired too soon after the previous email.
  if (
    existing &&
    Date.now() - new Date(existing.updated_at).getTime() < PENDING_PASSWORD_COOLDOWN_MS
  ) {
    const elapsed = Date.now() - new Date(existing.updated_at).getTime();
    return { ok: false, cooldownActiveForMs: Math.max(PENDING_PASSWORD_COOLDOWN_MS - elapsed, 0) };
  }

  const token = generatePendingToken();
  const expiresAt = new Date(Date.now() + PENDING_PASSWORD_TTL_MS).toISOString();
  const encryptedNewPassword = encryptPendingValue(newPassword);

  const client = createServiceClient();
  const { error } = await client.from("pending_password_changes").upsert(
    {
      user_id: userId,
      email,
      encrypted_new_password: encryptedNewPassword,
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
  if (elapsed < PENDING_PASSWORD_COOLDOWN_MS) {
    return { eligible: true, cooldownActiveForMs: PENDING_PASSWORD_COOLDOWN_MS - elapsed };
  }
  return { eligible: true, cooldownActiveForMs: 0 };
}

/** Rotate the link token for an existing pending request (resend flow). */
export async function rotatePendingToken(userId: string): Promise<CreatePendingResult> {
  const row = await listRow(userId);
  if (!row || row.consumed_at) return { ok: false };
  if (new Date(row.expires_at).getTime() <= Date.now()) return { ok: false };

  const token = generatePendingToken();
  const client = createServiceClient();
  const { data, error } = await client
    .from("pending_password_changes")
    .update({
      token_hash: hashToken(token),
      expires_at: new Date(Date.now() + PENDING_PASSWORD_TTL_MS).toISOString(),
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
 * Classify + atomically claim a pending password change for the given user and
 * raw link token. Returns the DECRYPTED new password exactly once; every other
 * call with the same token yields ALREADY_USED or NOT_FOUND afterwards. The
 * claim itself must not fail on a stale lookup, hence the conditional UPDATE.
 */
export async function claimPendingPasswordChange(
  userId: string,
  rawToken: string
): Promise<{ outcome: ClaimOutcome; password?: string }> {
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
    .from("pending_password_changes")
    .update({ consumed_at: nowIso })
    .eq("user_id", userId)
    .eq("token_hash", tokenHash)
    .is("consumed_at", null)
    .gt("expires_at", nowIso)
    .select("id");

  if (error || !data || data.length !== 1) {
    row = await listRow(userId);
    if (!row || !safeTokenEqual(row.token_hash, tokenHash)) return { outcome: "NOT_FOUND" };
    return row.consumed_at ? { outcome: "ALREADY_USED" } : { outcome: "EXPIRED" };
  }

  const password = decryptPendingValue(row.encrypted_new_password);
  if (password === null || password.length === 0) {
    // Undecryptable payload is useless AND sensitive: drop it immediately.
    await client.from("pending_password_changes").delete().eq("id", row.id);
    return { outcome: "EXPIRED" };
  }

  return { outcome: "CLAIMED", password };
}

/** Remove any remaining pending state for a user. */
export async function deletePendingPasswordChange(userId: string): Promise<void> {
  const client = createServiceClient();
  await client.from("pending_password_changes").delete().eq("user_id", userId);
}

// ---------------------------------------------------------------------------
// Current-password verification (no OTP; no side effects on user state)
// ---------------------------------------------------------------------------

/**
 * Verify that the caller knows their current password by performing a real
 * Supabase Auth password sign-in against a THROWAWAY cookie-less client. The
 * short-lived session Supabase issues for this probe is deliberately NOT
 * attached to the request cookies, so the user's actual SSR session is
 * untouched. No secrets are stored or logged; only a boolean verdict returns.
 */
export async function verifyCurrentPassword(email: string, password: string): Promise<boolean> {
  if (!email || typeof password !== "string" || password.length === 0) return false;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) return false;

  const client = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return [];
      },
      setAll() {},
    },
  });

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) return false;

  // Defensively ensure the credentials indeed belong to this account.
  return (data.user.email ?? "").toLowerCase() === email.toLowerCase();
}




