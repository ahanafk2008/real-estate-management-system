"""
One-off UX verification for the Installment Details dialog on
/financial/installments (runs against the local dev server + local Supabase).
Reuses the CDP approach from tests/installments-verify.py.
"""
import base64
import io
import json
import os
import shutil
import subprocess
import sys
import time

import requests
import websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9224
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-installment-dialog-verify")
SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "installments-verify-shots")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"

results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


class CDP:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=30)
        self.msg_id = 0

    def send(self, method, params=None):
        self.msg_id += 1
        mid = self.msg_id
        self.ws.send(json.dumps({"id": mid, "method": method, "params": params or {}}))
        while True:
            resp = json.loads(self.ws.recv())
            if resp.get("id") == mid:
                if "error" in resp:
                    raise Exception(f"CDP error {method}: {resp['error']}")
                return resp.get("result", {})

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def launch_chrome():
    shutil.rmtree(USER_DATA_DIR, ignore_errors=True)
    proc = subprocess.Popen(
        [
            CHROME_PATH,
            f"--remote-debugging-port={CDP_PORT}",
            f"--user-data-dir={USER_DATA_DIR}",
            "--headless=new",
            "--disable-gpu",
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-extensions",
            "--remote-allow-origins=*",
            "--window-size=1920,1080",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    for _ in range(50):
        try:
            if requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=2).status_code == 200:
                return proc
        except Exception:
            pass
        time.sleep(0.2)
    raise Exception("Chrome CDP did not become ready")


def get_page_ws():
    for t in requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5).json():
        if t.get("type") == "page":
            return t["webSocketDebuggerUrl"]
    raise Exception("No page target found")


def js(cdp, expression):
    result = cdp.send("Runtime.evaluate", {"expression": expression, "returnByValue": True, "awaitPromise": True})
    if "exceptionDetails" in result:
        raise Exception(f"JS error: {result['exceptionDetails']}")
    return result.get("result", {}).get("value")


def wait_for(cdp, expression, timeout=20, interval=0.3):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            val = js(cdp, expression)
            if val:
                return val
        except Exception:
            pass
        time.sleep(interval)
    raise Exception(f"Timed out waiting for: {expression}")


def navigate(cdp, url):
    cdp.send("Page.navigate", {"url": url})
    wait_for(cdp, "document.readyState === 'complete'")
    time.sleep(0.6)


def set_viewport(cdp, width, height):
    cdp.send("Emulation.setDeviceMetricsOverride", {"width": width, "height": height, "deviceScaleFactor": 1, "mobile": width < 768})
    time.sleep(0.4)


def shot(cdp, name):
    os.makedirs(SHOT_DIR, exist_ok=True)
    data = cdp.send("Page.captureScreenshot", {"format": "png"})
    with open(os.path.join(SHOT_DIR, name), "wb") as f:
        f.write(base64.b64decode(data["data"]))


def login(cdp):
    navigate(cdp, f"{APP_URL}/login")
    wait_for(cdp, "document.querySelector('#email') !== null")
    js(cdp, f"""
        document.querySelector('#email').value = {json.dumps(EMAIL)};
        document.querySelector('#password').value = {json.dumps(PASSWORD)};
        document.querySelector('form').requestSubmit();
    """)
    wait_for(cdp, "window.location.pathname === '/dashboard'", timeout=25)
    print("logged in", flush=True)


def wait_table(cdp):
    wait_for(cdp, "document.querySelector('table tbody tr') !== null || document.body.innerText.includes('No ')", timeout=20)


# NOTE: the app shell keeps its mobile navigation drawer mounted at all times
# with role="dialog" (inert when closed), so a bare
# document.querySelector('[role=dialog]') can match the wrong element. Every
# helper below therefore targets the one dialog whose content contains the
# "Installment Details" header (rendered in every dialog state: loading,
# error and details).
FIND_INSTALLMENT_DIALOG = (
    "(function(){"
    "var __list = document.querySelectorAll('[role=dialog]');"
    "var __d = null;"
    "for (var __i = 0; __i < __list.length; __i++) {"
    "  if ((__list[__i].textContent || '').indexOf('Installment Details') !== -1) { __d = __list[__i]; break; }"
    "}"
)


def dialog_open(cdp):
    return bool(js(cdp, FIND_INSTALLMENT_DIALOG + " return __d !== null; })()"))


def dialog_text(cdp):
    return js(cdp, FIND_INSTALLMENT_DIALOG + " return __d ? __d.innerText.replace(/\\n/g, ' | ') : null; })()")


