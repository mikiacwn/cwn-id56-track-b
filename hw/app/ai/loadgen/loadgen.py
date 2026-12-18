#!/usr/bin/env python3
"""ReceiptRush · C3 · Serving benchmark, track B (HOMEWORK-README "การวัด Serving" · PROBLEM 8 §8).

Protocol (fixed):
  * always through NGINX http://127.0.0.1:8080 (every request gets a request_id in nginx_access.log)
  * data: the real system prompt (ai/train/prompt.md) + hidden_eval items in ORDER, cycled ·
    user u sends its j-th request with ORDER[(u + j) % len(ORDER)] · image = common.prep_image(image_size)
  * closed loop, think time 0 · stream true · stream_options {"include_usage": true} · temperature 0 · max_tokens 512
  * levels N = 1, 2, 4, 8, 16, 32, 64, 128, 256, 512 · each level = warm-up 10 s (not counted) + 60 s measured
  * stop after 2 levels in a row miss the SLO, or after the last level
  * timeout 60 s per request (up to the last chunk)
  * error = HTTP != 200 · timeout · cannot connect · stream ends before [DONE] · completion_tokens < 2
  * ttft_ms   = t_first - t_start          (t_first = first chunk that carries answer text, not the opening "" chunk)
    speed_tps = (completion_tokens - 1) / max(t_end - t_first, 0.001)     (seconds)
  * counted requests of a level: t_start in [level_start + 10, level_start + 70) (they may end later)
  * percentile = nearest rank on counted successful requests: xs sorted, p(q) = xs[ceil(q * len(xs)) - 1]
  * SLO (PROBLEM 8): p95 ttft_ms <= 2000 and p5 speed_tps >= 15.0 and error rate < 1 %
  * capacity = highest N whose first run passed · 0 when none passed

Output (written while running, under $HW_DIR/results/serving/):
  loadgen_raw.jsonl  1 line per request (warm-up and errors included) · fields of HOMEWORK-README "รูปแบบของไฟล์ผล"
  summary.json       slo + c1/c2/c3 {capacity, levels[]} (+ failover from failover.py) · recomputed from
                     loadgen_raw.jsonl with the same rules hw_checker uses (first run of each level)

  NONCE=... python ai/loadgen/loadgen.py --config c1          # after ai/serve/start_c1.sh + install_nginx.sh c1
  NONCE=... python ai/loadgen/loadgen.py --config c3 --levels 1,2,4
  python ai/loadgen/loadgen.py --summarize                     # summary.json from loadgen_raw.jsonl only
  python ai/loadgen/loadgen.py --self-test                     # local SSE mock, short levels, no GPU
env: NONCE · HIDDEN_EVAL_DIR · AI_BASE_URL (default http://127.0.0.1:8080) · AI_API_KEY · HW_DIR
Only the standard library is needed (asyncio raw HTTP/1.1 client · uvloop is used when installed).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import math
import os
import re
import sys
import time
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path

LOADGEN_DIR = Path(__file__).resolve().parent
APP_DIR = LOADGEN_DIR.parent.parent
sys.path.insert(0, str(APP_DIR / "ai" / "train"))
sys.path.insert(0, str(APP_DIR / "ai" / "eval"))
import common  # noqa: E402  (B10 · prompt, image step, TAG, MAX_TOKENS)

TAG = common.TAG
LEVELS = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512]
WARMUP_S = 10.0
MEASURE_S = 60.0
TIMEOUT_S = 60.0
SLO = {"ttft_p95_ms": 2000, "speed_p5_tps": 15.0, "error_rate_pct_lt": 1.0}   # PROBLEM 8 §8
CONFIGS = ("c1", "c2", "c3")
MODEL_NAMES = {"baseline": common.BASE_MODEL, "trained": common.LORA_MODEL_NAME}
_USAGE_NULL = re.compile(rb'"usage"\s*:\s*null')


# ---------------------------------------------------------------- time helpers
def iso_ms(t: float | None) -> str | None:
    """epoch seconds -> 2026-12-20T08:15:30.123Z (truncated to ms, the same value summary math reads back)."""
    if t is None:
        return None
    ms = int(t * 1000)
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def parse_iso(s: str | None) -> float | None:
    if not s:
        return None
    return datetime.strptime(s.rstrip("Z"), "%Y-%m-%dT%H:%M:%S.%f").replace(tzinfo=timezone.utc).timestamp()


def ms_of(s: str | None) -> int | None:
    """ISO ms string -> integer ms since epoch (exact, no float noise)."""
    t = parse_iso(s)
    return None if t is None else int(round(t * 1000))


# ---------------------------------------------------------------- request bodies
def stream_body(model_name: str, system: str, user_text: str, data_url: str) -> bytes:
    """The Dispatcher's request (DESIGN 5.2 / prompt.md) with stream on, as the protocol asks."""
    return json.dumps({
        "model": model_name, "temperature": 0, "max_tokens": common.MAX_TOKENS,
        "logprobs": True, "top_logprobs": 1,
        "stream": True, "stream_options": {"include_usage": True},
        "messages": common.chat_messages(system, user_text, data_url),
    }, separators=(",", ":")).encode()


