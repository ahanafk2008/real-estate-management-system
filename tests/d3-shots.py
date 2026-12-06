"""D3 screenshots. AUDIT ONLY - captures focused states, writes PNGs only."""
import importlib.util
import os
import time
spec = importlib.util.spec_from_file_location("srv", os.path.join(os.path.dirname(os.path.abspath(__file__)), "settlement-runtime-verify.py"))
h = importlib.util.module_from_spec(spec)
spec.loader.exec_module(h)
APP_URL = h.APP_URL
BMR_ID = "7a8ec0e3-730e-49c0-bc7a-8b5ed85a48ce"
def click_text(cdp, text, partial=False):
    import json
    pred = "t.startsWith(" + json.dumps(text) + ")" if partial else "t === " + json.dumps(text)
    return h.js(cdp, "(() => { const b = [...document.querySelectorAll('button')].find(x => "
        "{ const t = (x.innerText || '').trim(); return " + pred + "; });"
        " if (!b || b.disabled) return false; b.click(); return true; })()")
def set_amount(cdp, value):
    import json
    return h.js(cdp, "(() => { const el = document.querySelector('main input[type=\"number\"]');"
        " if (!el) return false; const proto = window.HTMLInputElement.prototype;"
        " Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, " + json.dumps(value) + ");"
        " el.dispatchEvent(new Event('input', { bubbles: true })); return true; })()")
def shot(cdp, name):
    import base64
    r = cdp.send("Page.captureScreenshot", {"format": "png"})
    p = "tests/" + name
    open(p, "wb").write(base64.b64decode(r["data"]))
    print("wrote %s bytes=%d" % (p, len(r["data"])), flush=True)
def main():
    chrome = h.launch_chrome()
    cdp = None
    try:
        cdp = h.CDP(h.get_page_ws())
        cdp.send("Runtime.enable"); cdp.send("Page.enable"); cdp.send("Log.enable")
        h.login(cdp)
        cdp.send("Emulation.setDeviceMetricsOverride",
            {"width": 390, "height": 800, "deviceScaleFactor": 1, "mobile": True})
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
        h.js(cdp, "window.scrollTo(0, 0)")
        time.sleep(0.3)
        shot(cdp, "d3-390-alloc-top.png")
        h.js(cdp, "(() => { const c = document.querySelector('main input[type=\"checkbox\"]');"
            " if (c) { c.focus(); c.scrollIntoView({block:'center'}); } })()")
        time.sleep(0.4)
        shot(cdp, "d3-390-focus-first-checkbox.png")
        h.js(cdp, "(() => { const c = document.querySelector('main input[aria-label^=\"Amount for\"]');"
            " if (c) { c.focus(); c.scrollIntoView({block:'center'}); } })()")
        time.sleep(0.4)
        shot(cdp, "d3-390-focus-amount-input.png")
        h.js(cdp, "(() => { const b = [...document.querySelectorAll('main button')].find(x => (x.innerText||'').trim()==='Continue');"
            " if (b) { b.focus(); b.scrollIntoView({block:'center'}); } })()")
        time.sleep(0.4)
        shot(cdp, "d3-390-focus-continue.png")
        print("console: %s" % (cdp.console_errors if cdp.console_errors else "none"), flush=True)
    finally:
        if cdp:
            cdp.close()
        chrome.terminate()
if __name__ == "__main__":
    main()
