// AUDIT-ONLY: staff session on a real settlement detail page (admin-only card).
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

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
  const detailHref = await page.evaluate(() => {
    const h = Array.from(document.querySelectorAll('main a[href*="/financial/settlements/"]'))
      .map((a) => a.getAttribute('href'))
      .find((x) => x && /^\/financial\/settlements\/[0-9a-f-]{36}$/.test(x));
    return h;
  });
  const adminView = await (async () => {
    await page.goto(BASE + detailHref, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    return page.evaluate(() => ({
      h1: document.querySelector('main h1')?.textContent.trim(),
      historyCard: document.body.innerText.includes('History'),
      auditEvents: document.body.innerText.includes('audit events'),
      pdf: !!Array.from(document.querySelectorAll('button')).find((b) => /Generate PDF/.test(b.textContent)),
    }));
  })();
  await ctx.close();
  console.log('ADMIN detail:', JSON.stringify(adminView));

  // staff
  const sctx = await desktopCtx(browser, cookies, 1440, 900);
  const spage = await sctx.newPage();
  await spage.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  await spage.getByRole('textbox', { name: 'Email' }).fill('staff@rems-dev.test');
  await spage.getByRole('textbox', { name: 'Password' }).fill('password123');
  await spage.getByRole('button', { name: 'Sign in' }).click();
  await spage.waitForTimeout(4500);
  const staff = { signedIn: !/\/login/.test(spage.url()), url: spage.url() };
  await spage.goto(BASE + detailHref, { waitUntil: 'domcontentloaded' });
  await spage.waitForTimeout(1600);
  Object.assign(staff, await spage.evaluate(() => ({
    h1: document.querySelector('main h1')?.textContent.trim(),
    subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 90),
    historyCard: document.body.innerText.includes('History'),
    auditEvents: document.body.innerText.includes('audit events'),
    pdf: !!Array.from(document.querySelectorAll('button')).find((b) => /Generate PDF/.test(b.textContent)),
    allocationRows: document.querySelectorAll('main table tbody tr').length,
  })));
  console.log('STAFF detail:', JSON.stringify(staff, null, 1));
  await shot(spage, 'staff-settlement-detail.png', true);
  writeJson('probe-staff-detail.json', { detailHref, adminView, staff });
  await sctx.close();
  await browser.close();
}
main().catch((e) => { console.error('ERR', e.message); process.exit(1); });
