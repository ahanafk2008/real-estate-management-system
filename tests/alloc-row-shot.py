"""Focused visual check: allocation step after Auto-distribute payment.

Captures screenshots at 1440x900 and 375x812 and measures row bounding
boxes to prove no vertical overlap between installment rows.
"""
import base64
import json
import os
import shutil
import subprocess
import time

import requests
import websocket

SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "alloc-ux-shots")
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9231
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-alloc-row-shot")
# outstanding-balance BMR found by the full verify run (tests/alloc-ux-verify.py)
BMR_ID = "eb475ba4-23be-4921-9287-fa8ef93bee97"


def start_chrome(w, h):
    shutil.rmtree(USER_DATA_DIR, ignore_errors=True)
    proc = subprocess.Popen([
        CHROME_PATH,
        "--remote-debugging-port=" + str(CDP_PORT),
        "--user-data-dir=" + USER_DATA_DIR,
        "--headless=new",
        "--disable-gpu",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-extensions",
        "--remote-allow-origins=*",
        "--window-size=%d,%d" % (w, h),
        "about:blank",
    ])
    for _ in range(50):
        try:
            if requests.get("http://localhost:%d/json/version" % CDP_PORT, timeout=2).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    raise SystemExit("Chrome failed to start")


def connect():
    ws_url = None
    for t in requests.get("http://localhost:%d/json" % CDP_PORT, timeout=5).json():
        if t.get("type") == "page":
            ws_url = t["webSocketDebuggerUrl"]
            break
    cdp = websocket.create_connection(ws_url, timeout=30)
    state = {"id": 0}

    def cdp_send(method, params=None):
        state["id"] += 1
        cdp.send(json.dumps({"id": state["id"], "method": method, "params": params or {}}))
        while True:
            resp = json.loads(cdp.recv())
            if resp.get("id") == state["id"]:
                if "error" in resp:
                    raise Exception("CDP error " + method + ": " + str(resp["error"]))
                return resp.get("result", {})

    return cdp, cdp_send


def run(width, height, amount, tag):
    proc = start_chrome(width, height)
    try:
        cdp, cdp_send = connect()

        def js(expr):
            return cdp_send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})

        def wait_for(expr, timeout=25):
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    if js(expr).get("result", {}).get("value"):
                        return
                except Exception:
                    pass
                time.sleep(0.3)
            raise SystemExit("Timed out: " + expr)

        def shot(name):
            data = cdp_send("Page.captureScreenshot", {"format": "png"})["data"]
            with open(os.path.join(SHOT_DIR, name), "wb") as f:
                f.write(base64.b64decode(data))

        cdp_send("Page.navigate", {"url": APP_URL + "/login"})
        wait_for("document.readyState === 'complete'")
        time.sleep(0.6)
        js('''
            const setV = (sel, v) => {
                const el = document.querySelector(sel);
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, v);
                el.dispatchEvent(new Event("input", { bubbles: true }));
            };
            setV("#email", "admin@rems-dev.test");
            setV("#password", "password123");
            document.querySelector("form").requestSubmit();
        ''')
        wait_for("!window.location.pathname.startsWith('/login')")
        time.sleep(0.8)

        cdp_send("Page.navigate", {"url": APP_URL + "/financial/payments/new?bmr=" + BMR_ID})
        wait_for("document.readyState === 'complete'")
        time.sleep(1.2)
        js('''
            (() => {
                const el = document.querySelector('input[type="number"]');
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "%s");
                el.dispatchEvent(new Event("input", { bubbles: true }));
            })()
        ''' % amount)
        time.sleep(0.4)
        for _ in range(2):
            js('Array.from(document.querySelectorAll("button"))'
               '.find(b => b.textContent.trim() === "Continue" && !b.disabled)?.click()')
            time.sleep(0.5)
        js('Array.from(document.querySelectorAll("button"))'
           '.find(b => b.textContent.trim() === "Auto-distribute payment")?.click()')
        time.sleep(0.6)

        # Geometry: every row's bottom must not exceed the next row's top.
        geom = js('''
            (() => {
                const boxes = Array.from(document.querySelectorAll('input[type="checkbox"]'))
                    .map(c => { const r = c.parentElement.getBoundingClientRect();
                                return {top: r.top, bottom: r.bottom}; });
                boxes.sort((a, b) => a.top - b.top);
                let overlaps = 0;
                for (let i = 1; i < boxes.length; i++) {
                    if (boxes[i].top < boxes[i - 1].bottom - 0.5) overlaps++;
                }
                const inp = document.querySelector('input[aria-label^="Amount for Installment 1"]');
                const ir = inp ? inp.getBoundingClientRect() : null;
                return {
                    rows: boxes.length,
                    overlaps,
                    rowTops: boxes.map(b => Math.round(b.top)),
                    rowBottoms: boxes.map(b => Math.round(b.bottom)),
                    input1: ir ? {top: Math.round(ir.top), height: Math.round(ir.height),
                                  width: Math.round(ir.width)} : null,
                    scrollW: document.documentElement.scrollWidth,
                    innerW: window.innerWidth
                };
            })()
        ''').get("result", {}).get("value", {})
        print(tag, json.dumps(geom))
        assert geom.get("overlaps") == 0, "rows overlap!"
        assert geom.get("input1"), "Installment 1 amount input missing"
        assert geom.get("scrollW", 1) <= geom.get("innerW", 0), "horizontal overflow!"
        shot("alloc-step-%s.png" % tag)
        print(tag, "OK")
    finally:
        proc.terminate()


if __name__ == "__main__":
    run(1440, 900, "2800", "desktop-2800")
    run(1440, 900, "6000", "desktop-6000")
    run(375, 812, "6000", "mobile-6000")
    print("ALL OK")

