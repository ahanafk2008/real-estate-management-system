"""
One-off UX verification for the Development Charge Details dialog on
/financial/dev-charges (runs against the local dev server + local Supabase).
Reuses the CDP approach from tests/installment-dialog-verify.py.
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
CDP_PORT = 9225
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-dev-charge-verify")
SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "dev-charges-verify-shots")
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


FIND_DIALOG = (
    "(function(){"
    "var __list = document.querySelectorAll('[role=dialog]');"
    "var __d = null;"
    "for (var __i = 0; __i < __list.length; __i++) {"
    "  if ((__list[__i].textContent || '').indexOf('Development Charge Details') !== -1) { __d = __list[__i]; break; }"
    "}"
)


def dialog_open(cdp):
    return bool(js(cdp, FIND_DIALOG + " return __d !== null; })()"))


def dialog_text(cdp):
    return js(cdp, FIND_DIALOG + " return __d ? __d.innerText.replace(/\\n/g, ' | ') : null; })()")


def wait_dialog_open(cdp, timeout=10):
    wait_for(cdp, FIND_DIALOG + " return __d !== null; })()", timeout=timeout)


def wait_dialog_details(cdp, timeout=20):
    wait_for(
        cdp,
        FIND_DIALOG
        + " var __t = ((__d && __d.innerText) || '').toLowerCase();"
        + " return __d && (__t.indexOf('outstanding') !== -1 || __t.indexOf('could not load') !== -1); })()",
        timeout=timeout,
    )


def close_dialog(cdp):
    js(cdp, FIND_DIALOG + " if (__d) __d.querySelector('button[aria-label=Close]').click(); })()")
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


def send_key(cdp, key, code, vk):
    cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": key, "code": code, "windowsVirtualKeyCode": vk, "text": "\r"})
    cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": key, "code": code, "windowsVirtualKeyCode": vk, "text": "\r"})


def main():
    proc = launch_chrome()
    cdp = None
    try:
        return _run(cdp)
    finally:
        if cdp:
            cdp.close()
        proc.terminate()


def _run(cdp):
    cdp = CDP(get_page_ws())
    cdp.send("Page.enable")
    login(cdp)
    navigate(cdp, f"{APP_URL}/financial/dev-charges")
    wait_table(cdp)

    row_count = js(cdp, "document.querySelectorAll('table tbody tr').length")
    record("1. table renders rows", bool(row_count), f"{row_count} rows")
    if not row_count:
        record("2-20", False, "no development charges available to admin — cannot verify")
        return

    headers = js(cdp, "Array.from(document.querySelectorAll('table thead th')).map(function(t){return t.innerText.trim().toLowerCase()})") or []
    record(
        "2. correct table columns",
        "charge" in headers and "bmr" in headers and "customer" in headers and "amount" in headers
        and "paid" in headers and "outstanding" in headers and "date" in headers and "status" in headers and "due" not in headers,
        " | ".join(headers),
    )

    status_pills = js(cdp, """
        (function(){
          var tr = document.querySelectorAll('table tbody tr')[0];
          if (!tr) return null;
          return Array.from(tr.querySelectorAll('span')).map(function(s){return s.innerText.trim()}).filter(function(t){return t});
        })()
    """)
    record(
        "3. payment state visible",
        bool(status_pills) and any(p.lower() in ("unpaid", "paid", "partially paid") for p in status_pills),
        str(status_pills),
    )

    outstanding_visible = js(cdp, """
        (function(){
          var th = null;
          Array.from(document.querySelectorAll('table thead th')).forEach(function(t){ if (t.innerText.trim().toLowerCase()==='outstanding') { th = t; } });
          return th !== null;
        })()
    """)
    record("4. Outstanding is visible", bool(outstanding_visible), "")

    first_row = js(cdp, """
        (function(){
          var tr = document.querySelectorAll('table tbody tr')[0];
          var tds = tr.querySelectorAll('td');
          return {
            label: tds[0].innerText.trim(),
            bmr: tr.querySelector('a[href^="/bmrs/"]').innerText.trim(),
            amount: tds[3].innerText.trim(),
            paid: tds[4] ? tds[4].innerText.trim() : '',
            outstanding: tds[5] ? tds[5].innerText.trim() : ''
          };
        })()
    """)
    label = open_row(cdp, 0, via="button")
    record("row button has accessible name", bool(label) and "View details" in label, str(label))
    wait_dialog_open(cdp)
    wait_dialog_details(cdp)
    text = dialog_text(cdp) or ""
    record("5. first charge opens details", "Development Charge Details" in text, text[:120])
    record("6. real charge data appears", (first_row["label"] or "Development charge") in text, text[:160])
    record("7. amount matches table", first_row["amount"] in text, f"row={first_row['amount']}")
    record("8. paid matches table", not first_row["paid"] or first_row["paid"] in text, f"row={first_row['paid']}")
    record("9. outstanding in dialog", "Outstanding" in text or "outstanding" in text.lower(), "")
    record("summary present", all(k in text.lower() for k in ["amount", "paid", "outstanding"]), "")
    shot(cdp, "dev-charge-dialog.png")

    has_bmr_link = bool(js(cdp, FIND_DIALOG + " return __d ? __d.querySelector('a[href^=\\\"/bmrs/\\\"]') !== null : false; })()"))
    has_customer_link = bool(js(cdp, FIND_DIALOG + " return __d ? __d.querySelector('a[href^=\\\"/customers/\\\"]') !== null : false; })()"))
    record("10. BMR link in dialog", has_bmr_link, "")
    record("10b. customer link in dialog", has_customer_link, "")

    payment_text = (text.split("Payment history")[-1] if "Payment history" in text else text)
    record(
        "11. payment history renders",
        "payment history" in text.lower() and ("no payments allocated to this charge" in text.lower() or len(payment_text.strip()) > 0),
        payment_text[:160],
    )
    record("12. empty history is honest", "no payments allocated to this charge" in text.lower(), "")
    close_dialog(cdp)
    record("14. X closes dialog", not dialog_open(cdp), "")

    second_row = js(cdp, """
        (function(){
          var tr = document.querySelectorAll('table tbody tr')[1];
          if (!tr) return null;
          var tds = tr.querySelectorAll('td');
          return { label: tds[0].innerText.trim(), amount: tds[3].innerText.trim() };
        })()
    """)
    if second_row:
        open_row(cdp, 1, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        text2 = dialog_text(cdp) or ""
        record("13. second charge opens its own details", (second_row["label"] or "Development charge") in text2, text2[:140])
        shot(cdp, "dev-charge-dialog-second.png")
    else:
        record("13. second charge opens its own details", False, "fewer than 2 rows")


    # --- Escape closes ---
    send_key(cdp, "Escape", "Escape", 27)
    time.sleep(0.4)
    record("15. Escape closes dialog", not dialog_open(cdp), "")

    # --- Backdrop closes ---
    if not dialog_open(cdp):
        open_row(cdp, 0, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        js(cdp, FIND_DIALOG + " if (__d) __d.dispatchEvent(new MouseEvent('click', { bubbles: true })); })()")
        time.sleep(0.4)
        record("16. backdrop click closes dialog", not dialog_open(cdp), "")

    # --- BMR link navigates without opening dialog ---
    target = js(cdp, "document.querySelector('table tbody tr a[href^=\\\"/bmrs/\\\"]').getAttribute('href')")
    js(cdp, "document.querySelector('table tbody tr a[href^=\\\"/bmrs/\\\"]').click()")
    time.sleep(1.5)
    path = js(cdp, "location.pathname")
    record("18. BMR link navigates (no dialog)", path.startswith("/bmrs/") and not dialog_open(cdp), f"path={path} expected={target}")
    navigate(cdp, f"{APP_URL}/financial/dev-charges")
    wait_table(cdp)

    # --- Keyboard Enter opens ---
    js(cdp, "document.querySelectorAll('table tbody tr')[0].querySelector('button').focus()")
    send_key(cdp, "Enter", "Enter", 13)
    time.sleep(0.6)
    kb_open = dialog_open(cdp)
    if kb_open:
        wait_dialog_details(cdp)
    record("17. keyboard Enter opens dialog", kb_open, "")
    if kb_open:
        send_key(cdp, "Escape", "Escape", 27)
        time.sleep(0.4)

    # --- Search/filter state survives open/close ---
    bmr_no = (first_row.get("bmr") or "").replace("BMR ", "").strip()
    if bmr_no and bmr_no.isdigit():
        navigate(cdp, f"{APP_URL}/financial/dev-charges?q={bmr_no}&status=ACTIVE")
        wait_table(cdp)
        before = js(cdp, "location.search")
        open_row(cdp, 0, via="button")
        wait_dialog_open(cdp)
        wait_dialog_details(cdp)
        close_dialog(cdp)
        time.sleep(0.4)
        after = js(cdp, "location.search")
        still_rows = js(cdp, "document.querySelectorAll('table tbody tr').length")
        record("19. search/filter state preserved", before == after and bool(still_rows), f"before={before} after={after} rows={still_rows}")
    else:
        record("19. search/filter state preserved", False, f"no bmr number to search: {first_row}")

    # --- Mobile 375px ---
    navigate(cdp, f"{APP_URL}/financial/dev-charges")
    wait_table(cdp)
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
            if ((list[i].textContent || '').indexOf('Development Charge Details') !== -1) { dlg = list[i]; break; }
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
    record("20. mobile: panel fits 375px", bool(mob) and mob["panelW"] <= mob["viewportW"], str(mob))
    record("20b. mobile: no horizontal overflow inside dialog", bool(mob) and not mob["overflowX"], str(mob))
    shot(cdp, "dev-charge-dialog-mobile-375.png")
    set_viewport(cdp, 1920, 1080)

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    if failed:
        print("FAILED:")
        for name, _, detail in failed:
            print(f"  - {name}: {detail}")
        sys.exit(1)


if __name__ == "__main__":
    main()

