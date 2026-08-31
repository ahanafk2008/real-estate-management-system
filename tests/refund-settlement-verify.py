"""
One-off UX verification for /financial/refunds (details dialog) and
/financial/settlements against the local dev server, using the demo data
seeded by tests/refund-settlement-seed.py. Reuses the CDP approach from
tests/installment-dialog-verify.py.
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
CDP_PORT = 9226
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-refund-settlement-verify")
SHOT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "refund-settlement-verify-shots")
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
