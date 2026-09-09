import { createServerClient } from "@supabase/ssr";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getEnv } from "@/lib/server/env";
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

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (!profile || !profile.is_active) {
    const reason = profile ? "deactivated" : "no-profile";
    const redirect = NextResponse.redirect(new URL(`/login?error=${reason}`, request.url));
    for (const cookie of request.cookies.getAll()) {
      if (cookie.name.startsWith("sb-")) redirect.cookies.delete(cookie.name);
    }
    return redirect;
  }

  if (isLoginPage || pathname === "/signup") {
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