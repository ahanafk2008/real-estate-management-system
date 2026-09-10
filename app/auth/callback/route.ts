import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/server/mfa";

export const dynamic = "force-dynamic";

/**
 * Supabase OAuth callback. Supabase appends `?code=...` to the configured
 * redirect URL after the identity provider succeeds. We exchange the code
 * for a session cookie and then redirect to the SAFE same-origin `next`
 * path (/dashboard by default). safeNextPath() blocks off-origin and
 * malformed targets (https://evil.com, //evil.com, backslash/CR/LF tricks,
 * oversized values) so the redirect can never leave this app.
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = safeNextPath(searchParams.get("next") ?? "/dashboard");

  if (!code) {
    return NextResponse.redirect(new URL("/login?error=oauth", origin));
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) {
    return NextResponse.redirect(
      new URL(`/login?error=${encodeURIComponent(error.message)}`, origin),
    );
  }

  return NextResponse.redirect(new URL(next, origin));
}
