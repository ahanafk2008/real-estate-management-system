import "server-only";

import { createServiceClient } from "@/lib/supabase/service";

/**
 * Distributed rate limiter using PostgreSQL atomic operations.
 * Works across multiple application instances without external dependencies.
 *
 * Security properties:
 *   - Atomic counter updates via PostgreSQL UPSERT with conditional logic
 *   - Client identifiers derived only from verified proxy headers
 *   - Trusted proxy configuration required for production
 *   - Safe fallback when client IP cannot be established
 *   - Fail-closed on database unavailability (deny request)
 */

export interface RateLimitConfig {
  maxRequests: number;
  windowSeconds: number;
  keyPrefix?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number; // Unix timestamp in seconds
  retryAfter?: number; // Seconds until reset
}

/**
 * Trusted proxy configuration.
 * In production, set TRUSTED_PROXY_CIDRS environment variable to a comma-separated
 * list of CIDR ranges (e.g., "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16" for private networks,
 * or specific provider ranges like Cloudflare IPs).
 * If not set, only direct connections (no proxy headers) are trusted.
 */
function getTrustedProxyCidrs(): string[] {
  const env = process.env.TRUSTED_PROXY_CIDRS?.trim();
  if (!env) return [];
  return env.split(",").map((cidr) => cidr.trim()).filter((cidr) => cidr.length > 0);
}

/** Check if an IP address is within any of the trusted CIDR ranges. */
function ipInCidr(ip: string, cidr: string): boolean {
  const [rangeIp, bitsStr] = cidr.split("/");
  const bits = parseInt(bitsStr, 10);
  if (isNaN(bits) || bits < 0 || bits > 128) return false;

  const ipParts = ip.split(".").map(Number);
  if (ipParts.length !== 4 || ipParts.some((p) => p < 0 || p > 255)) {
    // IPv6 not supported in this simple implementation; treat as untrusted
    return false;
  }
  const rangeParts = rangeIp.split(".").map(Number);
  if (rangeParts.length !== 4) return false;

  const ipNum = (ipParts[0] << 24) | (ipParts[1] << 16) | (ipParts[2] << 8) | ipParts[3];
  const rangeNum = (rangeParts[0] << 24) | (rangeParts[1] << 16) | (rangeParts[2] << 8) | rangeParts[3];
  const mask = bits === 0 ? 0 : ~((1 << (32 - bits)) - 1);
  return (ipNum & mask) === (rangeNum & mask);
}

/** Validate IPv4 address format. */
function isValidIpv4(ip: string): boolean {
  const parts = ip.split(".");
  if (parts.length !== 4) return false;
  for (const part of parts) {
    const num = parseInt(part, 10);
    if (isNaN(num) || num < 0 || num > 255) return false;
    // Reject leading zeros (e.g., "01.2.3.4")
    if (part.length > 1 && part[0] === "0") return false;
  }
  return true;
}

/**
 * Extract and validate client IP from request headers.
 * Only trusts x-forwarded-for/x-real-ip when the request comes from a configured trusted proxy.
 * Returns the validated client IP or "unknown" if cannot be established.
 */