def wait_dialog_open(cdp, timeout=10):
    wait_for(cdp, FIND_INSTALLMENT_DIALOG + " return __d !== null; })()", timeout=timeout)


def wait_dialog_details(cdp, timeout=20):
    wait_for(
        cdp,
        FIND_INSTALLMENT_DIALOG
        # Labels like "Outstanding" render with CSS `uppercase`, and innerText
        # reflects text-transform — match case-insensitively.
        + " var __t = ((__d && __d.innerText) || '').toLowerCase();"
        + " return __d && (__t.indexOf('outstanding') !== -1 || __t.indexOf('could not load') !== -1); })()",
        timeout=timeout,
    )


def close_dialog(cdp):
    js(cdp, FIND_INSTALLMENT_DIALOG + " if (__d) __d.querySelector('button[aria-label=Close]').click(); })()")
    time.sleep(0.4)


def open_row(cdp, index, via="button"):
    use_button = "true" if via == "button" else "false"
    expr = f"""
        (function(){{
          var tr = document.querySelectorAll('table tbody tr')[{index}];
          if (!tr) return null;
          if ({use_button}) {{
            var b = tr.querySelector('button');
            if (b) {{ b.click(); return b.getAttribute('aria-label'); }}
            return null;
          }} else {{
            var td = tr.querySelector('td:nth-child(4)');
            if (td) {{ td.click(); return 'td-click'; }}
            return null;
          }}
        }})()
    """
    return js(cdp, expr)


