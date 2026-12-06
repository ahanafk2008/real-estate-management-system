/**
 * Post-authentication redirect targets.
 *
 * An OAuth/PKCE round trip carries the destination the user should land on
 * inside `next`. That value is attacker-controlled (it survives the provider
 * handoff in the URL), so it must never be treated as a free-form same-origin
 * path. This module is deliberately stricter than lib/server/mfa.ts's
 * safeNextPath():
 *
 *   - only the app's real, authenticated sections are allowed;
 *   - every auth-flow route is rejected, so a callback can never bounce back
 *     into /auth/*, /login, /signup, /forgot-password or /reset-password
 *     (the classic "login succeeded but the app keeps redirecting" loop);
 *   - the invitation destination is accepted only in its exact server-owned
 *     shape `/invite?token=<64 alphanumeric characters>`.
 *
 * Anything else falls back to /dashboard. This function performs no I/O and
 * has no Next.js imports, so it can be unit-tested directly.
 */

export const DEFAULT_AUTH_DESTINATION = "/dashboard";

const INVITE_NEXT_PATTERN = /^\/invite\?token=[A-Za-z0-9]{64}$/;

/**
 * Authenticated application sections. Keep this list in sync with the
 * directories under app/(app); a route that is not listed simply falls back to
 * /dashboard instead of being accepted blindly.
 */
const APP_SECTION_PREFIXES = [
  "/dashboard",
  "/properties",
  "/customers",
  "/bmrs",
  "/projects",
  "/financial",
  "/land-registration",
  "/ownership",
  "/documents",
  "/search",
  "/activity",
  "/audit-logs",
  "/trash",
  "/settings",
  "/account",
] as const;

const INVALID_PATH_CHARS = /[\u0000-\u001f\u007f\\]/;

function isAllowedAppPath(pathname: string): boolean {
  return APP_SECTION_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );
}

export function safeAuthNextPath(
  raw: unknown,
  fallback: string = DEFAULT_AUTH_DESTINATION
): string {
  if (typeof raw !== "string") return fallback;

  const value = raw.trim();
  if (!value || value.length > 512) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  if (INVALID_PATH_CHARS.test(value)) return fallback;

  // The invitation credential is the one path with a query string that this
  // route composes itself. Its shape is exact: nothing before, after or
  // beside the token can survive into the callback.
  if (INVITE_NEXT_PATTERN.test(value)) return value;

  if (value === "/") return fallback;

  let parsed: URL;
  try {
    // Resolve against a reserved, non-routable base so protocol-relative and
    // absolute URLs are detected instead of being treated as paths.
    parsed = new URL(value, "http://rmes.invalid");
  } catch {
    return fallback;
  }
  if (parsed.origin !== "http://rmes.invalid") return fallback;
  if (parsed.hash) return fallback;
  if (!isAllowedAppPath(parsed.pathname)) return fallback;

  return `${parsed.pathname}${parsed.search}`;
}