def build_items(recs: list[dict], model_name: str, image_size: int) -> list[dict]:
    """ORDER list -> [{id, name, body}] · each image is prepared once and the bytes reused for every request."""
    system, user_text = common.load_prompt()
    items = []
    for r in recs:
        jpeg = common.prep_image(r["image_path"], image_size)
        items.append({"id": r["id"], "name": Path(r["image_path"]).name,
                      "body": stream_body(model_name, system, user_text, common.jpeg_data_url(jpeg))})
    return items


# ---------------------------------------------------------------- streaming HTTP/1.1 client (asyncio, stdlib)
class Target:
    def __init__(self, base_url: str, api_key: str):
        u = urllib.parse.urlsplit(base_url.rstrip("/") + "/v1/chat/completions")
        if u.scheme != "http":
            raise SystemExit("base url must be http:// (NGINX on 127.0.0.1:8080)")
        self.host, self.port, self.path = u.hostname, u.port or 80, u.path
        self.api_key = api_key

    def head(self, n: int, item: dict) -> bytes:
        return (f"POST {self.path} HTTP/1.1\r\nHost: {self.host}:{self.port}\r\n"
                f"Authorization: Bearer {self.api_key}\r\nContent-Type: application/json\r\n"
                f"Accept: text/event-stream\r\nX-Attempt: 1\r\nX-Item-Id: {item['id']}\r\n"
                f"X-Item-Filename: {urllib.parse.quote(item['name'])}\r\n"
                f"Content-Length: {n}\r\nConnection: close\r\n\r\n").encode("latin-1")


async def _body_lines(reader: asyncio.StreamReader, chunked: bool, length: int | None):
    """Yields body lines (bytes, without CR/LF) as they arrive · raises IncompleteReadError on a cut stream."""
    buf = b""
    if not chunked:
        remaining = length
        while remaining is None or remaining > 0:
            data = await reader.read(65536 if remaining is None else min(65536, remaining))
            if not data:
                if remaining is None:
                    break
                raise asyncio.IncompleteReadError(buf, remaining)
            if remaining is not None:
                remaining -= len(data)
            buf += data
            *lines, buf = buf.split(b"\n")
            for ln in lines:
                yield ln.rstrip(b"\r")
    else:
        while True:
            size_line = await reader.readline()
            if not size_line:
                raise asyncio.IncompleteReadError(buf, None)
            size = int(size_line.split(b";")[0].strip() or b"0", 16)
            if size == 0:
                await reader.readline()   # trailer / final CRLF (may be absent on close)
                break
            data = await reader.readexactly(size + 2)
            buf += data[:-2]
            *lines, buf = buf.split(b"\n")
            for ln in lines:
                yield ln.rstrip(b"\r")
    if buf:
        yield buf.rstrip(b"\r")


