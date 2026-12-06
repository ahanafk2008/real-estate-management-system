import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/server/env";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import { createTimeoutFetch } from "@/lib/supabase/timeout-fetch";
import type { Database } from "@/lib/supabase/types";

const proxyFetch = createTimeoutFetch(8_000);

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
// Batch 4W: normal company operations (create customer/BMR/property, record a
// payment, early settlement, link a plot, land-registration creation) are
// class A — STAFF and ADMIN — so they are NOT listed here. Only class B
// (destructive / administrative) routes remain redirect targets.
const ADMIN_ONLY_PATHS: string[] = [
  "/audit-logs",
  "/trash",
  // The company-wide Activity feed is an ADMIN administration surface
  // (record-level timelines remain visible to STAFF on each record page).
  "/activity",
  // Refunds are destructive (refund_payment / cancel_refund keep
  // require_admin() in the database).
  "/financial/refunds/new",
];

// ADMIN-only dynamic mutation routes, e.g. /bmrs/{id}/cancel.
const ADMIN_ONLY_DYNAMIC_PATHS: RegExp[] = [
  /^\/bmrs\/[^/]+\/cancel\/?$/,
];

// MFA flow pages: exempt from the gate below so enrollment and challenges can
// complete. The pages themselves re-check state server-side.
const MFA_CHALLENGE_PATH = "/auth/mfa-challenge";
const MFA_ENROLL_PATH = "/auth/mfa-enroll";

// Route handlers that exchange one-time PKCE codes or bearer tokens must never
// be intercepted or redirected by proxy session/MFA gates.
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

/**
 * Routes that are reachable without a session at all. Serving them must never
 * depend on a call to Supabase Auth — see the fast path in proxy().
 *
 * Auth HANDLERS (/auth/callback, /auth/confirm, …) are handled by the early
 * isAuthHandlerRoute() return instead: they exchange one-time codes and manage
 * their own cookies. The MFA pages under /auth/* are NOT public — they need a
 * session — so they are deliberately absent here.
 */
function isPublicAuthRoute(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password" ||
    // Batch 4Z Phase 2: the invitation landing page is public — a recipient
    // without an account must be able to view the safe invitation preview and
    // choose an auth method. Only the invitation credential is in the URL.
    pathname === "/invite"
  );
}

/**
 * Copies any cookies refreshed by getUser()/getAuthenticatorAssuranceLevel()
 * onto a redirect response. Without this, a proxy redirect (login → dashboard,
 * MFA gate, role gate, …) silently drops the rotated session cookie and the
 * next request refreshes it again.
 */
