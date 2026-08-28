import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import urllib.error

APP = "http://localhost:3000"
SUPA = "http://localhost:54321"
MAILPIT = "http://localhost:54324"
CDP_PORT = 9226
CHROME = next((p for p in [r"C:\Program Files\Google\Chrome\Application\chrome.exe",
                           r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"]
               if os.path.exists(p)), None)

env = {}
for line in open(".env.local", encoding="utf-8-sig"):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, v = line.split("=", 1)
        env[k] = v
SVC = env["SUPABASE_SERVICE_ROLE_KEY"]

TEST_EMAIL = "e2eauthux@rems.test"
NEW_PASSWORD = "Br4nd-New#Secure99"


def req(method, url, key=SVC, data=None):
    h = {"apikey": key, "Authorization": "Bearer " + key, "Content-Type": "application/json"}
    r = urllib.request.Request(url, method=method, headers=h,
                               data=json.dumps(data).encode() if data else None)
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status, json.loads(resp.read().decode() or "{}")
    except urllib.error.HTTPError as e:
        return e.code, {}


def grant(email, password):
    r = urllib.request.Request(
        "http://localhost:54321/auth/v1/token?grant_type=password", method="POST",
        data=json.dumps({"email": email, "password": password}).encode(),
        headers={"apikey": env["NEXT_PUBLIC_SUPABASE_ANON_KEY"], "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(r, timeout=20) as resp:
            return resp.status
    except urllib.error.HTTPError:
        return e.code if False else 0


from websocket import create_connection  # noqa: E402


class CDP:
    def __init__(self, port):
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list") as r:
            pages = [t for t in json.loads(r.read().decode()) if t.get("type") == "page"]
        self.ws = create_connection(pages[0]["webSocketDebuggerUrl"], timeout=60, suppress_origin=True)
        self.n = 0

    def send(self, method, **params):
        self.n += 1
        self.ws.send(json.dumps({"id": self.n, "method": method, "params": params}))
        end = time.time() + 60
        while time.time() < end:
            try:
                self.ws.settimeout(0.5)
                m = json.loads(self.ws.recv())
            except Exception:
                continue
            if m.get("id") == self.n:
                return m.get("result", {})
        raise TimeoutError(method)

    def eval(self, expr):
        out = self.send("Runtime.evaluate", expression=expr, awaitPromise=True, returnByValue=True)
        return out.get("result", {}).get("value")

    def nav(self, url):
        self.send("Page.navigate", url=url)


SETV = ("((sel,val)=>{const el=document.querySelector(sel);if(!el)return false;"
        "const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;"
        "s.call(el,val);el.dispatchEvent(new Event('input',{bubbles:true}));"
        "el.dispatchEvent(new Event('change',{bubbles:true}));return true})")
CLICK = ("((t)=>{const els=[...document.querySelectorAll('button')];"
         "const el=els.find(e=>(e.textContent||'').toLowerCase().includes(t.toLowerCase()));"
         "if(!el)return false;el.click();return true})")


def poll(cdp, fn, timeout=45, want=lambda v: v):
    end = time.time() + timeout
    last = None
    while time.time() < end:
        try:
            last = fn()
        except Exception:
            last = None
        if want(last):
            return last
        time.sleep(0.7)
    return last


def mailpit_newest(addr):
    s, body = req("GET", f"{MAILPIT}/api/v1/messages?limit=500")
    for m in body.get("messages", []):
        if any((a.get("Address") or "").lower() == addr.lower() for a in m.get("To") or []):
            s2, full = req("GET", f"{MAILPIT}/api/v1/message/{m['ID']}")
            urls = re.findall(r'https?://[^\s"\'<>]+', (full.get("HTML") or "") + " " + (full.get("Text") or ""))
            link = next((u.replace("&amp;", "&") for u in urls if "/auth/v1/verify?" in u), None)
            print("mail subject:", full.get("Subject"))
            return link
    print("no mail found; total:", len(body.get("messages", [])))
    return None


profile = tempfile.mkdtemp(prefix="resetprobe-")
proc = subprocess.Popen([CHROME, "--remote-debugging-port=%d" % CDP_PORT, f"--user-data-dir={profile}",
                         "--headless=new", "--no-first-run", "--disable-gpu", "about:blank"],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    time.sleep(2)
    cdp = CDP(CDP_PORT)
    cdp.nav(f"{APP}/forgot-password")
    poll(cdp, lambda: cdp.eval(f"{SETV}('#email','{TEST_EMAIL}')"), 30, lambda v: v is True)
    time.sleep(0.5)
    cdp.eval(f"{CLICK}('send reset link')")
    time.sleep(4)
    link = poll(cdp, mailpit_newest, 30, lambda v: bool(v))
    print("link:", (link or "NONE")[:110])
    cdp.nav(link)
    url = poll(cdp, cdp.url if False else (lambda: cdp.eval("location.href")), 40,
               lambda u: bool(u) and "/reset-password" in (u or ""))
    print("landed:", url)
    cdp.eval(f"{SETV}('#newPassword','{NEW_PASSWORD}')")
    cdp.eval(f"{SETV}('#confirmNewPassword','{NEW_PASSWORD}')")
    time.sleep(0.5)
    print("clicked:", cdp.eval(f"{CLICK}('update password')"))
    time.sleep(6)
    print("url now:", cdp.eval("location.href"))
    print("body:", (cdp.eval("document.body ? document.body.innerText : ''") or "")[:400])
    print("grant old:", grant(TEST_EMAIL, "OldPass#2026"), "grant new:", grant(TEST_EMAIL, NEW_PASSWORD))
finally:
    subprocess.call(["taskkill", "/F", "/PID", str(proc.pid)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    shutil.rmtree(profile, ignore_errors=True)
