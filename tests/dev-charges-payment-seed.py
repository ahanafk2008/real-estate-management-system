"""
One-off: seed real payment allocations against the two development charges in
the local dev DB using the authoritative record_payment RPC, so the dialog's
"Partially paid"/"Paid" states and non-empty payment history can be verified.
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

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")

CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9227
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-dev-charge-seed")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"


env = open(".env.local", encoding="utf-8").read()
SUPA_URL = re.search(r"^NEXT_PUBLIC_SUPABASE_URL\s*=\s*(.+)$", env, re.M).group(1).strip()
ANON = re.search(r"^NEXT_PUBLIC_SUPABASE_ANON_KEY\s*=\s*(.+)$", env, re.M).group(1).strip()


def main():
    shutil.rmtree(USER_DATA_DIR, ignore_errors=True)
    proc = subprocess.Popen(
        [CHROME_PATH, f"--remote-debugging-port={CDP_PORT}", f"--user-data-dir={USER_DATA_DIR}",
         "--headless=new", "--disable-gpu", "--remote-allow-origins=*", "about:blank"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    try:
        for _ in range(50):
            try:
                if requests.get(f"http://localhost:{CDP_PORT}/json/version", timeout=2).status_code == 200:
                    break
            except Exception:
                pass
            time.sleep(0.2)
        ws_url = None
        for t in requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5).json():
            if t.get("type") == "page":
                ws_url = t["webSocketDebuggerUrl"]
        ws = websocket.create_connection(ws_url, timeout=30)
        mid = 0

        def js(expr):
            nonlocal mid
            mid += 1
            ws.send(json.dumps({"id": mid, "method": "Runtime.evaluate", "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}))
            while True:
                r = json.loads(ws.recv())
                if r.get("id") == mid:
                    return r.get("result", {}).get("result", {}).get("value")

        def wait(expr):
            for _ in range(120):
                try:
                    if js(expr):
                        return
                except Exception:
                    pass
                time.sleep(0.2)
            raise Exception("timeout")

        def nav(url):
            ws.send(json.dumps({"id": 0, "method": "Page.navigate", "params": {"url": url}}))
            time.sleep(1.2)
            wait("document.readyState==='complete'")

        nav(f"{APP_URL}/login")
        wait("document.querySelector('#email')!==null")
        js("document.querySelector('#email').value=%r;document.querySelector('#password').value=%r;document.querySelector('form').requestSubmit()" % (EMAIL, PASSWORD))
        wait("window.location.pathname==='/dashboard'")
        cookies = js("document.cookie")
        m = re.search(r"sb-127-auth-token=([^;]+)", cookies)
        b64 = m.group(1).replace("base64-", "")
        b64 += "=" * (-len(b64) % 4)
        payload = json.loads(base64.b64decode(b64))
        token = payload["access_token"]
        actor = payload["user"]["id"]
        print("logged in as", actor, flush=True)

        hdr = {"apikey": ANON, "Authorization": "Bearer " + token, "Content-Type": "application/json"}
        charges = requests.get(
            f"{SUPA_URL}/rest/v1/development_charges?select=id,bmr_id,label,amount_due,paid_amount,status&order=created_at",
            headers=hdr, timeout=10,
        ).json()
        print("charges:", json.dumps(charges, indent=1), flush=True)
        if not charges:
            print("NO CHARGE DATA TO SEED — skipping", flush=True)
            return

        today = time.strftime("%Y-%m-%d")
        ordered = sorted(charges, key=lambda c: c["amount_due"])
        # partial payment on the smaller charge if underpaid, full payment on the larger
        for c in ordered:
            remaining = c["amount_due"] - c["paid_amount"]
            if remaining <= 0:
                continue
            pay_amt = min(remaining, max(1, round(c["amount_due"] / 2)))
            plan = [{"type": "DEV_CHARGE", "target_id": c["id"], "amount": pay_amt, "bmr_property_id": None}]
            r = requests.post(
                f"{SUPA_URL}/rest/v1/rpc/record_payment",
                headers=hdr,
                json={
                    "p_bmr_id": c["bmr_id"],
                    "p_amount": pay_amt,
                    "p_payment_date": today,
                    "p_method": "CASH",
                    "p_plan": plan,
                    "p_actor_id": actor,
                    "p_receipt_number": f"VERIFY-{int(time.time())}",
                    "p_notes": "dev-charges UX verification seed",
                },
                timeout=10,
            )
            print(f"record_payment {c['label']} amount={pay_amt} => status={r.status_code} {r.text[:200]}", flush=True)

        print("DONE", flush=True)
        ws.close()
    finally:
        proc.terminate()


if __name__ == "__main__":
    main()
