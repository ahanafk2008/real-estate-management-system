import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getRequestOrigin } from "@/lib/server/app-origin";

export const dynamic = "force-dynamic";

/**
 * Forgot-password completion entry (step 1 of the email link).
 *
 * The emailed link (issued by supabase.auth.resetPasswordForEmail with this
 * route as redirectTo) arrives as `{origin}/auth/reset-password?code=...`
 * where `code` is Supabase's own short-lived PKCE one-time code proving
 * control of the email address — the same secure mechanism the email-link
 * verified password change uses (/auth/password-verify).
 *
 * We exchange the code for a fresh recovery-authenticated session cookie and
 * redirect to /reset-password, where the user sets the new password. All
 * error paths return to /login with a UI-only status flag that carries no
 * secrets and grants nothing.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const origin = getRequestOrigin(request);
  const code = searchParams.get("code");
  const verifyError =
    searchParams.get("error") ||
    searchParams.get("error_code") ||
    searchParams.get("error_description");
  if (!code || verifyError) {
    return NextResponse.redirect(new URL("/login?reset_error=1", origin));
  }

  // 1. Exchange the PKCE code for a recovery-authenticated session.
  const supabase = await createClient();
  const flowId = searchParams.get("sb_flow_id");
  const { data: exchangeData, error: exchangeError } = await supabase.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined
  );
  if (exchangeError) {
    return NextResponse.redirect(new URL("/login?reset_error=1", origin));
  }

  const user = exchangeData.user;
  if (!user) {
    return NextResponse.redirect(new URL("/login?reset_error=1", origin));
  }

  // 2. Re-check the staff profile gate that proxy.ts applies everywhere else.
  const { data: profile } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", user.id)
    .maybeSingle();
  if (!profile || !profile.is_active) {
    const reason = profile ? "deactivated" : "no-profile";
    return NextResponse.redirect(new URL(`/login?error=${reason}`, origin));
  }

  return NextResponse.redirect(new URL("/reset-password", origin));
}
