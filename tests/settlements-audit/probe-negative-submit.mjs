// AUDIT-ONLY: negative-path submit on an ineligible (COMPLETED, remaining 0)
// BMR — the server MUST reject; DB counts are compared before/after. Also
// observes duplicate-click behaviour of the Confirm dialog.
import pg from 'pg';
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const COMPLETED_BMR = 'bef203ed-190c-46f3-a98c-752b4498d91f';
const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const counts = async () => (await client.query(
  `select (select count(*)::int from public.payments) payments,
           (select count(*)::int from public.payment_allocations) allocs,
           (select count(*)::int from public.audit_logs) audits`)).rows[0];

async function main() {
  await client.connect();
  const before = await counts();
  const browser = await chromium.launch();
  let cookies = cachedCookies();
  let ctx = await desktopCtx(browser, cookies, 1440, 900);
  let page = await ctx.newPage();
  await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  if (/Sign in/i.test(await page.evaluate(() => document.body.innerText.slice(0, 200)))) {
    await ctx.close();
    cookies = await login(browser);
    ctx = await desktopCtx(browser, cookies, 1440, 900);
    page = await ctx.newPage();
  }
  const actionPosts = [];
  page.on('response', (r) => {
    if (r.request().method() === 'POST' && r.request().headers()['next-action']) actionPosts.push(r.status());
  });
  await page.goto(`${BASE}/financial/settlements/new?bmr=${COMPLETED_BMR}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  const totalDue = await page.evaluate(() => {
    const txt = document.body.innerText.replace(/\s+/g, ' ');
    const m = /Total due\s*৳([\d,.]+)/.exec(txt);
    return m ? m[1] : null;
  });
  await page.getByRole('button', { name: /Review settlement/i }).click();
  await page.waitForTimeout(800);
  const dialog = await page.evaluate(() => {
    const scope = document.querySelector('.sheet-overlay');
    return {
      open: !!scope,
      text: scope ? scope.innerText.replace(/\s+/g, ' ').slice(0, 350) : null,
      buttons: scope ? Array.from(scope.querySelectorAll('button')).map((b) => ({ t: b.textContent.trim(), d: b.disabled })) : [],
    };
  });
  const confirm = page.locator('.sheet-overlay button', { hasText: /Confirm settlement/ });
  await confirm.click();
  await confirm.click({ timeout: 1200 }).catch(() => null);
  await page.waitForTimeout(5000);
  const after = await page.evaluate(() => {
    const scope = document.querySelector('.sheet-overlay');
    return {
      overlayOpen: !!scope,
      text: scope ? scope.innerText.replace(/\s+/g, ' ').slice(0, 500) : null,
      alerts: Array.from(document.querySelectorAll('[role="alert"]')).map((e) => e.textContent.trim()).slice(0, 4),
      pageError: /couldn.t load/i.test(document.body.innerText),
    };
  });
  await shot(page, 'negative-submit-result.png', true);
  await ctx.close();
  await browser.close();
  const afterCounts = await counts();
  await client.end();
  const out = { totalDue, dialog, after, actionPosts, before, afterCounts, mutation: JSON.stringify(before) !== JSON.stringify(afterCounts) };
  console.log(JSON.stringify(out, null, 1));
  writeJson('probe-negative-submit.json', out);
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
