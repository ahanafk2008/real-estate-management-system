"""Browser UX verification for the payment allocation wizard (CDP).

Checks:
- "Auto-distribute payment" wording (no "Select all installments")
- "Total Outstanding Balance" (top BMR summary) vs "Current Payment"/"Allocated"/"Unallocated"
- Auto-distribute behavior for 2800 / 6000 / 15000
- Row alignment (checkbox/label offsets consistent), no horizontal overflow at 1440x900 and 375x812
- Review step shows "Current Payment"
"""
import base64
import io
import json
import os
import re
import shutil
import subprocess
import sys
import time

import requests
import websocket

try:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
except Exception:
    sys.stdout = open(os.devnull, "w", encoding="utf-8")
_log_path = os.environ.get(
    "ALLOC_UX_LOG",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "alloc-ux-result.txt"),
)
_log_file = open(_log_path, "w", encoding="utf-8")


def out(*args):
    msg = " ".join(str(a) for a in args)
    try:
        print(msg, flush=True)
    except Exception:
        pass
    _log_file.write(msg + "\n")
    _log_file.flush()


def _excepthook(t, v, tb):
    out("FATAL: %s: %s" % (getattr(t, "__name__", t), v))


sys.excepthook = _excepthook



CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = os.environ.get("APP_URL", "http://localhost:3000").rstrip("/")
APP_EMAIL = os.environ.get("APP_EMAIL", "admin@rems-dev.test")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "password123")
CDP_PORT = int(os.environ.get("CDP_PORT", "9229"))
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-alloc-ux-verify")
SHOT_DIR = os.environ.get(
    "SHOT_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "alloc-ux-shots")
)
os.makedirs(SHOT_DIR, exist_ok=True)

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    out(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}")


