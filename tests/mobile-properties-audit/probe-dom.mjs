// One-off live DOM probe: resolve subtitle/card-count/pill selectors ground truth.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { BASE, login, mobileCtx, settle, OUT } from './lib.mjs';

const COOKIE_FILE = path.join(OUT, '_cookies.json');
const browser = await chromium.launch({ headless: false });
let cookies;
if (fs.existsSync(COOKIE_FILE)) cookies = JSON.parse(fs.readFileSync(COOKIE_FILE, 'utf8'));
else { cookies = await login(browser); fs.writeFileSync(COOKIE_FILE, JSON.stringify(cookies)); }

const ctx = await mobileCtx(browser, cookies, 390, 844);
const page = await ctx.newPage();

async function dump(url, label) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await settle(page, 'Properties');
  const info = await page.evaluate(() => {
    const main = document.querySelector('main');
    const ps = [...main.querySelectorAll('p')].slice(0, 8).map((p) => p.textContent.trim().slice(0, 60));
    const subMatch = [...main.querySelectorAll('*')].filter((el) => /plots? across/.test(el.textContent) && el.children.length <= 3).slice(0, 3).map((el) => el.tagName + ':' + el.textContent.trim().slice(0, 70));
    const cardLinks = [...main.querySelectorAll('a[href^="/properties/"]:not([href="/properties/new"])')];
    const hrefs = {};
    for (const a of cardLinks) { const k = a.getAttribute('href'); hrefs[k] = (hrefs[k] || 0) + 1; }
    const multi = Object.entries(hrefs).filter(([k, v]) => v > 1).slice(0, 3);
    const sample = cardLinks[0] ? { href: cardLinks[0].getAttribute('href'), cls: cardLinks[0].className.slice(0, 60) } : null;
    const pill = main.querySelector('[class*="pill"], [data-status], span.rounded');
    const pills = [...main.querySelectorAll('span')].filter((s) => /^(Available|Booked|Sold)$/.test(s.textContent.trim())).length;
    const pillsAny = [...main.querySelectorAll('*')].filter((el) => el.children.length <= 2 && /^(Available|Booked|Sold)$/.test(el.textContent.trim())).slice(0, 4).map((el) => el.tagName + '|' + el.className.slice(0, 50));
    return { ps, subMatch, total: cardLinks.length, multi, sample, pills, pillsAny, h1: main.querySelector('h1')?.textContent };
  });
  console.log('===', label, JSON.stringify(info, null, 1));
}

await dump(BASE + '/properties', 'grid');
await dump(BASE + '/properties?status=BOOKED', 'filter-booked');
await dump(BASE + '/properties?q=DEMO-112', 'search');

await ctx.close();
await browser.close();
