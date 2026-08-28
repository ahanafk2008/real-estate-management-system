import json, os, shutil, subprocess, tempfile, time, uuid, urllib.request, urllib.error
APP="http://localhost:3000"; SUPA="http://localhost:54321"; PORT=9228
EMAIL=f"probeth{int(time.time())}@run.test"; PW="ProbePass#2026"
ENV={}
for line in open(".env.local",encoding="utf-8-sig"):
    line=line.strip()
    if line and "=" in line and not line.startswith("#"):
        k,v=line.split("=",1); ENV[k.strip()]=v.strip()
SVC=ENV["SUPABASE_SERVICE_ROLE_KEY"]
def hd(k): return {"apikey":k,"Authorization":"Bearer "+k,"Content-Type":"application/json"}
def req(m,u,key=SVC,data=None):
    r=urllib.request.Request(u,method=m,headers=hd(key))
    if data is not None: r.data=json.dumps(data).encode()
    try:
        with urllib.request.urlopen(r,timeout=20) as resp:
            raw=resp.read().decode(); return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as e:
        raw=e.read().decode("utf-8","replace")
        try: return e.code, json.loads(raw)
        except: return e.code,{"raw":raw}
st,body=req("POST",f"{SUPA}/auth/v1/admin/users",data={"email":EMAIL,"password":PW,"email_confirm":True,"user_metadata":{"full_name":"Probe"}})
uid=body["id"]
wid=str(uuid.uuid4())
req("POST",f"{SUPA}/rest/v1/workspaces",data={"id":wid,"owner_id":uid,"name":"Probe W"})
req("POST",f"{SUPA}/rest/v1/profiles",data={"id":uid,"full_name":"Probe","role":"ADMIN","is_active":True,"phone":"1780000000","workspace_id":wid})
exe=next((p for p in [r"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",r"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"] if os.path.exists(p)),None)
prof=tempfile.mkdtemp(prefix="probe2-")
proc=subprocess.Popen([exe,f"--remote-debugging-port={PORT}",f"--user-data-dir={prof}","--headless=new","--no-first-run","--disable-gpu","about:blank"],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def cdp():
    for _ in range(40):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/json/list") as r: t=json.loads(r.read().decode())
            pg=[x for x in t if x.get("type")=="page"]
            if pg: return create_conn(pg[0]["webSocketDebuggerUrl"])
        except Exception: time.sleep(0.5)
    raise SystemExit("no cdp")
from websocket import create_connection as create_conn
ws=cdp(); _n=[0]
def send(m,**p):
    _n[0]+=1; i=_n[0]; ws.send(json.dumps({"id":i,"method":m,"params":p}))
    while True:
        msg=json.loads(ws.recv())
        if msg.get("id")==i: return msg.get("result",{}).get("result",{}).get("value")
def ev(x): return send("Runtime.evaluate",expression=x,returnByValue=True)
def nav(u):
    send("Page.navigate",url=u); 
    dl=time.time()+30
    while time.time()<dl:
        t=(ev("document.body?document.body.innerText:''") or "")
        if "Recovery email" in t: return True
        time.sleep(0.5)
    return False

def fill(sel,val):
    ev("((s,v)=>{const e=document.querySelector(s);if(!e)return false;Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set.call(e,v);e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));return true;})('"+sel+"','"+val+"')")
def click(t):
    ev("((t)=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent.trim().toLowerCase().includes(t));if(!b||b.disabled)return false;b.click();return true;})('"+t+"')")

nav(APP+"/login"); time.sleep(2)
fill("#email",EMAIL); fill("#password",PW); click("sign in")
for _ in range(60):
    if "/login" not in (ev("location.href") or ""): break
    time.sleep(0.5)
nav(APP+"/account?section=security"); time.sleep(5)
pref={"theme":"light","timezone":"system","dateFormat":"system"}
ev("localStorage.setItem('theme', 'light'); localStorage.setItem('rems:account-preferences', '"+json.dumps(pref)+"')")
print("set light, now navigating")
nav(APP+"/account?section=security")
for s in [0.5,1,2,4,8,12]:
    time.sleep(s*0 if False else (s-(time.time()% 1000) if False else 0))
    time.sleep(0.8)
    attr=ev("document.documentElement.getAttribute('data-theme')")
    store=ev("localStorage.getItem('theme')")
    ap=ev("localStorage.getItem('rems:account-preferences')")
    print(f"t~{s}s data-theme={attr} themeStore={store} accprefs={ap}")
subprocess.call(["taskkill","/F","/PID",str(proc.pid)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
shutil.rmtree(prof,ignore_errors=True)
req("DELETE",f"{SUPA}/rest/v1/workspaces?id=eq.{wid}"); req("DELETE",f"{SUPA}/rest/v1/profiles?id=eq.{uid}"); req("DELETE",f"{SUPA}/auth/v1/admin/users/{uid}")
