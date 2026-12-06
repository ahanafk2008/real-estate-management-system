// AUDIT-ONLY: settlements search-by-name + create form for a COMPLETED BMR.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const COMPLETED_BMR = 'bef203ed-190c-46f3-a98c-752b4498d91f'; // BMR 307 COMPLETED

async function main() {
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
  const out = { search: {} };
  for (const q of ['Rezaul', 'Mahmuda Khatun', 'Tasnim', 'zzz-nobody']) {
    await page.goto(`${BASE}/financial/settlements?q=${encodeURIComponent(q)}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const s = await page.evaluate(() => ({
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim(),
      rows: Array.from(document.querySelectorAll('main table tbody tr')).map((tr) => tr.innerText.replace(/\s+/g, ' ').slice(0, 70)),
      empty: document.body.innerText.includes('No matching settlements'),
    }));
    out.search[q] = s;
    console.log(`SEARCH "${q}" -> ${s.subtitle} | rows=${s.rows.length} | emptyState=${s.empty} | ${JSON.stringify(s.rows.slice(0, 3))}`);
  }

  const r3 = await page.goto(`${BASE}/financial/settlements/new?bmr=${COMPLETED_BMR}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1800);
  out.completedForm = await page.evaluate(() => ({
    h1: document.querySelector('main h1')?.textContent.trim(),
    body: document.body.innerText.replace(/\s+/g, ' ').slice(0, 700),
    reviewDisabled: (() => {
      const b = Array.from(document.querySelectorAll('button')).find((x) => /Review settlement/.test(x.textContent));
      return b ? b.disabled : null;
    })(),
    reviewExists: !!Array.from(document.querySelectorAll('button')).find((x) => /Review settlement/.test(x.textContent)),
  }));
  console.log('COMPLETED-BMR form: HTTP', r3 ? r3.status() : null, '| review exists =', out.completedForm.reviewExists, '| disabled =', out.completedForm.reviewDisabled);
  console.log('  body:', out.completedForm.body.slice(0, 420));
  await shot(page, 'new-form-completed-bmr.png', true);
  writeJson('probe-search-form.json', out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
