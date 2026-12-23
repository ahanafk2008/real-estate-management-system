import "server-only";

import { createServiceClient } from "@/lib/supabase/service";
import { createClient } from "@/lib/supabase/server";

/**
 * App-level MFA recovery grant cookie + server-side tracking.
 *
 * GoTrue can only mint an `aal2` JWT through its own TOTP verify endpoint.
 * Recovery codes are an APPLICATION feature (hashed one-time secrets in
 * public.mfa_recovery_codes), so after a recovery code is consumed the app
 * needs its own way to record "this session proved possession of a recovery
 * factor". That record is this short-lived, signed, httpOnly cookie + a
 * server-side tracking row for single-use enforcement.
 *
 * Security properties:
 *   - Cookie value = `v1.<userId>.<expiresAtMs>.<grantId>[.<sessionId>].<HMAC-SHA256>`
 *     The HMAC key is derived server-side from SUPABASE_SERVICE_ROLE_KEY
 *     (never shipped to the browser, never logged).
 *   - Cookie is httpOnly + SameSite=Lax (+ Secure in production), so client
 *     JavaScript can neither read nor forge it.
 *   - Server-side tracking table (mfa_recovery_grants) enforces single-use
 *     consumption, session binding, and revocation.
 *   - Bound to the user id, expiry enforced on every verification, signature
 *     compared byte-wise (constant time).
 *
 * This module must stay importable from proxy.ts: no next/headers imports
 * and only Web Crypto APIs (available in every server runtime).
 */

const MFA_RECOVERY_COOKIE_NAME = "rems_mfa_recovery";

/** How long a recovery-code sign-in stays valid before a TOTP code is required again.
 *  Reduced from 12 hours to 60 minutes for tighter replay window. */
export const RECOVERY_GRANT_MAX_AGE_SECONDS = 60 * 60; // 60 minutes

const GRANT_VERSION = "v1";

