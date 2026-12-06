// AUDIT-ONLY: false-positive settlement identity pages (read-only inspection).
import pg from 'pg';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);

const FALSE_POSITIVES = [
  { id: 'e1642ada-5236-4b78-bd14-1358a6212e5a', note: 'BMR 307 installment payment 128000 (NOT settlement)' },
  { id: 'a6a62d7e-c426-40a1-b4dd-535eeefe11cd', note: 'BMR 218 booking payment 45000 (NOT settlement; BMR reopened)' },
];

async function main() {
  await client.connect();
  const refunds = await sql(`
    select b.bmr_number, p.id as payment_id, p.notes, r.amount, r.status
      from public.refunds r
      join public.payments p on p.id = r.payment_id
      join public.bmr_accounts b on b.id = p.bmr_id
     where exists (select 1 from public.audit_logs a
                    where a.entity_type='bmr_accounts' and a.action='STATUS_CHANGE'
                      and a.summary='early settlement completed'
                      and a.entity_id = p.bmr_id and a.created_at = p.created_at)
     order by b.bmr_number`);
  console.log('refunds on identity-matching payments:', refunds.length);
  for (const r of refunds) console.log(`  BMR ${r.bmr_number} pay=${r.payment_id.slice(0, 8)} refund=${r.amount} ${r.status} notes=${JSON.stringify((r.notes || '').slice(0, 40))}`);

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
  const out = { falsePositives: [] };
  for (const fp of FALSE_POSITIVES) {
    const r = await page.goto(`${BASE}/financial/settlements/${fp.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1500);
    const data = await page.evaluate(() => {
      const dl = Object.fromEntries(Array.from(document.querySelectorAll('main dl > div')).map((d) => [
        d.querySelector('dt')?.textContent.trim(), d.querySelector('dd')?.textContent.trim().replace(/\s+/g, ' '),
      ]));
      return {
        h1: document.querySelector('main h1')?.textContent.trim(),
        subtitle: document.querySelector('main h1')?.parentElement?.querySelector('p')?.textContent.trim().replace(/\s+/g, ' '),
        dl,
        bodyHead: document.body.innerText.replace(/\s+/g, ' ').slice(0, 350),
      };
    });
    out.falsePositives.push({ ...fp, status: r ? r.status() : null, ...data });
    await shot(page, `false-positive-${fp.id.slice(0, 8)}.png`, true);
    console.log(`\nFP ${fp.note} -> HTTP ${r ? r.status() : null}`);
    console.log('  h1:', data.h1, '| subtitle:', data.subtitle);
    console.log('  dl:', JSON.stringify(data.dl));

    await page.goto(`${BASE}/financial/payments/${fp.id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1400);
    const pay = await page.evaluate(() => ({
      viewSettlement: Array.from(document.querySelectorAll('main a')).some((a) => /View Settlement/.test(a.textContent)),
      rows: Object.fromEntries(Array.from(document.querySelectorAll('main dl > div')).map((d) => [
        d.querySelector('dt')?.textContent.trim(), d.querySelector('dd')?.textContent.trim().replace(/\s+/g, ' '),
      ])),
      buttons: Array.from(document.querySelectorAll('main button')).map((b) => b.textContent.trim()).slice(0, 10),
    }));
    console.log('  payment page: viewSettlement=', pay.viewSettlement, '| status=', pay.rows['Status'], '| amount=', pay.rows['Amount'], '| buttons=', JSON.stringify(pay.buttons));
    out.falsePositives[out.falsePositives.length - 1].paymentPage = pay;
  }
  writeJson('probe-fp.json', out);
  await ctx.close();
  await browser.close();
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
