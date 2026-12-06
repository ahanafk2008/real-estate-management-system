// Batch 4J — STAFF populated-QA smoke script (development only).
//
// Purpose: drive the real application as the existing repo-documented dev STAFF account and record
// what that account actually sees, so batch 4J's claims are reproducible rather than asserted.
// It does NOT mutate anything: no writes to the app, no DB writes, no auth changes, no MFA bypass.
// STAFF is not MFA-enforced, so a plain /login flow is sufficient (ADMIN, which IS MFA-enforced, is
// deliberately never touched here — see tests/batch4j/REPORT.md §20).
//
// Usage:  node tests/batch4j/staff-qa.mjs
// Outputs: tests/batch4j/staff-browser-smoke.json + tests/batch4j/screens/*.png
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.env.REMS_BASE_URL ?? "http://localhost:3000";
// Dev-only fixture account already documented in the repo (see tests/batch4h/bmr-count.mjs).
const EMAIL = "staff@rems-dev.test";
const PASSWORD = process.env.REMS_DEV_STAFF_PASSWORD ?? "password123";

// Dev-only id of an ADMIN-owned BMR, used purely to demonstrate row-level isolation for STAFF.
const ADMIN_OWNED_BMR = "0dedbafb-1a51-46bf-8de1-a3ef4af90ff2";

const ROUTES = [
  ["/dashboard", "dashboard"],
  ["/customers", "customers"],
  ["/bmrs", "bmrs"],
  [`/bmrs/${ADMIN_OWNED_BMR}`, "bmr-detail-admin-owned"],
  ["/financial/payments", "financial-payments"],
  ["/financial/installments", "financial-installments"],
  ["/financial/dev-charges", "financial-dev-charges"],
  ["/financial/registration-charges", "financial-registration-charges"],
  ["/financial/refunds", "financial-refunds"],
  ["/financial/settlements", "financial-settlements"],
  ["/land-registration", "land-registration"],
  ["/documents", "documents"],
  ["/search", "search"],
];

const OUT_DIR = fileURLToPath(new URL("./screens/", import.meta.url));
mkdirSync(OUT_DIR, { recursive: true });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });

const errors = [];
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});
page.on("pageerror", (e) => errors.push(`pageerror: ${String(e)}`));

// ---- sign in through the real UI (no bypass) ----
await page.goto(`${BASE}/login`, { waitUntil: "domcontentloaded" });
await page.getByRole("textbox", { name: "Email" }).fill(EMAIL);
await page.getByRole("textbox", { name: "Password" }).fill(PASSWORD);
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL("**/dashboard", { timeout: 20000 });
console.log(`signed in as ${EMAIL} -> ${page.url()}`);

const results = [];
for (const [route, slug] of ROUTES) {
  const before = errors.length;
  await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);

  const h1 = await page.locator("h1").first().innerText().catch(() => null);
  const h1Count = await page.locator("h1").count();
  let text;
  try {
    text = (await page.locator("main").first().innerText({ timeout: 5000 })).replace(/\s+/g, " ").trim();
  } catch {
    text = "";
  }

  const shot = `screens/staff-${slug}.png`;
  await page.screenshot({ path: join(OUT_DIR, `staff-${slug}.png`), fullPage: false });

  results.push({
    route,
    finalUrl: page.url(),
    h1,
    h1Count,
    emptyState: /no (customers|payments|bmr accounts|installments|development charges|registration charges|refunds|settlements)/i.test(
      text,
    ),
    excerpt: text.slice(0, 220),
    screenshot: shot,
    newConsoleErrors: errors.length - before,
  });
  console.log(`${route.padEnd(42)} -> ${page.url()}`);
}

const payload = {
  batch: "4J",
  account: EMAIL,
  baseUrl: BASE,
  generatedBy: "tests/batch4j/staff-qa.mjs",
  note: "Empty states are expected: the STAFF-owned dataset could not be created (see REPORT.md §6).",
  consoleErrorsTotal: errors.length,
  errors,
  routes: results,
};
writeFileSync(new URL("./staff-browser-smoke.json", import.meta.url), JSON.stringify(payload, null, 2));
console.log(`\nconsole/page errors: ${errors.length}`);
for (const e of errors) console.log(`  ${e.slice(0, 160)}`);
console.log(`wrote tests/batch4j/staff-browser-smoke.json and ${results.length} screenshots`);

await browser.close();
