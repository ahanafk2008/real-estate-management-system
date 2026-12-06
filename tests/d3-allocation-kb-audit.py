"""D3 AUDIT ONLY - Allocation keyboard ergonomics, real browser + real Tab key.
AUDIT ONLY. No DB writes. Service-role REST only picks BMR 218 (~50 targets).
Real keyboard via Input.dispatchKeyEvent raw Tab (keyCode 9).
Usage: python tests/d3-allocation-kb-audit.py
"""
import importlib.util
import json
import os
import time
import urllib.request

spec = importlib.util.spec_from_file_location(
    "srv",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "settlement-runtime-verify.py"),
)
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)

ENV = {}
with open(".env.local", "r", encoding="utf-8-sig") as fh:
    for line in fh:
        line = line.strip()
        if line and "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            ENV[k.strip()] = v.strip()
SUPA = (ENV.get("NEXT_PUBLIC_SUPABASE_URL") or "http://127.0.0.1:54999").rstrip("/")
SVC_KEY = ENV["SUPABASE_SERVICE_ROLE_KEY"]
APP_URL = h.APP_URL
BMR_ID = "7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce"
PAY_AMOUNT = "2800"
OUT = []

def emit(s=""):
    print(s, flush=True)
    OUT.append(s)

def rest(path):
    url = SUPA + path
    req = urllib.request.Request(url, headers={"apikey": SVC_KEY, "Authorization": "Bearer " + SVC_KEY})
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))

def click_text(cdp, text, partial=False):
    pred = "t.startsWith(" + json.dumps(text) + ")" if partial else "t === " + json.dumps(text)
    return h.js(cdp, "(() => { const b = [...document.querySelectorAll('button')].find(x => "
        "{ const t = (x.innerText || '').trim(); return " + pred + "; });"
        " if (!b || b.disabled) return false; b.click(); return true; })()")

def set_amount(cdp, value):
    return h.js(cdp, "(() => { const el = document.querySelector('main input[type=\"number\"]');"
        " if (!el) return false; const proto = window.HTMLInputElement.prototype;"
        " Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + json.dumps(value) + ");"
        " el.dispatchEvent(new Event('input', { bubbles: true }));"
        " el.dispatchEvent(new Event('change', { bubbles: true })); return true; })()")

def reach_allocation(cdp):
    h.navigate(cdp, f"{APP_URL}/financial/payments/new?bmr={BMR_ID}")
    h.wait_for(cdp, "document.body.innerText.indexOf('Record Payment') >= 0", timeout=30)
    h.wait_for(cdp, "document.querySelector('main input[type=\"number\"]') !== null", timeout=30)
    assert set_amount(cdp, PAY_AMOUNT), "amount input not settable"
    time.sleep(0.5)
    assert click_text(cdp, "Continue"), "step0 Continue unavailable"
    h.wait_for(cdp, "document.body.innerText.indexOf('Method details') >= 0", timeout=20)
    time.sleep(0.5)
    assert click_text(cdp, "Continue"), "step1 Continue unavailable"
    h.wait_for(cdp, "document.body.innerText.indexOf('Auto-distribute payment') >= 0", timeout=20)
    time.sleep(0.6)
    assert click_text(cdp, "Auto-distribute payment", partial=True), "auto-distribute unclickable"
    time.sleep(1.0)
    ok = h.js(cdp, "(() => { const b = [...document.querySelectorAll('button')]"
        ".find(x => (x.innerText || '').trim() === 'Continue'); return !!(b && !b.disabled); })()")
    assert ok, "Continue disabled after auto-distribute"

def press_tab(cdp, shift=False):
    mod = ', "modifiers": 8' if shift else ""
    cdp.send("Input.dispatchKeyEvent", {"type": "rawKeyDown", "key": "Tab", "code": "Tab",
        "windowsVirtualKeyCode": 9, "nativeVirtualKeyCode": 9, **({"modifiers": 8} if shift else {})})
    cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Tab", "code": "Tab",
        "windowsVirtualKeyCode": 9, "nativeVirtualKeyCode": 9})
    time.sleep(0.06)

