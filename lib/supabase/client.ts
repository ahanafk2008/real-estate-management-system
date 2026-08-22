import { createBrowserClient } from "@supabase/ssr";
import type { Database } from "@/lib/supabase/types";

export function createClient() {
  // Access public env vars with static keys so Next.js inlines them into the
  // browser bundle. A dynamic lookup (e.g. via lib/server/env.ts getEnv())
  // is NOT inlined and would yield undefined at runtime.
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) {
    throw new Error("Missing required environment variable: NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY. Check .env.local.");
  }
  return createBrowserClient<Database>(url, anonKey);
}