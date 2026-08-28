import { headers } from "next/headers";

/**
 * Absolute origin used for OAuth/email redirects. Prefers the canonical
 * deployed URL (NEXT_PUBLIC_APP_URL), falls back to the incoming request
 * headers. This MUST be the application origin — pointing Supabase redirects
 * at the Supabase API origin (NEXT_PUBLIC_SUPABASE_URL) sends the browser to
 * the Kong gateway, which has no /auth/* routes.
 */
export async function getAppOrigin(): Promise<string> {
  const configured = process.env.NEXT_PUBLIC_APP_URL;
  if (configured) return configured.replace(/\/+$/, "");
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "http";
  return `${proto}://${host}`;
}
