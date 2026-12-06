// AUDIT-ONLY: scrape settlement detail pages and compare with ledger + payment
// + allocation + refund rows from the DB.
import fs from 'node:fs';
import pg from 'pg';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login, writeJson, shot } from './lib.mjs';

const client = new pg.Client({
  host: '127.0.0.1', port: 54998, user: 'postgres', password: 'postgres', database: 'postgres',
});
const sql = (t, p) => client.query(t, p).then((r) => r.rows);
const num = (s) => Number(String(s || '').replace(/[^0-9.]/g, ''));

const PAGES = {
  'BMR 227 (active, largest)': '25737291-9771-41ae-a1ec-86bddcbbade3',
  'BMR 218 (cancelled)': '2385e0ac-a714-4f42-b5bc-fa87895c94e5',
  'BMR 243 (active, refunds)': '168078c2-1911-4418-9a07-f0dd24da553f',
};

async function main() {
  await client.connect();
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
  const report = {};
  for (const [label, id] of Object.entries(PAGES)) {
    await page.goto(`${BASE}/financial/settlements/${id}`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(1600);
    const ui = await page.evaluate(() => {
      const text = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : null);
      const cards = Array.from(document.querySelectorAll('main [class*="rounded-lg"][class*="border"]'));
      const summary = cards.slice(0, 3).map((c) => c.innerText.replace(/\s+/g, ' ').slice(0, 200));
      const dl = Array.from(document.querySelectorAll('main dl > div')).map((d) => [
        text(d.querySelector('dt')), text(d.querySelector('dd')),
      ]);
      const tables = Array.from(document.querySelectorAll('main table')).map((t) => ({
        headers: Array.from(t.querySelectorAll('thead th')).map((th) => text(th)),
        rows: Array.from(t.querySelectorAll('tbody tr')).map((tr) =>
          Array.from(tr.querySelectorAll('td')).map((td) => text(td))),
      }));
      return {
        h1: text(document.querySelector('main h1')),
        subtitle: text(document.querySelector('main h1')?.parentElement?.querySelector('p')),
        cards: summary,
        dl,
        tables,
      };
    });
    const db = {};
    const payment = (await sql(`select id, bmr_id, amount, status, payment_date, method, notes from public.payments where id = $1`, [id]))[0];
    db.payment = payment ? { ...payment, amount: Number(payment.amount) } : null;
    const ledger = (await sql(`select bmr_status, total_payable, total_paid, remaining from public.v_bmr_ledger where bmr_id = $1`, [payment.bmr_id]))[0];
    db.ledger = ledger ? { bmr_status: ledger.bmr_status, total_payable: Number(ledger.total_payable), total_paid: Number(ledger.total_paid), remaining: Number(ledger.remaining) } : null;
    const allocs = await sql(`select allocation_type, status, amount from public.payment_allocations where payment_id = $1 order by created_at`, [id]);
    db.allocations = { count: allocs.length, active: allocs.filter((a) => a.status === 'ACTIVE').length, reversed: allocs.filter((a) => a.status === 'REVERSED').length, sum: allocs.reduce((s, a) => s + Number(a.amount), 0) };
    const refunds = await sql(`select status, sum(amount)::numeric(14,2) as total from public.refunds where payment_id = $1 group by status`, [id]);
    db.refunds = refunds.map((r) => ({ status: r.status, total: Number(r.total) }));
    const net = (await sql(`select net_received from public.v_payment_refunds where payment_id = $1`, [id]))[0];
    db.netReceived = net ? Number(net.net_received) : null;
    report[label] = { id, ui, db };
    await shot(page, `detail-verify-${id.slice(0, 8)}.png`, true);
    const detail = Object.fromEntries((ui.dl || []).map(([k, v]) => [k, v]));
    console.log('==', label, id);
    console.log('  UI h1/sub:', ui.h1, '|', ui.subtitle);
    console.log('  UI dl:', JSON.stringify(detail));
    console.log('  UI tables:', JSON.stringify(ui.tables.map((t) => ({ h: t.headers, n: t.rows.length, first: t.rows[0], last: t.rows[t.rows.length - 1] }))));
    console.log('  DB payment:', JSON.stringify(db.payment));
    console.log('  DB ledger:', JSON.stringify(db.ledger));
    console.log('  DB allocs:', JSON.stringify(db.allocations), 'refunds:', JSON.stringify(db.refunds), 'netReceived:', db.netReceived);
  }
  writeJson('probe-detail-scrape.json', report);
  await ctx.close();
  await browser.close();
  await client.end();
}
main().catch(async (e) => { console.error('ERR', e.message); try { await client.end(); } catch {} process.exit(1); });
