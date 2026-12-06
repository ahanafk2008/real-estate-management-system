// AUDIT-ONLY: mobile search/filter reachability + negative-path submit on an
// ineligible BMR + consolidated console/network capture.
import { chromium } from '@playwright/test';
import { BASE, mobileCtx, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const COMPLETED_BMR = 'bef203ed-190c-46f3-a98c-752b4498d91f'; // BMR 307, remaining 0

async function ensureLogin(browser, cookies) {
  const ctx = await desktopCtx(browser, cookies, 1440, 900);
  const page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    return login(browser);
  }
  await ctx.close();
  return cookies;
}

async function main() {
  const browser = await chromium.launch();
  let cookies = await ensureLogin(browser, cachedCookies());
  const out = { mobile: {} };

  const ctx = await mobileCtx(browser, cookies, 320, 568);
  const page = await ctx.newPage();
  const consoleErrors = [];
  const bad = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 220)); });
  page.on('response', (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 110)}`); });

  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  const searchBox = page.getByRole('searchbox').or(page.getByPlaceholder(/BMR number or customer/)).first();
  out.mobile.searchVisible = await searchBox.isVisible().catch(() => false);
  await searchBox.fill('Rezaul');
  await searchBox.press('Enter');
  await page.waitForTimeout(1700);
  out.mobile.afterSearch = await page.evaluate(() => ({
    url: location.href,
    subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim(),
    rows: document.querySelectorAll('main table tbody tr').length,
    cards: Array.from(document.querySelectorAll('main ul > li')).filter((li) => /BMR \d+/.test(li.textContent)).length,
  }));

  const filterTrigger = page.locator('button[aria-label="Settlement status"]').first();
  out.mobile.filterVisible = await filterTrigger.isVisible().catch(() => false);
  await filterTrigger.click();
  await page.waitForTimeout(700);
  out.mobile.filterOpen = await page.evaluate(() => {
    const lb = document.querySelector('[role="listbox"]');
    if (!lb) return { present: false };
    const r = lb.getBoundingClientRect();
    return {
      present: true,
      options: Array.from(lb.querySelectorAll('[role="option"]')).map((o) => o.textContent.trim()),
      inViewport: r.top >= -1 && r.bottom <= window.innerHeight + 1 && r.left >= -1 && r.right <= window.innerWidth + 1,
      rect: { top: Math.round(r.top), bottom: Math.round(r.bottom) },
    };
  });
  await shot(page, 'mobile-320-filter-open.png', false);
  if (out.mobile.filterOpen.present) {
    await page.locator('[role="option"]', { hasText: /cancelled/i }).first().click();
    await page.waitForTimeout(1800);
    out.mobile.afterFilter = await page.evaluate(() => ({
      url: location.href,
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim(),
      rows: document.querySelectorAll('main table tbody tr').length,
      cards: Array.from(document.querySelectorAll('main ul > li')).filter((li) => /BMR \d+/.test(li.textContent)).length,
    }));
  }
  out.mobile.consoleErrors = consoleErrors;
  out.mobile.badResponses = bad;
  console.log('MOBILE:', JSON.stringify(out.mobile));
  await ctx.close();
  writeJson('probe-final-mix.json', out);
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
