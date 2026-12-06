import { chromium } from '@playwright/test';

const BASE = 'http://localhost:3000';

async function staffLogin(page) {
  await page.goto(BASE + '/login');
  await page.fill('input[name="email"]', 'staff@rems-dev.test');
  await page.fill('input[name="password"]', 'password123');
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/dashboard/, { timeout: 60000 });
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 320, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
await staffLogin(page);

// 1. Activity inner=197 — which element?
await page.goto(BASE + '/account?section=activity');
await page.waitForLoadState('domcontentloaded');
await page.locator('main h1').waitFor({ timeout: 15000 });
const offenders = await page.locator('main *').evaluateAll((els) => els.map((el) => ({ over: el.scrollWidth - el.clientWidth, tag: el.tagName, cls: (el.className?.baseVal ?? el.className ?? '').toString().slice(0, 160), text: (el.textContent || '').trim().slice(0, 80).replace(/\s+/g, ' ') })).filter((x) => x.over > 1).slice(0, 20));
console.log('ACTIVITY OFFENDERS @320:', JSON.stringify(offenders, null, 1));
// full control list on activity (only 1 ctl shown before - check scrollable area?)
const actl = await page.locator('main a:visible, main button:visible').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return `${(el.textContent || '').trim().slice(0,30)} => ${Math.round(r.width)}x${Math.round(r.height)}`; }));
console.log('ACTIVITY CTLS:', JSON.stringify(actl));
// timeline rows geometry
const rows = await page.locator('main ol li').evaluateAll((els) => els.slice(0,5).map((el) => { const r = el.getBoundingClientRect(); return `li w=${Math.round(r.width)} scrollW=${el.scrollWidth} clientW=${el.clientWidth} text=${(el.textContent||'').trim().slice(0,60)}`; }));
console.log('ROWS:', JSON.stringify(rows, null, 1));

// 2. notifications page has NO visible toggles? check content
await page.goto(BASE + '/settings/notifications');
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(1500);
const notifHtml = await page.locator('main').evaluate((el) => el.innerHTML.slice(0, 1500));
console.log('NOTIF HTML:', notifHtml.slice(0, 1500));
const notifCtl = await page.locator('main a:visible, main button:visible, main input:visible, main label:visible').evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return `${el.tagName}.${(el.className?.baseVal ?? el.className ?? '').toString().slice(0,60)} "${(el.textContent||'').trim().slice(0,40)}" => ${Math.round(r.width)}x${Math.round(r.height)} @(${Math.round(r.left)},${Math.round(r.top)})`; }));
console.log('NOTIF CTLS:', JSON.stringify(notifCtl, null, 1));

// 3. /settings @1280 inner=67 — which element?
await page.goto(BASE + '/settings');
await page.setViewportSize({ width: 1280, height: 800 });
await page.waitForLoadState('domcontentloaded');
await page.waitForTimeout(800);
const off2 = await page.locator('main *').evaluateAll((els) => els.map((el) => ({ over: el.scrollWidth - el.clientWidth, tag: el.tagName, cls: (el.className?.baseVal ?? el.className ?? '').toString().slice(0, 160), text: (el.textContent || '').trim().slice(0, 80).replace(/\s+/g, ' ') })).filter((x) => x.over > 1).slice(0, 20));
console.log('SETTINGS-1280 OFFENDERS:', JSON.stringify(off2, null, 1));

await ctx.close();
await browser.close();
console.log('DONE2');
