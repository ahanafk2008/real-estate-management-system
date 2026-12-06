// AUDIT-ONLY: settlement statement PDF for a true settlement vs a false-positive
// payment id. Generates the document only (read-only for the DB).
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const TRUE_SETTLEMENT = '25737291-9771-41ae-a1ec-86bddcbbade3'; // BMR 227
const FALSE_POSITIVE = 'e1642ada-5236-4b78-bd14-1358a6212e5a'; // BMR 307 installment payment

async function tryGenerate(page, id) {
  const consoleErrors = [];
  const onConsole = (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 250)); };
  const actionResponses = [];
  const onResp = async (r) => {
    if (r.request().method() === 'POST' && r.request().headers()['next-action']) {
      actionResponses.push({ status: r.status(), url: r.url().slice(0, 80) });
    }
  };
  page.on('console', onConsole);
  page.on('response', onResp);
  const result = { id };
  const resp = await page.goto(`${BASE}/financial/settlements/${id}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1600);
  result.pageStatus = resp ? resp.status() : null;
  result.title = await page.evaluate(() => document.querySelector('main h1')?.textContent.trim());
  await page.getByRole('button', { name: /Generate PDF/i }).first().click();
  await page.waitForTimeout(900);
  result.dialogButtons = await page.evaluate(() => {
    const scope = document.querySelector('.sheet-overlay');
    return scope ? Array.from(scope.querySelectorAll('button')).map((b) => b.textContent.trim()) : [];
  });
  const gen = page.locator('.sheet-overlay button', { hasText: /^Generate \(/ });
  await gen.click();
  // Poll for the completion state.
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(700);
    const s = await page.evaluate(() => {
      const scope = document.querySelector('.sheet-overlay');
      if (!scope) return { open: false };
      return {
        open: true,
        text: scope.innerText.replace(/\s+/g, ' ').slice(0, 400),
        download: !!Array.from(scope.querySelectorAll('button')).find((b) => /Download PDF/.test(b.textContent)),
      };
    });
    result.state = s;
    if (!s.open || s.download || /error|failed|not found/i.test(s.text || '')) break;
  }
  result.consoleErrors = consoleErrors;
  result.actionResponses = actionResponses;
  await shot(page, `pdf-${id.slice(0, 8)}.png`, false);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  page.off('console', onConsole);
  page.off('response', onResp);
  return result;
}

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
  out.push(await tryGenerate(page, TRUE_SETTLEMENT));
  out.push(await tryGenerate(page, FALSE_POSITIVE));
  for (const r of out) {
    console.log(`\n== ${r.id} ==`);
    console.log(' page:', r.pageStatus, r.title);
    console.log(' dialog buttons:', JSON.stringify(r.dialogButtons));
    console.log(' state:', JSON.stringify(r.state));
    console.log(' action responses:', JSON.stringify(r.actionResponses));
    console.log(' console errors:', JSON.stringify(r.consoleErrors));
  }
  writeJson('probe-pdf.json', out);
  await ctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