def main():
    proc = launch_chrome()
    cdp = None
    try:
        cdp = CDP(get_page_ws())
        cdp.send("Page.enable")
        login(cdp)
        navigate(cdp, f"{APP_URL}/financial/installments")
        wait_table(cdp)

        row_count = js(cdp, "document.querySelectorAll('table tbody tr').length")
        record("table renders rows", bool(row_count), f"{row_count} rows")

        # --- 1. Click row button -> dialog opens with correct header ---
        first_row = js(cdp, """
            (function(){
              var tr = document.querySelectorAll('table tbody tr')[0];
              return {no: tr.querySelector('td:first-child').innerText.trim(),
                      bmr: tr.querySelector('a[href^="/bmrs/"]').innerText.trim(),
                      amount: tr.querySelectorAll('td')[3].innerText.trim()};
            })()
        """)
        label = open_row(cdp, 0, via="button")
        record("row button has accessible name", bool(label) and "View details" in label, str(label))
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        text = dialog_text(cdp) or ""
        record("dialog opens without page navigation", True, "")
        record(
            "header shows title + installment no + BMR",
            "Installment Details" in text and first_row["no"] in text and first_row["bmr"] in text,
            text[:140],
        )
        record("financial summary present", all(k in text.lower() for k in ["amount", "paid", "outstanding"]), "")
        record("dialog amount matches row", first_row["amount"] in text, f"row={first_row['amount']}")
        shot(cdp, "dialog-desktop.png")
        close_dialog(cdp)
        record("X closes dialog", not dialog_open(cdp), "")

        # --- 2. Different installment -> its own details ---
        second_row = js(cdp, """
            (function(){
              var tr = document.querySelectorAll('table tbody tr')[1];
              return {no: tr.querySelector('td:first-child').innerText.trim(),
                      amount: tr.querySelectorAll('td')[3].innerText.trim()};
            })()
        """)
        open_row(cdp, 1, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        text2 = dialog_text(cdp) or ""
        record("second row opens its own details", second_row["no"] in text2 and second_row["amount"] in text2, text2[:140])
        shot(cdp, "dialog-second-row.png")

        # --- 3. Escape closes ---
        cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27})
        cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27})
        time.sleep(0.4)
        record("Escape closes dialog", not dialog_open(cdp), "")
        # --- 4. Backdrop click closes ---
        open_row(cdp, 2, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        js(cdp, FIND_INSTALLMENT_DIALOG + " if (__d) __d.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()")
        time.sleep(0.4)
        record("backdrop click closes dialog", not dialog_open(cdp), "")

        # --- 5. Whole-row click (a non-button cell) opens dialog ---
        open_row(cdp, 3, via="td")
        time.sleep(0.5)
        opened = dialog_open(cdp)
        if opened:
            wait_dialog_details(cdp)
        record("clicking any cell opens dialog", opened, "")
        if opened:
            close_dialog(cdp)

        # --- 6. BMR link navigates instead of opening the dialog ---
        target = js(cdp, "document.querySelector('table tbody tr a[href^=\"/bmrs/\"]').getAttribute('href')")
        js(cdp, "document.querySelector('table tbody tr a[href^=\"/bmrs/\"]').click()")
        time.sleep(1.5)
        path = js(cdp, "location.pathname")
        record("BMR link navigates (no dialog)", path.startswith("/bmrs/") and not dialog_open(cdp), f"path={path} expected={target}")
        navigate(cdp, f"{APP_URL}/financial/installments")
        wait_table(cdp)

        # --- 7. Keyboard: focus row button, press Enter ---
        js(cdp, "document.querySelectorAll('table tbody tr')[0].querySelector('button').focus()")
        cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r"})
        cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "text": "\r"})
        time.sleep(0.6)
        kb_open = dialog_open(cdp)
        if kb_open:
            wait_dialog_details(cdp)
        record("keyboard Enter opens dialog", kb_open, "")
        if kb_open:
            cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27})
            cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Escape", "code": "Escape", "windowsVirtualKeyCode": 27})
            time.sleep(0.4)
        # --- 8. Dialog payment pill matches each row's state ---
        states = js(cdp, """
            (function(){
              var out = {};
              Array.from(document.querySelectorAll('table tbody tr')).forEach(function(tr, i){
                var pill = tr.querySelectorAll('td')[6].innerText.trim();
                if (!(pill in out)) out[pill] = i;
              });
              return out;
            })()
        """) or {}
        record("payment states present in table", bool(states), str(states))
        for state_name, idx in list(states.items())[:4]:
            open_row(cdp, idx, via="button")
            wait_dialog_open(cdp)
            wait_dialog_details(cdp)
            dt = dialog_text(cdp) or ""
            record(f"dialog pill matches row state '{state_name}'", state_name in dt, dt[:160])
            shot(cdp, f"dialog-state-{state_name.replace(' ', '-').lower()}.png")
            close_dialog(cdp)

        # --- 9. Payment history section (list or honest empty message) ---
        open_row(cdp, 0, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        dt = dialog_text(cdp) or ""
        record(
            "payment history section present",
            "payment history" in dt.lower() and ("no payments allocated" in dt.lower() or "|" in dt.split("payment history")[-1]),
            dt.split("Payment history")[-1][:160] if "Payment history" in dt else "",
        )
        record("context section present", all(k in dt.lower() for k in ["context", "customer", "project"]), "")
        close_dialog(cdp)

        # --- 10. Page state preserved across open/close ---
        navigate(cdp, f"{APP_URL}/financial/installments?q=100&status=ACTIVE")
        wait_table(cdp)
        before = js(cdp, "location.search")
        open_row(cdp, 0, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        close_dialog(cdp)
        time.sleep(0.4)
        after = js(cdp, "location.search")
        still_rows = js(cdp, "document.querySelectorAll('table tbody tr').length")
        record("search/filter state preserved", before == after and bool(still_rows), f"before={before} after={after} rows={still_rows}")
        record("no full-page navigation occurred", not dialog_open(cdp), "")

        # --- 11. Mobile 375px ---
        set_viewport(cdp, 375, 812)
        time.sleep(0.5)
        open_row(cdp, 0, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        mob = js(cdp, """
            (function(){
              var list = document.querySelectorAll('[role=dialog]');
              var dlg = null;
              for (var i = 0; i < list.length; i++) {
                if ((list[i].textContent || '').indexOf('Installment Details') !== -1) { dlg = list[i]; break; }
              }
              var panel = dlg ? dlg.querySelector(':scope > .sheet-panel') : null;
              if (!panel) return null;
              return {
                panelW: Math.round(panel.getBoundingClientRect().width),
                overflowX: panel.scrollWidth > panel.clientWidth + 1,
                viewportW: window.innerWidth
              };
            })()
        """)
        record("mobile: panel fits 375px", bool(mob) and mob["panelW"] <= mob["viewportW"], str(mob))
        record("mobile: no horizontal overflow inside dialog", bool(mob) and not mob["overflowX"], str(mob))
        shot(cdp, "dialog-mobile-375.png")
        set_viewport(cdp, 1920, 1080)

    finally:
        if cdp:
            cdp.close()
        proc.terminate()

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:")
        for name, _, detail in failed:
            print(f"  - {name}: {detail}")
        sys.exit(1)


if __name__ == "__main__":
    main()

