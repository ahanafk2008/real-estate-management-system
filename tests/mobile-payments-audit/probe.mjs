// Payments-specific in-page probes (list/detail/dialogs/wizard).
export function payListFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname + location.search };
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  const main = document.querySelector('main');
  out.subtitle = main ? (main.innerText.match(/\d+ payments?/) || [null])[0] : null;
  out.searchBox = (() => { const sb = document.querySelector('main search input, main input[placeholder*=\"receipt\" i], main input[placeholder*=\"Search\" i]'); return sb ? rectOf(sb) : null; })();
  out.chips = [...document.querySelectorAll('main a')].filter((a) => /^(All|Active|Cancelled|Bounced)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), rect: rectOf(a) }));
  out.recordBtn = (() => { const b = [...document.querySelectorAll('main a, main button')].find((x) => /Record Payment/.test(x.textContent)); return b ? { text: b.textContent.trim().slice(0, 30), rect: rectOf(b) } : null; })();
  out.desktopTable = (() => { const t = document.querySelector('main table'); if (!t) return { present: false }; const r = t.getBoundingClientRect(); return { present: true, rect: rectOf(t), cols: t.querySelectorAll('thead th').length, rows: t.querySelectorAll('tbody tr').length }; })();
  out.cards = document.querySelectorAll('main ul li').length;
  out.layout = (() => {
    const shown = (el) => { if (!el) return null; const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return { display: s.display, vis: s.visibility, rect: { l: Math.round(r.left), t: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }, inFlow: el.offsetParent !== null }; };
    const tbl = document.querySelector('main table');
    const ul = document.querySelector('main ul.divide-y, main ul');
    return { table: shown(tbl), tableWrap: tbl ? shown(tbl.parentElement) : null, list: shown(ul), uls: document.querySelectorAll('main ul').length, rows: tbl ? tbl.querySelectorAll('tbody tr').length : 0, lis: ul ? ul.querySelectorAll('li').length : 0 };
  })();
  out.emptyState = /No payments|no payments/i.test(main ? main.innerText : '');
  out.paginationText = (() => { const nav = document.querySelector('main nav'); return nav ? nav.innerText.replace(/\s+/g, ' ').trim().slice(0, 80) : null; })();
  out.statusPills = [...document.querySelectorAll('main *')].filter((el) => el.children.length <= 1 && /^(Active|Cancelled|Bounced|Finalized)$/.test(el.textContent.trim())).slice(0, 12).map((el) => el.textContent.trim());
  return out;
}

