// Installments-specific in-page probes (list / dialog / sheet).
export function instListFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const vis = (el) => {
    if (!el) return false;
    const s = getComputedStyle(el);
    if (s.visibility === 'hidden' || s.display === 'none' || Number(s.opacity) === 0) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0.5 && r.height > 0.5;
  };
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const out = { vw, vh, scrollH: document.documentElement.scrollHeight, url: location.pathname + location.search };
  out.h1 = (document.querySelector('main h1') || {}).textContent || null;
  const main = document.querySelector('main');
  out.summaryCards = main ? [...main.querySelectorAll('div.rounded-\\[10px\\], div.grid > div')].map(T).filter((t) => t && /Total|Active|Cancelled/.test(t)).slice(0, 6) : [];
  // Summary strip values (Total / Active / Cancelled counts)
  out.summaryText = (() => {
    const els = main ? [...main.querySelectorAll('p.font-mono')] : [];
    return els.map((e) => T(e)).filter(Boolean).slice(0, 10);
  })();
  out.searchBox = (() => { const sb = document.querySelector('main form[role="search"] input'); return sb ? { rect: rectOf(sb), placeholder: sb.getAttribute('placeholder'), value: sb.value } : null; })();
  out.chips = [...document.querySelectorAll('main a')].filter((a) => /^(All|Active|Cancelled|Paid|Unpaid)$/.test(a.textContent.trim())).map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href'), rect: rectOf(a), current: a.getAttribute('aria-current') }));
  out.desktopTable = (() => { const t = document.querySelector('main table'); if (!t) return { present: false }; const r = t.getBoundingClientRect(); return { present: true, visible: vis(t), rect: rectOf(t), cols: t.querySelectorAll('thead th').length, rows: t.querySelectorAll('tbody tr').length }; })();
  out.tableWrap = (() => { const t = document.querySelector('main table'); if (!t || !t.parentElement) return null; const p = t.parentElement; const s = getComputedStyle(p); return { display: s.display, overflowX: s.overflowX, rect: rectOf(p), visible: vis(p) }; })();
  out.cards = document.querySelectorAll('main ul li').length;
  out.cardSample = (() => {
    const li = document.querySelector('main ul li');
    if (!li) return null;
    return { text: T(li).slice(0, 220), rect: rectOf(li), detailsBtns: [...li.querySelectorAll('button')].map((b) => T(b)).slice(0, 4) };
  })();
  out.bmrLinks = (() => {
    const links = main ? [...main.querySelectorAll('a')].filter((a) => /^\/bmrs\//.test(a.getAttribute('href') || '')) : [];
    return { count: links.length, visible: links.filter(vis).length, first: links[0] ? { href: links[0].getAttribute('href'), rect: rectOf(links[0]) } : null };
  })();
  out.emptyState = /No matching installments|No .*installments|Installments appear here/i.test(main ? main.innerText : '');
  out.emptyText = out.emptyState ? T(main).slice(0, 300) : null;
  out.paginationText = (() => { const nav = document.querySelector('main nav'); return nav ? { text: nav.innerText.replace(/\s+/g, ' ').trim().slice(0, 100), rect: rectOf(nav), visible: vis(nav) } : null; })();
  out.notFound = /This page could not be found|404|Something went wrong|Error:/i.test(document.body.innerText.slice(0, 2000)) ? document.body.innerText.slice(0, 300) : null;
  out.filterBar = (() => { const fb = document.querySelector('main div.flex.flex-wrap'); return fb ? { rect: rectOf(fb), scrollW: fb.scrollWidth, clientW: fb.clientWidth } : null; })();
  return out;
}

