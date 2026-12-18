#!/usr/bin/env python3
"""ReceiptRush · M3 · measure Baseline and the trained model on CORD-v2 validation (100) through NGINX :8080.

Same request as the Dispatcher (DESIGN 5.2): prompt from ai/train/prompt.md · image shrunk to image_size from
train-config.json (common.prep_image) · temperature 0 · max_tokens 512 · logprobs/top_logprobs 1 · stream false.
`answer` comes from ai/eval/answer.py (parse_completion) so it can be recomputed from `raw` (K9).
Metrics follow PROBLEM 6 (answer null = wrong for every metric) and are rounded to 1 decimal, half up.

Writes  results/train/val_predictions.jsonl  (lines of the measured model are replaced, the other model is kept)
        results/train/val_metrics.json

  python ai/eval/eval_val.py --model baseline           # model "Qwen/Qwen3-VL-2B-Instruct" (no adapter)
  python ai/eval/eval_val.py --model trained            # model "receiptrush" (LoRA)
  python ai/eval/eval_val.py --score-only               # recompute metrics from val_predictions.jsonl
  python ai/eval/eval_val.py --dry-run                  # CPU, no network
env: AI_BASE_URL (default http://127.0.0.1:8080) · AI_API_KEY
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "train"))
import common  # noqa: E402

answer_lib = common.answer_lib
MODEL_NAMES = {"baseline": common.BASE_MODEL, "trained": common.LORA_MODEL_NAME}


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", choices=sorted(MODEL_NAMES), action="append",
                    help="baseline and/or trained (repeat the flag for both · default both)")
    ap.add_argument("--data-dir", type=Path, default=common.default_data_dir())
    ap.add_argument("--results-dir", type=Path, default=common.default_results_dir())
    ap.add_argument("--base-url", default=os.environ.get("AI_BASE_URL", "http://127.0.0.1:8080"))
    ap.add_argument("--image-size", type=int, default=None, help="default: image_size in train-config.json")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--timeout", type=float, default=120.0)
    ap.add_argument("--score-only", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    return ap.parse_args(argv)


def image_size_from_config(results_dir: Path, override: int | None) -> int:
    if override:
        return override
    cfg_path = results_dir / "train-config.json"
    if not cfg_path.exists():
        raise SystemExit(f"{cfg_path} not found · pass --image-size")
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
    sha = cfg.get("prompt_sha256")
    if sha and sha != common.prompt_sha256():
        raise SystemExit("ai/train/prompt.md differs from the prompt used in training (prompt_sha256)")
    return int(cfg["image_size"])


def request_body(model_name: str, system: str, user_text: str, data_url: str) -> dict:
    return {
        "model": model_name, "temperature": 0, "max_tokens": common.MAX_TOKENS,
        "logprobs": True, "top_logprobs": 1, "stream": False,
        "messages": common.chat_messages(system, user_text, data_url),
    }


def call_one(args, model: str, rec: dict, system: str, user_text: str, image_size: int) -> dict:
    out = {"tag": common.TAG, "id": rec["id"], "model": model, "request_id": None, "x_upstream": None,
           "t_send": None, "t_recv": None, "status": 0,
           "raw": {"text": "", "logprobs": [], "completion_tokens": None},
           "answer": None, "truth": rec["truth"], "error": None}
    try:
        jpeg = common.prep_image(rec["image_path"], image_size)
        body = json.dumps(request_body(MODEL_NAMES[model], system, user_text, common.jpeg_data_url(jpeg))).encode()
    except Exception as e:  # unreadable image
        out["error"] = f"image: {e}"
        return out
    req = urllib.request.Request(args.base_url.rstrip("/") + "/v1/chat/completions", data=body, method="POST", headers={
        "Authorization": f"Bearer {os.environ.get('AI_API_KEY', '')}", "Content-Type": "application/json",
        "X-Attempt": "1", "X-Item-Id": rec["id"],
        "X-Item-Filename": urllib.parse.quote(Path(rec["image_path"]).name)})
    out["t_send"] = common.utc_now()
    try:
        with urllib.request.urlopen(req, timeout=args.timeout) as resp:
            status, headers, data = resp.status, resp.headers, resp.read()
    except urllib.error.HTTPError as e:
        status, headers, data = e.code, e.headers, e.read()
    except Exception as e:  # connection refused / timeout -> status 0
        out["t_recv"] = common.utc_now()
        out["error"] = f"{type(e).__name__}: {e}"
        return out
    out["t_recv"] = common.utc_now()
    out["status"] = status
    out["request_id"] = headers.get("X-Request-Id")
    out["x_upstream"] = headers.get("X-Upstream")
    if status != 200:
        out["error"] = f"HTTP {status}: {data[:200].decode('utf-8', 'replace')}"
        return out
    try:
        parsed = answer_lib.parse_completion(json.loads(data))
    except ValueError as e:
        out["error"] = f"bad JSON body: {e}"
        return out
    out["raw"] = parsed["raw"]
    out["answer"] = parsed["answer"]
    if parsed["answer"] is None:
        out["error"] = f"answer could not be parsed (finish_reason {parsed['finish_reason']})"
    return out


def run_model(args, model: str, recs: list[dict], image_size: int) -> list[dict]:
    system, user_text = common.load_prompt()
    done, lock, t0 = [0], threading.Lock(), time.time()

    def job(rec):
        r = call_one(args, model, rec, system, user_text, image_size)
        with lock:
            done[0] += 1
            if done[0] % 10 == 0 or done[0] == len(recs):
                print(f"  {model}: {done[0]}/{len(recs)} · {time.time() - t0:.0f}s", flush=True)
        return r

    with ThreadPoolExecutor(max_workers=args.concurrency) as ex:
        rows = list(ex.map(job, recs))
    return rows


def score(rows: list[dict]) -> dict:
    """Recompute answer from raw (as K9 does) and check it matches, then compute the metrics per model."""
    res = {}
    for model in sorted({r["model"] for r in rows}):
        mine = [r for r in rows if r["model"] == model]
        mismatch = 0
        for r in mine:
            again = answer_lib.answer_from_raw(r["raw"]) if r.get("status") == 200 else None
            if again != r.get("answer"):
                mismatch += 1
        ids = [r["id"] for r in mine]
        res[model] = {**common.metrics(mine), "duplicate_ids": len(ids) - len(set(ids)), "raw_mismatch": mismatch,
                      "errors": sum(1 for r in mine if r.get("error"))}
    return res


def print_table(res: dict) -> None:
    print("| model | M | json_valid_pct | total_exact_pct | items_exact_pct | errors |")
    print("|---|---|---|---|---|---|")
    for m, v in res.items():
        print(f"| {m} | {v['M']} | {v['json_valid_pct']:.1f} | {v['total_exact_pct']:.1f} | "
              f"{v['items_exact_pct']:.1f} | {v['errors']} |")


def dry_run(args) -> int:
    system, user_text = common.load_prompt()
    print(f"[dry-run] prompt ok · base_url {args.base_url} · models {MODEL_NAMES}")
    # PROBLEM 6 hand example: 100.0 / 80.0 / 60.0
    ex = [((60000, 2, 60000), (60000, 2, 60000)), ((45500, 3, 45500), (45500, 3, 45500)),
          ((120000, 4, 120000), (120000, 3, 95000)), ((33000, 1, 30000), (30000, 1, 30000)),
          ((78000, 5, 78000), (78000, 5, 71000))]
    rows = [{"truth": dict(zip(("total", "n_items", "sum_items"), t)),
             "answer": {**dict(zip(("total", "n_items", "sum_items"), a)), "conf_pct": 90}} for t, a in ex]
    m = common.metrics(rows)
    assert (m["json_valid_pct"], m["total_exact_pct"], m["items_exact_pct"]) == (100.0, 80.0, 60.0), m
    assert common.metrics(rows + [{"truth": rows[0]["truth"], "answer": None}])["total_exact_pct"] == 66.7
    # DESIGN 5.3 sample response -> answer {60000, 2, 60000, 95}
    body = {"choices": [{"finish_reason": "stop", "message": {"content":
            "{\"items\": [{\"name\": \"Nasi Goreng\", \"qty\": \"1\", \"price\": \"35.000\"}, "
            "{\"name\": \"Es Teh\", \"qty\": \"1\", \"price\": \"25.000\"}], \"total\": \"60.000\"}"},
            "logprobs": {"content": [{"token": "{\"items\": [...], ", "logprob": -0.0001},
                                     {"token": "\"total\": \"", "logprob": -0.0003},
                                     {"token": "60", "logprob": -0.031}, {"token": ".000", "logprob": -0.015},
                                     {"token": "\"}", "logprob": -0.0002}]}}],
            "usage": {"completion_tokens": 58}}
    p = answer_lib.parse_completion(body)
    assert p["answer"] == {"total": 60000, "n_items": 2, "sum_items": 60000, "conf_pct": 95}, p
    fake = {"tag": common.TAG, "id": "x", "model": "trained", "status": 200, "raw": p["raw"],
            "answer": p["answer"], "truth": {"total": 60000, "n_items": 2, "sum_items": 60000}, "error": None}
    s = score([fake])["trained"]
    assert s["raw_mismatch"] == 0 and s["total_exact_pct"] == 100.0, s
    b = request_body(MODEL_NAMES["trained"], system, user_text, "data:image/jpeg;base64,AAAA")
    assert b["max_tokens"] == 512 and b["temperature"] == 0 and b["messages"][1]["content"][0]["type"] == "image_url"
    if (args.data_dir / "validation.jsonl").exists():
        recs = common.load_split(args.data_dir, "validation")
        print(f"[dry-run] validation records {len(recs)}")
    else:
        print(f"[dry-run] note: {args.data_dir}/validation.jsonl not found yet (prepare_data.py)")
    print("[dry-run] metric / answer.py / request self-tests passed · no request sent")
    return 0


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.dry_run:
        return dry_run(args)
    out_path = args.results_dir / "val_predictions.jsonl"
    rows = common.read_jsonl(out_path) if out_path.exists() else []
    if not args.score_only:
        image_size = image_size_from_config(args.results_dir, args.image_size)
        recs = common.load_split(args.data_dir, "validation")  # validation only · never test
        for model in args.model or ["baseline", "trained"]:
            print(f"{model}: {len(recs)} receipts · model '{MODEL_NAMES[model]}' · image_size {image_size}")
            new = run_model(args, model, recs, image_size)
            rows = [r for r in rows if r["model"] != model] + new
            args.results_dir.mkdir(parents=True, exist_ok=True)
            with open(out_path, "w", encoding="utf-8") as f:
                for r in rows:
                    f.write(json.dumps(r, ensure_ascii=False) + "\n")
    if not rows:
        raise SystemExit(f"{out_path} has no rows")
    res = score(rows)
    (args.results_dir / "val_metrics.json").write_text(json.dumps(res, indent=2) + "\n", encoding="utf-8")
    print_table(res)
    if "baseline" in res and "trained" in res:
        print(f"trained - baseline total_exact_pct = "
              f"{res['trained']['total_exact_pct'] - res['baseline']['total_exact_pct']:+.1f}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
