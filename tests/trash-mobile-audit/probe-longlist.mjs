// Long scrolling list probe: 24 temporary UI-only deleted_records fixtures
// (removed afterwards) to exercise the action menu inside a long list.
import { login, withPage, gotoTrash, open, OUT, SHOTS, fs, path, CARDS, CARD_KEBAB } from './lib.mjs';
import { execFileSync } from 'node:child_process';

const dbFile = path.join(OUT, 'db.mjs');
const run = (cmd) => JSON.parse(execFileSync('node', [dbFile, cmd], { encoding: 'utf8' }).trim());

const browser = await open();
const cookies = await login(browser);
const out = {};

try {
  out.seed = run('seed');
  console.log('seed', JSON.stringify(out.seed));

  for (const w of [320, 390]) {
    const h = w === 320 ? 568 : 844;
    out[w] = await withPage(browser, cookies, w, h, async (page) => {
      await gotoTrash(page);
      const cards = page.locator(CARDS);
      const count = await cards.count();
      const docH = await page.evaluate(() => document.documentElement.scrollHeight);
      const docOf = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
      const inner = await page.locator('main *').evaluateAll((els) => Math.max(0, ...els.map((e) => e.scrollWidth - e.clientWidth)));
      const kebabs = page.locator(CARD_KEBAB);
      const kn = await kebabs.count();
      const rows = [];
      for (const i of [0, Math.floor(kn / 2), kn - 2, kn - 1]) {
        const trig = kebabs.nth(i);
        await trig.scrollIntoViewIfNeeded();
        await page.waitForTimeout(120);
        const tb = await trig.boundingBox();
        await trig.click();
        const menu = page.locator('[role="menu"]:visible');
        await menu.waitFor({ state: 'visible', timeout: 5000 });
        const mb = await menu.boundingBox();
        const menuCount = await menu.count();
        rows.push({
          i,
          trigTop: tb ? Math.round(tb.y) : null,
          menu: mb ? { x: Math.round(mb.x), y: Math.round(mb.y), right: Math.round(mb.x + mb.width), bottom: Math.round(mb.y + mb.height), w: Math.round(mb.width), h: Math.round(mb.height) } : null,
          menusOnPage: menuCount,
          containedX: mb ? mb.x >= -0.5 && mb.x + mb.width <= w + 0.5 : false,
          containedY: mb ? mb.y >= -0.5 && mb.y + mb.height <= h + 0.5 : false,
          anchoredRight: mb && tb ? Math.abs(mb.x + mb.width - (tb.x + tb.width)) <= 2 : false,
        });
        await page.keyboard.press('Escape');
        await page.waitForTimeout(120);
      }
      // scroll-follow / dismiss behaviour: open on row 0, scroll far down
      await kebabs.first().scrollIntoViewIfNeeded();
      await kebabs.first().click();
      await page.locator('[role="menu"]:visible').waitFor({ state: 'visible', timeout: 5000 });
      await page.evaluate(() => window.scrollBy(0, 1500));
      await page.waitForTimeout(300);
      const afterScroll = await page.evaluate(() => ({
        menus: document.querySelectorAll('[role="menu"]').length,
        doc: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      }));
      const menuAfter = page.locator('[role="menu"]:visible');
      const mbAfter = (await menuAfter.count()) ? await menuAfter.boundingBox() : null;
      if (w === 320) await page.screenshot({ path: path.join(SHOTS, 'longlist-320.png') });
      if (mbAfter) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(120);
      }
      return {
        cards: count, docH, docOf, inner,
        menus: rows,
        afterScroll: {
          ...afterScroll,
          menuVisible: mbAfter ? { y: Math.round(mbAfter.y), bottom: Math.round(mbAfter.y + mbAfter.height) } : null,
          contained: mbAfter ? mbAfter.y >= -0.5 && mbAfter.y + mbAfter.height <= h + 0.5 : null,
        },
      };
    });
    console.log(`longlist ${w}:`, JSON.stringify(out[w], null, 1));
  }
} finally {
  out.cleanup = run('cleanup');
  console.log('cleanup', JSON.stringify(out.cleanup));
  fs.writeFileSync(path.join(OUT, 'longlist.json'), JSON.stringify(out, null, 1));
  await browser.close();
}