/** Detail-screen facts: header, action controls, detail rows, cards, refunds. */
export function payDetailFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => { if (!el) return false; const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
  const main = document.querySelector('main');
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname + location.search };
  out.h1 = T(document.querySelector('main h1'));
  out.subtitle = T(document.querySelector('main h1 + p, main header p, main p'));
  out.notFound = /This page could not be found|404/i.test(document.body.innerText || '');
  out.cardTitles = main ? [...main.querySelectorAll('h2, h3')].map(T).filter(Boolean).slice(0, 14) : [];
  out.rows = {};
  if (main) for (const d of main.querySelectorAll('dl > div')) {
    const k = T(d.querySelector('dt')), v = T(d.querySelector('dd'));
    if (k) out.rows[k] = v;
  }
  out.actions = main ? [...main.querySelectorAll('a, button')].filter(vis).map((el) => ({ tag: el.tagName, text: T(el).slice(0, 40), href: el.getAttribute('href') || null, disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true', rect: R(el), h: Math.round(el.getBoundingClientRect().height) })).filter((x) => /Receipt|Edit|Bounce|Refund|Cancel|Back|Finalized|Settlement|Download|Print/i.test(x.text)) : [];
  out.disabledControls = main ? [...main.querySelectorAll('button[disabled], a[aria-disabled="true"]')].map((el) => ({ text: T(el).slice(0, 40), reason: el.getAttribute('title') || null })) : [];
  out.lockedText = main ? (T(main).match(/This BMR is [A-Za-z]+; payment editing[^.]*\./) || main.innerText.match(/Settlement payment [^.]*\./) || [null])[0] : null;
  out.allocRows = main ? main.querySelectorAll('table tbody tr').length : 0;
  out.tables = main ? [...main.querySelectorAll('table')].map((t) => ({ caption: (() => { let p = t.parentElement, d = 0; while (p && d < 6) { const h = p.querySelector('h2, h3'); if (h) return T(h); p = p.parentElement; d++; } return null; })(), cols: t.querySelectorAll('thead th').length, rows: t.querySelectorAll('tbody tr').length, rect: R(t), scrollW: t.scrollWidth, clientW: t.clientWidth, wrapperScrollW: t.parentElement ? t.parentElement.scrollWidth : null, wrapperClientW: t.parentElement ? t.parentElement.clientWidth : null, visible: vis(t) })) : [];
  out.timeline = main && /Activity/i.test(T(main)) ? (T(main).match(/Activity[^|]{0,60}/) || [null])[0] : null;
  return out;
}

/** Confirm-dialog facts + geometry (Sheet renders in place, portalled only by CSS). */
export function payDialogFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const dlg = (() => {
    const all = [...document.querySelectorAll('[role="dialog"]')];
    const want = /Cancel this payment\?|Bounce this cheque\?/;
    const scoped = all.filter((d) => want.test((d.querySelector('h3') || {}).textContent || ''));
    const open = scoped.find((d) => d.getAttribute('data-state') === 'open' && !d.hasAttribute('inert'));
    return open || scoped[0] || all.find((d) => d.getAttribute('data-state') === 'open') || null;
  })();
  const out = { vw, vh, open: !!dlg, count: document.querySelectorAll('[role="dialog"]').length, allDialogs: [...document.querySelectorAll('[role="dialog"]')].map((d) => ({ role: d.getAttribute('role'), state: d.getAttribute('data-state'), inert: d.hasAttribute('inert'), title: (d.querySelector('h3') || {}).textContent || null })) };
  if (!dlg) return out;
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  out.state = dlg.getAttribute('data-state');
  out.ariaModal = dlg.getAttribute('aria-modal');
  out.inert = dlg.hasAttribute('inert');
  out.title = T(panel ? panel.querySelector('h3') : null);
  out.overlayRect = R(dlg);
  out.panelRect = R(panel);
  out.panel = { scrollH: panel.scrollHeight, clientH: panel.clientHeight, overflowY: getComputedStyle(panel).overflowY };
  const scrollers = [...(panel ? panel.querySelectorAll('*') : [])].filter((el) => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }).map((el) => ({ cls: String(el.className).slice(0, 60), scrollH: el.scrollHeight, clientH: el.clientHeight }));
  out.scrollers = scrollers.slice(0, 5);
  out.bodyOverflow = document.body.style.overflow;
  out.buttons = [...(panel ? panel.querySelectorAll('button, textarea, input') : [])].map((el) => ({ tag: el.tagName, text: T(el).slice(0, 30), disabled: el.disabled === true, rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 }));
  out.footer = (() => { const b = [...(panel ? panel.querySelectorAll('button') : [])].filter((el) => /Cancel payment|Mark as bounced|Confirm|Cancel/i.test(T(el))); return b.map((el) => ({ text: T(el), rect: R(el), disabled: el.disabled === true })); })();
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  const viewportW = vw;
  const inViewportH = (el) => { const r = el.getBoundingClientRect(); return r.left >= -1 && r.right <= viewportW + 1; };
  out.inViewportH = panel ? inViewportH(panel) : false;
  out.tabCount = panel ? panel.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled])').length : 0;
  out.focusTag = document.activeElement ? document.activeElement.tagName + ':' + (T(document.activeElement) || '').slice(0, 20) : null;
  out.changeBlocks = panel ? [...panel.querySelectorAll('p')].map(T).filter((t) => t && /^(Current|After|ACTIVE|CANCELLED|BOUNCED|DEMO-)/.test(t)).slice(0, 6) : [];
  return out;
}

