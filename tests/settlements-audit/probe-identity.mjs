// AUDIT-ONLY: settlement-identity collision live verification.
// BMR 307 (BMR id bef203ed-190c-46f3-a98c-752b4498d91f) was settled in one DB
// transaction together with 4 historical payments, so all 5 payments share
// payments.created_at == the settlement audit row's created_at.
import { chromium } from '@playwright/test';
import { BASE, desktopCtx, cachedCookies, login, writeJson } from './lib.mjs';

const BMR307 = 'bef203ed-190c-46f3-a98c-752b4498d91f';
const CASES = [
  { id: '77feecc7-edfb-4eb3-a39c-aec0025786ba', want: 'TRUE settlement payment (32000, DEMO settlement note)' },
  { id: 'e1642ada-5236-4b78-bd14-1358a6212e5a', want: 'NOT a settlement: installments 1-40 (128000)' },
  { id: '5b5b9465-c4a8-439d-9ff6-cdf8cfd1e2fb', want: 'NOT a settlement: booking money (50000)' },
  { id: '0b76f2c5-608a-4e68-a6fd-27cfbab2bf2b', want: 'NOT a settlement: road development (22000)' },
  { id: 'a5f3dfb9-c610-495c-8b75-6aaf7a7eccd0', want: 'NOT a settlement: registration fee (14500)' },
];

async function probe(page, url) {
  const status = { code: null };
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    status.code = resp ? resp.status() : null;
  } catch (e) {
    status.code = `NAV-ERROR ${String(e.message).slice(0, 80)}`;
  }
  await page.waitForTimeout(1200);
  const data = await page.evaluate(() => {
    const rows = Array.from(document.querySelectorAll('main dl > div')).map((d) => [
      d.querySelector('dt')?.textContent.trim(),
      d.querySelector('dd')?.textContent.trim().replace(/\s+/g, ' '),
    ]);
    return {
      path: location.pathname,
      h1: document.querySelector('main h1')?.textContent.trim() ?? null,
      subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim() ?? null,
      pairs: rows,
      hasViewSettlement: !!Array.from(document.querySelectorAll('main a')).find((a) => /View Settlement/.test(a.textContent)),
      hasSettlementBlock: /Settlement payment/.test(document.body.innerText),
      bodyHead: document.body.innerText.slice(0, 220).replace(/\s+/g, ' '),
      notFoundish: /not found|404|doesn.t exist/i.test(document.body.innerText.slice(0, 400)),
    };
  });
  return { url, status: status.code, ...data };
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

  const out = { bmr307: BMR307, cases: [] };
  // Baseline: the true settlement payment as the app lists it.
  const listLinks = await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
  out.listStatus = listLinks ? listLinks.status() : null;
  await page.waitForTimeout(1500);

  for (const c of CASES) {
    const entry = { expected: c.want, paymentId: c.id };
    entry.detail = await probe(page, `${BASE}/financial/settlements/${c.id}`);
    entry.payment = await probe(page, `${BASE}/financial/payments/${c.id}`);
    entry.edit = await probe(page, `${BASE}/financial/payments/${c.id}/edit`);
    out.cases.push(entry);
    console.log(
      `${c.id.slice(0, 8)} | settl=${entry.detail.status} ${entry.detail.h1} | payDetail=${entry.payment.status} viewSettlement=${entry.payment.hasViewSettlement} | edit=${entry.edit.status} blocked=${entry.edit.hasSettlementBlock}`
    );
  }
  writeJson('probe-identity.json', out);
  await browser.close();
}

main().catch((e) => {
  console.error('FATAL', e);
  process.exit(1);
});
