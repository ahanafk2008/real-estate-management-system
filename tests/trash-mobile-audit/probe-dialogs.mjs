// D6 dialogs + D3 long content + D7 empty state + filter dropdown probe.
import { login, withPage, gotoTrash, open, OUT, SHOTS, fs, path, CARD_KEBAB } from './lib.mjs';

const TOKEN = 'X'.repeat(80);
const browser = await open();
const cookies = await login(browser);
const out = {};

async function kebabMenu(page, i = 0) {
  const k = page.locator(CARD_KEBAB).nth(i);
  await k.scrollIntoViewIfNeeded();
  await k.click();
  await page.locator('[role="menu"]:visible').waitFor({ state: 'visible', timeout: 5000 });
}

async function dialogGeom(page, w, h, name) {
  const dlg = page.getByRole('dialog', { name });
  const panel = dlg.locator('.sheet-panel');
  const b = await panel.boundingBox();
  const inner = await panel.evaluate((el) => {
    let mi = 0, sel = '';
    el.querySelectorAll('*').forEach((n) => {
      const o = n.scrollWidth - n.clientWidth;
      if (o > mi) { mi = o; sel = `${n.tagName}.${String(n.className).slice(0, 70)}`; }
    });
    return { mi, sel };
  });
  const doc = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
  const btns = await panel.locator('button').evaluateAll((els) =>
    els.filter((e) => e.getClientRects().length > 0).map((e) => {
      const r = e.getBoundingClientRect();
      return { t: (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 26), w: Math.round(r.width), h: Math.round(r.height) };
    })
  );
  return {
    panel: b ? { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height), right: Math.round(b.x + b.width), bottom: Math.round(b.y + b.height) } : null,
    containedX: b ? b.x >= -0.5 && b.x + b.width <= w + 0.5 : false,
    containedY: b ? b.y >= -0.5 && b.y + b.height <= h + 0.5 : false,
    inner, docOverflow: doc, btns,
  };
}

for (const w of [320, 390]) {
  const h = w === 320 ? 568 : 844;
  out[w] = await withPage(browser, cookies, w, h, async (page) => {
    const res = {};
    const step = (s) => { console.log(`  [${w}] ${s}`); };
    const D = (name) => page.getByRole('dialog', { name });
    try {
    await gotoTrash(page);
    step('loaded');
    await kebabMenu(page, 0);
    await page.getByRole('menuitem', { name: 'View details' }).click();
    await D('Deleted record').waitFor({ state: 'visible', timeout: 5000 });
    res.details = await dialogGeom(page, w, h, 'Deleted record');
    res.detailsLong = await page.evaluate((token) => {
      const d = [...document.querySelectorAll('[role="dialog"]')].find((x) => (x.textContent || '').includes('Deleted record'));
      if (!d) return { ok: false };
      const dds = [...d.querySelectorAll('dd')];
      const out = [];
      for (const dd of dds) {
        const label = dd.previousElementSibling?.textContent?.trim() || '?';
        const orig = dd.textContent;
        dd.textContent = token;
        void document.body.offsetHeight;
        let mi = 0, sel = '';
        d.querySelectorAll('*').forEach((n) => { const o = n.scrollWidth - n.clientWidth; if (o > mi) { mi = o; sel = `${n.tagName}.${String(n.className).slice(0, 50)}`; } });
        const rect = dd.getBoundingClientRect();
        out.push({ label, inner: mi, sel, right: Math.round(rect.right), clipped: rect.right > window.innerWidth + 1 });
        dd.textContent = orig;
      }
      void document.body.offsetHeight;
      return { ok: true, dds: out, doc: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth) };
    }, TOKEN);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    res.detailsEsc = (await D('Deleted record').count()) === 0;
    step('details esc=' + res.detailsEsc);
    await kebabMenu(page, 0);
    await page.getByRole('menuitem', { name: 'Restore', exact: true }).click();
    await D('Restore this record?').waitFor({ state: 'visible', timeout: 5000 });
    res.restore = await dialogGeom(page, w, h, 'Restore this record?');
    res.restoreText = await D('Restore this record?').innerText();
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'dialog-restore-390.png') });
    await D('Restore this record?').getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(300);
    res.restoreCancel = (await D('Restore this record?').count()) === 0;
    step('restore cancel=' + res.restoreCancel);
    await kebabMenu(page, 0);
    await page.getByRole('menuitem', { name: 'Permanently delete' }).click();
    await D('Permanently delete this record?').waitFor({ state: 'visible', timeout: 5000 });
    res.purge = await dialogGeom(page, w, h, 'Permanently delete this record?');
    res.purgeText = await D('Permanently delete this record?').innerText();
    res.purgeCancelBtn = await D('Permanently delete this record?').getByRole('button', { name: 'Permanently delete' }).count();
    res.purgeDangerClass = await D('Permanently delete this record?').getByRole('button', { name: 'Permanently delete' }).evaluate((e) => e.className);
    if (w === 390) await page.screenshot({ path: path.join(SHOTS, 'dialog-purge-390.png') });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(300);
    res.purgeEsc = (await D('Permanently delete this record?').count()) === 0;
    await kebabMenu(page, 0);
    await page.getByRole('menuitem', { name: 'Permanently delete' }).click();
    await D('Permanently delete this record?').waitFor({ state: 'visible', timeout: 5000 });
    await D('Permanently delete this record?').getByRole('button', { name: 'Cancel', exact: true }).click();
    await page.waitForTimeout(300);
    res.purgeCancel = (await D('Permanently delete this record?').count()) === 0;
    step(`purge esc=${res.purgeEsc} cancel=${res.purgeCancel}`);
    } catch (e) {
      res.ERROR = String(e?.message ?? e).slice(0, 400);
      console.log(`  [${w}] ERROR: ${res.ERROR}`);
    }
    return res;
  });
  console.log(`dialogs ${w}:`, JSON.stringify(out[w], null, 1));
}