/** Form-screen facts: BMR picker, record wizard (any step) and edit form. */
export function payFormFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vis = (el) => { if (!el) return false; const s = getComputedStyle(el); if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false; const r = el.getBoundingClientRect(); return r.width > 0.5 && r.height > 0.5; };
  const main = document.querySelector('main');
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname + location.search };
  out.h1 = T(document.querySelector('main h1'));
  out.subtitle = main ? T(main.querySelector('h1 + p, p')) : null;
  out.notFound = /This page could not be found|404/i.test(document.body.innerText || '');
  out.labels = main ? [...main.querySelectorAll('label')].filter(vis).map((el) => ({ text: T(el).slice(0, 44), rect: R(el) })) : [];
  out.controls = main ? [...main.querySelectorAll('input, textarea, select, button, a')].filter(vis).map((el) => ({
    tag: el.tagName,
    type: el.getAttribute('type') || null,
    text: T(el).slice(0, 40),
    ariaLabel: el.getAttribute('aria-label'),
    placeholder: el.getAttribute('placeholder'),
    href: el.getAttribute('href'),
    role: el.getAttribute('role'),
    popup: el.getAttribute('aria-haspopup'),
    expanded: el.getAttribute('aria-expanded'),
    disabled: el.disabled === true,
    value: el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' ? String(el.value).slice(0, 24) : null,
    rect: R(el),
    inView: (() => { const r = el.getBoundingClientRect(); return r.top >= -1 && r.bottom <= vh + 1; })(),
  })) : [];
  out.stepNav = (() => { const els = main ? [...main.querySelectorAll('[aria-label]')].filter((el) => /^Step \d+ of \d+:/.test(el.getAttribute('aria-label') || '')) : []; const b = els.find(vis); return b ? { tag: b.tagName, ariaLabel: b.getAttribute('aria-label').slice(0, 90), expanded: b.getAttribute('aria-expanded'), controls: b.getAttribute('aria-controls'), rect: R(b) } : null; })();
  out.stepList = (() => { const ol = main ? [...main.querySelectorAll('ol')].find((x) => vis(x) && /Payment information/.test(T(x))) : null; return ol ? { items: [...ol.querySelectorAll('li')].map(T).slice(0, 6), rect: R(ol), scrollW: ol.scrollWidth, clientW: ol.clientWidth } : null; })();
  out.headings = main ? [...main.querySelectorAll('h2, h3')].filter(vis).map((h) => ({ tag: h.tagName, text: T(h).slice(0, 60), rect: R(h) })).slice(0, 8) : [];
  out.stepHeading = out.headings.length ? out.headings[0].text : null;
  out.banners = main ? [...main.querySelectorAll('[role="alert"], [aria-live]')].filter(vis).map((el) => ({ role: el.getAttribute('role') || 'live', text: T(el).slice(0, 160), rect: R(el) })) : [];
  out.summaryText = main ? (T(main).match(/(Total Outstanding Balance|Current Payment|Allocated|Unallocated)[^]{0,120}/) || [null])[0] : null;
  out.picker = (() => { const inp = main ? [...main.querySelectorAll('input')].find((x) => /BMR number or customer name/.test(x.getAttribute('placeholder') || '')) : null; return inp ? { placeholder: inp.getAttribute('placeholder'), rect: R(inp), value: inp.value } : null; })();
  out.pickerOptions = main ? [...main.querySelectorAll('li, [role="option"]')].filter(vis).map((el) => ({ text: T(el).slice(0, 50), rect: R(el) })).slice(0, 8) : [];
  out.targets = main ? [...main.querySelectorAll('input[type="checkbox"]')].filter(vis).map((el) => ({ checked: el.checked, rect: R(el) })) : [];
  out.listbox = (() => { const lb = document.querySelector('[role="listbox"]'); if (!lb) return null; const r = lb.getBoundingClientRect(); return { rect: R(lb), options: [...lb.querySelectorAll('li, [role="option"]')].map((o) => ({ text: T(o).slice(0, 30), selected: o.getAttribute('aria-selected'), rect: R(o) })).slice(0, 8), scrollH: lb.scrollHeight, clientH: lb.clientHeight, maxH: getComputedStyle(lb).maxHeight, position: getComputedStyle(lb).position, inView: r.top >= -1 && r.bottom <= vh + 1 }; })();
  out.jumpLinks = main ? [...main.querySelectorAll('a')].map((a) => ({ text: T(a).slice(0, 40), href: a.getAttribute('href') })).filter((a) => /^#/.test(a.href || '') || /skip/i.test(a.text)) : [];
  return out;
}