/** Installment details dialog facts + geometry (CenteredDialog max-w-lg). */
export function instDialogFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const dlg = (() => {
    const all = [...document.querySelectorAll('[role="dialog"]')];
    const want = /Installment Details/;
    const scoped = all.filter((d) => want.test((d.querySelector('h3') || {}).textContent || ''));
    const open = scoped.find((d) => d.getAttribute('data-state') === 'open' && !d.hasAttribute('inert'));
    return open || scoped[0] || null;
  })();
  const out = { vw, vh, open: !!dlg, count: document.querySelectorAll('[role="dialog"]').length, allDialogs: [...document.querySelectorAll('[role="dialog"]')].map((d) => ({ state: d.getAttribute('data-state'), inert: d.hasAttribute('inert'), title: ((d.querySelector('h3') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60) })) };
  if (!dlg) {
    out.bodyOverflow = document.body.style.overflow;
    return out;
  }
  const panel = dlg.querySelector('.sheet-panel') || dlg.firstElementChild;
  out.state = dlg.getAttribute('data-state');
  out.title = T(panel ? panel.querySelector('h3') : null);
  out.overlayRect = R(dlg);
  out.panelRect = panel ? R(panel) : null;
  out.panel = panel ? { scrollH: panel.scrollHeight, clientH: panel.clientHeight, scrollW: panel.scrollWidth, clientW: panel.clientWidth, overflowX: getComputedStyle(panel).overflowX, overflowY: getComputedStyle(panel).overflowY, maxWidth: getComputedStyle(panel).maxWidth } : null;
  const body = panel ? panel.querySelector('.overflow-y-auto') : null;
  out.bodyBox = body ? { rect: R(body), scrollH: body.scrollHeight, clientH: body.clientHeight, scrollTop: body.scrollTop, overflowY: getComputedStyle(body).overflowY } : null;
  out.pills = panel ? [...panel.querySelectorAll('span, div')].map(T).filter((t) => t && /^(Active|Cancelled|Paid|Unpaid)$/.test(t)).slice(0, 6) : [];
  out.summaryLabels = panel ? [...panel.querySelectorAll('p')].map(T).filter((t) => t && /^(Amount|Paid|Outstanding)$/.test(t)).slice(0, 6) : [];
  out.kvRows = panel ? [...panel.querySelectorAll('div')].filter((d) => d.children.length >= 2).map(T).filter((t) => t && /BMR|Customer|Project|Position|Recorded|Schedule generated/.test(t)).slice(0, 10) : [];
  out.paymentHistory = panel ? { empty: /No payments allocated/.test(panel.innerText), items: panel.querySelectorAll('ul li').length, text: T(panel).slice(0, 400) } : null;
  out.recordBtn = (() => {
    const b = panel ? [...panel.querySelectorAll('button')].find((x) => /Record Payment/.test(x.textContent)) : null;
    return b ? { text: T(b).slice(0, 30), rect: R(b), visible: (() => { const s = getComputedStyle(b); const r = b.getBoundingClientRect(); return s.display !== 'none' && r.width > 0.5 && r.height > 0.5; })(), inView: b.getBoundingClientRect().bottom <= vh + 1 && b.getBoundingClientRect().top >= -1 } : null;
  })();
  out.buttons = panel ? [...panel.querySelectorAll('button')].map((el) => ({ text: T(el).slice(0, 30), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.links = panel ? [...panel.querySelectorAll('a')].map((el) => ({ text: T(el).slice(0, 40), href: el.getAttribute('href'), rect: R(el), inView: el.getBoundingClientRect().bottom <= vh + 1 && el.getBoundingClientRect().top >= -1 })) : [];
  out.footer = null; // InstallmentDetailsDialog has no footer prop; Record Payment is in body
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  out.inViewportH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.panelOutsideV = panel ? (() => { const r = panel.getBoundingClientRect(); return r.top < -1 || r.bottom > vh + 1; })() : false;
  out.bodyOverflow = document.body.style.overflow;
  out.loading = panel ? /Loading installment/.test(panel.innerText) : false;
  out.error = panel ? /Could not load details/.test(panel.innerText) : false;
  out.tabCount = panel ? panel.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled])').length : 0;
  out.focusTag = document.activeElement ? document.activeElement.tagName + ':' + (T(document.activeElement) || '').slice(0, 24) : null;
  const scrollers = panel ? [...panel.querySelectorAll('*')].filter((el) => { const s = getComputedStyle(el); return (s.overflowY === 'auto' || s.overflowY === 'scroll') && el.scrollHeight > el.clientHeight + 1; }).map((el) => ({ cls: String(el.className).slice(0, 60), scrollH: el.scrollHeight, clientH: el.clientHeight })) : [];
  out.scrollers = scrollers.slice(0, 5);
  return out;
}

/** Record Payment sheet facts (CenteredDialog max-w-3xl wrapping the wizard). */
export function instSheetFactsFn() {
  const vw = innerWidth, vh = innerHeight;
  const T = (el) => (el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : null);
  const R = (el) => { const r = el.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) }; };
  const all = [...document.querySelectorAll('[role="dialog"]')];
  const sheet = all.find((d) => /Record Payment/.test((d.querySelector('h3') || {}).textContent || '') && d.getAttribute('data-state') === 'open');
  const out = { vw, vh, open: !!sheet, count: all.length, titles: all.map((d) => ((d.querySelector('h3') || {}).textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40)) };
  if (!sheet) return out;
  const panel = sheet.querySelector('.sheet-panel') || sheet.firstElementChild;
  out.panelRect = panel ? R(panel) : null;
  out.inViewportH = panel ? (() => { const r = panel.getBoundingClientRect(); return r.left >= -1 && r.right <= vw + 1; })() : false;
  out.overflowX = panel ? Math.max(0, panel.scrollWidth - panel.clientWidth) : 0;
  out.stepText = panel ? (T(panel).match(/Step \d+ of \d+[^]{0,80}/) || [null])[0] : null;
  out.bodyOverflow = document.body.style.overflow;
  return out;
}
