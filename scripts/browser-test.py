#!/usr/bin/env python3
"""Browser-based UI test for Search PDF generation."""
import time
import json
import os
import websocket
import requests
import subprocess
import sys
import re

TARGET = "http://localhost:3000"
API = "http://localhost:3000/api"

# --- CDP helpers using raw websocket ---

import threading

class CDP:
    def __init__(self, ws_url):
        self.ws_url = ws_url
        self.id_counter = 0
        self.pending = {}
        self.events = []
        self.conn = None
        self._connect()
    
    def _connect(self):
        # Simple WebSocket client using Python's websocket library
        from websocket import create_connection
        self.ws = create_connection(self.ws_url, timeout=30)
        self.next_id = 1
        self.pending = {}
        self.events = []
    
    def send(self, method, params=None):
        msg_id = self.next_id
        self.next_id += 1
        payload = {"id": msg_id, "method": method, "params": params or {}}
        self.ws.send(json.dumps(payload))
        return msg_id
    
    def wait_result(self, msg_id, timeout=10):
        deadline = time.time() + timeout
        while time.time() < deadline:
            try:
                self.ws.settimeout(0.5)
                msg = json.loads(self.ws.recv())
            except socket.timeout:
                continue
            except Exception:
                break
            if msg.get("id") == msg_id:
                if "error" in msg:
                    raise Exception(f"CDP error: {msg['error']}")
                return msg.get("result", {})
        raise Exception(f"Timeout waiting for CDP response {msg_id}")

    def send(self, method, params=None):
        if params is None:
            params = {}
        msg_id = self._next_id()
        self.ws.send(json.dumps({"id": msg_id, "method": method, "params": params}))
        return wait_cdp_response(self.ws, msg_id)

    def __del__(self):
        try:
            if self.ws:
                self.ws.close()
        except:
            pass


import time
import json as json_mod
import os

def js(cdp_ws, code):
    """Evaluate JS and return result."""
    return cdp_ws.send("Runtime.evaluate", {
        "expression": code,
        "returnByValue": True,
    }).get("result", {}).get("value")


shared = {}
_results = []
_active_exceptions = []

RESULTS = []


def record(name, status, detail):
    RESULTS.append({"name": name, "status": status, "detail": detail})
    status_icon = "PASS" if status == "PASS" else "FAIL"
    print(f"[TEST] {status_icon}: {name} - {detail}")


def find_nav_link(cdp, label):
    return js(cdp, """
        (() => {
            const links = Array.from(document.querySelectorAll('a'));
            return links.find(a => a.textContent.trim().toLowerCase().includes(ARG));
        })() !== undefined;
    """, {"ARG": label})


def click_by_text(cdp, text):
    return js(cdp, """
        (() => {
            const buttons = Array.from(document.querySelectorAll('button'));
            const b = buttons.find(x => x.textContent.trim().toLowerCase().includes(ARG));
            if (!b) return false;
            b.click();
            return true;
        })()
    """, {"ARG": text.lower()})
</error>

Now I need to update the existing test file with the corrected version that properly handles the BMR PDF and property PDF sheets. Let me create a comprehensive test that covers:
1. All 6 viewports (375x812, 390x844, 768x1024, 1024x768, 1280x720, 1920x1080)
2. Both PDF sheets (BMR and Property forms)
3. Download/share behavior
4. Uses the internal action functions directly

Looking at the existing code, I need to find the actual action functions used in the component.

Let me check the exact state. I'll monitor the running test output first, then provide the correct fix.

<command>
<name>cat</name>
<args>
{"command": "cd /e/real-estate-management-system && cat apps/web/src/components/(bmr)/(pdf)/bmr-pdf-sheet.tsx 2>/dev/null || find apps/web/src -name '*pdf*' -o -name '*Pdf*' | head -30"}
</args>
</command>