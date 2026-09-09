import "server-only";

/**
 * App-level MFA recovery grant cookie.
 *
 * GoTrue can only mint an `aal2` JWT through its own TOTP verify endpoint.
 * Recovery codes are an APPLICATION feature (hashed one-time secrets in
 * public.mfa_recovery_codes), so after a recovery code is consumed the app
 * needs its own way to record "this session proved possession of a recovery
 * factor". That record is this short-lived, signed, httpOnly cookie.
 *
 * Security properties:
 *   - Value = `v1.<userId>.<expiresAtMs>.<HMAC-SHA256>`; the HMAC key is
 *     derived server-side from SUPABASE_SERVICE_ROLE_KEY (never shipped to
 *     the browser, never logged).
 *   - Cookie is httpOnly + SameSite=Lax (+ Secure in production), so client
 *     JavaScript can neither read nor forge it.
 *   - Bound to the user id, expiry enforced on every verification, signature
 *     compared byte-wise (constant time).
 *
 * This module must stay importable from proxy.ts: no next/headers imports
 * and only Web Crypto APIs (available in every server runtime).
 */

/** Cookie name for the recovery-grant marker. */
export const MFA_RECOVERY_COOKIE_NAME = "rems_mfa_recovery";

/** How long a recovery-code sign-in stays valid before a TOTP code is required again. */
export const RECOVERY_GRANT_MAX_AGE_SECONDS = 60 * 60 * 12;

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

/** Build the signed cookie value, or null when the service role key is absent. */
export async function createRecoveryGrantValue(userId: string): Promise<string | null> {
  const key = await getGrantKey();
  if (!key) return null;
  const expiresAt = Date.now() + RECOVERY_GRANT_MAX_AGE_SECONDS * 1000;
  const payload = `${GRANT_VERSION}.${userId}.${expiresAt}`;
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${toHex(signature)}`;
}

/** Constant-time verification of a recovery-grant cookie value for `userId`. */
export async function verifyRecoveryGrantValue(
  value: string | undefined | null,
  userId: string
): Promise<boolean> {
  if (!value) return false;
  const key = await getGrantKey();
  if (!key) return false;

  const parts = value.split(".");
  if (parts.length !== 4) return false;
  const [version, grantUserId, expiresAtRaw, signature] = parts;
  if (version !== GRANT_VERSION || grantUserId !== userId) return false;

  const expiresAt = Number(expiresAtRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;

  const expected = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${version}.${grantUserId}.${expiresAtRaw}`)
  );
  const provided = fromHex(signature);
  if (!provided) return false;
  const expectedBytes = new Uint8Array(expected);
  if (provided.length !== expectedBytes.length) return false;

  let diff = 0;
  for (let i = 0; i < expectedBytes.length; i++) {
    diff |= provided[i] ^ expectedBytes[i];
  }
  return diff === 0;
}
