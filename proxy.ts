import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/server/env";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import { createTimeoutFetch } from "@/lib/supabase/timeout-fetch";
import type { Database } from "@/lib/supabase/types";

const proxyFetch = createTimeoutFetch(8_000);

/**
 * Generates a cryptographically secure, base64url-encoded nonce for CSP.
 * 32 bytes = 256 bits of entropy.
 */
function generateCspNonce(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  // base64url encode without padding
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

/**
 * Builds the CSP header value with the given nonce.
 * Report-Only mode for safe rollout.
 */
function buildCspHeader(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}'`,
    "style-src 'self'",
    "img-src 'self' data:",
    "connect-src 'self' https://lxjwldhxjuxwqqdpbcut.supabase.co",
    "font-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "report-uri /api/csp-report",
  ].join("; ");
}

/**
 * Applies CSP headers (Report-Only) and nonce to a response.
 */
function applyCspHeaders(response: NextResponse, nonce: string): NextResponse {
  const cspHeader = buildCspHeader(nonce);
  response.headers.set("x-csp-nonce", nonce);
  response.headers.set("Content-Security-Policy-Report-Only", cspHeader);
  return response;
}

/**
 * Creates modified request headers with CSP nonce for Next.js middleware forwarding.
 * This is the correct Next.js 16 pattern for forwarding modified headers to the next handler.
 * Only x-csp-nonce is forwarded as a request header; Content-Security-Policy is a response header.
 */
function createRequestHeadersWithCsp(request: NextRequest, nonce: string): Headers {
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-csp-nonce", nonce);
  return requestHeaders;
}

/**
 * Redirect helper that preserves CSP headers and nonce on redirect responses.
 * Does NOT forward response headers into the destination request (that would be incorrect).
 * Instead, the redirect response carries its own CSP headers and nonce.
 */
function redirectWithCsp(
  url: URL,
  response: NextResponse,
  nonce: string
): NextResponse {
  const redirect = NextResponse.redirect(url);
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  redirect.headers.set("x-csp-nonce", nonce);
  redirect.headers.set("Content-Security-Policy-Report-Only", buildCspHeader(nonce));
  return redirect;
}

/**
 * Canonical application origin for proxy redirects. Redirecting with
 * `new URL(path, request.url)` trusts the request Host header, which is not a
 * safe source for an auth redirect. When NEXT_PUBLIC_APP_URL is configured,
 * every proxy redirect stays on that origin (and therefore on the same cookie
 * domain). In production app-origin.ts fails closed if it is missing.
 */
const CONFIGURED_APP_ORIGIN = (() => {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
})();

function appUrl(path: string, request: NextRequest): URL {
  return new URL(path, CONFIGURED_APP_ORIGIN ?? request.url);
}

// UX-only routing. Authorization is enforced server-side (lib/server/auth.ts)
// and in the database (RLS + SECURITY DEFINER functions); the proxy never
// makes money or authorization decisions.
//
const ADMIN_ONLY_PATHS: string[] = [
  "/audit-logs",
  "/trash",
  "/activity",
  "/financial/refunds/new",
];

const ADMIN_ONLY_DYNAMIC_PATHS: RegExp[] = [
  /^\/bmrs\/[^/]+\/cancel\/?$/,
];

const MFA_CHALLENGE_PATH = "/auth/mfa-challenge";
const MFA_ENROLL_PATH = "/auth/mfa-enroll";

const AUTH_HANDLER_PATHS = new Set([
  "/auth/callback",
  "/auth/confirm",
  "/auth/reset-password",
  "/auth/password-verify",
  "/auth/recovery-email-verify",
]);

function isAuthHandlerRoute(pathname: string): boolean {
  return AUTH_HANDLER_PATHS.has(pathname);
}

function isPublicAuthRoute(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password" ||
    pathname === "/invite"
  );
}

function isPrefetchRequest(request: NextRequest): boolean {
  return (
    request.headers.get("next-router-prefetch") === "1" ||
    request.headers.get("purpose") === "prefetch"
  );
}

function isUpstreamAuthFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; status?: unknown; message?: unknown };
  if (err.name === "AuthRetryableFetchError") return true;
  if (typeof err.status === "number" && (err.status === 0 || err.status >= 500)) return true;
  if (typeof err.message === "string") {
    const lower = err.message.toLowerCase();
    return (
      lower.includes("fetch failed") ||
      lower.includes("econnrefused") ||
      lower.includes("etimedout") ||
      lower.includes("timed out") ||
      lower.includes("aborted")
    );
  }
  return false;
}

const SUPABASE_SESSION_COOKIE_PATTERN = /^sb-.*-auth-token(\.\d+)?$/;
const BASE64_COOKIE_PREFIX = "base64-";
const SESSION_EXPIRY_MARGIN_MS = 90 * 1000;

function decodeBase64Url(value: string): string | null {
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const binary = atob(padded);
    return new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
  } catch {
    return null;
  }
}

function readSessionExpirySeconds(request: NextRequest): number | null {
  const cookies = request.cookies
    .getAll()
    .filter((cookie) => SUPABASE_SESSION_COOKIE_PATTERN.test(cookie.name));
  if (cookies.length === 0) return null;

  const whole = cookies.find((cookie) => !cookie.name.includes("."));
  const raw = whole
    ? whole.value
    : cookies
        .map((cookie) => ({
          index: Number(cookie.name.slice(cookie.name.lastIndexOf(".") + 1)),
          value: cookie.value,
        }))
        .sort((a, b) => a.index - b.index)
        .map((chunk) => chunk.value)
        .join("");

  const decoded = raw.startsWith(BASE64_COOKIE_PREFIX)
    ? decodeBase64Url(raw.slice(BASE64_COOKIE_PREFIX.length))
    : raw;
  if (decoded === null) return null;

  try {
    const session: unknown = JSON.parse(decoded);
    if (typeof session !== "object" || session === null) return null;
    const expiresAt = (session as { expires_at?: unknown }).expires_at;
    return typeof expiresAt === "number" ? expiresAt : null;
  } catch {
    return null;
  }
}

function hasLocallyValidSessionCookie(request: NextRequest): boolean {
  const expiresAt = readSessionExpirySeconds(request);
  if (expiresAt === null) return false;
  return expiresAt * 1000 - Date.now() >= SESSION_EXPIRY_MARGIN_MS;
}

// Server-side timing instrumentation
interface TimingEntry {
  label: string;
  start: number;
  end: number;
  duration: number;
}

function createTimer() {
  const entries: TimingEntry[] = [];
  const startTime = Date.now();
  
  return {
    start: (label: string) => {
      entries.push({ label, start: Date.now(), end: 0, duration: 0 });
      return entries.length - 1;
    },
    end: (index: number) => {
      if (index >= 0 && index < entries.length) {
        entries[index].end = Date.now();
        entries[index].duration = entries[index].end - entries[index].start;
      }
    },
    getEntries: () => entries,
    getTotal: () => Date.now() - startTime,
  };
}

function logTiming(pathname: string, timer: ReturnType<typeof createTimer>) {
  const entries = timer.getEntries();
  const total = timer.getTotal();
  const parts = entries.map(e => `${e.label}=${e.duration}ms`).join(" ");
  console.log(JSON.stringify({
    level: "info",
    action: "proxy:timing",
    pathname,
    totalMs: total,
    breakdown: entries,
  }));
}

