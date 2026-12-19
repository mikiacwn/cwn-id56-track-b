#!/usr/bin/env python3
"""ReceiptRush · ตรวจไฟล์ผลก่อนส่ง แบบ offline (เขียนใหม่ตามกติกา K7–K11 ของ README ไม่ import loadgen/failover)

ตรวจ (ทุกข้อพิมพ์ PASS / FAIL / WARN · exit 1 เมื่อมี FAIL):
  K2  ทุกบรรทัดของทุกไฟล์มี tag = hw-56b-y7d6wx (access log: ช่องสุดท้าย)
  K7  request_id ของ baseline_predictions · predictions · loadgen_raw (· val_predictions ถ้ามี) พบใน nginx_access.log
      1 : 1 · ไม่ซ้ำข้ามไฟล์ · x_upstream = $upstream_addr · |t_recv หรือ t_end − $msec| ≤ 2.0 s
  K8  $upstream_addr ทุกบรรทัด (ทุกที่อยู่เมื่อมีการลองซ้ำ) = 127.0.0.1:8001 หรือ 127.0.0.1:8002
      · eval (baseline + trained) และ c3 run 1: แต่ละพอร์ต ≥ 20% ของคำขอ (นับจากที่อยู่สุดท้ายที่ตอบ)
  K9  predictions ครบตาม manifest.csv (ไม่ขาด ไม่ซ้ำ ไม่เกิน) · schema · answer = answer_from_raw(raw)
      · logprobs ไม่ว่างและไม่เป็นค่าคงที่ · conf_pct ไม่เป็นค่าคงที่ (คะแนนบนเฉลยลับตรวจไม่ได้: ไม่มีเฉลย)
  K10 คำนวณ c1/c2/c3 และ failover ใหม่จาก loadgen_raw.jsonl เทียบ summary.json (ต่าง ≤ 1% · ความจุ/จำนวน error เท่ากันพอดี)
  K11 nginx_error.log มีบรรทัด connect() failed ของ 127.0.0.1:8002 ภายใน [stop, stop + 10 s] (คลาด 1 s)
      · stop − t0 = 30 ± 2 s · restart − t0 ≥ 90 s · stopped_upstreams มี 127.0.0.1:8002
  จำนวนบรรทัด: access log ≥ คำขอทั้งหมดที่มี request_id · predictions = จำนวนใน manifest

  python3 hw/app/tools/check_results.py --results hw/results            # หลัง copy ผลกลับจากเครื่องที่เช่า
  python3 hw/app/tools/check_results.py --results /root/hw/results      # บนเครื่องที่เช่า ก่อน teardown
  python3 hw/app/tools/check_results.py --self-test                     # ข้อมูลสังเคราะห์ (ถูก 1 ชุด + ผิด 7 แบบ)
--error-log-utc-offset-h: error_log ของ NGINX ใช้เวลาท้องถิ่นของเครื่อง (Vast container = UTC → 0)
ไม่แก้ไฟล์ใด ๆ · ใช้ standard library + ai/eval/answer.py
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import random
import re
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(APP / "ai" / "eval"))
import answer as answer_lib  # noqa: E402

TAG = "hw-56b-y7d6wx"
PORTS = {"8001", "8002"}
ADDR_RE = re.compile(r"^127\.0\.0\.1:(\d+)$")
RID_RE = re.compile(r"^[0-9a-f]{32}$")
SLO = {"ttft_p95_ms": 2000.0, "speed_p5_tps": 15.0, "error_rate_pct_lt": 1.0}
WARMUP_S, MEASURE_S = 10.0, 60.0
WINDOW = [WARMUP_S, MEASURE_S]   # --warmup/--measure เปลี่ยนได้เฉพาะตอนซ้อม (loadgen รันขั้นสั้น)


# ------------------------------------------------------------------ helpers
def ms(s):
    if not s:
        return None
    return int(round(datetime.strptime(s.replace("Z", "+0000"), "%Y-%m-%dT%H:%M:%S.%f%z").timestamp() * 1000))


def read_jsonl(p: Path) -> list[dict]:
    if not p.exists():
        return []
    out = []
    for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        if line.strip():
            try:
                out.append(json.loads(line))
            except json.JSONDecodeError:
                out.append({"__bad__": i})
    return out


def read_access(p: Path) -> list[dict]:
    rows = []
    if not p.exists():
        return rows
    for i, line in enumerate(p.read_text(encoding="utf-8").splitlines(), 1):
        f = line.split("|")
        if len(f) != 9:
            rows.append({"line": i, "bad": line[:120]})
            continue
        rows.append({"line": i, "rid": f[0], "msec": float(f[1]), "up": f[2], "urt": f[3], "rt": f[4],
                     "status": f[5], "method": f[6], "uri": f[7], "tag": f[8]})
    return rows


def addrs(up: str | None) -> list[str]:
    if not up:
        return []
    # NGINX คั่นที่อยู่ที่ลองซ้ำด้วย ", " (และ " : " เมื่อข้ามกลุ่ม upstream)
    return [a.strip() for a in re.split(r",| : ", up) if a.strip()]


def last_port(up: str | None) -> str | None:
    a = addrs(up)
    m = ADDR_RE.match(a[-1]) if a else None
    return m.group(1) if m else None


def pct(q: float, xs: list[float]):
    if not xs:
        return None
    s = sorted(xs)
    return s[max(0, math.ceil(q * len(s)) - 1)]


def close(a, b, rel=0.01) -> bool:
    if a is None or b is None:
        return a is None and b is None
    if b == 0:
        return abs(a) <= 1e-9
    return abs(a - b) <= rel * abs(b) + 1e-9


class Report:
    def __init__(self):
        self.items: list[tuple[str, str, str]] = []

    def add(self, code: str, ok: bool | None, msg: str):
        self.items.append((code, "PASS" if ok else ("WARN" if ok is None else "FAIL"), msg))

    @property
    def failed(self) -> list:
        return [i for i in self.items if i[1] == "FAIL"]

    def print(self):
        for code, st, msg in self.items:
            print(f"[{st}] {code:4s} {msg}")
        print(f"-- {len(self.items)} checks · FAIL {len(self.failed)} · WARN "
              f"{sum(1 for i in self.items if i[1] == 'WARN')}")


# ------------------------------------------------------------------ recompute (independent of loadgen.py)
def is_err(r) -> bool:
    return bool(r.get("error")) or r.get("status") != 200


def level(rows: list[dict]) -> dict:
    WARMUP_S, MEASURE_S = WINDOW
    ls = ms(rows[0]["level_start"])
    lo, hi = ls + WARMUP_S * 1000, ls + (WARMUP_S + MEASURE_S) * 1000
    cnt = [r for r in rows if lo <= ms(r["t_start"]) < hi]
    ok = [r for r in cnt if not is_err(r)]
    ttft = [ms(r["t_first"]) - ms(r["t_start"]) for r in ok]
    spd = [(r["completion_tokens"] - 1) / max((ms(r["t_end"]) - ms(r["t_first"])) / 1000, 0.001) for r in ok]
    err = (len(cnt) - len(ok)) * 100.0 / len(cnt) if cnt else 100.0
    p95, p5 = pct(0.95, ttft), pct(0.05, spd)
    return {"n": rows[0]["n"], "run": rows[0]["run"], "requests": len(cnt), "errors": len(cnt) - len(ok),
            "error_rate_pct": err, "throughput_rps": len(ok) / MEASURE_S, "ttft_p95_ms": p95, "speed_p5_tps": p5,
            "tokens_per_s": sum(r["completion_tokens"] for r in ok) / MEASURE_S,
            "pass": bool(ok) and p95 <= SLO["ttft_p95_ms"] and p5 >= SLO["speed_p5_tps"]
            and err < SLO["error_rate_pct_lt"]}


def recompute_config(raw: list[dict], c: str) -> dict | None:
    g: dict = {}
    for r in raw:
        if r.get("config") == c:
            g.setdefault((r["n"], r["run"]), []).append(r)
    if not g:
        return None
    lv = [level(g[k]) for k in sorted(g)]
    return {"capacity": max([x["n"] for x in lv if x["run"] == 1 and x["pass"]] or [0]), "levels": lv}


def recompute_failover(raw: list[dict], tl: dict) -> dict | None:
    rows = [r for r in raw if r.get("config") == "failover"]
    if not rows:
        return None
    run1 = min(r["run"] for r in rows)
    rows = [r for r in rows if r["run"] == run1]
    t0, stop = ms(tl.get("t0_utc")), ms(tl.get("stop_utc"))
    out = {"n_users": rows[0]["n"]}
    for k in ("0_30", "30_40", "40_90"):
        out[f"errors_{k}"] = out[f"stream_broken_{k}"] = 0
    for r in rows:
        ts, te = ms(r["t_start"]), ms(r.get("t_end"))
        rel = ts - t0
        if not 0 <= rel < 90_000:
            continue
        if rel < 30_000:
            w = "30_40" if (stop is not None and ts <= stop and (te is None or te > stop)) else "0_30"
        else:
            w = "30_40" if rel < 40_000 else "40_90"
        out[f"errors_{w}"] += is_err(r)
        out[f"stream_broken_{w}"] += bool(r.get("stream_broken"))
    out["pass"] = out["errors_40_90"] == 0
    return out


# ------------------------------------------------------------------ checks
def check(results: Path, err_off_h: float = 0.0) -> Report:
    rep = Report()
    q, s, t = results / "quality", results / "serving", results / "train"
    access = read_access(s / "nginx_access.log")
    files = {"baseline": read_jsonl(q / "baseline_predictions.jsonl"), "trained": read_jsonl(q / "predictions.jsonl"),
             "loadgen": read_jsonl(s / "loadgen_raw.jsonl")}
    val = read_jsonl(t / "val_predictions.jsonl")
    if val:
        files["val"] = val
    bad_access = [a for a in access if "bad" in a]
    rep.add("FMT", not bad_access and bool(access),
            f"nginx_access.log {len(access)} บรรทัด · รูปแบบผิด {len(bad_access)}"
            + (f" (บรรทัด {bad_access[0]['line']})" if bad_access else ""))
    for name, rows in files.items():
        badj = [r for r in rows if "__bad__" in r]
        rep.add("FMT", not badj, f"{name}: {len(rows)} บรรทัด · JSON เสีย {len(badj)}")
    access = [a for a in access if "bad" not in a]

    # K2 tag
    wrong = [a["line"] for a in access if a["tag"] != TAG]
    for name, rows in files.items():
        wrong += [f"{name}:{r.get('id') or r.get('item_id')}" for r in rows if r.get("tag") != TAG]
    for fn in ("train-log.csv", "val-log.csv"):
        p = t / fn
        if p.exists():
            with open(p, newline="", encoding="utf-8") as f:
                wrong += [f"{fn}:{i}" for i, r in enumerate(csv.DictReader(f), 2) if r.get("tag") != TAG]
    rep.add("K2", not wrong, f"tag = {TAG} ทุกบรรทัด" + (f" · ผิด {len(wrong)} เช่น {wrong[:3]}" if wrong else ""))

    # K7 1:1
    by_rid: dict[str, list] = {}
    for a in access:
        by_rid.setdefault(a["rid"], []).append(a)
    dup_log = [k for k, v in by_rid.items() if len(v) > 1]
    rep.add("K7", not dup_log, f"request_id ใน access log ไม่ซ้ำ · ซ้ำ {len(dup_log)}")
    seen: dict[str, str] = {}
    for name, rows in files.items():
        with_rid = [r for r in rows if r.get("request_id")]
        no_rid = len(rows) - len(with_rid)
        missing, dup, up_bad, dt_bad, fmt_bad, worst = [], [], [], [], [], 0.0
        for r in with_rid:
            rid = r["request_id"]
            if not RID_RE.match(rid):
                fmt_bad.append(rid)
            if rid in seen:
                dup.append(f"{rid} ({seen[rid]})")
            seen[rid] = name
            a = by_rid.get(rid)
            if not a:
                missing.append(rid)
                continue
            if (r.get("x_upstream") or "") != a[0]["up"]:
                up_bad.append(f"{rid}: {r.get('x_upstream')!r} ≠ {a[0]['up']!r}")
            end = ms(r.get("t_end") if name == "loadgen" else r.get("t_recv"))
            if end is not None:
                d = abs(end / 1000 - a[0]["msec"])
                worst = max(worst, d)
                if d > 2.0:
                    dt_bad.append(f"{rid}: {d:.3f}s")
        rep.add("K7", not missing and not dup and not fmt_bad,
                f"{name}: {len(with_rid)} request_id พบใน log {len(with_rid) - len(missing)} · ไม่พบ {len(missing)}"
                f" · ซ้ำข้ามไฟล์ {len(dup)} · รูปแบบผิด {len(fmt_bad)} · ไม่มี request_id {no_rid}"
                + (f" · เช่น {(missing + dup)[:2]}" if missing or dup else ""))
        rep.add("K7", not up_bad, f"{name}: x_upstream = $upstream_addr · ไม่ตรง {len(up_bad)}"
                + (f" เช่น {up_bad[:2]}" if up_bad else ""))
        rep.add("K7", not dt_bad, f"{name}: |เวลาจบ − $msec| ≤ 2.0 s · มากสุด {worst:.3f} s · เกิน {len(dt_bad)}")
    unknown = len(access) - sum(1 for a in access if a["rid"] in seen)
    rep.add("K7", None if unknown else True,
            f"บรรทัด access log ที่ไม่ใช่ของ eval/loadgen (เว็บ E2E · feeder · ทดสอบ) {unknown} บรรทัด")

    # K8 addresses
    foreign = [f"{a['line']}:{a['up']}" for a in access
               if not addrs(a["up"]) or any(not (m := ADDR_RE.match(x)) or m.group(1) not in PORTS
                                            for x in addrs(a["up"]))]
    rep.add("K8", not foreign, f"$upstream_addr ทุกบรรทัด = 127.0.0.1:8001/8002 · ผิด {len(foreign)}"
            + (f" เช่น {foreign[:3]}" if foreign else ""))

    def share(rows: list[dict], label: str):
        ports = [last_port(r.get("x_upstream")) for r in rows if r.get("x_upstream")]
        tot = len(ports) or 1
        p1, p2 = ports.count("8001") * 100 / tot, ports.count("8002") * 100 / tot
        rep.add("K8", bool(ports) and p1 >= 20 and p2 >= 20,
                f"{label}: 8001 {p1:.1f}% · 8002 {p2:.1f}% ของ {len(ports)} คำขอ (ต้อง ≥ 20% ทั้งคู่)")
    share(files["baseline"] + files["trained"], "eval (baseline + trained)")
    share([r for r in files["loadgen"] if r.get("config") == "c3" and r.get("run") == 1], "c3 run 1")

    # K9 predictions vs manifest
    man_p = q / "manifest.csv"
    man = []
    if man_p.exists():
        with open(man_p, newline="", encoding="utf-8") as f:
            man = [r["id"] for r in csv.DictReader(f)]
    rep.add("K9", bool(man), f"manifest.csv {len(man)} รายการ")
    need = ("tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv", "status", "raw", "answer", "error")
    for name, model in (("baseline", "baseline"), ("trained", "trained")):
        rows = files[name]
        ids = [r.get("id") for r in rows]
        miss, extra = set(man) - set(ids), set(ids) - set(man)
        dup = len(ids) - len(set(ids))
        rep.add("K9", not miss and not extra and not dup and len(rows) == len(man),
                f"{name}: {len(rows)} บรรทัด · ขาด {len(miss)} · เกิน {len(extra)} · ซ้ำ {dup}")
        schema_bad = [r.get("id") for r in rows if any(k not in r for k in need) or r.get("model") != model
                      or not isinstance(r.get("raw"), dict)
                      or any(k not in r["raw"] for k in ("text", "logprobs", "completion_tokens"))]
        rep.add("K9", not schema_bad, f"{name}: schema ครบ · model = {model} · ผิด {len(schema_bad)}")
        mism = [r.get("id") for r in rows if isinstance(r.get("raw"), dict) and r.get("status") == 200
                and answer_lib.answer_from_raw(r["raw"]) != r.get("answer")]
        mism += [r.get("id") for r in rows if r.get("status") != 200 and r.get("answer") is not None]
        rep.add("K9", not mism, f"{name}: answer คำนวณซ้ำจาก raw ตรง · ไม่ตรง {len(mism)}"
                + (f" เช่น {mism[:3]}" if mism else ""))
        lps = [json.dumps(r["raw"].get("logprobs"), sort_keys=True) for r in rows
               if isinstance(r.get("raw"), dict) and r["raw"].get("logprobs")]
        confs = {(r.get("answer") or {}).get("conf_pct") for r in rows if r.get("answer")}
        empty = sum(1 for r in rows if r.get("status") == 200 and not (r.get("raw") or {}).get("logprobs"))
        rep.add("K9", len(set(lps)) > 1 and len(confs) > 1,
                f"{name}: logprobs ต่างกัน {len(set(lps))} แบบ · conf_pct ต่างกัน {len(confs)} ค่า · "
                f"ตอบ 200 แต่ logprobs ว่าง {empty}")
        ok = sum(1 for r in rows if r.get("answer") and r["answer"].get("total") is not None)
        rep.add("K9", None, f"{name}: มีค่า total {ok}/{len(rows)} (คะแนนบนเฉลยลับ ผู้ตรวจคำนวณเอง)")
    agree = {r["id"]: (r.get("answer") or {}).get("total") for r in files["baseline"]}
    same = sum(1 for r in files["trained"] if agree.get(r.get("id")) == (r.get("answer") or {}).get("total"))
    if files["trained"]:
        rep.add("K9", None, f"trained ตอบ total เหมือน baseline {same}/{len(files['trained'])} รายการ")

    # K10 summary
    sp = s / "summary.json"
    summ = json.loads(sp.read_text(encoding="utf-8")) if sp.exists() else {}
    rep.add("K10", bool(summ), f"summary.json {'มี' if summ else 'ไม่มี'}")
    for c in ("c1", "c2", "c3"):
        mine = recompute_config(files["loadgen"], c)
        got = summ.get(c)
        if mine is None:
            rep.add("K10", False, f"{c}: ไม่มีคำขอใน loadgen_raw.jsonl")
            continue
        if not got:
            rep.add("K10", False, f"{c}: ไม่มีใน summary.json")
            continue
        diffs = []
        if got.get("capacity") != mine["capacity"]:
            diffs.append(f"capacity {got.get('capacity')} ≠ {mine['capacity']}")
        glv = {(x["n"], x["run"]): x for x in got.get("levels", [])}
        for lv in mine["levels"]:
            g = glv.get((lv["n"], lv["run"]))
            if not g:
                diffs.append(f"N={lv['n']} run {lv['run']} หายจาก summary")
                continue
            for k in ("requests", "pass"):
                if g.get(k) != lv[k]:
                    diffs.append(f"N={lv['n']} {k} {g.get(k)} ≠ {lv[k]}")
            if "errors" in g and g["errors"] != lv["errors"]:
                diffs.append(f"N={lv['n']} errors {g['errors']} ≠ {lv['errors']}")
            for k in ("error_rate_pct", "throughput_rps", "ttft_p95_ms", "speed_p5_tps", "tokens_per_s"):
                if not close(g.get(k), lv[k]):
                    diffs.append(f"N={lv['n']} {k} {g.get(k)} ≠ {lv[k]}")
        rep.add("K10", not diffs, f"{c}: capacity {mine['capacity']} · {len(mine['levels'])} ขั้น · ต่าง {len(diffs)}"
                + (f" เช่น {diffs[:3]}" if diffs else ""))
    tlp = s / "failover_timeline.json"
    tl = json.loads(tlp.read_text(encoding="utf-8")) if tlp.exists() else {}
    fo = recompute_failover(files["loadgen"], tl) if tl else None
    if fo is None:
        rep.add("K10", False, "failover: ไม่มี failover_timeline.json หรือคำขอ config failover")
    else:
        got = summ.get("failover") or {}
        diffs = [f"{k} {got.get(k)} ≠ {v}" for k, v in fo.items() if got.get(k) != v]
        rep.add("K10", not diffs, f"failover: N {fo['n_users']} · errors 0_30/30_40/40_90 = {fo['errors_0_30']}/"
                f"{fo['errors_30_40']}/{fo['errors_40_90']} · ต่าง {len(diffs)}" + (f" {diffs[:3]}" if diffs else ""))
        c3cap = (recompute_config(files["loadgen"], "c3") or {}).get("capacity", 0)
        want = max(1, int(c3cap * 0.5))
        rep.add("K10", fo["n_users"] == want, f"failover N_f {fo['n_users']} = max(1, ⌊{c3cap} × 0.5⌋) = {want}")
        rep.add("C4c", fo["errors_40_90"] == 0, f"failover error ช่วง [40, 90) = {fo['errors_40_90']}")

    # K11
    if tl:
        t0, stop, rs = ms(tl.get("t0_utc")), ms(tl.get("stop_utc")), ms(tl.get("restart_utc"))
        rep.add("K11", stop is not None and abs((stop - t0) / 1000 - 30) <= 2,
                f"stop − t0 = {None if stop is None else round((stop - t0) / 1000, 3)} s (30 ± 2)")
        rep.add("K11", rs is None or (rs - t0) / 1000 >= 90,
                f"restart − t0 = {None if rs is None else round((rs - t0) / 1000, 3)} s (≥ 90)")
        rep.add("K11", any("8002" in str(x) for x in tl.get("stopped_upstreams") or []),
                f"stopped_upstreams = {tl.get('stopped_upstreams')}")
        rep.add("K2", tl.get("tag") == TAG, f"failover_timeline.json tag = {tl.get('tag')}")
        hits = []
        ep = s / "nginx_error.log"
        if ep.exists() and stop is not None:
            for line in ep.read_text(encoding="utf-8", errors="replace").splitlines():
                m = re.match(r"^(\d{4}/\d{2}/\d{2} \d{2}:\d{2}:\d{2}) ", line)
                if not m or "127.0.0.1:8002" not in line or not re.search(r"connect\(\) failed|refused|no live", line):
                    continue
                ts = datetime.strptime(m.group(1), "%Y/%m/%d %H:%M:%S").replace(tzinfo=timezone.utc) \
                    - timedelta(hours=err_off_h)
                d = ts.timestamp() - stop / 1000
                if -1.0 <= d <= 11.0:
                    hits.append(round(d, 1))
        rep.add("K11", bool(hits), f"nginx_error.log: บรรทัดเชื่อม 8002 ไม่ได้ภายใน 10 s หลังหยุด {len(hits)} บรรทัด"
                + (f" (แรกสุด +{min(hits)} s)" if hits else ""))
    return rep


# ------------------------------------------------------------------ self-test
def _iso(t: float) -> str:
    return datetime.fromtimestamp(t, timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.") + f"{int(t * 1000) % 1000:03d}Z"


def _make(d: Path, rnd: random.Random) -> None:
    """ชุดผลสังเคราะห์ที่ถูกทุกข้อ."""
    q, s, t = d / "quality", d / "serving", d / "train"
    for p in (q, s, t):
        p.mkdir(parents=True)
    access, base = [], 1_798_000_000.0
    ids = [f"p08_{i:03d}" for i in range(1, 21)]
    with open(q / "manifest.csv", "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["id", "sha256"])
        for i in ids:
            w.writerow([i, "0" * 64])

    def req(t_end: float, port: str, retry: bool = False) -> tuple[str, str]:
        rid = "%032x" % rnd.getrandbits(128)
        up = f"127.0.0.1:8002, 127.0.0.1:{port}" if retry else f"127.0.0.1:{port}"
        access.append(f"{rid}|{t_end + rnd.uniform(-0.05, 0.05):.3f}|{up}|0.5|0.5|200|POST|/v1/chat/completions|{TAG}")
        return rid, up

    for name, model in (("baseline_predictions.jsonl", "baseline"), ("predictions.jsonl", "trained")):
        with open(q / name, "w") as f:
            for k, i in enumerate(ids):
                te = base + k
                rid, up = req(te, "8001" if k % 2 else "8002")
                total = 1000 * (k + 1)
                lp = [{"token": ch, "logprob": -0.001 * (k + 1)} for ch in str(total)]
                raw = {"text": json.dumps({"items": [{"name": "x", "qty": "1", "price": str(total)}], "total": str(total)}),
                       "logprobs": lp,
                       "completion_tokens": 20, "finish_reason": "stop"}
                ans = answer_lib.answer_from_raw(raw)
                f.write(json.dumps({"tag": TAG, "id": i, "model": model, "request_id": rid, "x_upstream": up,
                                    "t_send": _iso(te - 0.4), "t_recv": _iso(te), "status": 200, "raw": raw,
                                    "answer": ans, "error": None}) + "\n")
        base += 100
    raw_rows = []
    for c, ports in (("c1", ["8001"]), ("c2", ["8001"]), ("c3", ["8001", "8002"])):
        for n in (1, 2):
            ls = base
            for u in range(n):
                tt = ls + 0.2
                while tt < ls + 72:
                    tf, te = tt + 0.3, tt + 1.5
                    rid, up = req(te, ports[(u + int(tt)) % len(ports)])
                    raw_rows.append({"tag": TAG, "config": c, "n": n, "run": 1, "user": u, "item_id": ids[0],
                                     "level_start": _iso(ls), "request_id": rid, "x_upstream": up,
                                     "t_start": _iso(tt), "t_first": _iso(tf), "t_end": _iso(te),
                                     "status": 200, "completion_tokens": 30, "stream_broken": False, "error": None})
                    tt = te + 0.01
            base += 80
    t0 = base
    stop = t0 + 30.2
    tt = t0
    while tt < t0 + 90:
        te = tt + 1.5
        retry = stop <= tt < stop + 4
        rid, up = req(te, "8001", retry)
        raw_rows.append({"tag": TAG, "config": "failover", "n": 1, "run": 1, "user": 0, "item_id": ids[0],
                         "level_start": _iso(t0), "request_id": rid, "x_upstream": up, "t_start": _iso(tt),
                         "t_first": _iso(tt + 0.3), "t_end": _iso(te), "status": 200, "completion_tokens": 30,
                         "stream_broken": False, "error": None})
        tt = te + 0.01
    (s / "loadgen_raw.jsonl").write_text("".join(json.dumps(r) + "\n" for r in raw_rows))
    (s / "nginx_access.log").write_text("\n".join(access) + "\n")
    tl = {"tag": TAG, "t0_utc": _iso(t0), "stop_utc": _iso(stop), "restart_utc": _iso(t0 + 90.5),
          "stopped_upstreams": ["127.0.0.1:8002"], "n_users": 1}
    (s / "failover_timeline.json").write_text(json.dumps(tl))
    es = datetime.fromtimestamp(stop + 2, timezone.utc).strftime("%Y/%m/%d %H:%M:%S")
    (s / "nginx_error.log").write_text(f"{es} [error] 12#12: *9 connect() failed (111: Connection refused) while "
                                       f"connecting to upstream, upstream: \"http://127.0.0.1:8002/v1/chat/completions\"\n")
    summ = {"tag": TAG, "slo": SLO}
    for c in ("c1", "c2", "c3"):
        cs = recompute_config(raw_rows, c)
        for lv in cs["levels"]:
            lv["throughput_rps"] = round(lv["throughput_rps"], 4)
        summ[c] = cs
    summ["failover"] = recompute_failover(raw_rows, tl)
    (s / "summary.json").write_text(json.dumps(summ))
    with open(t / "train-log.csv", "w") as f:
        f.write("tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb\n" + f"{TAG},{_iso(base)},1,0.01,0.5,2e-4,9000\n")


def self_test() -> int:
    def run(mutate=None) -> list:
        with tempfile.TemporaryDirectory() as td:
            d = Path(td) / "results"
            _make(d, random.Random(7))
            if mutate:
                mutate(d)
            r = check(d)
            return r, [c for c, st, _ in r.items if st == "FAIL"]

    rep, fails = run()
    if fails:
        rep.print()
        print("[self-test] ชุดที่ถูกกลับ FAIL")
        return 1
    print(f"[self-test] ชุดที่ถูก: {len(rep.items)} checks · FAIL 0")

    def drop_log_line(d):
        p = d / "serving" / "nginx_access.log"
        lines = p.read_text().splitlines()
        p.write_text("\n".join(lines[1:]) + "\n")

    def foreign_host(d):
        p = d / "serving" / "nginx_access.log"
        p.write_text(p.read_text().replace("127.0.0.1:8001", "10.0.0.5:8001", 1))

    def bad_answer(d):
        p = d / "quality" / "predictions.jsonl"
        rows = read_jsonl(p)
        rows[3]["answer"]["total"] = 1
        p.write_text("".join(json.dumps(r) + "\n" for r in rows))

    def missing_item(d):
        p = d / "quality" / "baseline_predictions.jsonl"
        p.write_text("".join(p.read_text().splitlines(True)[1:]))

    def summary_off(d):
        p = d / "serving" / "summary.json"
        sm = json.loads(p.read_text())
        sm["c2"]["levels"][0]["throughput_rps"] *= 1.05
        p.write_text(json.dumps(sm))

    def no_error_line(d):
        (d / "serving" / "nginx_error.log").write_text("")

    def late_msec(d):
        p = d / "serving" / "nginx_access.log"
        lines = p.read_text().splitlines()
        f = lines[5].split("|")
        f[1] = f"{float(f[1]) + 3:.3f}"
        lines[5] = "|".join(f)
        p.write_text("\n".join(lines) + "\n")

    cases = [("ลบบรรทัด access log", drop_log_line, "K7"), ("host ภายนอก", foreign_host, "K8"),
             ("answer ไม่ตรง raw", bad_answer, "K9"), ("predictions ขาด 1", missing_item, "K9"),
             ("summary ต่าง 5%", summary_off, "K10"), ("ไม่มี error log", no_error_line, "K11"),
             ("$msec ห่าง 3 s", late_msec, "K7")]
    bad = 0
    for label, fn, code in cases:
        _, fails = run(fn)
        ok = code in fails
        bad += not ok
        print(f"[self-test] {label:22s} → FAIL {sorted(set(fails))} {'OK' if ok else 'ไม่จับได้!'}")
    print("[self-test] " + ("ผ่านทั้งหมด" if not bad else f"พลาด {bad} กรณี"))
    return 1 if bad else 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--results", type=Path, default=Path(os.environ.get("HW_DIR", APP.parent)) / "results")
    ap.add_argument("--error-log-utc-offset-h", type=float, default=0.0)
    ap.add_argument("--warmup", type=float, default=WARMUP_S, help=argparse.SUPPRESS)
    ap.add_argument("--measure", type=float, default=MEASURE_S, help=argparse.SUPPRESS)
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    WINDOW[:] = [a.warmup, a.measure]
    rep = check(a.results, a.error_log_utc_offset_h)
    rep.print()
    return 1 if rep.failed else 0


if __name__ == "__main__":
    sys.exit(main())
