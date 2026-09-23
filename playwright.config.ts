import { defineConfig } from '@playwright/test';

/**
 * Minimal root-level Playwright configuration for the settlement-search
 * browser spec (tests/settlements-search.spec.ts). Chromium only; the app must
 * already be running. The admin suite inside the spec is intentionally skipped
 * (MFA is required) and must stay skipped.
 */
export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.spec\.ts/,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'off',
  },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
  ],
});
