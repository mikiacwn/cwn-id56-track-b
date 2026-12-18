#!/usr/bin/env python3
"""Live Training Dashboard · data agent that runs ON THE RENTED MACHINE (stdlib only).

Serves GET /state on 127.0.0.1:8090 (never on a public interface) · reach it from our machine through
`ssh -N -L 8090:127.0.0.1:8090 -p <port> root@<host>`; dashboard/server.py proxies it to the page.

/state = {
  utc, tag, nonce, phase (~/hw/PHASE), evidence_sha (short sha of HEAD in ~/evidence),
  gpus:  [{index, name, util, mem_used, mem_total, power, temp}]       nvidia-smi, at most every 2 s
  train: [{step, epoch, loss}]  (≤ 600 points) · val: [{epoch, step, val_loss, val_metric}]
  eval:  {total, files: {baseline|trained|val_baseline|val_trained: {done, errors, upstreams{}}}}
  serving: summary.json capacities (when present)
}
  NONCE=... HW_DIR=/root/hw python3 dashboard/remote_agent.py [--port 8090]
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import subprocess
import threading
import time
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HW = Path(os.environ.get("HW_DIR", "/root/hw")).expanduser()
RES = HW / "results"
EVIDENCE = Path(os.environ.get("EVIDENCE_DIR", "~/evidence")).expanduser()
TAG = os.environ.get("STUDENT_TAG", "hw-56b-y7d6wx")
NVSMI = "/usr/bin/nvidia-smi" if Path("/usr/bin/nvidia-smi").exists() else "nvidia-smi"
_gpu_cache = {"t": 0.0, "v": []}
_lock = threading.Lock()


def utc() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def gpus() -> list[dict]:
    with _lock:
        if time.time() - _gpu_cache["t"] < 2.0:
            return _gpu_cache["v"]
        out = []
        try:
            txt = subprocess.run([NVSMI, "--query-gpu=index,name,utilization.gpu,memory.used,memory.total,power.draw,"
                                  "temperature.gpu", "--format=csv,noheader,nounits"],
                                 capture_output=True, text=True, timeout=4).stdout
            for line in txt.strip().splitlines():
                f = [x.strip() for x in line.split(",")]
                num = lambda s: float(s) if s.replace(".", "", 1).isdigit() else None  # noqa: E731
                out.append({"index": int(f[0]), "name": f[1], "util": num(f[2]), "mem_used": num(f[3]),
                            "mem_total": num(f[4]), "power": num(f[5]), "temp": num(f[6])})
        except (OSError, subprocess.TimeoutExpired, IndexError, ValueError):
            pass
        _gpu_cache.update(t=time.time(), v=out)
        return out


def read_text(p: Path) -> str:
    try:
        return p.read_text(encoding="utf-8").strip()
    except OSError:
        return ""


def evidence_sha() -> str:
    try:
        return subprocess.run(["git", "-C", str(EVIDENCE), "rev-parse", "--short", "HEAD"],
                              capture_output=True, text=True, timeout=3).stdout.strip()
    except (OSError, subprocess.TimeoutExpired):
        return ""


def fnum(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def csv_rows(p: Path) -> list[dict]:
    try:
        with open(p, newline="", encoding="utf-8") as f:
            return list(csv.DictReader(f))
    except OSError:
        return []


def train_series() -> tuple[list, list]:
    tr = [{"step": fnum(r.get("step")), "epoch": fnum(r.get("epoch")), "loss": fnum(r.get("train_loss"))}
          for r in csv_rows(RES / "train" / "train-log.csv")]
    tr = [r for r in tr if r["step"] is not None and r["loss"] is not None]
    if len(tr) > 600:                                   # keep the shape, drop points evenly
        k = len(tr) / 600
        tr = [tr[int(i * k)] for i in range(600)] + [tr[-1]]
    va = [{"epoch": fnum(r.get("epoch")), "step": fnum(r.get("step")), "val_loss": fnum(r.get("val_loss")),
           "val_metric": fnum(r.get("val_metric"))} for r in csv_rows(RES / "train" / "val-log.csv")]
    return tr, va


def pred_stats(p: Path, model: str | None = None) -> dict:
    done = errors = 0
    ups: dict[str, int] = {}
    try:
        with open(p, encoding="utf-8") as f:
            for line in f:
                try:
                    r = json.loads(line)
                except ValueError:
                    continue
                if model and r.get("model") != model:
                    continue
                done += 1
                if r.get("error"):
                    errors += 1
                elif r.get("x_upstream"):
                    ups[r["x_upstream"]] = ups.get(r["x_upstream"], 0) + 1
    except OSError:
        return {"done": 0, "errors": 0, "upstreams": {}, "exists": False}
    return {"done": done, "errors": errors, "upstreams": ups, "exists": True}


def manifest_count() -> int:
    for p in (RES / "quality" / "manifest.csv", HW / "hidden_eval" / "manifest.csv"):
        try:
            with open(p, encoding="utf-8") as f:
                return max(0, sum(1 for ln in f if ln.strip()) - 1)
        except OSError:
            continue
    return 100


def state() -> dict:
    tr, va = train_series()
    q = RES / "quality"
    summ = {}
    try:
        s = json.loads((RES / "serving" / "summary.json").read_text(encoding="utf-8"))
        summ = {k: s[k].get("capacity") for k in ("c1", "c2", "c3") if k in s}
        if "failover" in s:
            summ["failover_pass"] = s["failover"].get("pass")
    except (OSError, ValueError, AttributeError):
        pass
    return {
        "utc": utc(), "tag": TAG, "nonce": os.environ.get("NONCE", ""), "phase": read_text(HW / "PHASE"),
        "evidence_sha": evidence_sha(), "gpus": gpus(), "train": tr, "val": va,
        "eval": {"total": manifest_count(), "files": {
            "baseline": pred_stats(q / "baseline_predictions.jsonl"),
            "trained": pred_stats(q / "predictions.jsonl"),
            "val_baseline": pred_stats(RES / "train" / "val_predictions.jsonl", "baseline"),
            "val_trained": pred_stats(RES / "train" / "val_predictions.jsonl", "trained")}},
        "serving": summ,
    }


class H(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path.split("?")[0] != "/state":
            self.send_error(404)
            return
        body = json.dumps(state()).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8090)
    ap.add_argument("--once", action="store_true", help="print /state once and exit")
    a = ap.parse_args()
    if a.once:
        print(json.dumps(state(), indent=1)[:4000])
    else:
        print(f"remote agent on 127.0.0.1:{a.port}/state · HW_DIR {HW}")
        ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()