async function getGrantKey(): Promise<CryptoKey | null> {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return null;
  const keyMaterial = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`rems:mfa-recovery:${GRANT_VERSION}:${serviceKey}`)
  );
  return crypto.subtle.importKey("raw", keyMaterial, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(value: string): Uint8Array | null {
  if (value.length % 2 !== 0 || !/^[0-9a-f]+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(value.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** Hash a grant ID for database storage (SHA-256 hex). */
async function hashGrantId(grantId: string): Promise<string> {
  const hashBuffer = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(grantId));
  return toHex(hashBuffer);
}

/** Get the actual Supabase session_id (UUID) from verified JWT claims. */
async function getVerifiedSessionId(): Promise<string | null> {
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.getClaims();
    if (error || !data?.claims?.session_id) return null;
    return data.claims.session_id;
  } catch {
    return null;
  }
}

/** Build the signed cookie value and persist server-side tracking row. */
export async function createRecoveryGrantValue(userId: string): Promise<string | null> {
  const key = await getGrantKey();
  if (!key) return null;

  // Get the actual session_id from verified JWT claims (not the access token)
  const sessionId = await getVerifiedSessionId();
  if (!sessionId) return null;

  const expiresAt = Date.now() + RECOVERY_GRANT_MAX_AGE_SECONDS * 1000;
  const grantId = crypto.randomUUID();
  const payload = `${GRANT_VERSION}.${userId}.${expiresAt}.${grantId}.${sessionId}`;
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  const cookieValue = `${payload}.${toHex(signature)}`;

  // Persist server-side tracking row for single-use enforcement
  try {
    const grantIdHash = await hashGrantId(grantId);
    const service = createServiceClient();
    await service.rpc("revoke_mfa_recovery_grants", { p_user_id: userId, p_reason: "new_grant_issued" });
    await service.from("mfa_recovery_grants").insert({
      user_id: userId,
      grant_id_hash: grantIdHash,
      session_id: sessionId,
      expires_at: new Date(expiresAt).toISOString(),
    });
  } catch {
    // If persistence fails, don't issue the grant (fail closed)
    return null;
  }

  return cookieValue;
}

/** Constant-time verification of a recovery-grant cookie value for `userId`.
 *  Returns { valid: boolean, sessionBound: boolean, grantId?: string } where
 *  sessionBound indicates the grant was issued for a specific session.
 *  Does NOT consume the grant; use consumeRecoveryGrant() after successful verification. */
export async function verifyRecoveryGrantValue(
  value: string | undefined | null,
  userId: string
): Promise<{ valid: boolean; sessionBound: boolean; grantId?: string }> {
  if (!value) return { valid: false, sessionBound: false };
  const key = await getGrantKey();
  if (!key) return { valid: false, sessionBound: false };

  const parts = value.split(".");
  // v1.userId.expiresAt.grantId.sessionId.signature (sessionId is the verified Supabase session_id UUID)
  if (parts.length !== 6) return { valid: false, sessionBound: false };
  const [version, grantUserId, expiresAtRaw, grantId, sessionId, signature] = parts;

  if (version !== GRANT_VERSION || grantUserId !== userId) return { valid: false, sessionBound: false };

  const expiresAt = Number(expiresAtRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return { valid: false, sessionBound: false };

  // Verify session binding: get current verified session_id and compare
  const currentSessionId = await getVerifiedSessionId();
  if (currentSessionId && sessionId !== currentSessionId) {
    return { valid: false, sessionBound: true };
  }

  const expected = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${version}.${grantUserId}.${expiresAtRaw}.${grantId}.${sessionId}`)
  );
  const provided = fromHex(signature);
  if (!provided) return { valid: false, sessionBound: false };
  const expectedBytes = new Uint8Array(expected);
  if (provided.length !== expectedBytes.length) return { valid: false, sessionBound: false };

  let diff = 0;
  for (let i = 0; i < expectedBytes.length; i++) {
    diff |= provided[i] ^ expectedBytes[i];
  }
  return { valid: diff === 0, sessionBound: true, grantId };
}

/** Atomically consume (invalidate) a recovery grant by grant ID.
 *  Returns true if the grant was successfully consumed, false if not found/already used/expired/revoked. */
export async function consumeRecoveryGrant(grantId: string, userId: string): Promise<boolean> {
  const sessionId = await getVerifiedSessionId();
  if (!sessionId) return false;

  try {
    const grantIdHash = await hashGrantId(grantId);
    const service = createServiceClient();
    const { data, error } = await service.rpc("claim_mfa_recovery_grant", {
      p_user_id: userId,
      p_grant_id_hash: grantIdHash,
      p_session_id: sessionId,
    });
    if (error) return false;
    return !!data;
  } catch {
    return false;
  }
}

/** Clear the recovery grant cookie (used on sign-out, MFA disable, etc.). */
export async function clearRecoveryGrantCookie(): Promise<void> {
  const { cookies } = await import("next/headers");
  const cookieStore = await cookies();
  cookieStore.set(MFA_RECOVERY_COOKIE_NAME, "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 0,
    path: "/",
  });
}

/** Revoke all active recovery grants for a user (security event: password change, MFA re-enroll, explicit logout). */
export async function revokeAllRecoveryGrants(userId: string, reason: string): Promise<void> {
  try {
    const service = createServiceClient();
    await service.rpc("revoke_mfa_recovery_grants", { p_user_id: userId, p_reason: reason });
  } catch {
    // Log but don't throw; revocation is best-effort defense in depth
    console.error(JSON.stringify({ level: "error", action: "revoke_recovery_grants_failed", userId, reason }));
  }
}

/**
 * Revoke only the recovery grant bound to the caller's current verified session.
 * Used for explicit logout: revokes only the current session's grant, preserving
 * other devices' grants. Requires a verified session_id from JWT claims.
 */
export async function revokeCurrentSessionRecoveryGrant(
  userId: string,
  reason: string
): Promise<void> {
  const sessionId = await getVerifiedSessionId();
  if (!sessionId) return;

  try {
    const service = createServiceClient();
    // Update the grant row matching this user + session_id, where not already consumed/revoked
    const { error } = await service
      .from("mfa_recovery_grants")
      .update({
        revoked_at: new Date().toISOString(),
        revoked_reason: reason,
      })
      .eq("user_id", userId)
      .eq("session_id", sessionId)
      .is("consumed_at", null)
      .is("revoked_at", null);

    if (error) {
      console.error(
        JSON.stringify({
          level: "error",
          action: "revoke_current_session_recovery_grant_failed",
          userId,
          reason,
          error: error.message,
        })
      );
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        level: "error",
        action: "revoke_current_session_recovery_grant_exception",
        userId,
        reason,
        error: String(err),
      })
    );
  }
}

export { MFA_RECOVERY_COOKIE_NAME };
