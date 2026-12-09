import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated Supabase local runtime; not application code.
    "supabase/.temp/**",
    // Scratch/temporary files in repo root (untracked, not application code)
    "_tmp_*.cjs",
    "_tmp_*.mjs",
    "_tmp_*.js",
    "*.log",
    "*.out",
    "*.err",
    // Test directories not part of application source
    "tests/**",
    "test-artifacts/**",
    "test-results/**",
    // Supabase test infrastructure
    "supabase/tests/**",
    "supabase/seed/**",
    "supabase/migrations/**",
    "supabase/functions/**",
    // Playwright artifacts
    ".playwright-mcp/**",
    // Investigation/test scripts (not application code)
    "scripts/**",
  ]),
]);

export default eslintConfig;
