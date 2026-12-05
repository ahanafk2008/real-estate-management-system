import "server-only";

import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import { getEnv } from "@/lib/server/env";
import { createTimeoutFetch } from "@/lib/supabase/timeout-fetch";
import type { Database } from "@/lib/supabase/types";

const serviceFetch = createTimeoutFetch(10_000);

function serviceRoleKey(): string {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) {
    throw new Error("Missing required environment variable: SUPABASE_SERVICE_ROLE_KEY. Check .env.local.");
  }
  return key;
}

export function createServiceClient() {
  return createSupabaseClient<Database>(getEnv().NEXT_PUBLIC_SUPABASE_URL, serviceRoleKey(), {
    global: { fetch: serviceFetch },
    auth: { persistSession: false, autoRefreshToken: false },
  });
}