// --- empty state + filter dropdown (GET, read-only) at 320 & 390
out.empty = {};
for (const w of [320, 390]) {
  const h = w === 320 ? 568 : 844;
  out.empty[w] = await withPage(browser, cookies, w, h, async (page) => {
    await gotoTrash(page, '?q=zzz-no-such-record-999');
    const txt = await page.locator('main').innerText();
    const overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
    const inner = await page.locator('main *').evaluateAll((els) => Math.max(0, ...els.map((e) => e.scrollWidth - e.clientWidth)));
    const trig = page.getByRole('button', { name: 'Trash type' });
    await trig.click();
    const lb = page.locator('[role="listbox"]:visible');
    await lb.waitFor({ state: 'visible', timeout: 5000 });
    const box = await lb.boundingBox();
    const items = await lb.locator('[role="option"]').evaluateAll((els) => els.map((e) => e.textContent.trim()));
    const itemH = await lb.locator('[role="option"]').evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
    if (w === 320) {
      await page.screenshot({ path: path.join(SHOTS, 'empty-320.png'), fullPage: true });
      await page.screenshot({ path: path.join(SHOTS, 'type-open-320.png') });
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(150);
    const escClosed = (await page.locator('[role="listbox"]:visible').count()) === 0;
    await trig.click();
    await lb.waitFor({ state: 'visible', timeout: 5000 });
    await page.mouse.click(4, Math.round(h / 2));
    await page.waitForTimeout(150);
    const outClosed = (await page.locator('[role="listbox"]:visible').count()) === 0;
    return {
      emptyText: txt.replace(/\s+/g, ' ').slice(0, 200),
      overflow,
      inner,
      listbox: box ? { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height), right: Math.round(box.x + box.width), bottom: Math.round(box.y + box.height) } : null,
      listboxContained: box ? box.x >= -0.5 && box.x + box.width <= w + 0.5 && box.y >= -0.5 && box.y + box.height <= h + 0.5 : false,
      items,
      itemH,
      escClosed,
      outClosed,
    };
  });
  console.log(`empty/filter ${w}:`, JSON.stringify(out.empty[w], null, 1));
}

fs.writeFileSync(path.join(OUT, 'dialogs.json'), JSON.stringify(out, null, 1));
await browser.close();