def focused(cdp):
    return h.js(cdp, "(() => { const el = document.activeElement;"
        " if (!el || el === document.body) return {tag:'BODY', text:'', aria:''};"
        " return { tag: el.tagName, type: el.getAttribute('type') || '',"
        " text: ((el.innerText || el.value || '') + '').slice(0, 50),"
        " aria: el.getAttribute('aria-label') || '' }; })()")

def focus_step_heading(cdp):
    h.js(cdp, "(() => { const hs = [...document.querySelectorAll('main h2')];"
        " const hh = hs.find(x => (x.textContent || '').includes('Allocation'));"
        " if (hh) hh.focus(); return !!hh; })()")
    time.sleep(0.3)

def tab_walk(cdp, max_tabs=200):
    trail = [focused(cdp)]
    prev_idx = cont_idx = None
    n = 0
    for i in range(max_tabs):
        press_tab(cdp)
        n += 1
        f = focused(cdp)
        trail.append(f)
        t = f.get("text") or ""
        if f.get("tag") == "BUTTON" and "Previous" in t and prev_idx is None:
            prev_idx = n
        if f.get("tag") == "BUTTON" and "Continue" in t and cont_idx is None:
            cont_idx = n
        if prev_idx is not None and cont_idx is not None:
            break
    return {"tabs": n, "prev_at": prev_idx, "cont_at": cont_idx, "trail": trail}

def fmt(f):
    return "%s/%s text=%r aria=%r" % (f.get("tag"), f.get("type"), f.get("text"), f.get("aria"))

def outline_of(cdp, q):
    return h.js(cdp, "(() => { const el = (" + q + "); if (!el) return null;"
        " const cs = getComputedStyle(el);"
        " return { outline: cs.outlineStyle + ' ' + cs.outlineWidth,"
        " shadow: (cs.boxShadow || '').slice(0,100) }; })()")

F_FIRST = "document.querySelector('main input[type=\"checkbox\"]')"
F_LAST = "(() => { const c = document.querySelectorAll('main input[type=\"checkbox\"]'); return c[c.length-1]; })()"
F_AMT = "document.querySelector('main input[aria-label^=\"Amount for\"]')"
F_PREV = "(() => [...document.querySelectorAll('main button')].find(b => (b.innerText||'').trim()==='Previous'))()"
F_CONT = "(() => [...document.querySelectorAll('main button')].find(b => (b.innerText||'').trim()==='Continue'))()"
F_MID = "(() => { const c = document.querySelectorAll('main input[type=\"checkbox\"]'); return c[Math.floor(c.length/2)]; })()"
def run_width(cdp, width, height, label):
    cdp.send("Emulation.setDeviceMetricsOverride",
        {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 768})
    reach_allocation(cdp); cdp.listen()
    nbox = h.js(cdp, "document.querySelectorAll('main input[type=\"checkbox\"]').length")
    namt = h.js(cdp, "document.querySelectorAll('main input[aria-label^=\"Amount for\"]').length")
    nchk = h.js(cdp, "(() => [...document.querySelectorAll('main input[type=\"checkbox\"]')].filter(c=>c.checked).length)()")
    emit("")
    emit("===== viewport %s =====" % label)
    emit("checkboxes=%s selected=%s amount-inputs=%s" % (nbox, nchk, namt))
    focus_step_heading(cdp)
    emit("start focus: %s" % fmt(focused(cdp)))
    walk = tab_walk(cdp)
    emit("A. tabs heading->Previous: %s" % walk["prev_at"])
    emit("A. tabs heading->Continue: %s" % walk["cont_at"])
    inter = h.js(cdp, "(() => { const m = document.querySelector('main');"
        " return [...m.querySelectorAll('button, input, select, textarea, a[href]')]"
        ".filter(e => { if (e.disabled) return false;"
        " const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; })"
        ".map(e => (e.tagName + '/' + (e.getAttribute('type')||'') + ':'"
        " + ((e.getAttribute('aria-label')||e.innerText||e.value||'')+'').slice(0,46)).trim()); })()")
    emit("tabbable in main order (%d):" % len(inter))
    for i, s in enumerate(inter):
        emit("  %3d. %s" % (i + 1, s))
    emit("B. focus visibility:")
    for name, q in [("first checkbox", F_FIRST), ("middle checkbox", F_MID),
            ("selected amount input", F_AMT), ("final checkbox", F_LAST),
            ("Previous", F_PREV), ("Continue", F_CONT)]:
        h.js(cdp, "(() => { const el = (" + q + ");"
            " if (el) { el.focus(); el.scrollIntoView({block:'center'}); } return !!el; })()")
        time.sleep(0.25)
        st = outline_of(cdp, q)
        vp = h.js(cdp, "(() => { const el = document.activeElement; if (!el) return '';"
            " const r = el.getBoundingClientRect();"
            " return 'inview=' + (r.top >= 0 && r.bottom <= window.innerHeight); })()")
        emit("  %s: %s | %s" % (name, st, vp))
        cdp.listen()
    return walk