async def _stream_once(target: Target, item: dict, rec: dict) -> None:
    """Fills rec in place (so a timeout still keeps what was seen): status · request_id · x_upstream ·
    _t_first · _t_end · completion_tokens · _done · _err."""
    reader, writer = await asyncio.open_connection(target.host, target.port, limit=1 << 22)
    try:
        body = item["body"]
        writer.write(target.head(len(body), item))
        writer.write(body)
        await writer.drain()
        status_line = await reader.readline()
        if not status_line:
            raise ConnectionError("connection closed before the status line")
        rec["status"] = int(status_line.split()[1])
        headers = {}
        while True:
            line = await reader.readline()
            if line in (b"\r\n", b"\n", b""):
                break
            k, _, v = line.decode("latin-1").partition(":")
            headers[k.strip().lower()] = v.strip()
        rec["request_id"] = headers.get("x-request-id") or None
        rec["x_upstream"] = headers.get("x-upstream") or None
        chunked = "chunked" in headers.get("transfer-encoding", "").lower()
        length = int(headers["content-length"]) if "content-length" in headers and not chunked else None
        if rec["status"] != 200:
            text = b""
            try:
                async for ln in _body_lines(reader, chunked, length):
                    if len(text) < 300:
                        text += ln + b" "
            except (asyncio.IncompleteReadError, ConnectionError):
                pass
            rec["_t_end"] = time.time()
            rec["_err"] = f"HTTP {rec['status']}: {text[:200].decode('utf-8', 'replace').strip()}"
            return
        rec["_opened"] = True
        async for ln in _body_lines(reader, chunked, length):
            if not ln.startswith(b"data:"):
                continue
            payload = ln[5:].strip()
            if payload == b"[DONE]":
                rec["_t_end"] = time.time()
                rec["_done"] = True
                return
            if payload.startswith(b'{"error"') or b'"object":"error"' in payload:   # vLLM error event
                try:
                    obj = json.loads(payload)
                except ValueError:
                    obj = {}
                if isinstance(obj, dict) and obj.get("error"):
                    rec["_err"] = f"stream error: {str(obj['error'])[:200]}"
                    continue
            if rec.get("_t_first") is None:
                now = time.time()
                try:
                    obj = json.loads(payload)
                except ValueError:
                    continue
                for ch in obj.get("choices") or []:
                    delta = ch.get("delta") or {}
                    if delta.get("content"):
                        rec["_t_first"] = now
                        break
                u = obj.get("usage")
                if isinstance(u, dict) and isinstance(u.get("completion_tokens"), int):
                    rec["completion_tokens"] = u["completion_tokens"]
            elif b'"usage"' in payload and not _USAGE_NULL.search(payload):
                try:
                    u = json.loads(payload).get("usage")
                except ValueError:
                    u = None
                if isinstance(u, dict) and isinstance(u.get("completion_tokens"), int):
                    rec["completion_tokens"] = u["completion_tokens"]
        rec["_t_end"] = time.time()          # body ended without [DONE]
    finally:
        writer.close()
        try:
            await asyncio.wait_for(writer.wait_closed(), 1.0)
        except Exception:
            pass


