#!/usr/bin/env python3
"""ReceiptRush · ร่างรายงานจากไฟล์ดิบ (ตัวเลขทุกตัวคำนวณจากไฟล์ ไม่พิมพ์เอง) → hw/drafts/ (ไม่เขียนลง results/)

  compare   COMPARE.md (M4a–c): ตัวชี้วัด validation ของ baseline/trained คำนวณซ้ำจาก val_predictions.jsonl
            · ตาราง train_loss เฉลี่ยต่อ epoch เทียบ val_loss/val_metric · รายการ "ต้องดูภาพ" ของชุดวัดผลลับ
            (trained ตอบต่างจาก baseline หรือ conf_pct ต่ำ) ให้คนดูภาพแล้วเลือก 3–10 id พร้อมสาเหตุ (M4b)
  serving   SERVING.md (C5): ความจุ 3 แบบ · อัตราส่วน c2÷c1 และ c3÷c2 · ค่าที่ตั้งจริง (อ่านจาก conf/สคริปต์) ·
            ตารางทุกขั้น · ตัวเลขที่ใช้ระบุคอขวด (ขั้นแรกที่ไม่ผ่านของแต่ละแบบ + GPU util/mem จาก heartbeat ถ้าให้)
            · Failover
  delivery  DELIVERY.md (E3): ตาราง User Story (Must) → Requirement → Test Case → ผล (จาก docs/ · TEST-PLAN §6.1 ·
            run5-results.json) · ผล Serving · Exit Criteria E1–E8 + GPU E9–E13 · ช่องข้อสรุปให้คนเขียน
  cost      cost.md (E1a): แถวของ instance ใน vast_billing.csv + vast_instance_start/end.json
  all       ทั้ง 4 ไฟล์

  python3 hw/app/tools/make_reports.py all --results hw/results [--live <evidence clone>/evidence/live]
  python3 hw/app/tools/make_reports.py --self-test
ข้อความที่มี "✍" คือส่วนที่คนต้องเขียน/ตัดสินเองก่อนย้ายไฟล์ไปที่ results/ (ตรวจด้วย grep ✍ ก่อน commit)
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import re
import sys
import tempfile
from pathlib import Path

APP = Path(__file__).resolve().parents[1]
HW = APP.parent
sys.path.insert(0, str(APP / "ai" / "train"))
import common  # noqa: E402

TAG = common.TAG
TODO = "✍"


def jl(p: Path) -> list[dict]:
    return [json.loads(x) for x in p.read_text(encoding="utf-8").splitlines() if x.strip()] if p.exists() else []


def rcsv(p: Path) -> list[dict]:
    if not p.exists():
        return []
    with open(p, newline="", encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def f1(x) -> str:
    return "-" if x is None else f"{x:.1f}"


# ------------------------------------------------------------------ COMPARE
def per_epoch(train: list[dict]) -> dict[int, float]:
    acc: dict[int, list[float]] = {}
    for r in train:
        try:
            e, l = float(r["epoch"]), float(r["train_loss"])
        except (KeyError, ValueError):
            continue
        acc.setdefault(max(1, math.ceil(e - 1e-9)), []).append(l)
    return {e: sum(v) / len(v) for e, v in acc.items()}


def compare(res: Path) -> str:
    t, q = res / "train", res / "quality"
    val = jl(t / "val_predictions.jsonl")
    cfg = json.loads((t / "train-config.json").read_text()) if (t / "train-config.json").exists() else {}
    out = [f"# COMPARE · {TAG} · Qwen3-VL-2B + LoRA (โจทย์ 8 ReceiptRush)", "",
           "## 1. ตัวชี้วัดบน validation (M4a · คำนวณซ้ำจาก `results/train/val_predictions.jsonl`)", "",
           "| โมเดล | M | json_valid_pct | **total_exact_pct** | items_exact_pct |", "|---|---|---|---|---|"]
    mets = {}
    for model in ("baseline", "trained"):
        rows = [r for r in val if r.get("model") == model]
        if rows:
            m = common.metrics(rows)
            mets[model] = m
            out.append(f"| {model} | {m['M']} | {f1(m['json_valid_pct'])} | **{f1(m['total_exact_pct'])}** | "
                       f"{f1(m['items_exact_pct'])} |")
    if len(mets) == 2:
        d = mets["trained"]["total_exact_pct"] - mets["baseline"]["total_exact_pct"]
        out += ["", f"- ส่วนต่าง total_exact_pct (trained − baseline) บน validation = **{d:+.1f}** จุด "
                    f"(เกณฑ์บนชุดวัดผลลับ: ≥ +5.0 และ trained ≥ 85.0)"]
    out += [f"- checkpoint ที่เลือก: `{cfg.get('selected_checkpoint')}` (เลือกจาก val_metric บน validation เท่านั้น) · "
            f"epochs {cfg.get('epochs')} · batch {cfg.get('batch_size')} · lr {cfg.get('learning_rate')} · "
            f"image_size {cfg.get('image_size')} · LoRA rank {cfg.get('lora_rank')} · GPU {cfg.get('gpus')}", ""]

    train, vlog = rcsv(t / "train-log.csv"), rcsv(t / "val-log.csv")
    pe = per_epoch(train)
    out += ["## 2. Overfitting (M4c · ตัวเลขจาก `train-log.csv` และ `val-log.csv`)", "",
            "| epoch | step | train_loss เฉลี่ยใน epoch | val_loss | val total_exact_pct |", "|---|---|---|---|---|"]
    rows = []
    for r in vlog:
        e = int(float(r["epoch"]))
        rows.append((e, float(r["val_loss"]), float(r["val_metric"])))
        out.append(f"| {e} | {r['step']} | {pe.get(e, float('nan')):.4f} | {float(r['val_loss']):.4f} | "
                   f"{float(r['val_metric']):.1f} |")
    if len(rows) >= 2:
        best = min(rows, key=lambda x: x[1])
        last = rows[-1]
        rising = last[1] > best[1] and last[0] > best[0]
        tr_drop = pe.get(rows[0][0], 0) - pe.get(last[0], 0)
        out += ["", f"- train_loss ลดจาก {pe.get(rows[0][0], float('nan')):.4f} (epoch {rows[0][0]}) เป็น "
                    f"{pe.get(last[0], float('nan')):.4f} (epoch {last[0]}) · ลดลง {tr_drop:.4f}",
                f"- val_loss ต่ำสุด {best[1]:.4f} ที่ epoch {best[0]} · epoch สุดท้าย {last[1]:.4f} → "
                + ("**val_loss เพิ่มขึ้นหลัง epoch ที่ดีที่สุด ขณะที่ train_loss ยังลด = เริ่ม Overfitting**"
                   if rising else "val_loss ไม่เพิ่มขึ้น = ยังไม่เห็น Overfitting ในช่วงที่เทรน"),
                f"- {TODO} สิ่งที่ควรทำต่อ ≥ 1 ข้อ (เช่น early stop ที่ epoch {best[0]} · เพิ่มข้อมูล/augment · ลด lr)"]
    else:
        out += ["", f"- {TODO} val-log.csv มีน้อยกว่า 2 epoch · M4c ต้องอ้าง ≥ 2 epoch"]
    out += ["", "![curves](curves.png)", ""]

    base = {r["id"]: r for r in jl(q / "baseline_predictions.jsonl")}
    tr = jl(q / "predictions.jsonl")
    cand = []
    for r in tr:
        a, b = r.get("answer"), (base.get(r["id"]) or {}).get("answer")
        why = []
        if a is None:
            why.append("trained ตอบ JSON ไม่ได้")
        else:
            if a.get("total") is None:
                why.append("total = null")
            if b and b.get("total") != a.get("total"):
                why.append(f"total ต่างจาก baseline ({b.get('total')} → {a.get('total')})")
            if a.get("conf_pct") is not None and a["conf_pct"] < 70:
                why.append(f"conf_pct {a['conf_pct']}")
            if a.get("sum_items") is not None and a.get("total") is not None and a["sum_items"] != a["total"]:
                why.append(f"sum_items {a['sum_items']} ≠ total")
        if why:
            cand.append((r["id"], (a or {}).get("conf_pct") if a else -1, "; ".join(why)))
    cand.sort(key=lambda x: (x[1] if x[1] is not None else -1))
    out += ["## 3. รายการของชุดวัดผลลับที่โมเดลที่เทรนตอบผิด (M4b)", "",
            f"{TODO} เปิดภาพของ id ด้านล่าง (ผู้สมัครที่สคริปต์คัดจากสัญญาณ ไม่ใช่เฉลย) ดูด้วยตา เลือก **3–10 id ที่ผิดจริง** "
            "แล้วจัดกลุ่มตามสาเหตุ (อ่านตัวเลขผิด · รวมยอดผิดบรรทัด · ภาพเอียง/เบลอ · ตอบเกิน max_tokens ฯลฯ) · ลบตารางผู้สมัครออก",
            "", "| id | conf_pct | สัญญาณ |", "|---|---|---|"]
    out += [f"| {i} | {c} | {w} |" for i, c, w in cand[:25]]
    out += ["", "| กลุ่มสาเหตุ | id | ค่าที่ตอบ → ค่าบนภาพ |", "|---|---|---|", f"| {TODO} | | |", ""]
    return "\n".join(out)


# ------------------------------------------------------------------ SERVING
def conf_values() -> dict:
    g = APP / "nginx" / "gpu" / "nginx.conf"
    txt = g.read_text() if g.exists() else ""
    mf = re.search(r"max_fails=(\d+)", txt)
    ft = re.search(r"fail_timeout=(\w+)", txt)
    seqs = {}
    for c in ("c1", "c2", "c3"):
        s = APP / "ai" / "serve" / f"start_{c}.sh"
        seqs[c] = sorted(set(re.findall(r"start_replica\s+\d+\s+\d+\s+(\d+)", s.read_text()))) if s.exists() else []
    return {"max_fails": mf.group(1) if mf else "?", "fail_timeout": ft.group(1) if ft else "?", "seqs": seqs}


def heartbeat_load(hb: Path | None) -> dict:
    if not hb or not hb.exists():
        return {}
    util: dict[int, list[float]] = {}
    mem: dict[int, list[float]] = {}
    for r in jl(hb):
        if r.get("phase") != "load":
            continue
        for g in r.get("gpus") or []:
            util.setdefault(g["index"], []).append(g.get("util_pct") or 0)
            mem.setdefault(g["index"], []).append(g.get("mem_used_mb") or 0)
    return {i: {"util_med": sorted(v)[len(v) // 2], "util_max": max(v), "mem_max": max(mem[i]), "n": len(v)}
            for i, v in util.items()}


def serving(res: Path, hb: Path | None = None) -> str:
    s = res / "serving"
    summ = json.loads((s / "summary.json").read_text()) if (s / "summary.json").exists() else {}
    cv = conf_values()
    cap = {c: (summ.get(c) or {}).get("capacity") for c in ("c1", "c2", "c3")}

    def ratio(a, b):
        return "∞ (ตัวหาร 0)" if not b else f"{a / b:.2f}"
    out = [f"# SERVING · {TAG} · vLLM + LoRA (receiptrush) หลัง NGINX", "",
           "SLO (โจทย์ 8): p95 TTFT ≤ 2000 ms · p5 ความเร็ว ≥ 15.0 token/s · error < 1% · "
           "ตัวเลขทั้งหมดมาจาก `summary.json` (คำนวณจาก `loadgen_raw.jsonl` รอบแรกของแต่ละขั้น)", "",
           "## 1. ความจุ", "", "| แบบ | ความจุ (N) |", "|---|---|"]
    out += [f"| {c} | **{cap[c]}** |" for c in ("c1", "c2", "c3")]
    if None not in cap.values():
        out += ["", f"- c2 ÷ c1 = {cap['c2']} ÷ {cap['c1']} = **{ratio(cap['c2'], cap['c1'])}** "
                    f"(ผลของ continuous batching ใน 1 process)",
                f"- c3 ÷ c2 = {cap['c3']} ÷ {cap['c2']} = **{ratio(cap['c3'], cap['c2'])}** (ผลของการเพิ่มเป็น 2 GPU)"]
    out += ["", "## 2. ค่าที่ตั้งจริง", "",
            "| แบบ | จำนวน process vLLM | GPU | max-num-seqs | MAX_BATCH | NGINX upstream | max_fails | fail_timeout |",
            "|---|---|---|---|---|---|---|---|",
            f"| c1 | 1 (8001) | GPU 0 | {','.join(cv['seqs']['c1']) or '1'} | ไม่ใช้ (vLLM จัด batch เองตาม max-num-seqs) "
            f"| 127.0.0.1:8001 | {cv['max_fails']} | {cv['fail_timeout']} |",
            f"| c2 | 1 (8001) | GPU 0 | {','.join(cv['seqs']['c2']) or '256'} | ไม่ใช้ | 127.0.0.1:8001 | "
            f"{cv['max_fails']} | {cv['fail_timeout']} |",
            f"| c3 | 2 (8001 · 8002) | GPU 0 · GPU 1 | {','.join(cv['seqs']['c3']) or '256'} ต่อ process | ไม่ใช้ | "
            f"least_conn 8001 · 8002 | {cv['max_fails']} | {cv['fail_timeout']} |",
            "", "ทุกแบบ: `--enable-lora --max-lora-rank 16` · `max_tokens` 512 · temperature 0 · stream · "
                "NGINX `proxy_buffering off` · `proxy_next_upstream error timeout non_idempotent` · "
                "ระหว่าง c1/c2 replica 8002 เปิดค้างไว้เฉย ๆ (K4) แต่ไม่อยู่ใน upstream", ""]
    out += ["## 3. ทุกขั้น", "", "| แบบ | N | run | requests | error % | rps | p95 TTFT ms | p5 tok/s | tok/s รวม | ผ่าน |",
            "|---|---|---|---|---|---|---|---|---|---|"]
    first_fail = {}
    for c in ("c1", "c2", "c3"):
        for lv in (summ.get(c) or {}).get("levels", []):
            out.append(f"| {c} | {lv['n']} | {lv['run']} | {lv['requests']} | {lv['error_rate_pct']} | "
                       f"{lv['throughput_rps']} | {lv['ttft_p95_ms']} | {lv['speed_p5_tps']} | {lv['tokens_per_s']} | "
                       f"{'✓' if lv['pass'] else '✗'} |")
            if lv["run"] == 1 and not lv["pass"] and c not in first_fail:
                first_fail[c] = lv
    out += ["", "## 4. คอขวด (ตัวเลขจาก summary.json · heartbeat)", ""]
    for c, lv in first_fail.items():
        why = []
        if lv["ttft_p95_ms"] is not None and lv["ttft_p95_ms"] > 2000:
            why.append(f"p95 TTFT {lv['ttft_p95_ms']} ms > 2000")
        if lv["speed_p5_tps"] is not None and lv["speed_p5_tps"] < 15:
            why.append(f"p5 speed {lv['speed_p5_tps']} tok/s < 15")
        if lv["error_rate_pct"] >= 1:
            why.append(f"error {lv['error_rate_pct']}% ≥ 1")
        out.append(f"- {c}: ขั้นแรกที่ไม่ผ่านคือ N = {lv['n']} เพราะ {' · '.join(why) or '-'} · "
                   f"throughput {lv['throughput_rps']} rps · {lv['tokens_per_s']} tok/s")
    hbs = heartbeat_load(hb)
    for i, v in sorted(hbs.items()):
        out.append(f"- heartbeat ช่วง load GPU {i}: util มัธยฐาน {v['util_med']}% · สูงสุด {v['util_max']}% · "
                   f"หน่วยความจำสูงสุด {v['mem_max']:.0f} MB ({v['n']} บรรทัด)")
    out += [f"- {TODO} สรุปคอขวด 2–3 บรรทัด อ้างตัวเลขข้างบน ≥ 2 ค่า (เช่น c1 ติดที่ TTFT เพราะคิว 1 ลำดับ · "
            "c2/c3 ติดที่ความเร็วต่อ token เมื่อ batch ใหญ่ · GPU util ~100%)", ""]
    fo = summ.get("failover") or {}
    tl = json.loads((s / "failover_timeline.json").read_text()) if (s / "failover_timeline.json").exists() else {}
    out += ["## 5. Failover (c3)", "",
            f"- N_f = {fo.get('n_users')} · เริ่ม {tl.get('t0_utc')} · หยุด 8002 {tl.get('stop_utc')} · "
            f"เปิดกลับ {tl.get('restart_utc')}",
            "| ช่วง (วินาที) | error | stream_broken |", "|---|---|---|"]
    for k in ("0_30", "30_40", "40_90"):
        out.append(f"| [{k.replace('_', ', ')}) | {fo.get('errors_' + k)} | {fo.get('stream_broken_' + k)} |")
    out += ["", f"- ผ่านเกณฑ์ (error ช่วง [40, 90) = 0): **{'ผ่าน' if fo.get('pass') else 'ไม่ผ่าน'}**",
            "- หลักฐาน: `nginx_error.log` (connect() failed ของ 127.0.0.1:8002) · `evidence/gif/gpu-failover.gif`", ""]
    return "\n".join(out)


# ------------------------------------------------------------------ DELIVERY
def tc_results(p: Path) -> dict[str, str]:
    if not p.exists():
        return {}
    d = json.loads(p.read_text())
    out = {}

    def walk(s):
        for sp in s.get("specs", []):
            tid = sp["title"].split()[0]
            out[tid] = sp["tests"][0]["results"][-1]["status"] if sp["tests"][0]["results"] else "skipped"
        for c in s.get("suites", []):
            walk(c)
    for s in d.get("suites", []):
        walk(s)
    return out


def delivery(res: Path) -> str:
    us = [l for l in (HW / "docs" / "USER-STORIES.md").read_text().splitlines() if l.startswith("| US-")]
    must = [[c.strip() for c in l.strip("|").split("|")] for l in us if "| Must |" in l]
    req = [[c.strip() for c in l.strip("|").split("|")] for l in (HW / "docs" / "REQUIREMENTS.md").read_text().splitlines()
           if re.match(r"^\| (FR|BR)-", l)]
    plan = (HW / "test" / "TEST-PLAN.md").read_text()
    fr_tc = {}
    for l in plan.splitlines():
        m = re.match(r"^\| ((?:FR|BR)-[A-Z0-9-]+)[^|]*\| (.+?) \|$", l)
        if m:
            fr_tc[m.group(1)] = re.findall(r"TC-[A-Z0-9-]+", m.group(2))
    results = tc_results(HW / "test" / "evidence" / "d4" / "run5-results.json")
    out = [f"# DELIVERY · {TAG} · ReceiptRush (โจทย์ 8 · แทร็ก B)", "",
           "## 1. สรุปผู้บริหาร", "", f"{TODO} 5–7 บรรทัด: ระบบทำอะไร · ผลทดสอบเว็บ · คุณภาพโมเดล · ความจุ · Failover · "
           "ค่าใช้จ่าย · ส่งมอบได้หรือไม่", "",
           "## 2. User Story (Must) → Requirement → Test Case → ผล", "",
           "| User Story | Requirement | Test Case | ผล (รอบ 5 · BUG_MODE=0) |", "|---|---|---|---|"]
    for row in must:
        uid, title = row[0], row[1]
        reqs = [r[0] for r in req if re.search(rf"\b{uid}\b", r[-1])]
        tcs = sorted({t for r in reqs for t in fr_tc.get(r, [])})
        st = [results.get(t) for t in tcs]
        ok = sum(1 for x in st if x == "passed")
        res_txt = f"ผ่าน {ok}/{len(tcs)}" if tcs else f"{TODO} ไม่มี TC"
        out.append(f"| {uid} {title} | {' · '.join(reqs) or TODO} | {' · '.join(tcs) or '-'} | {res_txt} |")
    summ_p = res / "serving" / "summary.json"
    summ = json.loads(summ_p.read_text()) if summ_p.exists() else {}
    q = res / "quality"
    out += ["", "## 3. ผล Serving และคุณภาพ", "",
            f"- ความจุ c1 / c2 / c3 = {(summ.get('c1') or {}).get('capacity')} / {(summ.get('c2') or {}).get('capacity')}"
            f" / {(summ.get('c3') or {}).get('capacity')} (รายละเอียด `results/serving/SERVING.md`)",
            f"- Failover: error ช่วง [40, 90) = {(summ.get('failover') or {}).get('errors_40_90')}",
            f"- predictions: baseline {len(jl(q / 'baseline_predictions.jsonl'))} · trained {len(jl(q / 'predictions.jsonl'))} "
            "บรรทัด (คะแนนบนเฉลยลับ ผู้ตรวจคำนวณ) · validation ดู `results/train/COMPARE.md`", "",
            "## 4. Exit Criteria", "", "| # | เงื่อนไข | ผล |", "|---|---|---|"]
    for l in plan.splitlines():
        m = re.match(r"^\| (E\d+) \| (.+?) \| (.+?) \|$", l)
        if m:
            out.append(f"| {m.group(1)} | {m.group(2)} | {TODO} ({m.group(3)}) |")
    out += ["", "## 5. สิ่งที่ยังไม่ผ่าน / ข้อจำกัด", "", f"- {TODO}", "",
            "## 6. ข้อสรุป", "", f"{TODO} ส่งมอบได้ / ไม่ได้ ตาม Exit Criteria ข้างบน (ต้องไม่ขัดกับ TEST-REPORT.md และ summary.json)", ""]
    return "\n".join(out)


# ------------------------------------------------------------------ COST
def cost(res: Path, live: Path | None) -> str:
    st = json.loads((live / "vast_instance_start.json").read_text()) if live and (live / "vast_instance_start.json").exists() else {}
    en = json.loads((live / "vast_instance_end.json").read_text()) if live and (live / "vast_instance_end.json").exists() else {}
    iid = str(st.get("id") or en.get("id") or "")
    bill = rcsv(live / "vast_billing.csv") if live else []
    rows = [r for r in bill if iid and any(iid in (v or "") for v in r.values())]

    def money(v):
        m = re.search(r"-?\d+(\.\d+)?", (v or "").replace(",", ""))
        return float(m.group(0)) if m else None

    def col(words):
        tot = None
        for r in rows:
            for k, v in r.items():
                if k and any(w in k.lower() for w in words):
                    x = money(v)
                    if x is not None:
                        tot = (tot or 0) + x
        return tot
    gpu, disk, net = col(["gpu", "compute"]), col(["storage", "disk"]), col(["bandwidth", "network", "transfer"])
    total = col(["total"])
    for words in (["amount"], ["charge"]):
        total = col(words) if total is None else total
    if total is None and None not in (gpu, disk, net):
        total = gpu + disk + net

    def m4(x):
        return f"{TODO}" if x is None else f"{x:.4f}"
    out = [f"# cost · {TAG}", "",
           "| instance id | ป้ายเครื่อง | รุ่น GPU | ราคาต่อชั่วโมง (USD) | เริ่ม (UTC) | จบ (UTC) | ค่า GPU | ค่า disk | "
           "ค่ารับส่งข้อมูล | **ยอดรวม (USD)** |", "|---|---|---|---|---|---|---|---|---|---|",
           f"| {iid or TODO} | {st.get('label') or TAG} | {st.get('num_gpus', '')}× {st.get('gpu_name') or TODO} | "
           f"{st.get('dph_total') or TODO} | {TODO} (heartbeat แรก / billing) | {TODO} (instances_empty.txt / billing) | "
           f"{m4(gpu)} | {m4(disk)} | {m4(net)} | **{m4(total)}** |", "",
           f"- ที่มา: แถวของ instance {iid or '?'} ใน `evidence/live/vast_billing.csv` ({len(rows)} แถว) · "
           "ยอดรวมต้องต่างจาก billing ≤ 1% (K12)",
           "- เครื่องที่เปิดไม่ขึ้นหรือลบทิ้งระหว่างทาง: แยกแถว (ถ้ามี) " + TODO, ""]
    return "\n".join(out)


# ------------------------------------------------------------------ main
def self_test() -> int:
    import random
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import check_results as cr
    with tempfile.TemporaryDirectory() as td:
        d = Path(td) / "results"
        cr._make(d, random.Random(3))
        t = d / "train"
        with open(t / "val-log.csv", "w") as f:
            f.write("tag,ts_utc,epoch,step,val_loss,val_metric\n"
                    f"{TAG},x,1,100,0.030,90.0\n{TAG},x,2,200,0.025,94.0\n{TAG},x,3,300,0.027,93.0\n")
        with open(t / "train-log.csv", "w") as f:
            f.write("tag,ts_utc,step,epoch,train_loss,lr,gpu_mem_mb\n")
            for s in range(1, 301):
                f.write(f"{TAG},x,{s},{s / 100:.2f},{0.5 / s:.5f},2e-4,9000\n")
        (t / "train-config.json").write_text(json.dumps({"selected_checkpoint": "epoch-2", "epochs": 3}))
        vp = []
        for i in range(10):
            tr = {"total": 1000 + i, "n_items": 1, "sum_items": 1000 + i}
            vp.append({"model": "baseline", "answer": None if i < 4 else {**tr, "conf_pct": 80}, "truth": tr})
            vp.append({"model": "trained", "answer": {**tr, "conf_pct": 99} if i else None, "truth": tr})
        (t / "val_predictions.jsonl").write_text("".join(json.dumps(r) + "\n" for r in vp))
        live = Path(td) / "live"
        live.mkdir()
        (live / "vast_instance_start.json").write_text(json.dumps({"id": 12345678, "label": TAG, "gpu_name": "RTX 4090",
                                                                   "num_gpus": 2, "dph_total": 0.71}))
        (live / "vast_billing.csv").write_text("Instance,Description,GPU Cost,Storage Cost,Bandwidth Cost,Total\n"
                                               "12345678,rental,1.9000,0.1500,0.0300,2.0800\n99,other,5,1,1,7\n")
        c = compare(d)
        assert "| baseline | 10 | 60.0 | **60.0** | 60.0 |" in c and "| trained | 10 | 90.0 | **90.0** | 90.0 |" in c, c
        assert "+30.0" in c and "เริ่ม Overfitting" in c
        s = serving(d)
        assert "| c1 | **2** |" in s and "c2 ÷ c1 = 2 ÷ 2 = **1.00**" in s and "max_fails" in s, s
        dl = delivery(d)
        assert dl.count("| US-") >= 10 and "ผ่าน" in dl, dl[:500]
        co = cost(d, live)
        assert "**2.0800**" in co and "1.9000" in co and "12345678" in co, co
    print("[self-test] compare (val 60.0 → 90.0 · overfit) · serving · delivery · cost (2.0800 จาก billing) · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("what", nargs="?", choices=["compare", "serving", "delivery", "cost", "all"])
    ap.add_argument("--results", type=Path, default=HW / "results")
    ap.add_argument("--live", type=Path, help="โฟลเดอร์ evidence/live ของ clone branch evidence-live")
    ap.add_argument("--heartbeat", type=Path, help="ค่าเริ่มต้น <live>/heartbeat.jsonl")
    ap.add_argument("--out-dir", type=Path, default=HW / "drafts")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    if not a.what:
        ap.error("ต้องใส่ compare | serving | delivery | cost | all")
    hb = a.heartbeat or (a.live / "heartbeat.jsonl" if a.live else None)
    jobs = {"compare": ("COMPARE.md", lambda: compare(a.results)),
            "serving": ("SERVING.md", lambda: serving(a.results, hb)),
            "delivery": ("DELIVERY.md", lambda: delivery(a.results)),
            "cost": ("cost.md", lambda: cost(a.results, a.live))}
    a.out_dir.mkdir(parents=True, exist_ok=True)
    for k in (jobs if a.what == "all" else [a.what]):
        name, fn = jobs[k]
        txt = fn()
        (a.out_dir / name).write_text(txt, encoding="utf-8")
        print(f"wrote {a.out_dir / name} · {txt.count(TODO)} จุดที่ต้องเขียนเอง ({TODO})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
