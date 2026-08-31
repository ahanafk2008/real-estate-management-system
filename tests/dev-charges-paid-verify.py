"""
Focused CDP verification of the Development Charges dialog for the "Partially
paid" / "Paid" states and the non-empty payment history list, using the seeded
payments created via the authoritative record_payment RPC.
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
CDP_PORT = 9228
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-dev-charge-paid-verify")
EMAIL = "admin@rems-dev.test"
PASSWORD = "password123"
results = []


def record(name, ok, detail=""):
    results.append((name, ok, detail))
    print(f"  {'PASS' if ok else 'FAIL'} {name}: {detail}", flush=True)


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
                    if "exceptionDetails" in r.get("result", {}):
                        raise Exception("JS error")
                    return r.get("result", {}).get("result", {}).get("value")

        def wait(expr, timeout=20):
            for _ in range(int(timeout / 0.2)):
                try:
                    if js(expr):
                        return
                except Exception:
                    pass
                time.sleep(0.2)
            raise Exception("timeout " + expr)

        def nav(url):
            ws.send(json.dumps({"id": 0, "method": "Page.navigate", "params": {"url": url}}))
            time.sleep(1.2)
            wait("document.readyState==='complete'")

        FIND = ("(function(){var l=document.querySelectorAll('[role=dialog]');var d=null;"
                "for(var i=0;i<l.length;i++){if((l[i].textContent||'').indexOf('Development Charge Details')!==-1){d=l[i];break;}}")

        def dtable(i):
            return js("""
                (function(){
                  var tr = document.querySelectorAll('table tbody tr')[%d];
                  if (!tr) return null;
                  var td = tr.querySelectorAll('td');
                  var pills = Array.from(tr.querySelectorAll('span')).map(function(s){return s.innerText.trim()}).filter(function(t){return t});
                  return { label: td[0].innerText.trim(), amount: td[3].innerText.trim(), paid: td[4].innerText.trim(), outstanding: td[5].innerText.trim(), pills: pills };
                })()
            """ % i)

        nav(f"{APP_URL}/login")
        wait("document.querySelector('#email')!==null")
        js("document.querySelector('#email').value=%r;document.querySelector('#password').value=%r;document.querySelector('form').requestSubmit()" % (EMAIL, PASSWORD))
        wait("window.location.pathname==='/dashboard'", 25)
        nav(f"{APP_URL}/financial/dev-charges")
        wait("document.querySelectorAll('table tbody tr').length > 0 || document.body.innerText.includes('No ')")

        rows = []
        n = js("document.querySelectorAll('table tbody tr').length")
        for i in range(n):
            r = dtable(i)
            if r:
                rows.append(r)
        record("rows read", len(rows) > 0, str(rows))

        for r in rows:
            paid_num = int(r["paid"].replace("৳", "").replace(",", ""))
            amt_num = int(r["amount"].replace("৳", "").replace(",", ""))
            out_num = int(r["outstanding"].replace("৳", "").replace(",", ""))
            expected = "Paid" if paid_num >= amt_num else ("Partially paid" if paid_num > 0 else "Unpaid")
            record(f"row payment state matches ({r['label']})", expected in r["pills"], f"pills={r['pills']} expected={expected}")
            record(f"row outstanding arithmetic ({r['label']})", (amt_num - paid_num) == out_num, f"{amt_num}-{paid_num}={out_num}")

        for i in range(len(rows)):
            js("document.querySelectorAll('table tbody tr')[%d].querySelector('button').click()" % i)
            wait(FIND + " return d!==null; })()")
            wait(FIND + " var t=((d&&d.innerText)||'').toLowerCase(); return d&&(t.indexOf('outstanding')!==-1||t.indexOf('could not load')!==-1); })()")
            text = js(FIND + " return d?d.innerText.replace(/\\n/g,' | '):null; })()") or ""
            r = rows[i]
            record(f"dialog paid matches row ({r['label']})", r["paid"] in text, f"row={r['paid']}")
            record(f"dialog outstanding matches row ({r['label']})", r["outstanding"] in text, f"row={r['outstanding']}")
            non_empty = "payment history" in text.lower() and "no payments allocated to this charge" not in text.lower()
            has_alloc = "VERIFY-" in text
            record(f"dialog shows non-empty payment history ({r['label']})", non_empty, text.split("Payment history")[-1][:180] if "Payment history" in text else "")
            record(f"payment allocation has reference ({r['label']})", has_alloc, "")
            js(FIND + " if(d) d.querySelector('button[aria-label=Close]').click(); })()")
            time.sleep(0.4)

        ws.close()
    finally:
        proc.terminate()

    failed = [r for r in results if not r[1]]
    print(f"\n{len(results) - len(failed)}/{len(results)} checks passed")
    for name, _, detail in failed:
        print(f"  FAILED - {name}: {detail}")
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()