async def stream_request(target: Target, item: dict, timeout: float = TIMEOUT_S) -> dict:
    """One closed-loop request · returns the timing fields as epoch floats plus the classification."""
    rec = {"status": 0, "request_id": None, "x_upstream": None, "completion_tokens": None,
           "_t_first": None, "_t_end": None, "_done": False, "_opened": False, "_err": None}
    t_start = time.time()
    timed_out = False
    try:
        await asyncio.wait_for(_stream_once(target, item, rec), timeout)
    except asyncio.TimeoutError:
        timed_out = True
    except (OSError, ConnectionError, asyncio.IncompleteReadError, ValueError, IndexError) as e:
        if rec["_t_end"] is None:
            rec["_t_end"] = time.time()
        if not rec["_opened"]:
            rec["_err"] = rec["_err"] or f"connect: {type(e).__name__}: {e}"
    stream_broken = False
    error = None
    if timed_out:
        error, rec["status"], rec["_t_end"] = f"timeout {timeout:.0f}s", 0, None
    elif not rec["_opened"]:
        error = rec["_err"] or f"HTTP {rec['status']}"
        if rec["status"] == 200:
            rec["status"] = 0
    elif not rec["_done"]:
        stream_broken = True
        error = "stream_broken: stream ended before [DONE]" + (f" ({rec['_err']})" if rec["_err"] else "")
    elif rec["_err"]:
        error = rec["_err"]
    elif rec["completion_tokens"] is None or rec["completion_tokens"] < 2:
        error = f"completion_tokens {rec['completion_tokens']} < 2"
    elif rec["_t_first"] is None:
        error = "no chunk with answer text"
    return {"status": rec["status"], "request_id": rec["request_id"], "x_upstream": rec["x_upstream"],
            "t_start": t_start, "t_first": rec["_t_first"], "t_end": rec["_t_end"],
            "completion_tokens": rec["completion_tokens"], "stream_broken": stream_broken, "error": error}


# ---------------------------------------------------------------- raw rows
class RawWriter:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.f = open(path, "a", encoding="utf-8")

    def write(self, row: dict) -> None:
        self.f.write(json.dumps(row, ensure_ascii=False) + "\n")
        self.f.flush()

    def close(self) -> None:
        self.f.close()


def raw_row(config: str, n: int, run: int, user: int, item_id: str, level_start: float, r: dict) -> dict:
    return {"tag": TAG, "config": config, "n": n, "run": run, "user": user, "item_id": item_id,
            "level_start": iso_ms(level_start), "request_id": r["request_id"], "x_upstream": r["x_upstream"],
            "status": r["status"], "t_start": iso_ms(r["t_start"]), "t_first": iso_ms(r["t_first"]),
            "t_end": iso_ms(r["t_end"]), "completion_tokens": r["completion_tokens"],
            "stream_broken": r["stream_broken"], "error": r["error"]}


