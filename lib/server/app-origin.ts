import { headers } from "next/headers";

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function firstHeaderValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

/**
 * Normalises an absolute HTTP(S) origin. Values that carry a path, query,
 * fragment or credentials are rejected: an origin setting is not a URL and
 * silently accepting `https://app.example/login` would make every redirect
 * land on the wrong route.
 */
function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    if (url.pathname !== "/" || url.search || url.hash) return null;
    return url.origin;
  } catch {
    return null;
  }
}

function configuredOrigin(): string | null {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  const origin = normalizeOrigin(raw);
  if (!origin) {
    throw new Error(
      "NEXT_PUBLIC_APP_URL must be an absolute http(s) origin, e.g. http://localhost:3001"
    );
  }
  return origin;
}

function allowedOrigins(): Set<string> {
  const allowed = new Set<string>();
  const canonical = configuredOrigin();
  if (canonical) allowed.add(canonical);

  const raw = process.env.APP_ALLOWED_ORIGINS?.trim();
  if (raw) {
    for (const entry of raw.split(",")) {
      if (!entry.trim()) continue;
      const origin = normalizeOrigin(entry);
      if (origin) allowed.add(origin);
    }
  }
  return allowed;
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    return LOOPBACK_HOSTNAMES.has(new URL(origin).hostname);
  } catch {
    return false;
  }
}

/**
 * Fails closed when the resolved origin is not explicitly allowed.
 *
 * Production/self-hosted deployments must set NEXT_PUBLIC_APP_URL (or
 * APP_ALLOWED_ORIGINS). Local development may fall back to a loopback origin,
 * which keeps the default `next dev` experience working while refusing
 * arbitrary Host header values such as `evil.example`.
 */
function assertAllowedOrigin(origin: string): string {
  const allowed = allowedOrigins();
  if (allowed.size === 0) {
    if (process.env.NODE_ENV === "production") {
      throw new Error(
        "NEXT_PUBLIC_APP_URL (or APP_ALLOWED_ORIGINS) must be configured in production so auth redirects cannot be derived from the Host header."
      );
    }
    if (isLoopbackOrigin(origin)) return origin;
    throw new Error(
      `Refusing to use non-loopback application origin ${origin} without NEXT_PUBLIC_APP_URL or APP_ALLOWED_ORIGINS.`
    );
  }

  if (allowed.has(origin)) return origin;
  if (process.env.NODE_ENV !== "production" && isLoopbackOrigin(origin)) return origin;
  throw new Error(`Application origin ${origin} is not in the allowed origins list.`);
}

function originFromHeaders(h: Headers): string | null {
  const host = firstHeaderValue(h.get("x-forwarded-host")) ?? firstHeaderValue(h.get("host"));
  if (!host) return null;
  const proto = firstHeaderValue(h.get("x-forwarded-proto")) ?? "http";
  return normalizeOrigin(`${proto}://${host}`);
}

/**
 * Absolute origin used for OAuth/email redirects. Prefers the canonical
 * deployed URL (NEXT_PUBLIC_APP_URL), falls back to the incoming request
 * headers only after allowlist validation. This MUST be the application
 * origin — pointing Supabase redirects at the Supabase API origin
 * (NEXT_PUBLIC_SUPABASE_URL) sends the browser to the Kong gateway, which has
 * no /auth/* routes.
 */
export async function getAppOrigin(): Promise<string> {
  const configured = configuredOrigin();
  if (configured) return configured;

  const h = await headers();
  const fromHeaders = originFromHeaders(h);
  if (fromHeaders) return assertAllowedOrigin(fromHeaders);

  throw new Error("Unable to determine application origin from request headers.");
}

/**
 * Resolves the public origin for Route Handlers (OAuth callback, email links),
 * honoring NEXT_PUBLIC_APP_URL and reverse-proxy forwarded headers before
 * falling back to request.url's origin. The result is allowlist-validated for
 * the same reason as getAppOrigin().
 */
export function getRequestOrigin(request: Request): string {
  const configured = configuredOrigin();
  if (configured) return configured;

  const fromHeaders = originFromHeaders(request.headers);
  if (fromHeaders) return assertAllowedOrigin(fromHeaders);

  return assertAllowedOrigin(new URL(request.url).origin);
}