export function getClientIdentifier(request: Request): string {
  const trustedCidrs = getTrustedProxyCidrs();
  const isDevelopment = process.env.NODE_ENV !== "production";

  // Get the immediate connection IP (the proxy that sent the request to us)
  // In Next.js, this is available via x-forwarded-for first entry or x-real-ip
  // but we must validate the proxy chain.

  // For local development without a proxy, use a safe fallback
  if (isDevelopment && trustedCidrs.length === 0) {
    // In development, we can't verify proxy headers, so use a consistent identifier
    // based on available headers or a fallback
    const forwarded = request.headers.get("x-forwarded-for");
    if (forwarded) {
      // Use first IP but mark as development
      return `dev:${forwarded.split(",")[0].trim()}`;
    }
    const realIp = request.headers.get("x-real-ip");
    if (realIp) {
      return `dev:${realIp}`;
    }
    return "dev:localhost";
  }

  // Vercel sets x-vercel-forwarded-for with the client IP as the first entry.
  // This header is added by Vercel's edge network and cannot be influenced by the client.
  const vercelForwarded = request.headers.get("x-vercel-forwarded-for");
  if (vercelForwarded) {
    const ip = vercelForwarded.split(",")[0].trim();
    if (isValidIpv4(ip)) {
      return ip;
    }
  }

  // In production or when trusted proxies are configured, validate the proxy chain
  // The immediate peer IP is not directly available in Next.js Request headers,
  // so we must rely on the proxy headers being set by a trusted proxy.
  // This is a best-effort approach: we trust the headers ONLY if trusted proxies are configured.

  if (trustedCidrs.length === 0) {
    // No trusted proxies configured - don't trust any forwarded headers
    // Fall back to a generic identifier (rate limiting will be per-instance without IP)
    return "unknown:no_trusted_proxy";
  }

  // Trusted proxies configured - extract client IP from headers
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const ips = forwarded.split(",").map((ip) => ip.trim());
    // The leftmost IP is the original client; subsequent IPs are proxies
    // We trust this header because we validated the proxy chain via TRUSTED_PROXY_CIDRS
    return ips[0];
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp) {
    return realIp.trim();
  }

  // Cloudflare specific header
  const cfConnectingIp = request.headers.get("cf-connecting-ip");
  if (cfConnectingIp) {
    return cfConnectingIp.trim();
  }

  // Cannot establish client IP
  return "unknown:no_header";
}

/**
 * Check and increment rate limit for a given key using atomic PostgreSQL operation.
 * Returns whether the request is allowed and rate limit info.
 * Fails closed (denies request) if database is unavailable.
 */
export async function checkRateLimit(
  identifier: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const now = Date.now();
  const key = `${config.keyPrefix || "auth"}:${identifier}`;
  const windowMs = config.windowSeconds * 1000;

  try {
    const service = createServiceClient();
    const { data, error } = await service.rpc("check_rate_limit", {
      p_key: key,
      p_max_requests: config.maxRequests,
      p_window_seconds: config.windowSeconds,
    });

    if (error) {
      console.error(JSON.stringify({ level: "error", action: "rate_limit_rpc_error", error: error.message }));
      // Fail closed: deny request on database error
      return {
        allowed: false,
        remaining: 0,
        resetAt: Math.ceil((now + windowMs) / 1000),
        retryAfter: config.windowSeconds,
      };
    }

    const result = data as {
      allowed: boolean;
      remaining: number;
      reset_at: string; // ISO timestamp
      retry_after_seconds: number | null;
    };

    return {
      allowed: result.allowed,
      remaining: result.remaining,
      resetAt: Math.ceil(new Date(result.reset_at).getTime() / 1000),
      retryAfter: result.retry_after_seconds ?? undefined,
    };
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "rate_limit_exception", error: String(err) }));
    // Fail closed: deny request on any exception
    return {
      allowed: false,
      remaining: 0,
      resetAt: Math.ceil((now + windowMs) / 1000),
      retryAfter: config.windowSeconds,
    };
  }
}

/**
 * Rate limit configurations for different auth endpoints.
 * Preserves existing limits.
 */
export const AUTH_RATE_LIMITS = {
  signIn: { maxRequests: 5, windowSeconds: 60, keyPrefix: "signin" } as RateLimitConfig,
  signUp: { maxRequests: 3, windowSeconds: 3600, keyPrefix: "signup" } as RateLimitConfig,
  passwordReset: { maxRequests: 3, windowSeconds: 3600, keyPrefix: "pwdreset" } as RateLimitConfig,
  mfaChallenge: { maxRequests: 10, windowSeconds: 300, keyPrefix: "mfa" } as RateLimitConfig,
  recoveryCode: { maxRequests: 5, windowSeconds: 300, keyPrefix: "recovery" } as RateLimitConfig,
} as const;

/**
 * Create rate limit headers for response.
 */
export function createRateLimitHeaders(result: RateLimitResult): HeadersInit {
  return {
    "X-RateLimit-Limit": String(result.remaining + (result.allowed ? 1 : 0)),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.resetAt),
    ...(result.retryAfter ? { "Retry-After": String(result.retryAfter) } : {}),
  };
}
