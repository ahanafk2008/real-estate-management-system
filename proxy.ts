import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/server/env";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import type { Database } from "@/lib/supabase/types";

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

/**
 * Routes that are reachable without a session at all. Serving them must never
 * depend on a call to Supabase Auth — see the fast path in proxy().
 */
function isPublicAuthRoute(pathname: string): boolean {
  return (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/forgot-password" ||
    // Batch 4Z Phase 2: the invitation landing page is public — a recipient
    // without an account must be able to view the safe invitation preview and
    // choose an auth method. Only the invitation credential is in the URL.
    pathname === "/invite" ||
    pathname.startsWith("/auth/")
  );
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

  // ---- Public auth routes: no Supabase client, no session verification ----
  // /login, /signup, /forgot-password and the /auth/* flows are reachable
  // without a session, so the only thing a session cookie can change for them
  // is the "already signed in" UX redirect, which is honoured further down for
  // requests whose session cookie is still locally valid. Everything else
  // renders immediately.
  //
  // This check MUST run before the Supabase client is created and getUser() is
  // called (and before getEnv(), which it does not need): on an expired session
  // cookie getUser() lets @supabase/auth-js refresh the token, and that refresh
  // retries with exponential backoff (200+400+800+1600+3200+6400+12800ms ≈
  // 25s) whenever Supabase Auth is unreachable — turning a public page into a
  // ~25s page. Protected routes are unchanged: they still resolve (and
  // refresh) the session server-side.
  if (isPublicAuthRoute(pathname) && !hasLocallyValidSessionCookie(request)) {
    return NextResponse.next({ request: { headers: request.headers } });
  }

  const env = getEnv();

  let response = NextResponse.next({ request: { headers: request.headers } });

  const supabase = createServerClient<Database>(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request: { headers: request.headers } });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    // Safety net: a public auth route reached with a locally-valid cookie whose
    // session turns out to be unusable server-side (e.g. it was revoked between
    // the cookie read and this verification) must still render, not redirect to
    // itself. Anonymous public requests never get here (fast path above).
    if (isLoginPage) return response;
    if (pathname.startsWith("/auth/")) return response;
    if (pathname === "/signup") return response;
    if (pathname === "/invite") return response; // Batch 4Z Phase 2
    // Forgot-password entry point is public (it issues no session by itself).
    if (pathname === "/forgot-password") return response;
    return NextResponse.redirect(new URL("/login", request.url));
  }

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role, is_active, mfa_enrolled_at")
    .eq("id", user.id)
    .maybeSingle();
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
    const redirect = NextResponse.redirect(new URL(`/login?error=${reason}`, request.url));
    for (const cookie of request.cookies.getAll()) {
      if (cookie.name.startsWith("sb-")) redirect.cookies.delete(cookie.name);
    }
    return redirect;
  }

  // ---- MFA routing gate (mirrors requireStaff()/requireAdmin() in
  // lib/server/auth.ts, which is the authoritative enforcement layer). ----
  //  * ADMIN accounts MUST enroll a TOTP factor before anything else.
  //  * MFA-enrolled users must be at assurance level 2 (TOTP verified) or
  //    carry a valid recovery grant before reaching any app route.
  const isAdminWithoutEnrollment = profile.role === "ADMIN" && profile.mfa_enrolled_at === null;
  const isMfaFlowPath = pathname === MFA_CHALLENGE_PATH || pathname === MFA_ENROLL_PATH;

  if (!isMfaFlowPath) {
    const mfaSatisfied =
      (await supabase.auth.mfa.getAuthenticatorAssuranceLevel()).data?.currentLevel === "aal2" ||
      (await verifyRecoveryGrantValue(request.cookies.get(MFA_RECOVERY_COOKIE_NAME)?.value, user.id));

    if (isAdminWithoutEnrollment) {
      return NextResponse.redirect(
        new URL(`${MFA_ENROLL_PATH}?next=${encodeURIComponent(pathname)}`, request.url)
      );
    }
    if (profile.mfa_enrolled_at !== null && !mfaSatisfied) {
      return NextResponse.redirect(
        new URL(`${MFA_CHALLENGE_PATH}?next=${encodeURIComponent(pathname)}`, request.url)
      );
    }
  }

  if (isLoginPage || pathname === "/signup") {
    if (isAdminWithoutEnrollment) {
      return NextResponse.redirect(new URL(MFA_ENROLL_PATH, request.url));
    }
    if (profile.mfa_enrolled_at !== null) {
      const mfaSatisfied =
        (await supabase.auth.mfa.getAuthenticatorAssuranceLevel()).data?.currentLevel === "aal2" ||
        (await verifyRecoveryGrantValue(request.cookies.get(MFA_RECOVERY_COOKIE_NAME)?.value, user.id));
      if (!mfaSatisfied) {
        return NextResponse.redirect(new URL(MFA_CHALLENGE_PATH, request.url));
      }
    }
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  if (profile.role !== "ADMIN") {
    const isAdminOnly =
      ADMIN_ONLY_PATHS.some((path) => pathname.startsWith(path)) ||
      ADMIN_ONLY_DYNAMIC_PATHS.some((pattern) => pattern.test(pathname));
    if (isAdminOnly) {
      return NextResponse.redirect(new URL("/dashboard", request.url));
    }
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
