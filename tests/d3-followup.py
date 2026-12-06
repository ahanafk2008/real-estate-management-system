"""D3 followup part 1. AUDIT ONLY."""
import importlib.util
import json
import os
import time
spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(os.path.abspath(__file__)), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
APP_URL = h.APP_URL
BMR_ID = "7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce"
OUT = []
def emit(s=""):
    print(s, flush=True); OUT.append(s)
def click_text(cdp, text, partial=False):
    pred = "t.startsWith(" + json.dumps(text) + ")" if partial else "t === " + json.dumps(text)
    return h.js(cdp, "(() => { const b = [...document.querySelectorAll('button')].find(x => "
        "{ const t = (x.innerText || '').trim(); return " + pred + "; });"
        " if (!b || b.disabled) return false; b.click(); return true; })()")
def set_amount(cdp, value):
    return h.js(cdp, "(() => { const el = document.querySelector('main input[type=\"number\"]');"
        " if (!el) return false; const proto = window.HTMLInputElement.prototype;"
        " Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + json.dumps(value) + ");"
        " el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
def reach(cdp):
    h.navigate(cdp, f"{APP_URL}/financial/payments/new?bmr={BMR_ID}")
    h.wait_for(cdp, "document.querySelector('main input[type=\"number\"]') !== null", timeout=30)
    assert set_amount(cdp, "2800")
    time.sleep(0.5)
    assert click_text(cdp, "Continue")
    h.wait_for(cdp, "document.body.innerText.indexOf('Method details') >= 0", timeout=20)
    time.sleep(0.4)
    assert click_text(cdp, "Continue")
    h.wait_for(cdp, "document.body.innerText.indexOf('Auto-distribute payment') >= 0", timeout=20)
    time.sleep(0.5)
    assert click_text(cdp, "Auto-distribute payment", partial=True)
    time.sleep(0.9)
def press_tab(cdp):
    cdp.send("Input.dispatchKeyEvent", {"type": "rawKeyDown", "key": "Tab", "code": "Tab",
        "windowsVirtualKeyCode": 9, "nativeVirtualKeyCode": 9})
    cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Tab", "code": "Tab",
        "windowsVirtualKeyCode": 9, "nativeVirtualKeyCode": 9})
    time.sleep(0.05)
def focused(cdp):
    return h.js(cdp, "(() => { const el = document.activeElement;"
        " if (!el || el === document.body) return {tag:'BODY'};"
        " return { tag: el.tagName, aria: el.getAttribute('aria-label') || '',"
        " text: ((el.innerText || el.value || '') + '').slice(0,30) }; })()")
PART1DONE = True
def sweep(cdp):
    for width in [320, 360, 375, 390, 393, 402, 412, 1280]:
        cdp.send("Emulation.setDeviceMetricsOverride",
            {"width": width, "height": 800, "deviceScaleFactor": 1, "mobile": width < 768})
        reach(cdp); cdp.listen()
        n = h.js(cdp, "document.querySelectorAll('main input[type=\"checkbox\"]').length")
        h.js(cdp, "(() => { const hh = [...document.querySelectorAll('main h2')].find(x => (x.textContent||'').includes('Allocation')); if (hh) hh.focus(); })()")
        time.sleep(0.25)
        prev = cont = None
        for i in range(1, 160):
            press_tab(cdp)
            f = focused(cdp)
            t = f.get("text") or ""
            if f.get("tag") == "BUTTON" and "Previous" in t and prev is None:
                prev = i
            if f.get("tag") == "BUTTON" and "Continue" in t and cont is None:
                cont = i
            if prev and cont:
                break
        ov = h.js(cdp, "document.documentElement.scrollWidth > window.innerWidth + 1")
        emit("width %s: boxes=%s heading->Prev=%s heading->Cont=%s overflowX=%s console=%s" % (
            width, n, prev, cont, ov, cdp.console_errors[:2] if cdp.console_errors else "none"))

def vis_probe(cdp):
    cdp.send("Emulation.setDeviceMetricsOverride",
        {"width": 390, "height": 800, "deviceScaleFactor": 1, "mobile": True})
    reach(cdp)
    emit("FOCUS-VISIBLE probe at 390 (real Tab into each control):")
    h.js(cdp, "(() => { const hh = [...document.querySelectorAll('main h2')].find(x => (x.textContent||'').includes('Allocation')); if (hh) hh.focus(); })()")
    time.sleep(0.25)
    for k in range(4):
        press_tab(cdp)
        info = h.js(cdp, "(() => { const el = document.activeElement; if (!el) return null;"
            " const cs = getComputedStyle(el);"
            " return { tag: el.tagName, type: el.getAttribute('type')||'',"
            " aria: (el.getAttribute('aria-label')||'').slice(0,50),"
            " fv: (el.matches && el.matches(':focus-visible')),"
            " border: cs.borderColor, ring: (cs.boxShadow||'').slice(0,90),"
            " outline: cs.outlineStyle + '/' + cs.outlineWidth }; })()")
        emit("  stop %d: %s" % (k + 1, info))

def shot(cdp):
    try:
        r = cdp.send("Page.captureScreenshot", {"format": "png"})
        import base64
        open("tests/d3-390-alloc.png", "wb").write(base64.b64decode(r["data"]))
        emit("screenshot tests/d3-390-alloc.png bytes=%d" % len(r["data"]))
    except Exception as e:
        emit("screenshot failed: %s" % e)

def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        h.login(cdp); cdp.listen()
        sweep(cdp)
        vis_probe(cdp)
        shot(cdp)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()
    open("tests/d3-followup-output.txt", "w", encoding="utf-8").write("\n".join(OUT))

if __name__ == "__main__":
    main()

