// Dump the raw server-action response for a true settlement to inspect the payload.
import fs from 'node:fs';
import { chromium } from '@playwright/test';
import { BASE, OUT, desktopCtx, cachedCookies, login } from './lib.mjs';

const ACTION_ID = '40d5006ee4138a2ec1072431119ffbe1173bc841c2';
const ID = process.argv[2] || '77feecc7-edfb-4eb3-a39c-aec0025786ba';

const browser = await chromium.launch();
let cookies = cachedCookies();
let ctx = await desktopCtx(browser, cookies, 1440, 900);
let page = await ctx.newPage();
await page.goto(`${BASE}/financial/settlements`, { waitUntil: 'domcontentloaded' });
if (/Sign in/i.test((await page.evaluate(() => document.body.innerText)).slice(0, 200))) {
  await ctx.close();
  cookies = await login(browser);
  ctx = await desktopCtx(browser, cookies, 1440, 900);
  page = await ctx.newPage();
}
const r = await ctx.request.post(`${BASE}/financial/settlements/${ID}`, {
  headers: { 'Next-Action': ACTION_ID, 'Content-Type': 'text/plain;charset=UTF-8' },
  data: JSON.stringify([{ settlementPaymentId: ID, sections: ['settlement', 'financial', 'allocations', 'refunds', 'audit'] }]),
  failOnStatusCode: false,
});
const text = await r.text();
fs.writeFileSync(`${OUT}/action-raw-${ID.slice(0, 8)}.txt`, text);
console.log('HTTP', r.status(), 'bytes', text.length);
console.log('HEAD:', text.slice(0, 200));
console.log('TAIL:', text.slice(-200));
console.log('has base64 key:', text.includes('base64'), '| has filename:', text.includes('filename'), '| notFound:', text.includes('Settlement not found'));
const m = text.match(/"base64":"([^"]+)"/);
console.log('regex match len:', m ? m[1].length : null);
await ctx.close();
await browser.close();
