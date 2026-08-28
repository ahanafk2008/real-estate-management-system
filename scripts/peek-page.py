import json
import urllib.request
from websocket import create_connection

with urllib.request.urlopen("http://127.0.0.1:9225/json/list") as r:
    targets = json.loads(r.read().decode())
pages = [t for t in targets if t.get("type") == "page"]
ws = create_connection(pages[0]["webSocketDebuggerUrl"], timeout=30,
                       suppress_origin=True)
mid = 1
ws.send(json.dumps({"id": mid, "method": "Runtime.evaluate",
                    "params": {"expression":
                        "({url: location.href, text: document.body.innerText, "
                        "buttons: [...document.querySelectorAll('button')].map(b=>b.textContent.trim()), "
                        "inputs: [...document.querySelectorAll('input')].map(i=>({id:i.id,val:i.value,disabled:i.disabled}))})",
                        "returnByValue": True}}))
while True:
    msg = json.loads(ws.recv())
    if msg.get("id") == mid:
        print(json.dumps(msg.get("result", {}).get("result", {}).get("value"),
                         indent=2))
        break