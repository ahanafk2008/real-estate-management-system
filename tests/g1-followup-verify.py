"""Authenticated EN/BN regression checks for the two G1 follow-up UI fixes.

Verifies, against an already-running app and database:
  - the BMR link-plot picker renders a NULL property price with the locale
    placeholder and a genuine zero price as ৳0, using the same labels/total
    cost hint as the form;
  - a LEGACY_PENDING BMR shows the pending-historical-schedule explanation and
    never the misleading "no outstanding balance / no unpaid obligations"
    wording, and does not render the all-zero ledger summary.

Read-only: it signs in, opens pages, types into the amount field and takes
screenshots. No form is submitted and no record is created or changed.

Environment overrides:
  APP_URL        default http://localhost:3010
  APP_EMAIL      default staff@rems-dev.test
  APP_PASSWORD   default password123
  BMR_LINK_ID    default 1fd51dd8-a5a0-4ce1-a413-50494a3347b8 (BMR 102)
  BMR_LEGACY_ID  default 234fbf24-f7c7-44bd-926a-b917e404b60d
  NULL_PLOT       default G1-FOLLOWUP-NULL-20261108
  ZERO_PLOT       default G1-ZERO-PRICE
  SHOT_DIR       default tests/g1-followup-shots
  CDP_PORT       default 9233

Run: python tests/g1-followup-verify.py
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
    pass

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = os.environ.get("APP_URL", "http://localhost:3010").rstrip("/")
APP_EMAIL = os.environ.get("APP_EMAIL", "staff@rems-dev.test")
APP_PASSWORD = os.environ.get("APP_PASSWORD", "password123")
BMR_LINK_ID = os.environ.get("BMR_LINK_ID", "1fd51dd8-a5a0-4ce1-a413-50494a3347b8")
BMR_LEGACY_ID = os.environ.get("BMR_LEGACY_ID", "234fbf24-f7c7-44bd-926a-b917e404b60d")
NULL_PLOT = os.environ.get("NULL_PLOT", "G1-FOLLOWUP-NULL-20261108")
ZERO_PLOT = os.environ.get("ZERO_PLOT", "G1-ZERO-PRICE")
CDP_PORT = int(os.environ.get("CDP_PORT", "9233"))
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-g1-followup-verify")
SHOT_DIR = os.environ.get(
    "SHOT_DIR", os.path.join(os.path.dirname(os.path.abspath(__file__)), "g1-followup-shots")
)
os.makedirs(SHOT_DIR, exist_ok=True)

PLACEHOLDER_EN = "Price not stated"
PLACEHOLDER_BN = "মূল্য উল্লেখ করা হয়নি"

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


def main():
    print("Starting Chrome...", flush=True)
    shutil.rmtree(USER_DATA_DIR, ignore_errors=True)
    proc = subprocess.Popen(
        [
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
        ]
    )
    try:
        for _ in range(60):
            try:
                if requests.get(
                    "http://localhost:" + str(CDP_PORT) + "/json/version", timeout=2
                ).status_code == 200:
                    break
            except Exception:
                pass
            time.sleep(0.2)
        else:
            raise RuntimeError("Chrome failed to start")

        ws_url = None
        for t in requests.get("http://localhost:" + str(CDP_PORT) + "/json", timeout=5).json():
            if t.get("type") == "page":
                ws_url = t["webSocketDebuggerUrl"]
                break
        cdp = websocket.create_connection(ws_url, timeout=30)
        msg_id = 0
        console_errors = []

        def send(method, params=None):
            nonlocal msg_id
            msg_id += 1
            cdp.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
            while True:
                resp = json.loads(cdp.recv())
                if resp.get("method") == "Runtime.consoleAPICalled" and resp.get("params", {}).get("type") in (
                    "error",
                    "assert",
                ):
                    args = resp["params"].get("args", [])
                    console_errors.append(
                        "console: " + " ".join(str(a.get("value", a.get("description", ""))) for a in args)
                    )
                elif resp.get("method") == "Runtime.exceptionThrown":
                    console_errors.append("exception: " + str(resp.get("params", {}).get("exceptionDetails", {})))
                elif resp.get("method") == "Log.entryAdded":
                    entry = resp.get("params", {}).get("entry", {})
                    if entry.get("level") == "error":
                        console_errors.append("log: " + str(entry.get("text", "")))
                if resp.get("id") == msg_id:
                    if "error" in resp:
                        raise RuntimeError("CDP error " + method + ": " + str(resp["error"]))
                    return resp.get("result", {})

        def js(expr):
            return send(
                "Runtime.evaluate",
                {"expression": expr, "returnByValue": True, "awaitPromise": True},
            )

        def value(expr):
            return js(expr).get("result", {}).get("value")

        def wait_for(expr, timeout=30):
            deadline = time.time() + timeout
            while time.time() < deadline:
                try:
                    v = value(expr)
                    if v:
                        return v
                except Exception:
                    pass
                time.sleep(0.3)
            raise RuntimeError("Timed out: " + expr)

        def body_text():
            return value("document.body.innerText") or ""

        def screenshot(name):
            data = send("Page.captureScreenshot", {"format": "png"})["data"]
            path = os.path.join(SHOT_DIR, name)
            with open(path, "wb") as f:
                f.write(base64.b64decode(data))
            print("  screenshot " + path, flush=True)

        def scroll_to_text(text):
            return value(
                """
                (() => {
                    const el = Array.from(document.querySelectorAll('div'))
                        .find(n => n.className && n.className.includes('border-danger') && n.textContent.includes(%s));
                    if (!el) return false;
                    el.scrollIntoView({ block: 'center' });
                    return true;
                })()
                """
                % json.dumps(text)
            )

        def navigate(url):
            send("Page.navigate", {"url": url})
            wait_for("document.readyState === 'complete'")
            time.sleep(1.0)

        send("Runtime.enable")
        send("Log.enable")

        def set_locale(locale):
            js(f"document.cookie = 'rems_locale={locale}; path=/; max-age=86400';")

        def login():
            navigate(APP_URL + "/login")
            js(
                """
                (() => {
                    const setV = (sel, v) => {
                        const el = document.querySelector(sel);
                        Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, v);
                        el.dispatchEvent(new Event("input", { bubbles: true }));
                    };
                    setV("#email", %s);
                    setV("#password", %s);
                    document.querySelector("form").requestSubmit();
                })()
                """
                % (json.dumps(APP_EMAIL), json.dumps(APP_PASSWORD))
            )
            wait_for("!window.location.pathname.startsWith('/login')")
            time.sleep(0.8)

        def open_plot_picker():
            clicked = value(
                """
                (() => {
                    const b = document.querySelector('button[aria-label="Plot"]');
                    if (!b) return false;
                    b.click(); return true;
                })()
                """
            )
            if not clicked:
                raise RuntimeError("Plot trigger not found")
            time.sleep(0.4)

        def plot_option_labels():
            return value(
                """
                Array.from(document.querySelectorAll('[role="option"]')).map(o => o.innerText.trim())
                """
            ) or []

        def choose_plot(plot_number):
            clicked = value(
                """
                (() => {
                    const b = Array.from(document.querySelectorAll('[role="option"]'))
                        .find(o => o.innerText.includes(%s));
                    if (!b) return false;
                    b.click(); return true;
                })()
                """
                % json.dumps(plot_number)
            )
            if not clicked:
                raise RuntimeError("Plot option not found: " + plot_number)
            time.sleep(0.5)

        # ---- sign in ----
        login()
        record("Authenticated sign-in succeeds", True, APP_EMAIL)

        # ---- link-plot picker, English ----
        link_url = APP_URL + "/bmrs/" + BMR_LINK_ID + "/link-plot"
        set_locale("en")
        navigate(link_url)
        wait_for("document.body.innerText.includes('Link plot to BMR')")
        open_plot_picker()
        labels_en = plot_option_labels()
        screenshot("01-link-plot-picker-en.png")
        null_label_en = NULL_PLOT + " — " + PLACEHOLDER_EN
        zero_label_en = ZERO_PLOT + " — ৳0"
        record("EN picker: NULL price uses 'Price not stated'", null_label_en in labels_en, null_label_en)
        record("EN picker: NULL price is not shown as ৳0", (NULL_PLOT + " — ৳0") not in labels_en)
        record("EN picker: genuine zero price is ৳0", zero_label_en in labels_en, zero_label_en)
        choose_plot(NULL_PLOT)
        en_hint_null = body_text()
        record("EN picker: selected NULL total cost uses the placeholder",
               "Total cost " + PLACEHOLDER_EN in en_hint_null)
        record("EN picker: selected NULL total cost is not ৳0",
               "Total cost ৳0" not in en_hint_null)
        screenshot("02-link-plot-null-selected-en.png")
        open_plot_picker()
        choose_plot(ZERO_PLOT)
        en_hint_zero = body_text()
        record("EN picker: selected zero total cost remains ৳0",
               "Total cost ৳0" in en_hint_zero)
        screenshot("03-link-plot-zero-selected-en.png")

        # ---- link-plot picker, Bengali ----
        set_locale("bn")
        navigate(link_url)
        wait_for("document.body.innerText.includes('Link plot to BMR')")
        open_plot_picker()
        labels_bn = plot_option_labels()
        screenshot("04-link-plot-picker-bn.png")
        null_label_bn = NULL_PLOT + " — " + PLACEHOLDER_BN
        zero_label_bn = ZERO_PLOT + " — ৳0"
        record("BN picker: NULL price uses the locale placeholder", null_label_bn in labels_bn, null_label_bn)
        record("BN picker: NULL price is not shown as ৳0", (NULL_PLOT + " — ৳0") not in labels_bn)
        record("BN picker: genuine zero price is ৳0", zero_label_bn in labels_bn, zero_label_bn)
        choose_plot(NULL_PLOT)
        bn_hint_null = body_text()
        record("BN picker: selected NULL total cost uses the placeholder",
               "Total cost " + PLACEHOLDER_BN in bn_hint_null)
        record("BN picker: selected NULL total cost is not ৳0",
               "Total cost ৳0" not in bn_hint_null)
        screenshot("05-link-plot-null-selected-bn.png")
        open_plot_picker()
        choose_plot(ZERO_PLOT)
        bn_hint_zero = body_text()
        record("BN picker: selected zero total cost remains ৳0", "Total cost ৳0" in bn_hint_zero)
        screenshot("06-link-plot-zero-selected-bn.png")

        # ---- legacy payment block, English ----
        legacy_url = APP_URL + "/financial/payments/new?bmr=" + BMR_LEGACY_ID
        set_locale("en")
        navigate(legacy_url)
        wait_for("document.body.innerText.includes('LEGACY-G1-001')")
        legacy_text_en = body_text()
        lowered = legacy_text_en.lower()
        record("EN legacy: ledger-zero summary is replaced",
               "Total Outstanding Balance" not in legacy_text_en
               and "Ledger totals are unavailable until this BMR's historical schedule is finalized." in legacy_text_en)
        js(
            """
            (() => {
                const el = document.querySelector('input[type="number"]');
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "1000");
                el.dispatchEvent(new Event("input", { bubbles: true }));
            })()
            """
        )
        time.sleep(0.5)
        legacy_text_en = body_text()
        lowered = legacy_text_en.lower()
        record("EN legacy: block explains the pending historical schedule",
               "historical schedule is still pending" in lowered
               and "cannot be allocated" in lowered)
        record("EN legacy: block does not claim no outstanding balance",
               "no outstanding balance" not in lowered and "no unpaid obligations" not in lowered)
        record("EN legacy: block does not imply the balance is zero",
               "not been confirmed as zero" in lowered)
        cont_disabled = value(
            """
            (() => {
                const b = Array.from(document.querySelectorAll("button"))
                    .find(b => b.textContent.trim() === "Continue");
                return b ? b.disabled : null;
            })()
            """
        )
        record("EN legacy: Continue is disabled", cont_disabled is True, "disabled=%s" % cont_disabled)
        scrolled = scroll_to_text("historical schedule is still pending")
        record("EN legacy: block reached for screenshot", scrolled is True)
        screenshot("07-legacy-block-en.png")

        # ---- legacy payment block, Bengali ----
        set_locale("bn")
        navigate(legacy_url)
        wait_for("document.body.innerText.includes('LEGACY-G1-001')")
        legacy_text_bn = body_text()
        record("BN legacy: ledger-zero summary is replaced",
               "লেজারের মোট হিসাব পাওয়া যাবে না" in legacy_text_bn)
        js(
            """
            (() => {
                const el = document.querySelector('input[type="number"]');
                Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set.call(el, "1000");
                el.dispatchEvent(new Event("input", { bubbles: true }));
            })()
            """
        )
        time.sleep(0.5)
        legacy_text_bn = body_text()
        record("BN legacy: block explains the pending historical schedule",
               "ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ" in legacy_text_bn
               and "পেমেন্ট বরাদ্দ করা যাবে না" in legacy_text_bn)
        record("BN legacy: block does not claim the balance is zero",
               "শূন্য বলে নিশ্চিত করা হয়নি" in legacy_text_bn)
        scrolled = scroll_to_text("ঐতিহাসিক সময়সূচি এখনও অপেক্ষমাণ")
        record("BN legacy: block reached for screenshot", scrolled is True)
        screenshot("08-legacy-block-bn.png")

        set_locale("en")
        record("No browser console errors", len(console_errors) == 0,
               "; ".join(console_errors[:5]) if console_errors else "none")

        passed = sum(1 for _, ok, _ in results if ok)
        print("", flush=True)
        print("%d/%d checks passed" % (passed, len(results)), flush=True)
        if passed != len(results):
            sys.exit(2)
    finally:
        try:
            proc.terminate()
        except Exception:
            pass


if __name__ == "__main__":
    main()
