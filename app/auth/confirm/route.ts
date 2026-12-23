import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getRequestOrigin } from "@/lib/server/app-origin";

export const dynamic = "force-dynamic";

/**
 * Signup email-confirmation entry point.
 *
 * The emailed confirmation link (issued by supabase.auth.signUp with this
 * route as emailRedirectTo) arrives as `{origin}/auth/confirm?code=...`
 * where `code` is Supabase's own short-lived PKCE one-time code proving
 * control of the email address — the same mechanism the forgot-password flow
 * uses (/auth/reset-password).
 *
 * We exchange the code — which marks the email confirmed — then sign out so
 * the confirmation session never becomes a full login, and redirect to
 * /login with a UI-only status flag so the user signs in normally. All
 * error paths (missing code, expired/invalid/used link, or GoTrue error
 * params) return to /login with a UI-only flag that carries no secrets and
 * grants nothing.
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
    return NextResponse.redirect(new URL("/login?confirm_error=1", origin));
  }

  // 1. Exchange the PKCE code — Supabase marks the email confirmed here.
  const supabase = await createClient();
  const flowId = searchParams.get("sb_flow_id");
  const { error: exchangeError } = await supabase.auth.exchangeCodeForSession(
    code,
    flowId ? { flowId } : undefined
  );
  if (exchangeError) {
    return NextResponse.redirect(new URL("/login?confirm_error=1", origin));
  }

  // 2. The confirmation exchange established a session cookie; sign out so
  // the user explicitly signs in with their credentials next ("Check your
  // email" -> confirm -> sign in) instead of being silently logged in.
  // scope: "local" ends only this device's confirmation session. GoTrue's default
  // ("global") would sign out every device on the account.
  await supabase.auth.signOut({ scope: "local" });

  return NextResponse.redirect(new URL("/login?confirmed=1", origin));
}