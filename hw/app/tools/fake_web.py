#!/usr/bin/env python3
"""ReceiptRush · เว็บจำลองสำหรับซ้อมเครื่องมือใน tools/ เท่านั้น (ไม่ใช่ส่วนของระบบ · ไม่ใช้ตอนเช่าเครื่อง)

จำลองเฉพาะสิ่งที่ web_feeder.py · make_e2e_md.py · gpu_scene.py ใช้: /api/login · /api/batches · /api/results ·
/api/telemetry · /api/test/reset · หน้า /login /submit /results /telemetry ที่มี data-testid ชื่อเดียวกับเว็บจริง
งานที่ส่งเข้าไปจะเป็น OK ภายใน 0.3 วินาที สลับ upstream 127.0.0.1:8001 / 8002 · --down-after S: หลัง S วินาที 8002 เป็น down

  python3 hw/app/tools/fake_web.py --port 3999 [--down-after 8]
"""
from __future__ import annotations

import argparse
import html
import itertools
import json
import secrets
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

UPS = ["127.0.0.1:8001", "127.0.0.1:8002"]


class State:
    def __init__(self, down_after: float | None = None):
        self.lock = threading.Lock()
        self.items: list[dict] = []
        self.counts = dict.fromkeys(UPS, 0)
        self.seq = itertools.count(1)
        self.t0 = time.time()
        self.down_after = down_after

    def down(self) -> bool:
        return self.down_after is not None and time.time() - self.t0 > self.down_after

    def work(self):
        rr = itertools.cycle(UPS)
        while True:
            time.sleep(0.05)
            with self.lock:
                for it in self.items:
                    if it["status"] == "QUEUED" and time.time() - it["_t"] > 0.3:
                        up = next(rr)
                        if up.endswith("8002") and self.down():
                            up = "127.0.0.1:8002, 127.0.0.1:8001"
                        it.update(status="OK", seq=next(self.seq), attempts=1, upstream=up,
                                  request_id=secrets.token_hex(16), total="1000", n_items=1, sum_items="1000",
                                  conf_pct=90)
                        self.counts[up.split(", ")[-1]] += 1


def page(title: str, body: str, refresh: float | None = None) -> bytes:
    utc = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M:%S UTC")
    meta = f'<meta http-equiv="refresh" content="{refresh}">' if refresh else ""
    return (f"<!doctype html><html><head><meta charset='utf-8'>{meta}<title>{title}</title></head>"
            f"<body style='font-family:sans-serif;margin:16px'><h1>{title}</h1>{body}"
            f"<footer data-testid='build-stamp' style='position:fixed;bottom:0;left:0;right:0;background:#eee;padding:4px'>"
            f"hw-56b-y7d6wx · AI_MODE=fake · abc1234 · instance 00000000 · {utc}</footer></body></html>").encode()


def make_handler(st: State):
    class H(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def send(self, code: int, body: bytes, ctype="application/json", extra=None):
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            for k, v in (extra or {}).items():
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def user(self):
            c = self.headers.get("Cookie") or ""
            return c.split("rr=", 1)[1].split(";")[0] if "rr=" in c else None

        def do_GET(self):
            p = self.path.split("?")[0]
            with st.lock:
                if p == "/api/results":
                    items = [{k: v for k, v in i.items() if not k.startswith("_")} for i in st.items]
                    return self.send(200, json.dumps({"count": len(items), "items": items}).encode())
                if p == "/api/telemetry":
                    return self.send(200, json.dumps(self.tel()).encode())
                if p == "/login":
                    return self.send(200, page("เข้าสู่ระบบ", LOGIN), "text/html")
                if p == "/submit":
                    return self.send(200, page("ส่งใบเสร็จ", SUBMIT), "text/html")
                if p == "/results":
                    rows = "".join(f"<tr data-testid='result-row'><td>{html.escape(i['filename'])}</td><td>{i['status']}"
                                   f"</td><td>{i['upstream'] or ''}</td></tr>" for i in st.items)
                    return self.send(200, page("ผลการอ่าน", f"<table>{rows}</table>", 1), "text/html")
                if p == "/telemetry":
                    t = self.tel()
                    rows = "".join(f"<tr data-testid='upstream-row' data-state='{u['state']}' data-count='{u['count']}'>"
                                   f"<td>{u['upstream']}</td><td>{u['state']}</td><td>{u['count']}</td></tr>"
                                   for u in t["upstreams"])
                    return self.send(200, page("สถานะระบบ", f"<p data-testid='telemetry-pending'>{t['pending']}</p>"
                                                            f"<table>{rows}</table>", 1), "text/html")
            return self.send(404, b"{}")

        def tel(self):
            pend = sum(1 for i in st.items if i["status"] == "QUEUED")
            return {"pending": pend, "upstreams": [
                {"upstream": u, "state": "down" if (u.endswith("8002") and st.down()) else "up", "count": st.counts[u]}
                for u in UPS]}

        def do_POST(self):
            n = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(n)
            p = self.path.split("?")[0]
            if p == "/api/login":
                u = json.loads(body or b"{}").get("username", "")
                return self.send(200, b'{"ok":true}', extra={"Set-Cookie": f"rr={u}; Path=/"})
            if p == "/api/test/reset":
                with st.lock:
                    st.items.clear()
                    st.counts = dict.fromkeys(UPS, 0)
                return self.send(200, b'{"ok":true}')
            if p == "/api/batches":
                names = [seg.split(b'filename="', 1)[1].split(b'"', 1)[0].decode()
                         for seg in body.split(b"Content-Disposition: form-data; ")[1:] if b'filename="' in seg]
                with st.lock:
                    for nm in names:
                        st.items.append({"filename": nm, "status": "QUEUED", "seq": None, "attempts": 0,
                                         "upstream": None, "request_id": None, "_t": time.time()})
                return self.send(201, json.dumps({"count": len(names)}).encode())
            return self.send(404, b"{}")
    return H


LOGIN = """<input data-testid='login-username' id='u'><input data-testid='login-password' id='p' type='password'>
<button data-testid='login-submit' onclick="fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},
body:JSON.stringify({username:u.value,password:p.value})}).then(()=>location='/submit')">เข้าสู่ระบบ</button>"""
SUBMIT = """<form id='f'><input data-testid='submit-files' type='file' name='files' multiple>
<button data-testid='submit-send' type='button' onclick="fetch('/api/batches',{method:'POST',body:new FormData(f)})
.then(r=>{document.getElementById('ok').textContent='ส่งแล้ว '+r.status})">ส่ง</button></form>
<p data-testid='submit-ok' id='ok'></p>"""


def start(port: int = 0, down_after: float | None = None):
    st = State(down_after)
    threading.Thread(target=st.work, daemon=True).start()
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler(st))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=3999)
    ap.add_argument("--down-after", type=float, default=None)
    a = ap.parse_args()
    srv, base = start(a.port, a.down_after)
    print(f"fake web on {base}", flush=True)
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        srv.shutdown()
