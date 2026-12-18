#!/usr/bin/env python3
"""Live Training Dashboard · local web server (runs on OUR machine, stdlib only).

  GET /            index.html (1280 × 720)
  GET /vast.jpg    latest blurred Vast.ai Instances screenshot written by capture.py (static/vast.jpg)
  GET /api/state   proxy to the rented machine's remote_agent.py through the SSH tunnel (REMOTE_STATE_URL)

  ssh -N -L 8090:127.0.0.1:8090 -p <port> root@<host> &
  python3 dashboard/server.py            # http://127.0.0.1:8095/
  python3 dashboard/server.py --demo     # fake data, no tunnel (layout check)
"""
from __future__ import annotations

import argparse
import json
import math
import os
import time
import urllib.request
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
STATIC = HERE / "static"
REMOTE = os.environ.get("REMOTE_STATE_URL", "http://127.0.0.1:8090/state")
DEMO = False


def demo_state() -> dict:
    t = time.time()
    steps = int((t % 600) / 2) + 20
    train = [{"step": s, "epoch": s / 200, "loss": 1.9 * math.exp(-s / 120) + 0.18 + 0.04 * math.sin(s)} for s in range(1, steps)]
    val = [{"epoch": e, "step": e * 200, "val_loss": 0.9 / e + 0.2, "val_metric": 40 + 15 * e} for e in (1, 2, 3) if e * 200 < steps]
    done = int(t / 3) % 101
    return {"utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "tag": "hw-56b-y7d6wx",
            "nonce": "demo", "phase": "train", "evidence_sha": "abc1234",
            "gpus": [{"index": i, "name": "NVIDIA GeForce RTX 4090", "util": 70 + 20 * math.sin(t / 7 + i),
                      "mem_used": 18000 + 900 * i, "mem_total": 24564, "power": 320.0, "temp": 61.0} for i in (0, 1)],
            "train": train, "val": val,
            "eval": {"total": 100, "files": {
                "baseline": {"done": 100, "errors": 0, "upstreams": {"127.0.0.1:8001": 50, "127.0.0.1:8002": 50}, "exists": True},
                "trained": {"done": done, "errors": 1 if done > 40 else 0,
                            "upstreams": {"127.0.0.1:8001": done // 2, "127.0.0.1:8002": done - done // 2}, "exists": True},
                "val_baseline": {"done": 0, "errors": 0, "upstreams": {}, "exists": False},
                "val_trained": {"done": 0, "errors": 0, "upstreams": {}, "exists": False}}},
            "serving": {}}


class H(BaseHTTPRequestHandler):
    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/", "/index.html"):
            self._send(200, (HERE / "index.html").read_bytes(), "text/html; charset=utf-8")
        elif path == "/vast.jpg":
            p = STATIC / "vast.jpg"
            if p.exists():
                self._send(200, p.read_bytes(), "image/jpeg")
            else:
                self._send(404, b"", "image/jpeg")
        elif path == "/api/state":
            if DEMO:
                self._send(200, json.dumps(demo_state()).encode(), "application/json")
                return
            try:
                with urllib.request.urlopen(REMOTE, timeout=4) as r:
                    self._send(200, r.read(), "application/json")
            except Exception as e:  # tunnel down: the page shows it instead of stale numbers
                self._send(502, json.dumps({"error": f"tunnel: {e}"}).encode(), "application/json")
        else:
            self._send(404, b"not found", "text/plain")

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8095)
    ap.add_argument("--demo", action="store_true")
    a = ap.parse_args()
    DEMO = a.demo
    STATIC.mkdir(exist_ok=True)
    print(f"dashboard on http://127.0.0.1:{a.port}/ · state from {'demo data' if DEMO else REMOTE}")
    ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
