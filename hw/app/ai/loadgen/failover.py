#!/usr/bin/env python3
"""ReceiptRush · C4 · Failover test on config c3 (HOMEWORK-README "การวัด Serving" → Failover, track B).

  * users   N_f = max(1, floor(capacity of c3 x 0.5))     (capacity read from summary.json, or --n)
  * 90 s, no warm-up · second 0 = first request · same closed-loop stream users as loadgen.py
    (same prompt, ORDER cycling, stream + include_usage, temperature 0, max_tokens 512, 60 s timeout)
  * second 30 (allowed ±2 s): kill every process of the GPU 1 group = the vLLM replica on port 8002 and all its
    children (VLLM::EngineCore …) · it stays down until second 90, then it is started again (--no-restart to skip)
  * counting by t_start: [0, 30) · [30, 40) · [40, 90) · a request that started before second 30 and had not ended
    when the upstream was stopped belongs to [30, 40) · stream_broken counted separately per window
  * pass when errors of [40, 90) = 0

Writes under $HW_DIR/results/serving/:
  loadgen_raw.jsonl        rows with config "failover" (appended, run = 1, 2, … · hw_checker uses run 1)
  failover_timeline.json   tag · t0_utc · stop_utc · restart_utc · stopped_upstreams · n_users (+ killed pids)
  summary.json             "failover": n_users · errors_0_30 · errors_30_40 · errors_40_90 · stream_broken_* · pass

  NONCE=... python ai/loadgen/failover.py                 # N_f from summary.json c3 capacity
  NONCE=... python ai/loadgen/failover.py --n 64
  python ai/loadgen/failover.py --summarize               # recompute "failover" from loadgen_raw.jsonl + timeline
  python ai/loadgen/failover.py --self-test               # window rules on hand-made rows
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import loadgen as lg  # noqa: E402

DURATION_S = 90.0
STOP_AT_S = 30.0
GPU1_PORT = 8002
SERVE_DIR = lg.APP_DIR / "ai" / "serve"


# ---------------------------------------------------------------- the GPU 1 group
def _ppid_map() -> dict[int, int]:
    out = {}
    for d in Path("/proc").iterdir():
        if d.name.isdigit():
            try:
                stat = (d / "stat").read_text()
                out[int(d.name)] = int(stat.rsplit(")", 1)[1].split()[1])
            except (OSError, ValueError, IndexError):
                pass
    return out


def _cmdline(pid: int) -> str:
    try:
        return (Path("/proc") / str(pid) / "cmdline").read_bytes().replace(b"\0", b" ").decode("utf-8", "replace")
    except OSError:
        return ""


def gpu1_pids(port: int, pid_file: Path) -> list[int]:
    """vLLM root of the replica on `port` (pid file + command line match) and every descendant."""
    roots = set()
    if pid_file.exists():
        try:
            roots.add(int(pid_file.read_text().strip()))
        except ValueError:
            pass
    me = os.getpid()
    ppids = _ppid_map()
    for pid in ppids:
        c = _cmdline(pid)
        if pid != me and "vllm" in c and (f"--port {port}" in c or f"--port={port}" in c):
            roots.add(pid)
    roots = {p for p in roots if p in ppids}
    children: dict[int, list[int]] = {}
    for pid, pp in ppids.items():
        children.setdefault(pp, []).append(pid)
    out, stack = set(), list(roots)
    while stack:
        p = stack.pop()
        if p in out:
            continue
        out.add(p)
        stack.extend(children.get(p, []))
    return sorted(out)


def stop_gpu1(port: int, pid_file: Path) -> list[int]:
    """SIGKILL the whole group at once (memory of GPU 1 must drop within 15 s) · also frees the port with fuser."""
    pids = gpu1_pids(port, pid_file)
    for p in pids:
        try:
            os.kill(p, signal.SIGKILL)
        except ProcessLookupError:
            pass
        except PermissionError as e:
            print(f"cannot kill {p}: {e}", file=sys.stderr)
    try:
        subprocess.run(["fuser", "-k", "-KILL", "-n", "tcp", str(port)], capture_output=True, timeout=5)
    except (OSError, subprocess.TimeoutExpired):
        pass
    return pids


def restart_gpu1(port: int, max_num_seqs: int) -> None:
    """Start the GPU 1 replica again with ai/serve/_common.sh (same flags as start_c3.sh) · does not wait."""
    cmd = f'. "{SERVE_DIR / "_common.sh"}" && start_replica 1 {port} {max_num_seqs}'
    subprocess.Popen(["bash", "-c", cmd], start_new_session=True)


# ---------------------------------------------------------------- counting
def failover_summary(rows: list[dict], timeline: dict) -> dict:
    """Error and stream_broken counts per window for run 1 of config failover (exact integers)."""
    mine = [r for r in rows if r.get("config") == "failover"]
    if not mine:
        return {}
    first_run = min(r["run"] for r in mine)
    mine = [r for r in mine if r["run"] == first_run]
    t0 = lg.ms_of(timeline.get("t0_utc")) or lg.ms_of(mine[0]["level_start"])
    stop = lg.ms_of(timeline.get("stop_utc"))
    keys = ("0_30", "30_40", "40_90")
    err = dict.fromkeys(keys, 0)
    brk = dict.fromkeys(keys, 0)
    req = dict.fromkeys(keys, 0)
    for r in mine:
        ts = lg.ms_of(r["t_start"])
        rel = ts - t0
        te = lg.ms_of(r.get("t_end"))
        if rel < 0 or rel >= DURATION_S * 1000:
            continue
        if rel < 30_000:
            in_flight_at_stop = stop is not None and ts <= stop and (te is None or te > stop)
            w = "30_40" if in_flight_at_stop else "0_30"
        elif rel < 40_000:
            w = "30_40"
        else:
            w = "40_90"
        req[w] += 1
        if lg.is_error(r):
            err[w] += 1
        if r.get("stream_broken"):
            brk[w] += 1
    out = {"n_users": mine[0]["n"], "run": first_run}
    for k in keys:
        out[f"errors_{k}"] = err[k]
    for k in keys:
        out[f"stream_broken_{k}"] = brk[k]
    for k in keys:
        out[f"requests_{k}"] = req[k]
    out["pass"] = err["40_90"] == 0
    return out


def write_failover(out_dir: Path, timeline: dict | None = None) -> dict:
    tl_path = out_dir / "failover_timeline.json"
    if timeline is None:
        timeline = json.loads(tl_path.read_text(encoding="utf-8"))
    fo = failover_summary(lg.read_raw(out_dir / "loadgen_raw.jsonl"), timeline)
    sp = out_dir / "summary.json"
    summ = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {"tag": lg.TAG, "slo": lg.SLO}
    summ["failover"] = fo
    tmp = sp.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(summ, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, sp)
    return fo


def n_from_capacity(out_dir: Path) -> int:
    sp = out_dir / "summary.json"
    if not sp.exists():
        raise SystemExit(f"{sp} not found · run loadgen.py --config c3 first or pass --n")
    cap = json.loads(sp.read_text(encoding="utf-8")).get("c3", {}).get("capacity")
    if cap is None:
        raise SystemExit("summary.json has no c3 capacity · pass --n")
    return max(1, int(cap * 0.5))


def nginx_error_lines(path: Path, offset: int, port: int) -> list[str]:
    if not path.exists():
        return []
    with open(path, "rb") as f:
        f.seek(offset)
        text = f.read().decode("utf-8", "replace")
    return [ln for ln in text.splitlines() if f":{port}" in ln]


# ---------------------------------------------------------------- run
async def failover_run(args, items: list[dict]) -> dict:
    target = lg.Target(args.base_url, os.environ.get("AI_API_KEY", ""))
    raw_path = args.out_dir / "loadgen_raw.jsonl"
    run = lg.next_run(lg.read_raw(raw_path), "failover", args.n)
    writer = lg.RawWriter(raw_path)
    err_log = args.out_dir / "nginx_error.log"
    err_off = err_log.stat().st_size if err_log.exists() else 0
    t0 = time.time()
    timeline = {"tag": lg.TAG, "t0_utc": lg.iso_ms(t0), "stop_utc": None, "restart_utc": None,
                "stopped_upstreams": [f"127.0.0.1:{args.port}"], "n_users": args.n, "run": run}
    counts = {"done": 0, "err": 0}

    def on_done(u, item, r):
        row = lg.raw_row("failover", args.n, run, u, item["id"], t0, r)
        writer.write(row)
        counts["done"] += 1
        counts["err"] += 1 if row["error"] else 0

    async def stopper():
        await asyncio.sleep(max(0.0, t0 + args.stop_at - time.time()))
        stop_t = time.time()
        pids = await asyncio.get_running_loop().run_in_executor(None, stop_gpu1, args.port, args.pid_file)
        timeline["stop_utc"] = lg.iso_ms(stop_t)
        timeline["killed_pids"] = pids
        print(f"  t={stop_t - t0:5.1f}s stopped GPU 1 group (port {args.port}) pids {pids or 'none found'}", flush=True)
        if not pids:
            print("  warning: no process found for the GPU 1 replica", file=sys.stderr)

    async def ticker():
        while True:
            await asyncio.sleep(5)
            print(f"  t={time.time() - t0:5.1f}s requests {counts['done']} errors {counts['err']}", flush=True)

    print(f"[failover] N_f={args.n} run {run} · {args.duration:.0f}s · stop port {args.port} at {args.stop_at:.0f}s · "
          f"t0 {timeline['t0_utc']}", flush=True)
    tick = asyncio.ensure_future(ticker())
    stop_task = asyncio.ensure_future(stopper())
    try:
        await lg.run_users(target, items, args.n, args.duration, on_done, args.timeout, t0=t0)
        await stop_task
    finally:
        tick.cancel()
        writer.close()
    wait = t0 + args.duration - time.time()
    if wait > 0:
        await asyncio.sleep(wait)                          # never restart before second 90
    if not args.no_restart:
        timeline["restart_utc"] = lg.iso_ms(time.time())
        restart_gpu1(args.port, args.max_num_seqs)
        print(f"  restarted GPU 1 replica at {timeline['restart_utc']} (ai/serve/_common.sh start_replica)")
    (args.out_dir / "failover_timeline.json").write_text(json.dumps(timeline, indent=2) + "\n", encoding="utf-8")
    fo = write_failover(args.out_dir, timeline)
    lines = nginx_error_lines(err_log, err_off, args.port)
    print(f"[failover] {json.dumps(fo)}")
    print(f"[failover] nginx_error.log lines for :{args.port} during the run: {len(lines)}"
          + (f" · first: {lines[0][:160]}" if lines else " (check error_log path)"))
    return fo


# ---------------------------------------------------------------- self-test
def self_test() -> int:
    base = 1797755700.0
    tl = {"t0_utc": lg.iso_ms(base), "stop_utc": lg.iso_ms(base + 30.2)}

    def mk(ts, te, err=None, broken=False):
        return {"config": "failover", "n": 8, "run": 1, "level_start": lg.iso_ms(base),
                "status": 0 if err else 200, "t_start": lg.iso_ms(base + ts),
                "t_end": lg.iso_ms(base + te) if te is not None else None, "error": err, "stream_broken": broken}
    rows = [mk(1, 3), mk(29, 29.9), mk(25, 31, "stream_broken", True),      # in flight at stop -> 30_40
            mk(28, 40), mk(31, 32, "connect"), mk(39.9, 41), mk(41, 45), mk(89.9, 95), mk(90.0, 91, "x"),
            {**mk(50, 55, "HTTP 502"), "run": 2}]                            # run 2 is ignored
    fo = failover_summary(rows, tl)
    assert fo["requests_0_30"] == 2 and fo["requests_30_40"] == 4 and fo["requests_40_90"] == 2, fo
    assert fo["errors_0_30"] == 0 and fo["errors_30_40"] == 2 and fo["errors_40_90"] == 0 and fo["pass"], fo
    assert fo["stream_broken_30_40"] == 1 and fo["stream_broken_0_30"] == 0, fo
    me = gpu1_pids(65000, Path("/nonexistent.pid"))
    assert os.getpid() not in me
    print("[self-test] failover windows · in-flight-at-stop rule · run 1 only · pid scan -> all passed")
    return 0


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--n", type=int, default=None, help="users (default: max(1, floor(c3 capacity x 0.5)))")
    ap.add_argument("--port", type=int, default=GPU1_PORT, help="GPU 1 replica port (track B: 8002)")
    ap.add_argument("--pid-file", type=Path, default=None, help="default: $LOG_DIR/vllm_<port>.pid of ai/serve")
    ap.add_argument("--max-num-seqs", type=int, default=256, help="for the restart (start_c3.sh uses 256)")
    ap.add_argument("--no-restart", action="store_true")
    lg.add_common_args(ap)
    ap.add_argument("--duration", type=float, default=DURATION_S, help=argparse.SUPPRESS)
    ap.add_argument("--stop-at", type=float, default=STOP_AT_S, help=argparse.SUPPRESS)
    ap.add_argument("--timeout", type=float, default=lg.TIMEOUT_S, help=argparse.SUPPRESS)
    ap.add_argument("--summarize", action="store_true")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.pid_file is None:
        log_dir = Path(os.environ.get("LOG_DIR") or lg.common.hw_dir() / "logs")   # same default as ai/serve/_common.sh
        a.pid_file = log_dir / f"vllm_{a.port}.pid"
    return a


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.self_test:
        return self_test()
    if args.summarize:
        print(json.dumps(write_failover(args.out_dir), indent=2))
        return 0
    args.n = args.n or n_from_capacity(args.out_dir)
    items = lg.load_items(args)
    fo = lg.run_async(failover_run(args, items))
    return 0 if fo.get("pass") else 1


if __name__ == "__main__":
    sys.exit(main())
