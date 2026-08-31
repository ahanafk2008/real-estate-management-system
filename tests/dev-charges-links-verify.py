"""
Compact CDP check: the Development Charges dialog's BMR/customer/project/
property(plot) links resolve to real pages (no 404), and the property row is
present only when the charge has a bmr_property_id.
"""
import io, json, os, shutil, subprocess, sys, time
import requests, websocket

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8", errors="replace")
CHROME_PATH = r"C:\Program Files\Google\Chrome\Application\chrome.exe"
APP_URL = "http://localhost:3000"
CDP_PORT = 9229
USER_DATA_DIR = os.path.join(os.environ.get("TEMP", "/tmp"), "rems-dev-charge-links-verify")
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
        for t in requests.get(f"http://localhost:{CDP_PORT}/json", timeout=5).json():
            if t.get("type") == "page":
                ws = websocket.create_connection(t["webSocketDebuggerUrl"], timeout=30)
                break
        mid = 0

        def js(expr):
            nonlocal mid
            mid += 1
            ws.send(json.dumps({"id": mid, "method": "Runtime.evaluate", "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}))
            while True:
                r = json.loads(ws.recv())
                if r.get("id") == mid:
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
            time.sleep(1.4)
            wait("document.readyState==='complete'")

        FIND = ("(function(){var l=document.querySelectorAll('[role=dialog]');var d=null;"
                "for(var i=0;i<l.length;i++){if((l[i].textContent||'').indexOf('Development Charge Details')!==-1){d=l[i];break;}}")

        nav(f"{APP_URL}/login")
        wait("document.querySelector('#email')!==null")
        js("document.querySelector('#email').value=%r;document.querySelector('#password').value=%r;document.querySelector('form').requestSubmit()" % (EMAIL, PASSWORD))
        wait("window.location.pathname==='/dashboard'", 25)
        nav(f"{APP_URL}/financial/dev-charges")
        wait("document.querySelectorAll('table tbody tr').length > 0")

        rows = js("""
            (function(){
              var out = [];
              Array.from(document.querySelectorAll('table tbody tr')).forEach(function(tr){
                out.push({ label: tr.querySelector('td').innerText.trim(), bmr: tr.querySelector('a[href^="/bmrs/"]').getAttribute('href') });
              });
              return out;
            })()
        """)
        record("charges present", bool(rows), str(rows))

        idx = 0
        for i, r in enumerate(rows):
            if "Road" in (r["label"] or ""):
                idx = i
        record("opening Road charge for plot-context check (has bmr_property_id)", True, rows[idx]["label"] if rows else "")
        js("document.querySelectorAll('table tbody tr')[%d].querySelector('button').click()" % idx)
        wait(FIND + " return d!==null; })()")
        wait(FIND + " var t=((d&&d.innerText)||'').toLowerCase(); return d&&(t.indexOf('outstanding')!==-1); })()")
        dlinks = js(FIND + " return { bmr: (d.querySelector('a[href^=\\\"/bmrs/\\\"]')||{}).href || null, cust: (d.querySelector('a[href^=\\\"/customers/\\\"]')||{}).href || null, proj: (d.querySelector('a[href^=\\\"/projects/\\\"]')||{}).href || null, prop: (d.querySelector('a[href^=\\\"/properties/\\\"]')||{}).href || null }; })()")
        record("Road: BMR/customer/project/property links present", bool(dlinks) and all(dlinks.get(k) for k in ("bmr", "cust", "proj", "prop")), str(dlinks))

        for key, href in dlinks.items():
            if not href:
                continue
            nav(href)
            time.sleep(0.8)
            bad = js("document.body.innerText.includes('This page could not be found') || document.body.innerText.includes('404')")
            record(f"link navigates (no 404): {key}", not bad, href)

        nav(f"{APP_URL}/financial/dev-charges")
        wait("document.querySelectorAll('table tbody tr').length > 0")
        re_rows = js("Array.from(document.querySelectorAll('table tbody tr')).map(function(t){return t.querySelector('td').innerText.trim()})")
        idx2 = 0
        for i, lab in enumerate(re_rows or []):
            if "WASA" in lab:
                idx2 = i
        js("document.querySelectorAll('table tbody tr')[%d].querySelector('button').click()" % idx2)
        wait(FIND + " return d!==null; })()")
        wait(FIND + " var t=((d&&d.innerText)||'').toLowerCase(); return d&&(t.indexOf('outstanding')!==-1); })()")
        has_prop = js(FIND + " return (d.querySelector('a[href^=\\\"/properties/\\\"]')||null)!==null; })()")
        record("WASA (no bmr_property_id): property/plot link absent", not has_prop, f"has property link = {has_prop}")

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