def run_semantics(cdp):
    emit("C. semantics:")
    sem = h.js(cdp, "(() => { const m = document.querySelector('main');"
        " const boxes = [...m.querySelectorAll('input[type=\"checkbox\"]')];"
        " const labelled = boxes.filter(b => (b.getAttribute('aria-label')||'').length > 0).length;"
        " const names = boxes.slice(0,2).map(b => b.getAttribute('aria-label'));"
        " const last = boxes.length ? boxes[boxes.length-1].getAttribute('aria-label') : null;"
        " const amt = [...m.querySelectorAll('input[aria-label^=\"Amount for\"]')].slice(0,2).map(e => e.getAttribute('aria-label'));"
        " const row = boxes[0] ? boxes[0].parentElement : null;"
        " return { n: boxes.length,"
        " ul: !!m.querySelector('ul'), ol: !!m.querySelector('ol'),"
        " fieldset: !!m.querySelector('fieldset'), roleList: !!m.querySelector('[role=\"list\"]'),"
        " roleGroup: !!m.querySelector('[role=\"group\"]'),"
        " labelled: labelled, names0_1: names, namesLast: last, amtNames: amt,"
        " row0text: row ? (row.innerText||'').slice(0,140) : null,"
        " h2: [...m.querySelectorAll('h2')].map(x => (x.textContent||'').trim()).slice(0,5) }; })()")
    emit("  %s" % json.dumps(sem, indent=1))
    emit("D. bypass:")
    sk = h.js(cdp, "(() => {"
        " const skips = [...document.querySelectorAll('a[href^=\"#\"]')].map(a => (a.innerText||'').slice(0,40));"
        " const auto = [...document.querySelectorAll('main button')].find(b => (b.innerText||'').includes('Auto-distribute'));"
        " const fb = document.querySelector('main input[type=\"checkbox\"]');"
        " const ar = auto ? auto.getBoundingClientRect() : null;"
        " const fr = fb ? fb.getBoundingClientRect() : null;"
        " return { skipLinks: skips,"
        " autoTabbable: auto ? (auto.tabIndex >= 0 && !auto.disabled) : null,"
        " autoBeforeRows: (ar && fr) ? ar.top < fr.top : null }; })()")
    emit("  %s" % json.dumps(sk))
    ov = h.js(cdp, "(() => ({ scrollW: document.documentElement.scrollWidth,"
        " innerW: window.innerWidth }))()")
    emit("overflow: %s" % ov)
    cdp.listen()
    emit("console: %s" % (cdp.console_errors[:3] if cdp.console_errors else "none"))

def main():
    tgts = rest("/rest/v1/installments?select=id&bmr_id=eq." + BMR_ID + "&status=eq.ACTIVE")
    emit("DB ACTIVE installments BMR218: %d" % len(tgts))
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        h.login(cdp); cdp.listen()
        w320 = run_width(cdp, 320, 800, "320px")
        run_semantics(cdp)
        w1280 = run_width(cdp, 1280, 900, "1280px")
        run_semantics(cdp)
        emit("")
        emit("TRAIL 1280 head:")
        for i, f in enumerate(w1280["trail"][:6]):
            emit("  %s: %s" % (i, fmt(f)))
        emit("TRAIL 1280 tail:")
        b = len(w1280["trail"]) - 4
        for i, f in enumerate(w1280["trail"][-4:]):
            emit("  %s: %s" % (b + i, fmt(f)))
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()
    with open("tests/d3-audit-output.txt", "w", encoding="utf-8") as fh:
        fh.write("\n".join(OUT))

if __name__ == "__main__":
    main()