export default async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isLoginPage = pathname === "/login";

  // Generate a cryptographically secure nonce for CSP on every HTML page request.
  // This is done early so it can be applied to all HTML responses including early returns.
  const cspNonce = generateCspNonce();

  // Create modified request headers with CSP nonce and policy for Next.js middleware forwarding.
  const requestHeaders = createRequestHeadersWithCsp(request, cspNonce);

  // Initialize timer
  const timer = createTimer();
  timer.start("middleware_entry");

  // API routes handle their own authentication; skip middleware auth gate.
  if (pathname.startsWith("/api/")) {
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      cspNonce
    );
  }

  // Server Actions (invoked via POST with Next-Action header) must never be
  // intercepted by the auth gate. They handle their own auth via Server Action
  // context (lib/server/auth.ts). The Next-Action header is added by Next.js.
  if (request.headers.get("next-action")) {
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      cspNonce
    );
  }

  // Auth callback/confirm/reset/verify route handlers manage their own PKCE
  // code exchange and cookies; never intercept or redirect them in proxy.
  if (isAuthHandlerRoute(pathname)) {
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      cspNonce
    );
  }

  // ---- Public auth routes: no Supabase client, no session verification ----
  // /login, /signup, /forgot-password and /invite are reachable without a
  // session, so the only thing a session cookie can change for them is the
  // "already signed in" UX redirect, which is honoured further down for
  // requests whose session cookie is still locally valid. Everything else
  // renders immediately. Auth handlers were already returned above; the MFA
  // pages under /auth/* deliberately fall through to the session gate.
  const fastPathCheck = timer.start("fast_path_check");
  const hasValidCookie = hasLocallyValidSessionCookie(request);
  const isPublicRoute = isPublicAuthRoute(pathname);
  timer.end(fastPathCheck);

  if (isPublicRoute && !hasValidCookie) {
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      cspNonce
    );
  }

  // Skip proxy auth/profile roundtrips on router prefetches when a locally
  // valid session cookie is present; page/layout DAL gates still enforce
  // authoritative auth and role checks server-side.
  if (isPrefetchRequest(request) && hasValidCookie) {
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      NextResponse.next({ request: { headers: requestHeaders } }),
      cspNonce
    );
  }

  const env = getEnv();

  let response = applyCspHeaders(
    NextResponse.next({ request: { headers: requestHeaders } }),
    cspNonce
  );

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      global: {
        fetch: proxyFetch,
      },
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          // Apply cookies to the request cookie store first.
          for (const { name, value } of cookiesToSet) {
            request.cookies.set(name, value);
          }

          // Rebuild request headers with updated Cookie header after cookie mutations.
          // requestHeaders was cloned before cookie refresh; we must forward the new cookies.
          // This callback may run multiple times (once per Supabase cookie batch), so we
          // always read from the current request.cookies state to avoid losing updates.
          // Use RequestCookies.toString() (from @edge-runtime/cookies) which is the
          // supported API for serializing the Cookie header. See
          // node_modules/next/dist/compiled/@edge-runtime/cookies/index.d.ts:165
          const updatedHeaders = new Headers(requestHeaders);
          const cookieHeader = request.cookies.toString();
          if (cookieHeader) {
            updatedHeaders.set("cookie", cookieHeader);
          } else {
            updatedHeaders.delete("cookie");
          }

          // Preserve existing response cookies before creating new response.
          // setAll may be called multiple times (e.g., access token + refresh token batches).
          const existingCookies = response.cookies.getAll();

          // Forward updated headers downstream; preserve CSP nonce/policy headers.
          response = NextResponse.next({ request: { headers: updatedHeaders } });

          // Re-apply existing response cookies to preserve cookies from previous batches.
          for (const cookie of existingCookies) {
            response.cookies.set(cookie);
          }

          // Apply new response cookies with full options (path, maxAge, httpOnly, etc.).
          for (const { name, value, options } of cookiesToSet) {
            response.cookies.set(name, value, options);
          }
        },
      },
    }
  );

  // Wrap getUser() in a hard timeout to prevent hangs even if fetch timeout fails.
  const getUserIdx = timer.start("getUser");
  const getUserPromise = supabase.auth.getUser();
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("getUser timeout")), 7_000)
  );
  interface UserDataResponse {
    data: { user: { id: string } | null } | null;
    error: { message: string } | null;
  }
  let userData: UserDataResponse | null = null;
  try {
    userData = await Promise.race([getUserPromise, timeoutPromise]);
  } catch (err) {
    timer.end(getUserIdx);
    console.error(JSON.stringify({ level: "error", action: "proxy:getUser-timeout", message: String(err) }));
    return applyCspHeaders(
      new NextResponse("Authentication service temporarily unavailable. Please try again shortly.", {
        status: 503,
      }),
      cspNonce
    );
  }
  timer.end(getUserIdx);

  const { data: userDataObj, error: userError } = userData!;
  const user = userDataObj?.user ?? null;

  // Type guard for user object with id
  const userId = user && typeof user === "object" && "id" in user ? (user as { id: string }).id : null;

  // Upstream auth failures (network, timeout, 5xx) must be handled FIRST —
  // they indicate Supabase Auth is unreachable, not that the session is invalid.
  if (userError && isUpstreamAuthFailure(userError)) {
    console.error(
      JSON.stringify({ level: "error", action: "proxy:auth-get-user", message: userError.message })
    );
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      new NextResponse("Authentication service temporarily unavailable. Please try again shortly.", {
        status: 503,
      }),
      cspNonce
    );
  }

  if (!user || !userId) {
    // Safety net: a public auth route reached with a locally-valid cookie whose
    // session turns out to be unusable server-side (e.g. it was revoked between
    // the cookie read and this verification) must still render, not redirect to
    // itself. Anonymous public requests never get here (fast path above).
    if (isPublicRoute) {
      timer.end(0);
      logTiming(pathname, timer);
      return response;
    }
    timer.end(0);
    logTiming(pathname, timer);
    return redirectWithCsp(appUrl("/login", request), response, cspNonce);
  }

  // Wrap profile query in a hard timeout.
  const profileIdx = timer.start("profile_query");
  interface ProfileDataResponse {
    data: { role: string; is_active: boolean; mfa_enrolled_at: string | null } | null;
    error: { code: string; message: string } | null;
  }
  let profileData: ProfileDataResponse | null = null;
  const profilePromise = supabase
    .from("profiles")
    .select("role, is_active, mfa_enrolled_at")
    .eq("id", userId)
    .maybeSingle();
  const profileTimeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("profile query timeout")), 5_000)
  );
  try {
    profileData = await Promise.race([profilePromise, profileTimeoutPromise]);
  } catch (err) {
    timer.end(profileIdx);
    console.error(JSON.stringify({ level: "error", action: "proxy:profile-query-timeout", message: String(err) }));
    return applyCspHeaders(
      new NextResponse("Service temporarily unavailable. Please try again shortly.", {
        status: 503,
      }),
      cspNonce
    );
  }
  timer.end(profileIdx);

  const { data: profile, error: profileError } = profileData!;
  if (profileError) {
    // A database/schema failure must NEVER be treated as "no profile" (which
    // would silently delete a valid session). Fail closed with a 503 and keep
    // the session cookies intact — the server-side gate still enforces authz.
    console.error(
      JSON.stringify({ level: "error", action: "proxy:profile-query", code: profileError.code, message: profileError.message })
    );
    timer.end(0);
    logTiming(pathname, timer);
    return applyCspHeaders(
      new NextResponse("Service temporarily unavailable. Please try again shortly.", {
        status: 503,
      }),
      cspNonce
    );
  }

  if (!profile || !profile.is_active) {
    const reason = profile ? "deactivated" : "no-profile";
    const redirect = NextResponse.redirect(appUrl(`/login?error=${reason}`, request));
    // Clear the session on both the incoming request and any refreshed
    // response cookies, so chunked/rotated cookie names cannot survive.
    const sessionCookieNames = new Set<string>();
    for (const cookie of request.cookies.getAll()) {
      if (cookie.name.startsWith("sb-")) sessionCookieNames.add(cookie.name);
    }
    for (const cookie of response.cookies.getAll()) {
      if (cookie.name.startsWith("sb-")) sessionCookieNames.add(cookie.name);
    }
    for (const name of sessionCookieNames) redirect.cookies.delete(name);
    // Apply CSP headers to redirect response
    redirect.headers.set("x-csp-nonce", cspNonce);
    redirect.headers.set("Content-Security-Policy-Report-Only", buildCspHeader(cspNonce));
    timer.end(0);
    logTiming(pathname, timer);
    return redirect;
  }

  // ---- MFA routing gate (mirrors requireStaff()/requireAdmin() in
  // lib/server/auth.ts, which is the authoritative enforcement layer). ----
  //  * ADMIN accounts MUST enroll a TOTP factor before anything else.
  //  * MFA-enrolled users must be at aal2 or have a valid recovery grant.
  //    Check satisfaction before redirecting to challenge to avoid loops.
  const isAdminWithoutEnrollment = profile.role === "ADMIN" && profile.mfa_enrolled_at === null;
  const isMfaEnrolled = profile.mfa_enrolled_at !== null;

  // Check MFA satisfaction for enrolled users (aal2 or recovery grant).
  // Fail safe: if check fails or times out, allow request through and let page-level gate enforce.
  let mfaSatisfiedCache: boolean | null = null;
  const checkMfaSatisfied = async (): Promise<boolean> => {
    if (mfaSatisfiedCache !== null) return mfaSatisfiedCache;
    try {
      const recoveryGrant = request.cookies.get(MFA_RECOVERY_COOKIE_NAME)?.value;
      // Wrap MFA checks in a hard timeout.
      const mfaIdx = timer.start("mfa_check");
      const mfaPromise = Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        verifyRecoveryGrantValue(recoveryGrant, user.id),
      ]);
      const mfaTimeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("MFA check timeout")), 5_000)
      );
      const [assuranceResult, grantResult] = await Promise.race([mfaPromise, mfaTimeoutPromise]);
      timer.end(mfaIdx);
      const aal2 = assuranceResult.data?.currentLevel === "aal2";
      const grantValid = grantResult.valid;
      mfaSatisfiedCache = aal2 || grantValid;
      return mfaSatisfiedCache;
    } catch (err) {
      console.error(
        JSON.stringify({ level: "error", action: "proxy:mfa-check-failed", message: String(err) })
      );
      // Fail safe: treat as satisfied to avoid redirect loops, page-level gate will enforce
      mfaSatisfiedCache = true;
      return true;
    }
  };

  if (isLoginPage || pathname === "/signup") {
    if (isAdminWithoutEnrollment) {
      timer.end(0);
      logTiming(pathname, timer);
      return redirectWithCsp(appUrl(MFA_ENROLL_PATH, request), response, cspNonce);
    }
    if (isMfaEnrolled) {
      const mfaSatisfied = await checkMfaSatisfied();
      if (!mfaSatisfied) {
        timer.end(0);
        logTiming(pathname, timer);
        return redirectWithCsp(appUrl(MFA_CHALLENGE_PATH, request), response, cspNonce);
      }
      // Already satisfied -> go to dashboard
      timer.end(0);
      logTiming(pathname, timer);
      return redirectWithCsp(appUrl("/dashboard", request), response, cspNonce);
    }
    timer.end(0);
    logTiming(pathname, timer);
    return redirectWithCsp(appUrl("/dashboard", request), response, cspNonce);
  }

  const isMfaExemptRoute =
    pathname === MFA_CHALLENGE_PATH ||
    pathname === MFA_ENROLL_PATH ||
    pathname === "/invite" ||
    pathname === "/forgot-password" ||
    pathname === "/reset-password";

  if (!isMfaExemptRoute) {
    const nextTarget = `${pathname}${request.nextUrl.search}`;

    if (isAdminWithoutEnrollment) {
      timer.end(0);
      logTiming(pathname, timer);
      return redirectWithCsp(
        appUrl(`${MFA_ENROLL_PATH}?next=${encodeURIComponent(nextTarget)}`, request),
        response,
        cspNonce
      );
    }
    if (isMfaEnrolled) {
      const mfaSatisfied = await checkMfaSatisfied();
      if (!mfaSatisfied) {
        // Not satisfied -> route to challenge for verification
        timer.end(0);
        logTiming(pathname, timer);
        return redirectWithCsp(
          appUrl(`${MFA_CHALLENGE_PATH}?next=${encodeURIComponent(nextTarget)}`, request),
          response,
          cspNonce
        );
      }
      // Satisfied -> allow through to target
    }
  }

  if (pathname === "/") {
    timer.end(0);
    logTiming(pathname, timer);
    return redirectWithCsp(appUrl("/dashboard", request), response, cspNonce);
  }

  if (profile.role !== "ADMIN") {
    const isAdminOnly =
      ADMIN_ONLY_PATHS.some((path) => pathname.startsWith(path)) ||
      ADMIN_ONLY_DYNAMIC_PATHS.some((pattern) => pattern.test(pathname));
    if (isAdminOnly) {
      timer.end(0);
      logTiming(pathname, timer);
      return redirectWithCsp(appUrl("/dashboard", request), response, cspNonce);
    }
  }

  // Apply CSP headers to final response if not already applied
  timer.end(0);
  logTiming(pathname, timer);
  return applyCspHeaders(response, cspNonce);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};