out("Starting Chrome...")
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
    "--window-size=1440,900",
    "about:blank",
])
try:
    for _ in range(50):
        try:
            if requests.get("http://localhost:" + str(CDP_PORT) + "/json/version", timeout=2).status_code == 200:
                break
        except Exception:
            pass
        time.sleep(0.2)
    else:
        out("Chrome failed to start")
        sys.exit(1)

    ws_url = None
    for t in requests.get("http://localhost:" + str(CDP_PORT) + "/json", timeout=5).json():
        if t.get("type") == "page":
            ws_url = t["webSocketDebuggerUrl"]
            break
    cdp = websocket.create_connection(ws_url, timeout=30)

    msg_id = 0

    def cdp_send(method, params=None):
        global msg_id
        msg_id += 1
        cdp.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
        while True:
            resp = json.loads(cdp.recv())
            if resp.get("id") == msg_id:
                if "error" in resp:
                    raise Exception("CDP error " + method + ": " + str(resp["error"]))
                return resp.get("result", {})

    def js(expr):
        return cdp_send("Runtime.evaluate", {"expression": expr, "returnByValue": True, "awaitPromise": True})

    def wait_for(expr, timeout=25):
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                val = js(expr).get("result", {}).get("value")
                if val:
                    return val
            except Exception:
                pass
            time.sleep(0.3)
        raise Exception("Timed out: " + expr)

    def body_text():
        return js("document.body.innerText").get("result", {}).get("value", "")

    def screenshot(name):
        data = cdp_send("Page.captureScreenshot", {"format": "png"})["data"]
        with open(os.path.join(SHOT_DIR, name), "wb") as f:
            f.write(base64.b64decode(data))

    # ---- login ----
    cdp_send("Page.navigate", {"url": APP_URL + "/login"})
    wait_for("document.readyState === 'complete'")
    time.sleep(0.6)
    js('''
        const setV = (sel, v) => {
            const el = document.querySelector(sel);
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, v);
            el.dispatchEvent(new Event("input", { bubbles: true }));
        };
        setV("#email", %s);
        setV("#password", %s);
        document.querySelector("form").requestSubmit();
    ''' % (json.dumps(APP_EMAIL), json.dumps(APP_PASSWORD)))
    wait_for("!window.location.pathname.startsWith('/login')")
    time.sleep(0.8)
    out("Logged in")

    # ---- find a BMR with outstanding balance + installments ----
    cdp_send("Page.navigate", {"url": APP_URL + "/bmrs"})
    wait_for("document.readyState === 'complete'")
    time.sleep(1.0)
    ids = js('''
        Array.from(document.querySelectorAll('a[href*="/bmrs/"]'))
            .map(a => a.getAttribute("href").split("/")[2])
            .filter(id => id && /^[0-9a-f-]{36}$/i.test(id))
            .filter((v, i, a) => a.indexOf(v) === i)
            .slice(0, 6)
    ''').get("result", {}).get("value", [])
    out("Candidate BMRs:", ids)

    chosen = None
    for bid in ids:
        cdp_send("Page.navigate", {"url": APP_URL + "/financial/payments/new?bmr=" + bid})
        wait_for("document.readyState === 'complete'")
        time.sleep(1.0)
        text = body_text().lower()
        m = re.search(r"total outstanding balance\s*৳\s*([\d,]+)", text)
        if m and m.group(1).strip("0,") != "":
            chosen = bid
            break
    record("Found BMR with outstanding balance", chosen is not None, chosen or ("none of %s" % ids))
    if not chosen:
        sys.exit(0)
    bmr_url = APP_URL + "/financial/payments/new?bmr=" + chosen

    # ---- Case 5: a BMR with nothing allocatable must reject a new payment ----
    # The candidate list can put a BMR with a positive balance first, so scan
    # the visible BMRs for a blocked one (LEGACY_PENDING or genuinely settled).
    blocked_id = None
    blocked_kind = None
    for bid in ids:
        cdp_send("Page.navigate", {"url": APP_URL + "/financial/payments/new?bmr=" + bid})
        wait_for("document.readyState === 'complete'")
        time.sleep(0.9)
        js('''
            (() => {
                const el = document.querySelector('input[type="number"]');
                if (!el) return false;
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "1000");
                el.dispatchEvent(new Event("input", { bubbles: true }));
                return true;
            })()
        ''')
        time.sleep(0.4)
        lower5 = body_text().lower()
        if "historical schedule is still pending" in lower5:
            blocked_id, blocked_kind = bid, "legacy"
            break
        if "no outstanding balance" in lower5 and "a payment cannot be recorded" in lower5:
            blocked_id, blocked_kind = bid, "fully-paid"
            break

    if blocked_kind == "legacy":
        lower5 = body_text().lower()
        blocked = (
            "cannot be allocated" in lower5
            and "no outstanding balance" not in lower5
            and "no unpaid obligations" not in lower5
        )
        record("Case5 legacy-pending BMR: schedule-pending block shown", blocked, blocked_id)
    elif blocked_kind == "fully-paid":
        record("Case5 fully-paid BMR: 'no outstanding balance' validation shown", True, blocked_id)
    else:
        record("Case5 blocked BMR found", False, "none of %s" % ids)

    cont_disabled = js('''
        (() => {
            const b = Array.from(document.querySelectorAll("button"))
                .find(b => b.textContent.trim() === "Continue");
            return b ? b.disabled : null;
        })()
    ''').get("result", {}).get("value")
    record("Case5 blocked BMR: Continue disabled (wizard cannot proceed)", cont_disabled is True,
           "Continue disabled: %s" % cont_disabled)


    def run_case(amount, expect, label):
        cdp_send("Page.navigate", {"url": bmr_url})
        wait_for("document.readyState === 'complete'")
        time.sleep(1.0)
        text0 = body_text().lower()
        record(label + ": top summary says 'Total Outstanding Balance'", "total outstanding balance" in text0)
        record(label + ": no bare 'Remaining' label anywhere", "remaining" not in text0,
               "occurrences: " + str(text0.count("remaining")))
        ok = js('''
            (() => {
                const el = document.querySelector('input[type="number"]');
                if (!el) return false;
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "%s");
                el.dispatchEvent(new Event("input", { bubbles: true }));
                return true;
            })()
        ''' % amount).get("result", {}).get("value")
        record(label + ": amount filled", bool(ok))
        time.sleep(0.3)
        for _ in range(2):
            clicked = js('''
                (() => {
                    const b = Array.from(document.querySelectorAll("button"))
                        .find(b => b.textContent.trim() === "Continue" && !b.disabled);
                    if (!b) return false;
                    b.click(); return true;
                })()
            ''').get("result", {}).get("value")
            if not clicked:
                record(label + ": Continue click", False, "button not found/enabled")
                return
            time.sleep(0.5)
        text2 = body_text()
        record(label + ": installment rows present", "Installment 1" in text2)
        record(label + ": allocation summary labels",
               all(k in text2 for k in ["Current Payment", "Allocated", "Unallocated"]))
        record(label + ": no 'Select all installments'", "Select all installments" not in text2)
        btn = js('''
            (() => {
                const b = Array.from(document.querySelectorAll("button"))
                    .find(b => b.textContent.trim() === "Auto-distribute payment");
                if (!b) return null;
                b.click(); return true;
            })()
        ''').get("result", {}).get("value")
        record(label + ": 'Auto-distribute payment' button clicked", btn is True)
        time.sleep(0.5)
        text3 = body_text()
        for k, v in expect.items():
            hit = re.search(re.escape(k) + r"\s*৳\s*" + re.escape(v), text3) is not None
            record(label + (": %s = ৳%s" % (k, v)), hit,
                   "found" if hit else text3[:500].replace("\n", " | "))
        record(label + ": unfunded rows marked 'Not selected · ৳0'", "Not selected · ৳0" in text3)
        align = js('''
            (() => {
                const boxes = Array.from(document.querySelectorAll('input[type="checkbox"]'));
                const rows = boxes.map(c => c.parentElement.offsetLeft);
                const boxOffsets = Array.from(new Set(boxes.map(c => c.offsetLeft)));
                return { boxOffsets, rowOffsets: Array.from(new Set(rows)),
                         scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth };
            })()
        ''').get("result", {}).get("value", {})
        record(label + ": checkbox alignment consistent", len(align.get("boxOffsets", [])) <= 1, str(align.get("boxOffsets")))
        record(label + ": row content alignment consistent", len(align.get("rowOffsets", [])) <= 1, str(align.get("rowOffsets")))
        record(label + ": no horizontal overflow", align.get("scrollW", 0) <= align.get("innerW", 1),
               "scrollW=%s innerW=%s" % (align.get("scrollW"), align.get("innerW")))
        clicked = js('''
            (() => {
                const b = Array.from(document.querySelectorAll("button"))
                    .find(b => b.textContent.trim() === "Continue" && !b.disabled);
                if (!b) return false; b.click(); return true;
            })()
        ''').get("result", {}).get("value")
        time.sleep(0.5)
        if clicked:
            record(label + ": review shows 'Current Payment'", "Current Payment" in body_text())
        else:
            record(label + ": review reachable", False, "Continue disabled on allocation step")
        screenshot(label.replace(" ", "_") + "_desktop.png")

    # Cases at 1440x900
    run_case("2800", {"Allocated": "2,800", "Unallocated": "0"}, "Case1-2800")
    run_case("6000", {"Allocated": "6,000", "Unallocated": "0"}, "Case2-6000")
    run_case("15000", {"Allocated": "15,000", "Unallocated": "0"}, "Case3-15000")

    # ---- mobile 375x812 ----
    cdp_send("Emulation.setDeviceMetricsOverride", {"width": 375, "height": 812, "deviceScaleFactor": 2, "mobile": True})
    cdp_send("Page.navigate", {"url": bmr_url})
    wait_for("document.readyState === 'complete'")
    time.sleep(1.2)
    js('''
        (() => {
            const el = document.querySelector('input[type="number"]');
            Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "6000");
            el.dispatchEvent(new Event("input", { bubbles: true }));
        })()
    ''')
    time.sleep(0.3)
    for _ in range(2):
        js('Array.from(document.querySelectorAll("button"))'
           '.find(b => b.textContent.trim() === "Continue" && !b.disabled)?.click()')
        time.sleep(0.5)
    js('Array.from(document.querySelectorAll("button"))'
       '.find(b => b.textContent.trim() === "Auto-distribute payment")?.click()')
    time.sleep(0.6)
    align = js('''
        (() => ({ scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth }))()
    ''').get("result", {}).get("value", {})
    record("Mobile 375x812: no horizontal overflow", align.get("scrollW", 0) <= align.get("innerW", 1),
           "scrollW=%s innerW=%s" % (align.get("scrollW"), align.get("innerW")))
    mtext = body_text()
    record("Mobile 375x812: labels intact",
           all(k in mtext for k in ["Current Payment", "Allocated", "Unallocated", "Auto-distribute payment"]))
    screenshot("mobile_375_step2.png")

    passed = sum(1 for _, ok, _ in results if ok)
    out("") ; out("%d/%d checks passed" % (passed, len(results)))
    if passed != len(results):
        sys.exit(2)
finally:
    proc.terminate()



