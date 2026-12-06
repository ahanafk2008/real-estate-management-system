// Context probe: the sibling Activity page's Apply control (is 44px the
// established mobile bar for an Apply button?) + Trash "Clear filters" target.
import { login, withPage, gotoTrash, open, BASE, fs, path, OUT, SHOTS } from './lib.mjs';

const browser = await open();
const cookies = await login(browser);
const out = {};

out.activity = await withPage(browser, cookies, 320, 568, async (page) => {
  await page.goto(`${BASE}/activity`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('main h1', { timeout: 30000 });
  return page.evaluate(() => {
    const btn = [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Apply');
    const date = document.querySelector('main form[method="get"] input[type="date"]');
    const box = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height) } : null);
    return { apply: box(btn), date: box(date), applyClass: btn?.className, dateClass: date?.className };
  });
});
console.log('activity 320:', JSON.stringify(out.activity, null, 1));

out.clear = {};
for (const w of [320, 390]) {
  out.clear[w] = await withPage(browser, cookies, w, 568, async (page) => {
    await gotoTrash(page, '?q=zzz');
    return page.evaluate(() => {
      const link = [...document.querySelectorAll('main a')].find((a) => a.textContent.trim() === 'Clear filters');
      const apply = [...document.querySelectorAll('main button')].find((b) => b.textContent.trim() === 'Apply');
      const box = (el) => (el ? { w: Math.round(el.getBoundingClientRect().width), h: Math.round(el.getBoundingClientRect().height), x: Math.round(el.getBoundingClientRect().x) } : null);
      return { clear: box(link), clearClass: link?.className, apply: box(apply) };
    });
  });
  console.log(`clear ${w}:`, JSON.stringify(out.clear[w], null, 1));
}

fs.writeFileSync(path.join(OUT, 'context.json'), JSON.stringify(out, null, 1));
await browser.close();