function redirectWithSessionCookies(url: URL, response: NextResponse): NextResponse {
  const redirect = NextResponse.redirect(url);
  for (const cookie of response.cookies.getAll()) {
    redirect.cookies.set(cookie);
  }
  return redirect;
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

// Supabase session cookies as written by @supabase/ssr: `sb-<ref>-auth-token`,
// chunked as `<name>.<n>` for large sessions, holding `base64-<base64url JSON>`
// or plain JSON. The pattern deliberately ignores sibling keys such as
// `<name>-code-verifier` and `<name>-flows-code-verifier`.
const SUPABASE_SESSION_COOKIE_PATTERN = /^sb-.*-auth-token(\.\d+)?$/;
const BASE64_COOKIE_PREFIX = "base64-";
// @supabase/auth-js refreshes a session whose access token expires within this
// margin (EXPIRY_MARGIN_MS). Mirrored so this fast path never disagrees with
// the client about what "still valid locally" means.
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

/**
 * Access-token expiry (unix seconds) of the Supabase session cookie carried by
 * the request, read WITHOUT any network call. Returns null when no session
 * cookie is present or its value cannot be read as a session — the caller then
 * falls back to the authoritative server-side verification.
 */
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

/**
 * True only when the request carries a Supabase session cookie whose access
 * token is still valid locally, i.e. a session that can identify the visitor
 * without contacting Supabase Auth. Any other cookie (missing, unreadable,
 * expired, inside auth-js's 90s refresh margin) is "not locally valid": for a
 * PUBLIC route that simply means "nothing to redirect here for", while every
 * protected route below keeps verifying the session server-side and is never
 * affected by this helper.
 */
function hasLocallyValidSessionCookie(request: NextRequest): boolean {
  const expiresAt = readSessionExpirySeconds(request);
  if (expiresAt === null) return false;
  return expiresAt * 1000 - Date.now() >= SESSION_EXPIRY_MARGIN_MS;
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isLoginPage = pathname === "/login";

  // API routes handle their own authentication; skip middleware auth gate.
  if (pathname.startsWith("/api/")) {
    return NextResponse.next({ request });
  }

  // Server Actions (invoked via POST with Next-Action header) must never be
  // intercepted by the auth gate. They handle their own auth via Server Action
  // context (lib/server/auth.ts). The Next-Action header is added by Next.js.
  if (request.headers.get("next-action")) {
    return NextResponse.next({ request });
  }

  // Auth callback/confirm/reset/verify route handlers manage their own PKCE
  // code exchange and cookies; never intercept or redirect them in proxy.
  if (isAuthHandlerRoute(pathname)) {
    return NextResponse.next({ request });
  }

  // ---- Public auth routes: no Supabase client, no session verification ----
  // /login, /signup, /forgot-password and /invite are reachable without a
  // session, so the only thing a session cookie can change for them is the
  // "already signed in" UX redirect, which is honoured further down for
  // requests whose session cookie is still locally valid. Everything else
  // renders immediately. Auth handlers were already returned above; the MFA
  // pages under /auth/* deliberately fall through to the session gate.
  if (isPublicAuthRoute(pathname) && !hasLocallyValidSessionCookie(request)) {
    return NextResponse.next({ request });
  }

  // Skip proxy auth/profile roundtrips on router prefetches when a locally
  // valid session cookie is present; page/layout DAL gates still enforce
  // authoritative auth and role checks server-side.
  if (isPrefetchRequest(request) && hasLocallyValidSessionCookie(request)) {
    return NextResponse.next({ request });
  }

  const env = getEnv();

  let response = NextResponse.next({ request });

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
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  // Wrap getUser() in a hard timeout to prevent hangs even if fetch timeout fails.
  const getUserPromise = supabase.auth.getUser();
  const timeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("getUser timeout")), 7_000)
  );
  let userData: { data: { user: any } | null; error: any } | null = null;
  try {
    userData = await Promise.race([getUserPromise, timeoutPromise]);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "proxy:getUser-timeout", message: String(err) }));
    return new NextResponse("Authentication service temporarily unavailable. Please try again shortly.", {
      status: 503,
    });
  }

  const { data: userDataObj, error: userError } = userData!;
  const user = userDataObj?.user ?? null;

  if (userError && isUpstreamAuthFailure(userError)) {
    console.error(
      JSON.stringify({ level: "error", action: "proxy:auth-get-user", message: userError.message })
    );
    return new NextResponse("Authentication service temporarily unavailable. Please try again shortly.", {
      status: 503,
    });
  }

  if (!user) {
    // Safety net: a public auth route reached with a locally-valid cookie whose
    // session turns out to be unusable server-side (e.g. it was revoked between
    // the cookie read and this verification) must still render, not redirect to
    // itself. Anonymous public requests never get here (fast path above).
    if (isPublicAuthRoute(pathname)) return response;
    return redirectWithSessionCookies(appUrl("/login", request), response);
  }

  // Wrap profile query in a hard timeout.
  let profileData: { data: any; error: any } | null = null;
  const profilePromise = supabase
    .from("profiles")
    .select("role, is_active, mfa_enrolled_at")
    .eq("id", user.id)
    .maybeSingle();
  const profileTimeoutPromise = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error("profile query timeout")), 5_000)
  );
  try {
    profileData = await Promise.race([profilePromise, profileTimeoutPromise]);
  } catch (err) {
    console.error(JSON.stringify({ level: "error", action: "proxy:profile-query-timeout", message: String(err) }));
    return new NextResponse("Service temporarily unavailable. Please try again shortly.", {
      status: 503,
    });
  }

  const { data: profile, error: profileError } = profileData!;
  if (profileError) {
    // A database/schema failure must NEVER be treated as "no profile" (which
    // would silently delete a valid session). Fail closed with a 503 and keep
    // the session cookies intact — the server-side gate still enforces authz.
    console.error(
      JSON.stringify({ level: "error", action: "proxy:profile-query", code: profileError.code, message: profileError.message })
    );
    return new NextResponse("Service temporarily unavailable. Please try again shortly.", {
      status: 503,
    });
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
      const mfaPromise = Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        verifyRecoveryGrantValue(recoveryGrant, user.id),
      ]);
      const mfaTimeoutPromise = new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("MFA check timeout")), 5_000)
      );
      const [assuranceResult, grantResult] = await Promise.race([mfaPromise, mfaTimeoutPromise]);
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
      return redirectWithSessionCookies(appUrl(MFA_ENROLL_PATH, request), response);
    }
    if (isMfaEnrolled) {
      const mfaSatisfied = await checkMfaSatisfied();
      if (!mfaSatisfied) {
        return redirectWithSessionCookies(appUrl(MFA_CHALLENGE_PATH, request), response);
      }
      // Already satisfied -> go to dashboard
      return redirectWithSessionCookies(appUrl("/dashboard", request), response);
    }
    return redirectWithSessionCookies(appUrl("/dashboard", request), response);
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
      return redirectWithSessionCookies(
        appUrl(`${MFA_ENROLL_PATH}?next=${encodeURIComponent(nextTarget)}`, request),
        response
      );
    }
    if (isMfaEnrolled) {
      const mfaSatisfied = await checkMfaSatisfied();
      if (!mfaSatisfied) {
        // Not satisfied -> route to challenge for verification
        return redirectWithSessionCookies(
          appUrl(`${MFA_CHALLENGE_PATH}?next=${encodeURIComponent(nextTarget)}`, request),
          response
        );
      }
      // Satisfied -> allow through to target
    }
  }

  if (pathname === "/") {
    return redirectWithSessionCookies(appUrl("/dashboard", request), response);
  }

  if (profile.role !== "ADMIN") {
    const isAdminOnly =
      ADMIN_ONLY_PATHS.some((path) => pathname.startsWith(path)) ||
      ADMIN_ONLY_DYNAMIC_PATHS.some((pattern) => pattern.test(pathname));
    if (isAdminOnly) {
      return redirectWithSessionCookies(appUrl("/dashboard", request), response);
    }
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};