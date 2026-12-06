/**
 * G1 follow-up regression checks (no browser, no database).
 *
 * Guards the two UI defects fixed before G2 preview generation:
 *  - a NULL property price must use the locale's "price not stated" copy in
 *    the BMR link-plot picker, while a genuine zero stays ৳0;
 *  - a LEGACY_PENDING BMR must be described as having a pending historical
 *    schedule, never as having no outstanding balance / no money owed.
 *
 * Run with: node --test tests/g1-followup-regression.test.mjs
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { formatTaka } from "../utils/format.ts";
import { catalogs } from "../lib/i18n/catalog.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (relative) => readFileSync(path.join(root, relative), "utf8");

const locales = [
  ["en", "Price not stated"],
  ["bn", "মূল্য উল্লেখ করা হয়নি"],
];

for (const [locale, placeholder] of locales) {
  test(`${locale}: NULL/undefined prices use the localized placeholder`, () => {
    assert.equal(formatTaka(null, catalogs[locale].properties.priceNotStated), placeholder);
    assert.equal(formatTaka(undefined, catalogs[locale].properties.priceNotStated), placeholder);
  });

  test(`${locale}: link-plot option label uses the placeholder for NULL`, () => {
    const label = `PLOT-NULL — ${formatTaka(null, catalogs[locale].properties.priceNotStated)}`;
    assert.equal(label, `PLOT-NULL — ${placeholder}`);
  });

  test(`${locale}: a genuine zero price is still ৳0`, () => {
    assert.equal(formatTaka(0, catalogs[locale].properties.priceNotStated), "৳0");
  });

  test(`${locale}: legacy pending copy names the pending schedule`, () => {
    const block = catalogs[locale].payments.legacyPendingBlock;
    const empty = catalogs[locale].payments.legacyPendingEmpty;
    const summary = catalogs[locale].payments.legacyPendingSummary;
    assert.match(block, locale === "en" ? /historical schedule is still pending/i : /ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ/);
    assert.match(empty, locale === "en" ? /historical schedule is still pending/i : /ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ/);
    assert.match(block, locale === "en" ? /cannot be allocated/i : /পেমেন্ট বরাদ্দ করা যাবে না/);
    assert.doesNotMatch(block, /no outstanding balance|no unpaid obligations|no money is owed|balance is zero/i);
    assert.doesNotMatch(empty, /no outstanding balance|no unpaid obligations|no money is owed/i);
    assert.match(block, locale === "en" ? /not been confirmed as zero/i : /শূন্য বলে নিশ্চিত করা হয়নি/);
    assert.match(empty, locale === "en" ? /not mean the outstanding balance is zero/i : /বকেয়া ব্যালেন্স শূন্য/);
    assert.match(summary, locale === "en" ? /unavailable until/i : /পাওয়া যাবে না/);
  });
}

test("link-plot picker delegates money formatting to formatTaka", () => {
  const source = read("components/bmr/link-plot-form.tsx");
  assert.match(source, /formatTaka\(p\.price, priceNotStated\)/);
  assert.doesNotMatch(source, /Number\(p\.price\)\.toLocaleString/);
  assert.match(source, /const totalCost = property \? property\.price : null/);
  assert.match(source, /formatTaka\(totalCost, priceNotStated\)/);
});

test("payment wizard distinguishes LEGACY_PENDING from a fully paid BMR", () => {
  const source = read("components/payment/record-wizard.tsx");
  assert.match(source, /initial\.scheduleSource === "LEGACY_PENDING"/);
  assert.match(
    source,
    /const hasNoOutstandingBalance = initial\.targets\.length === 0 && !isLegacyPending/
  );
  assert.match(source, /messages\.payments\.legacyPendingBlock/);
  assert.match(source, /messages\.payments\.legacyPendingEmpty/);
  assert.match(source, /messages\.payments\.legacyPendingSummary/);
});
