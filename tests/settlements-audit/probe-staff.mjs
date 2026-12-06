// AUDIT-ONLY: staff-vs-admin live checks + confirm 404 body for a non-matched id.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const NON_MATCHED = 'ea4181e2-74d5-4388-9c46-1a9dab9b1aa8';

async function signIn(page, email) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('textbox', { name: 'Email' }).fill(email);
  await page.getByRole('textbox', { name: 'Password' }).fill('password123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForTimeout(4000);
  const url = page.url();
  if (/mfa-challenge/.test(url)) return { url, mfa: true };
  return { url, mfa: false };
}

async function main() {
  const browser = await chromium.launch();
  const out = {};
  // admin: non-matched detail body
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
  await page.goto(`${BASE}/financial/settlements/${NON_MATCHED}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1500);
  out.nonMatchedDetail = await page.evaluate(() => ({
    main: document.querySelector('main')?.innerText.replace(/\s+/g, ' ').slice(0, 120) ?? null,
    notFound: /could not be found|404/.test(document.body.innerText),
  }));
  await ctx.close();
  console.log('NON-MATCHED detail:', JSON.stringify(out.nonMatchedDetail));

  // staff session
  const sctx = await desktopCtx(browser, cookies, 1440, 900);
  const spage = await sctx.newPage();
  const signin = await signIn(spage, 'staff@rems-dev.test');
  out.staffSignin = signin;
  console.log('staff signin:', JSON.stringify(signin));
  if (!signin.mfa) {
    const results = {};
    await spage.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
    await spage.waitForTimeout(1600);
    results.list = await spage.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim(),
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim(),
      rows: document.querySelectorAll('main table tbody tr').length,
      newSettlementBtn: document.body.innerText.includes('New Settlement'),
      signedInAs: /Signed in as ([^\n]+)/.exec(document.body.innerText)?.[1] ?? null,
    }));
    const href = await spage.evaluate(() => document.querySelector('main a[href*="/financial/settlements/"]')?.getAttribute('href') ?? null);
    results.detailHref = href;
    if (href) {
      await spage.goto(BASE + href, { waitUntil: 'domcontentloaded' });
      await spage.waitForTimeout(1600);
      results.detail = await spage.evaluate(() => ({
        h1: document.querySelector('main h1')?.textContent.trim(),
        historyCard: document.body.innerText.includes('History'),
        auditEvents: document.body.innerText.includes('audit events'),
        pdfButton: !!Array.from(document.querySelectorAll('button')).find((b) => /Generate PDF/.test(b.textContent)),
      }));
      await shot(spago => spage, 'staff-detail.png').catch(() => {});
    }
    // create form reachable?
    await spage.goto(`${BASE}/financial/settlements/new`, { waitUntil: 'domcontentloaded' });
    await spage.waitForTimeout(1400);
    results.create = await spage.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim(),
      picker: !!document.querySelector('main input'),
    }));
    out.staff = results;
    console.log('STAFF:', JSON.stringify(results, null, 1));
  }
  writeJson('probe-staff.json', out);
  await sctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
