// D5 action menu probe: containment, anchoring, flip, dismissal.
import { login, withPage, gotoTrash, open, OUT, SHOTS, fs, path, CARD_KEBAB } from './lib.mjs';

const browser = await open();
const cookies = await login(browser);
const out = {};

out.structure = await withPage(browser, cookies, 390, 844, async (page) => {
  await gotoTrash(page);
  return page.evaluate(() => {
    const paths = {};
    for (const sel of ['main ul > li', 'main ul.divide-y > li', 'main table']) {
      paths[sel] = document.querySelectorAll(sel).length;
    }
    return paths;
  });
});
console.log('structure', JSON.stringify(out.structure));

async function probeMenu(page, w, h) {
  await gotoTrash(page);
  const res = [];
  const kebabs = page.locator(CARD_KEBAB);
  const n = await kebabs.count();
  for (let i = 0; i < n; i++) {
    const trig = kebabs.nth(i);
    await trig.scrollIntoViewIfNeeded();
    await page.waitForTimeout(120);
    const tb = await trig.boundingBox();
    await trig.click();
    const menu = page.locator('[role="menu"]:visible');
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    const mb = await menu.boundingBox();
    const doc1 = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    const items = await menu.locator('button[role="menuitem"]').evaluateAll((els) => els.map((e) => e.textContent.trim()));
    const itemBoxes = await menu.locator('button[role="menuitem"]').evaluateAll((els) =>
      els.map((e) => { const r = e.getBoundingClientRect(); return { h: Math.round(r.height) }; })
    );
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const escClosed = (await page.locator('[role="menu"]:visible').count()) === 0;
    await trig.click();
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    await page.mouse.click(4, Math.round(h / 2));
    await page.waitForTimeout(150);
    const outClosed = (await page.locator('[role="menu"]:visible').count()) === 0;
    res.push({
      i,
      trigTop: tb ? Math.round(tb.y) : null,
      trigBottom: tb ? Math.round(tb.y + tb.height) : null,
      menu: mb ? { x: Math.round(mb.x), y: Math.round(mb.y), w: Math.round(mb.width), h: Math.round(mb.height), right: Math.round(mb.x + mb.width), bottom: Math.round(mb.y + mb.height) } : null,
      containedX: mb ? mb.x >= -0.5 && mb.x + mb.width <= w + 0.5 : false,
      containedY: mb ? mb.y >= -0.5 && mb.y + mb.height <= h + 0.5 : false,
      anchoredRight: mb && tb ? Math.abs(mb.x + mb.width - (tb.x + tb.width)) <= 2 : false,
      placement: mb && tb ? (mb.y >= tb.y + tb.height - 2 ? 'bottom' : 'top') : null,
      docOverflow: doc1,
      items,
      itemBoxes,
      escClosed,
      outClosed,
    });
  }
  await kebabs.first().scrollIntoViewIfNeeded();
  await kebabs.first().click();
  await page.locator('[role="menu"]:visible').waitFor({ state: 'visible', timeout: 5000 });
  if (w === 320 || w === 390) await page.screenshot({ path: path.join(SHOTS, `menu-${w}.png`) });
  await page.keyboard.press('Escape');
  return res;
}

out.menu = {};
for (const w of [320, 390, 440]) {
  const h = w === 320 ? 568 : 844;
  out.menu[w] = await withPage(browser, cookies, w, h, (page) => probeMenu(page, w, h));
  console.log(`menu ${w}:`, JSON.stringify(out.menu[w], null, 1));
}

out.edges = {};
for (const w of [320, 390]) {
  out.edges[w] = await withPage(browser, cookies, w, 568, async (page) => {
    await gotoTrash(page);
    const kebabs = page.locator(CARD_KEBAB);
    const n = await kebabs.count();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await page.waitForTimeout(250);
    const last = kebabs.nth(n - 1);
    const lb = await last.boundingBox();
    await last.click();
    const menu = page.locator('[role="menu"]:visible');
    await menu.waitFor({ state: 'visible', timeout: 5000 });
    const mb = await menu.boundingBox();
    const bottom = {
      trig: lb ? { top: Math.round(lb.y), bottom: Math.round(lb.y + lb.height) } : null,
      menu: mb ? { y: Math.round(mb.y), bottom: Math.round(mb.y + mb.height), x: Math.round(mb.x), right: Math.round(mb.x + mb.width) } : null,
      placement: mb && lb ? (mb.y >= lb.y + lb.height - 2 ? 'bottom' : 'top') : null,
      containedY: mb ? mb.y >= -0.5 && mb.y + mb.height <= 568 + 0.5 : false,
      containedX: mb ? mb.x >= -0.5 && mb.x + mb.width <= w + 0.5 : false,
    };
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    const first = kebabs.first();
    const fb = await first.boundingBox();
    await first.click();
    const menu2 = page.locator('[role="menu"]:visible');
    await menu2.waitFor({ state: 'visible', timeout: 5000 });
    const m2 = await menu2.boundingBox();
    const top = {
      trig: fb ? { top: Math.round(fb.y), bottom: Math.round(fb.y + fb.height) } : null,
      menu: m2 ? { y: Math.round(m2.y), bottom: Math.round(m2.y + m2.height) } : null,
      placement: m2 && fb ? (m2.y >= fb.y + fb.height - 2 ? 'bottom' : 'top') : null,
      containedY: m2 ? m2.y >= -0.5 && m2.y + m2.height <= 568 + 0.5 : false,
    };
    await page.keyboard.press('Escape');
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'menu-bottom-edge-390.png') });
    return { bottom, top, docScrollH: await page.evaluate(() => document.documentElement.scrollHeight), innerH: 568 };
  });
  console.log(`edges ${w}:`, JSON.stringify(out.edges[w], null, 1));
}

fs.writeFileSync(path.join(OUT, 'menu.json'), JSON.stringify(out, null, 1));
await browser.close();