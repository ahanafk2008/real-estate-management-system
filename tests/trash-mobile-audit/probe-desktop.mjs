// Desktop 1280 regression probe: table layout, headers, actions, dialogs, overflow.
import { login, withPage, gotoTrash, open, OUT, SHOTS, fs, path } from './lib.mjs';

const browser = await open();
const cookies = await login(browser);
const out = {};

out.desktop = await withPage(browser, cookies, 1280, 800, async (page) => {
  await gotoTrash(page);
  const res = {};
  res.model = await page.evaluate(() => {
    const table = document.querySelector('main table');
    const wrap = table?.parentElement;
    const ul = document.querySelector('main ul.divide-y');
    const ths = [...(table?.querySelectorAll('thead th') ?? [])].map((t) => t.textContent.trim());
    return {
      tableVisible: !!table && table.getClientRects().length > 0,
      tableW: table ? Math.round(table.getBoundingClientRect().width) : null,
      wrapW: wrap ? Math.round(wrap.getBoundingClientRect().width) : null,
      wrapClass: wrap?.className,
      wrapScroll: wrap ? Math.max(0, wrap.scrollWidth - wrap.clientWidth) : null,
      cardListHidden: ul ? ul.getClientRects().length === 0 : null,
      headers: ths,
      rowCount: document.querySelectorAll('main table tbody tr').length,
      firstRowText: document.querySelector('main table tbody tr')?.textContent.replace(/\s+/g, ' ').trim().slice(0, 200),
    };
  });
  res.overflow = await page.evaluate(() => Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth));
  res.inner = await page.locator('main *').evaluateAll((els) => Math.max(0, ...els.map((e) => e.scrollWidth - e.clientWidth)));
  // table row long-content instrumentation (identifier truncate + actor cell)
  res.tableLong = await page.evaluate((token) => {
    const tr = document.querySelector('main table tbody tr');
    if (!tr) return { ok: false };
    const cells = [...tr.querySelectorAll('td')];
    const res = [];
    for (const [idx, cell] of cells.entries()) {
      if (idx === cells.length - 1) continue; // actions cell
      const span = cell.querySelector('span');
      const target = span || cell;
      const orig = target.textContent;
      target.textContent = token;
      void document.body.offsetHeight;
      const wrap = document.querySelector('main table')?.parentElement;
      res.push({
        idx,
        cellRight: Math.round(cell.getBoundingClientRect().right),
        wrapScroll: wrap ? Math.max(0, wrap.scrollWidth - wrap.clientWidth) : null,
        doc: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      });
      target.textContent = orig;
    }
    void document.body.offsetHeight;
    return { ok: true, cells: res, finalDoc: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth) };
  }, 'X'.repeat(80));
  // desktop inline actions geometry preserved (32px) + kebab hidden
  res.actions = await page.evaluate(() => {
    const btns = [...document.querySelectorAll('main table tbody tr button')].filter((b) => b.getClientRects().length > 0);
    return {
      kebabVisible: document.querySelectorAll('button[aria-label="Actions"]:not([hidden])').length
        ? [...document.querySelectorAll('button[aria-label="Actions"]')].some((b) => b.getClientRects().length > 0)
        : false,
      labels: btns.slice(0, 3).map((b) => b.textContent.trim()),
      heights: btns.slice(0, 3).map((b) => Math.round(b.getBoundingClientRect().height)),
    };
  });
  // dialogs on desktop
  const D = (name) => page.getByRole('dialog', { name });
  const kb = page.locator('main table tbody tr').first().getByRole('button', { name: 'View details' });
  await kb.click();
  await D('Deleted record').waitFor({ state: 'visible', timeout: 5000 });
  res.detailsPanel = await D('Deleted record').locator('.sheet-panel').boundingBox();
  res.detailsInner = await D('Deleted record').evaluate((el) => {
    let mi = 0; el.querySelectorAll('*').forEach((n) => { mi = Math.max(mi, n.scrollWidth - n.clientWidth); }); return mi;
  });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  res.detailsEsc = (await D('Deleted record').count()) === 0;
  await page.locator('main table tbody tr').first().getByRole('button', { name: 'Restore', exact: true }).click();
  await D('Restore this record?').waitFor({ state: 'visible', timeout: 5000 });
  res.restoreBtns = await D('Restore this record?').locator('button').evaluateAll((els) =>
    els.filter((e) => e.getClientRects().length > 0).map((e) => ({ t: (e.getAttribute('aria-label') || e.textContent).trim(), h: Math.round(e.getBoundingClientRect().height) }))
  );
  await D('Restore this record?').getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(250);
  res.restoreCancel = (await D('Restore this record?').count()) === 0;
  await page.screenshot({ path: path.join(SHOTS, 'desktop-1280.png'), fullPage: true });
  return res;
});
console.log('desktop:', JSON.stringify(out.desktop, null, 1));
fs.writeFileSync(path.join(OUT, 'desktop.json'), JSON.stringify(out, null, 1));
await browser.close();