// AUDIT-ONLY: invalid settlement detail route forensic (body + screenshot).
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const CASES = [
  '/financial/settlements/abc',
  '/financial/settlements/not-a-uuid',
  '/financial/settlements/%20',
  '/financial/settlements/1',
  '/financial/settlements/00000000-0000-0000-0000-000000000000',
  '/financial/settlements/123e4567-e89b-12d3-a456-426614174000',
];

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
  const out = [];
  for (const url of CASES) {
    const consoleErrors = [];
    const bad = [];
    const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 400)); };
    const onResponse = (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 150)}`); };
    page.on('console', onConsole);
    page.on('response', onResponse);
    let status = null;
    try {
      const resp = await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      status = resp ? resp.status() : null;
      await page.waitForTimeout(2500);
    } catch (e) {
      status = `NAV-ERROR ${String(e.message).slice(0, 90)}`;
    }
    const data = await page.evaluate(() => ({
      bodyText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 900),
      mainText: document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 500) ?? null,
      title: document.title,
      hasErrorDigest: /Application error|Internal Server Error|went wrong|Something went wrong|could not be found|not found/i.test(document.body.innerText),
    }));
    page.off('console', onConsole);
    page.off('response', onResponse);
    const file = await shot(page, `invalid-detail-${url.split('/').pop().replace(/[^\w-]/g, '_') || 'empty'}.png`, false);
    out.push({ url, status, ...data, consoleErrors, badResponses: bad, shot: file });
    console.log(`${url} -> HTTP ${status}\n  title=${JSON.stringify(data.title)}\n  main=${JSON.stringify(data.mainText)}\n  console=${JSON.stringify(consoleErrors)}\n  bad=${JSON.stringify(bad)}\n`);
  }
  writeJson('probe-invalid-detail-bodies.json', out);
  await browser.close();
}

main().catch((e) => { console.error('FATAL', e); process.exit(1); });
