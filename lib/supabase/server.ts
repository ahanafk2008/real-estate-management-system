import { cache } from "react";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getEnv } from "@/lib/server/env";
import { createTimeoutFetch } from "@/lib/supabase/timeout-fetch";
import type { Database } from "@/lib/supabase/types";

const serverFetch = createTimeoutFetch(10_000);

export const createClient = cache(async () => {
  const cookieStore = await cookies();
  const env = getEnv();

  return createServerClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    global: {
      fetch: serverFetch,
    },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // Called from a Server Component; ignore — proxy.ts refreshes sessions on requests.
        }
      },
    },
  });
});