import json, os, subprocess, tempfile, time, urllib.request
from websocket import create_connection
APP="http://localhost:3000"
PORT=9227
exe=next((p for p in [r"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",r"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"] if os.path.exists(p)),None)
prof=tempfile.mkdtemp(prefix="probe-")
proc=subprocess.Popen([exe,f"--remote-debugging-port={PORT}",f"--user-data-dir={prof}","--headless=new","--no-first-run","--disable-gpu","about:blank"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)

def cdp():
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list") as r: t=json.loads(r.read().decode())
            pg=[x for x in t if x.get("type")=="page"]
            if pg: return create_connection(pg[0]["webSocketDebuggerUrl"],timeout=30,suppress_origin=True)
        except Exception: time.sleep(0.5)
    raise SystemExit("no cdp")
ws=cdp()
_next=[0]
def send(m,**p):
    _next[0]+=1; i=_next[0]
    ws.send(json.dumps({"id":i,"method":m,"params":p}))
    while True:
        msg=json.loads(ws.recv())
        if msg.get("id")==i: return msg.get("result",{}).get("result",{}).get("value")
def nav(u):
    send("Page.navigate",url=u); time.sleep(2.5)
def got(u): return send("Runtime.evaluate",expression=u,returnByValue=True)

nav(f"{APP}/login")
for pref in ["light","dark","system","light"]:
    got("localStorage.setItem('theme','"+pref+"')")
    nav(f"{APP}/login")
    attr=got("document.documentElement.getAttribute('data-theme')")
    cls=got("document.documentElement.classList.contains('dark')")
    stored=got("localStorage.getItem('theme')")
    print(f"set={pref} stored={stored} data-theme={attr} darkClass={cls}")
subprocess.call(["taskkill","/F","/PID",str(proc.pid)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
