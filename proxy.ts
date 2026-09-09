import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/server/env";
import { MFA_RECOVERY_COOKIE_NAME, verifyRecoveryGrantValue } from "@/lib/server/mfa-grant";
import type { Database } from "@/lib/supabase/types";

// UX-only routing. Authorization is enforced server-side (lib/server/auth.ts)
// and in the database (RLS + SECURITY DEFINER functions); the proxy never
// makes money or authorization decisions.
const ADMIN_ONLY_PATHS: string[] = [
  "/land-registration",
  "/audit-logs",
  "/trash",
  // ADMIN-only creation forms (server-side requireAdmin() stays the enforcement
  // layer; these entries only give STAFF a clean redirect instead of an error).
  "/customers/new",
  "/bmrs/new",
  "/properties/new",
  "/financial/payments/new",
  "/financial/refunds/new",
  "/financial/settlements/new",
];

// ADMIN-only dynamic mutation routes, e.g. /bmrs/{id}/cancel.
const ADMIN_ONLY_DYNAMIC_PATHS: RegExp[] = [
  /^\/financial\/payments\/[^/]+\/edit\/?$/,
  /^\/bmrs\/[^/]+\/cancel\/?$/,
  /^\/bmrs\/[^/]+\/link-plot\/?$/,
];

// MFA flow pages: exempt from the gate below so enrollment and challenges can
// complete. The pages themselves re-check state server-side.
const MFA_CHALLENGE_PATH = "/auth/mfa-challenge";
const MFA_ENROLL_PATH = "/auth/mfa-enroll";

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isLoginPage = pathname === "/login";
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
    if (isLoginPage) return response;
    if (pathname.startsWith("/auth/")) return response;
    if (pathname === "/signup") return response;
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