def read_raw(path: Path) -> list[dict]:
    if not path.exists():
        return []
    rows = []
    with open(path, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    rows.append(json.loads(line))
                except ValueError:
                    pass   # a line cut by a crash is not a request the checker can count either
    return rows


def next_run(rows: list[dict], config: str, n: int) -> int:
    return max([r.get("run", 0) for r in rows if r.get("config") == config and r.get("n") == n] or [0]) + 1


# ---------------------------------------------------------------- closed-loop users
async def run_users(target: Target, items: list[dict], n: int, duration_s: float, on_done,
                    timeout: float = TIMEOUT_S, t0: float | None = None) -> float:
    """n users · each sends, waits for the whole answer, sends the next item at once, until t0 + duration_s.
    Requests already running at the end are waited for (they still count by t_start)."""
    t0 = time.time() if t0 is None else t0
    end = t0 + duration_s
    L = len(items)

    async def user(u: int) -> None:
        j = 0
        while time.time() < end:
            item = items[(u + j) % L]
            j += 1
            r = await stream_request(target, item, timeout)
            on_done(u, item, r)

    await asyncio.gather(*(user(u) for u in range(n)))
    return t0


async def run_level(target: Target, items: list[dict], config: str, n: int, run: int, writer: RawWriter,
                    warmup_s: float, measure_s: float, timeout: float) -> list[dict]:
    level_start = time.time()
    rows: list[dict] = []
    progress = {"done": 0}

    def on_done(u, item, r):
        row = raw_row(config, n, run, u, item["id"], level_start, r)
        writer.write(row)
        rows.append(row)
        progress["done"] += 1

    async def ticker():
        while True:
            await asyncio.sleep(10)
            el = time.time() - level_start
            print(f"    {config} N={n} t={el:5.0f}s requests {progress['done']}", flush=True)

    tick = asyncio.ensure_future(ticker())
    try:
        await run_users(target, items, n, warmup_s + measure_s, on_done, timeout, t0=level_start)
    finally:
        tick.cancel()
    return rows


# ---------------------------------------------------------------- metrics (hw_checker rules)
def percentile(xs: list[float], q: float) -> float | None:
    if not xs:
        return None
    s = sorted(xs)
    return s[max(0, math.ceil(q * len(s)) - 1)]


def is_error(r: dict) -> bool:
    return bool(r.get("error")) or r.get("status") != 200


def level_stats(rows: list[dict], warmup_s: float = WARMUP_S, measure_s: float = MEASURE_S,
                slo: dict = SLO) -> dict:
    """rows of one (config, n, run) -> the summary.json level entry."""
    if not rows:
        return {}
    ls = ms_of(rows[0]["level_start"])
    lo, hi = ls + int(warmup_s * 1000), ls + int((warmup_s + measure_s) * 1000)
    counted = [r for r in rows if lo <= ms_of(r["t_start"]) < hi]
    ok = [r for r in counted if not is_error(r)]
    errors = len(counted) - len(ok)
    ttft = [ms_of(r["t_first"]) - ms_of(r["t_start"]) for r in ok]
    speed = [(r["completion_tokens"] - 1) / max((ms_of(r["t_end"]) - ms_of(r["t_first"])) / 1000.0, 0.001) for r in ok]
    tokens = sum(r["completion_tokens"] for r in ok)
    err_pct = (errors * 100.0 / len(counted)) if counted else 100.0
    p95 = percentile(ttft, 0.95)
    p5 = percentile(speed, 0.05)
    passed = bool(ok) and p95 <= slo["ttft_p95_ms"] and p5 >= slo["speed_p5_tps"] and err_pct < slo["error_rate_pct_lt"]
    return {"n": rows[0]["n"], "run": rows[0]["run"], "requests": len(counted), "errors": errors,
            "error_rate_pct": round(err_pct, 3), "throughput_rps": round(len(ok) / measure_s, 4),
            "ttft_p95_ms": p95, "speed_p5_tps": None if p5 is None else round(p5, 3),
            "tokens_per_s": round(tokens / measure_s, 3), "pass": passed}


def config_summary(rows: list[dict], config: str) -> dict | None:
    mine = [r for r in rows if r.get("config") == config]
    if not mine:
        return None
    groups: dict[tuple, list] = {}
    for r in mine:
        groups.setdefault((r["n"], r["run"]), []).append(r)
    levels = [level_stats(groups[k]) for k in sorted(groups)]
    first = [lv for lv in levels if lv["run"] == 1]
    capacity = max([lv["n"] for lv in first if lv["pass"]] or [0])
    return {"capacity": capacity, "levels": levels}


def write_summary(out_dir: Path, rows: list[dict] | None = None) -> dict:
    """summary.json: c1/c2/c3 recomputed from loadgen_raw.jsonl · failover kept as failover.py wrote it."""
    path = out_dir / "summary.json"
    old = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    rows = read_raw(out_dir / "loadgen_raw.jsonl") if rows is None else rows
    summ = {"tag": TAG, "slo": {"ttft_p95_ms": SLO["ttft_p95_ms"], "speed_p5_tps": SLO["speed_p5_tps"],
                                "error_rate_pct_lt": SLO["error_rate_pct_lt"]}}
    for c in CONFIGS:
        cs = config_summary(rows, c)
        if cs is not None:
            summ[c] = cs
        elif c in old:
            summ[c] = old[c]
    if "failover" in old:
        summ["failover"] = old["failover"]
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(summ, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, path)
    return summ


def fmt_level(lv: dict) -> str:
    p95 = "-" if lv.get("ttft_p95_ms") is None else f"{lv['ttft_p95_ms']}"
    p5 = "-" if lv.get("speed_p5_tps") is None else f"{lv['speed_p5_tps']:.1f}"
    return (f"N={lv['n']:<4} run {lv['run']} · counted {lv['requests']:5d} · err {lv['error_rate_pct']:.2f}% · "
            f"ttft p95 {p95} ms · speed p5 {p5} tok/s · {lv['throughput_rps']:.2f} req/s · "
            f"{lv['tokens_per_s']:.0f} tok/s · {'PASS' if lv['pass'] else 'fail'}")


# ---------------------------------------------------------------- shared setup (also used by failover.py)
def default_out_dir() -> Path:
    return Path(os.environ.get("SERVING_DIR") or common.hw_dir() / "results" / "serving")


def load_items(args) -> list[dict]:
    import eval_hidden
    import eval_val
    nonce = eval_hidden.load_nonce(args.nonce)
    recs = eval_hidden.load_hidden(args.hidden_dir, nonce)
    image_size = eval_val.image_size_from_config(common.hw_dir() / "results" / "train", args.image_size)
    print(f"{len(recs)} hidden items in ORDER · image_size {image_size} · model '{MODEL_NAMES[args.model]}'", flush=True)
    return build_items(recs, MODEL_NAMES[args.model], image_size)


def add_common_args(ap: argparse.ArgumentParser) -> None:
    ap.add_argument("--model", choices=sorted(MODEL_NAMES), default="trained",
                    help="trained = the served LoRA 'receiptrush' (default) · baseline = base model")
    ap.add_argument("--nonce", default=None, help="default: env NONCE")
    ap.add_argument("--hidden-dir", type=Path, default=Path(os.environ.get("HIDDEN_EVAL_DIR") or
                                                            common.hw_dir() / "hidden_eval"))
    ap.add_argument("--image-size", type=int, default=None, help="default: image_size in results/train/train-config.json")
    ap.add_argument("--base-url", default=os.environ.get("AI_BASE_URL", "http://127.0.0.1:8080"))
    ap.add_argument("--out-dir", type=Path, default=default_out_dir())


def run_async(coro):
    try:
        import uvloop  # type: ignore
        uvloop.install()
    except ImportError:
        pass
    return asyncio.run(coro)


# ---------------------------------------------------------------- benchmark
async def benchmark(args, items: list[dict]) -> int:
    target = Target(args.base_url, os.environ.get("AI_API_KEY", ""))
    raw_path = args.out_dir / "loadgen_raw.jsonl"
    existing = read_raw(raw_path)
    writer = RawWriter(raw_path)
    fails_in_row = 0
    try:
        for n in args.levels:
            run = next_run(existing, args.config, n)
            print(f"[{args.config}] level N={n} run {run} · warm-up {args.warmup:.0f}s + measure {args.measure:.0f}s "
                  f"· start {iso_ms(time.time())}", flush=True)
            rows = await run_level(target, items, args.config, n, run, writer, args.warmup, args.measure, args.timeout)
            existing.extend(rows)
            lv = level_stats(rows, args.warmup, args.measure)
            print("  " + fmt_level(lv), flush=True)
            if not args.no_summary:
                write_summary(args.out_dir, existing)
            fails_in_row = 0 if lv["pass"] else fails_in_row + 1
            if fails_in_row >= 2:
                print(f"[{args.config}] stop: 2 levels in a row missed the SLO", flush=True)
                break
    finally:
        writer.close()
    if not args.no_summary:
        summ = write_summary(args.out_dir)
        print(f"[{args.config}] capacity {summ[args.config]['capacity']} · {args.out_dir / 'summary.json'}")
    return 0


# ---------------------------------------------------------------- self-test (no GPU, no network)
async def _mock_sse_server(port_holder: list, n_tokens: int = 12, delay: float = 0.01, cut_every: int = 0):
    """Tiny OpenAI-style streaming server behind nothing (stands in for NGINX + vLLM) · chunked SSE."""
    counter = {"n": 0}

    async def handle(reader, writer):
        try:
            head = await reader.readuntil(b"\r\n\r\n")
            m = re.search(rb"content-length:\s*(\d+)", head, re.I)
            await reader.readexactly(int(m.group(1)) if m else 0)
            counter["n"] += 1
            k = counter["n"]
            rid = f"{k:032x}"
            writer.write(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n"
                         + f"X-Request-Id: {rid}\r\nX-Upstream: 127.0.0.1:{8001 + k % 2}\r\n\r\n".encode())

            def chunk(obj):
                data = b"data: " + (obj if isinstance(obj, bytes) else json.dumps(obj).encode()) + b"\n\n"
                writer.write(f"{len(data):x}\r\n".encode() + data + b"\r\n")

            chunk({"choices": [{"index": 0, "delta": {"role": "assistant", "content": ""}}], "usage": None})
            for i in range(n_tokens):
                await asyncio.sleep(delay)
                chunk({"choices": [{"index": 0, "delta": {"content": f"t{i}"}}], "usage": None})
                await writer.drain()
                if cut_every and k % cut_every == 0 and i == 3:
                    writer.close()
                    return
            chunk({"choices": [], "usage": {"prompt_tokens": 900, "completion_tokens": n_tokens, "total_tokens": 900 + n_tokens}})
            chunk(b"[DONE]")
            writer.write(b"0\r\n\r\n")
            await writer.drain()
        except Exception:
            pass
        finally:
            writer.close()

    server = await asyncio.start_server(handle, "127.0.0.1", 0)
    port_holder.append(server.sockets[0].getsockname()[1])
    return server


def self_test() -> int:
    import tempfile
    # nearest-rank example from HOMEWORK-README: 20 values -> p95 = 19th, p5 = 1st
    xs = list(range(1, 21))
    assert percentile(xs, 0.95) == 19 and percentile(xs, 0.05) == 1, "percentile"
    assert percentile([5.0], 0.95) == 5.0 and percentile([], 0.5) is None
    assert iso_ms(1797755730.1239) == "2026-12-20T08:35:30.123Z" and ms_of("2026-12-20T08:35:30.123Z") == 1797755730123
    # level_stats on hand-made rows: window [10 s, 70 s) · speed = (ct - 1) / (t_end - t_first)
    base = 1797753300.0

    def mk(ts, tf, te, ct, err=None):
        return {"n": 2, "run": 1, "level_start": iso_ms(base), "status": 200 if not err else 0,
                "t_start": iso_ms(base + ts), "t_first": iso_ms(base + tf) if tf else None,
                "t_end": iso_ms(base + te) if te else None, "completion_tokens": ct, "error": err}
    rows = [mk(5, 5.5, 8, 50),                        # warm-up -> not counted
            mk(10.0, 10.4, 12.4, 41),                 # ttft 400 · speed 20
            mk(30, 31.5, 34.5, 31),                   # ttft 1500 · speed 10
            mk(69.999, 70.2, 75, 49),                 # counted (ends after the window)
            mk(70.0, 70.1, 71, 10),                   # 70 s -> not counted
            mk(40, None, None, None, "timeout 60s")]  # counted error
    lv = level_stats(rows)
    assert lv["requests"] == 4 and lv["errors"] == 1 and lv["error_rate_pct"] == 25.0, lv
    assert lv["ttft_p95_ms"] == 1500 and lv["speed_p5_tps"] == 10.0 and lv["pass"] is False, lv
    assert lv["throughput_rps"] == round(3 / 60, 4) and lv["tokens_per_s"] == round((41 + 31 + 49) / 60, 3)

    # end to end against a local SSE mock: 2 short levels, raw rows + summary
    async def e2e(tmp: Path):
        ports: list = []
        server = await _mock_sse_server(ports, cut_every=7)
        target = Target(f"http://127.0.0.1:{ports[0]}", "test-key")
        items = [{"id": f"id{i}", "name": f"id{i}.jpg", "body": b'{"x":1}'} for i in range(5)]
        writer = RawWriter(tmp / "loadgen_raw.jsonl")
        got = []
        for n in (1, 4):
            got += await run_level(target, items, "c2", n, 1, writer, 0.5, 1.5, 5.0)
        writer.close()
        bad = await stream_request(Target("http://127.0.0.1:9", "k"), items[0], 2.0)   # nothing listens on 9
        server.close()
        return got, bad

    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        got, bad = run_async(e2e(tmp))
        ok = [r for r in got if not r["error"]]
        broken = [r for r in got if r["stream_broken"]]
        assert ok and broken, (len(ok), len(broken))
        assert all(r["completion_tokens"] == 12 and r["t_first"] and r["request_id"] for r in ok)
        assert all(r["status"] == 200 and r["error"].startswith("stream_broken") for r in broken)
        u0 = [r["item_id"] for r in got if r["n"] == 4 and r["user"] == 1][:3]
        assert u0 == ["id1", "id2", "id3"], u0                          # ORDER[(u + j) % len]
        assert bad["status"] == 0 and bad["error"].startswith("connect") and not bad["stream_broken"], bad
        summ = write_summary(tmp)
        assert summ["c2"]["levels"][0]["n"] == 1 and len(summ["c2"]["levels"]) == 2, summ
        keys = {"tag", "request_id", "x_upstream", "status", "error", "config", "n", "run", "user", "item_id",
                "level_start", "t_start", "t_first", "t_end", "completion_tokens", "stream_broken"}
        assert keys <= set(read_raw(tmp / "loadgen_raw.jsonl")[0]), "raw schema"
        print(f"[self-test] percentile · window · speed · SSE client ({len(ok)} ok, {len(broken)} broken, "
              f"connect error) · ORDER cycling · summary  -> all passed")
    return 0


# ---------------------------------------------------------------- main
def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", choices=CONFIGS, help="which serving config is running now (c1 · c2 · c3)")
    ap.add_argument("--levels", default=",".join(map(str, LEVELS)),
                    help="comma list (default: all, in order) · e.g. resume with --levels 64,128,256,512")
    add_common_args(ap)
    ap.add_argument("--warmup", type=float, default=WARMUP_S, help=argparse.SUPPRESS)    # protocol: 10
    ap.add_argument("--measure", type=float, default=MEASURE_S, help=argparse.SUPPRESS)  # protocol: 60
    ap.add_argument("--timeout", type=float, default=TIMEOUT_S, help=argparse.SUPPRESS)  # protocol: 60
    ap.add_argument("--no-summary", action="store_true")
    ap.add_argument("--summarize", action="store_true", help="only recompute summary.json from loadgen_raw.jsonl")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    a.levels = [int(x) for x in str(a.levels).split(",") if x.strip()]
    bad = [n for n in a.levels if n not in LEVELS]
    if bad:
        ap.error(f"levels {bad} are not protocol levels {LEVELS}")
    if (a.warmup, a.measure, a.timeout) != (WARMUP_S, MEASURE_S, TIMEOUT_S):
        print("warning: warm-up / measure / timeout differ from the protocol (10 / 60 / 60 s)", file=sys.stderr)
    return a


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.self_test:
        return self_test()
    if args.summarize:
        summ = write_summary(args.out_dir)
        for c in CONFIGS:
            if c in summ:
                print(f"{c}: capacity {summ[c]['capacity']}")
                for lv in summ[c]["levels"]:
                    print("  " + fmt_level(lv))
        if "failover" in summ:
            print("failover:", json.dumps(summ["failover"]))
        return 0
    if not args.config:
        raise SystemExit("--config c1|c2|c3 is required (the config that is serving on :8080 now)")
    items = load_items(args)
    return run_async(benchmark(args, items))


if __name__ == "__main__":
    sys.exit(main())
