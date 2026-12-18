#!/usr/bin/env python3
"""ReceiptRush · C2 · measure Baseline and the trained model on the hidden set (100 receipts) through NGINX :8080.

HOMEWORK-README "การวัดคุณภาพบนชุดวัดผลลับ":
  * every item goes to http://127.0.0.1:8080 (NGINX of config c3) in ORDER · 1 request per item · 4 at a time
  * 2 rounds with the same prompt / image_size / temperature 0:  baseline -> baseline_predictions.jsonl
                                                                 trained  -> predictions.jsonl
  * 1 line per manifest id, no duplicates · a failed item (HTTP != 200 · > 60 s · unparsable) keeps its line with
    `error` set and `answer` null · never dropped, never re-sent

The request is the same one as eval_val.py / the Dispatcher (ai/train/prompt.md · common.prep_image ·
max_tokens 512 · logprobs top 1); this script reuses eval_val.call_one() so both files stay identical.
Lines are appended as soon as each answer arrives (the Live Training Dashboard reads the file while it grows)
and the file is rewritten in ORDER at the end.

ORDER (HOMEWORK-README "ค่าที่ได้จาก nonce"):
  ORDER = sorted(IDS, key=lambda i: sha256(f"{NONCE}:{i}").hexdigest())   IDS = id column of manifest.csv
The nonce is checked against this problem: sha256(NONCE)[:8] == SEED and NONCE[:6] == the last part of the tag.

  NONCE=xxxxxxxxxxxx python ai/eval/eval_hidden.py                     # baseline, then trained
  python ai/eval/eval_hidden.py --model trained --hidden-dir ~/hidden_eval
  python ai/eval/eval_hidden.py --check-only                           # count / ids / schema of both files
  python ai/eval/eval_hidden.py --dry-run                              # CPU, no network
env: NONCE · HIDDEN_EVAL_DIR (default $HW_DIR/hidden_eval) · AI_BASE_URL (default http://127.0.0.1:8080) · AI_API_KEY
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import shutil
import sys
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(EVAL_DIR.parent / "train"))
sys.path.insert(0, str(EVAL_DIR))
import common  # noqa: E402  (ai/train/common.py · B10)
import eval_val  # noqa: E402  (same request code as the validation run)

answer_lib = common.answer_lib
MODEL_NAMES = eval_val.MODEL_NAMES                      # baseline -> Qwen/Qwen3-VL-2B-Instruct · trained -> receiptrush
OUT_NAMES = {"baseline": "baseline_predictions.jsonl", "trained": "predictions.jsonl"}
HIDDEN_COUNT = 100                                      # PROBLEM 8 §2: hidden set = 100 receipts
CONCURRENCY = 4                                         # fixed by HOMEWORK-README
TIMEOUT_S = 60.0                                        # > 60 s = failed item
NONCE_RE = re.compile(r"^[a-z0-9]{12}$")
IMAGE_EXTS = ("", ".jpg", ".jpeg", ".png", ".JPG", ".JPEG", ".PNG", ".webp")
REQUIRED_KEYS = ("tag", "id", "model", "request_id", "x_upstream", "t_send", "t_recv", "status", "raw", "answer", "error")


# ---------------------------------------------------------------- nonce · manifest · ORDER (also used by ai/loadgen)
def nonce_seed(nonce: str) -> int:
    return int(hashlib.sha256(nonce.encode()).hexdigest()[:8], 16)


def check_nonce(nonce: str, tag: str = common.TAG, seed: int = common.SEED) -> str:
    """Refuses a nonce that is not the one of this problem (the seed and the tag both come from it)."""
    nonce = (nonce or "").strip()
    if not NONCE_RE.match(nonce):
        raise SystemExit("NONCE must be 12 characters a-z 0-9 (set env NONCE or pass --nonce)")
    if nonce_seed(nonce) != seed:
        raise SystemExit(f"NONCE does not give SEED {seed} (sha256[:8] = {nonce_seed(nonce)})")
    if tag.rsplit("-", 1)[-1] != nonce[:6]:
        raise SystemExit(f"NONCE[:6] {nonce[:6]!r} does not match tag {tag!r}")
    return nonce


def load_nonce(cli_value: str | None) -> str:
    v = cli_value or os.environ.get("NONCE") or ""
    if not v and os.environ.get("NONCE_FILE"):
        v = Path(os.environ["NONCE_FILE"]).read_text(encoding="utf-8").strip()
    return check_nonce(v)


def order_ids(ids: list[str], nonce: str) -> list[str]:
    return sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())


def default_hidden_dir() -> Path:
    return Path(os.environ.get("HIDDEN_EVAL_DIR") or common.hw_dir() / "hidden_eval")


def read_manifest(path: Path) -> list[dict]:
    with open(path, newline="", encoding="utf-8-sig") as f:
        rows = [{k.strip(): (v or "").strip() for k, v in r.items()} for r in csv.DictReader(f)]
    if not rows or "id" not in rows[0]:
        raise SystemExit(f"{path}: needs columns id,sha256")
    ids = [r["id"] for r in rows]
    if len(ids) != len(set(ids)):
        raise SystemExit(f"{path}: duplicate id")
    return rows


def find_image(hidden_dir: Path, item_id: str) -> Path:
    for ext in IMAGE_EXTS:
        p = hidden_dir / f"{item_id}{ext}"
        if p.is_file():
            return p
    hits = sorted(p for p in hidden_dir.glob(f"{item_id}.*") if p.is_file())
    if hits:
        return hits[0]
    raise SystemExit(f"{hidden_dir}: no file for id {item_id}")


def load_hidden(hidden_dir: Path, nonce: str, verify_sha: bool = True, expect: int | None = HIDDEN_COUNT) -> list[dict]:
    """Manifest rows in ORDER: [{id, sha256, image_path}] · checks every file against manifest sha256."""
    hidden_dir = Path(hidden_dir).expanduser()
    manifest = read_manifest(hidden_dir / "manifest.csv")
    if expect and len(manifest) != expect:
        print(f"warning: manifest has {len(manifest)} ids, PROBLEM 8 says {expect}", file=sys.stderr)
    by_id = {r["id"]: r for r in manifest}
    recs = []
    for i in order_ids(list(by_id), nonce):
        path = find_image(hidden_dir, i)
        want = by_id[i].get("sha256", "").lower()
        if verify_sha and want and common.sha256_file(path) != want:
            raise SystemExit(f"{path}: sha256 differs from manifest.csv")
        recs.append({"id": i, "sha256": want, "image_path": str(path)})
    return recs


# ---------------------------------------------------------------- run
def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--model", choices=sorted(MODEL_NAMES), action="append",
                    help="baseline and/or trained (repeat for both · default: baseline then trained)")
    ap.add_argument("--nonce", default=None, help="default: env NONCE (or the file in env NONCE_FILE)")
    ap.add_argument("--hidden-dir", type=Path, default=default_hidden_dir())
    ap.add_argument("--results-dir", type=Path, default=None, help="default: $HW_DIR/results")
    ap.add_argument("--base-url", default=os.environ.get("AI_BASE_URL", "http://127.0.0.1:8080"))
    ap.add_argument("--image-size", type=int, default=None, help="default: image_size in results/train/train-config.json")
    ap.add_argument("--force", action="store_true", help="overwrite an existing predictions file")
    ap.add_argument("--check-only", action="store_true")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args(argv)
    a.results_dir = a.results_dir or common.hw_dir() / "results"
    a.timeout = TIMEOUT_S          # eval_val.call_one reads args.timeout and args.base_url
    a.concurrency = CONCURRENCY
    return a


def to_prediction(row: dict) -> dict:
    """eval_val.call_one row -> hidden schema (no `truth` · keys in README order)."""
    return {k: row.get(k) for k in REQUIRED_KEYS}


def run_model(args, model: str, recs: list[dict], image_size: int, out_path: Path) -> list[dict]:
    system, user_text = common.load_prompt()
    lock, done, t0 = threading.Lock(), [0], time.time()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    live = open(out_path, "w", encoding="utf-8")       # grows line by line (dashboard) · rewritten in ORDER at the end

    def job(rec):
        r = to_prediction(eval_val.call_one(args, model, {**rec, "truth": None}, system, user_text, image_size))
        with lock:
            live.write(json.dumps(r, ensure_ascii=False) + "\n")
            live.flush()
            done[0] += 1
            if done[0] % 10 == 0 or done[0] == len(recs):
                print(f"  {model}: {done[0]}/{len(recs)} · {time.time() - t0:.0f}s", flush=True)
        return r

    try:
        with ThreadPoolExecutor(max_workers=CONCURRENCY) as ex:   # map() submits in ORDER, 4 in flight
            rows = list(ex.map(job, recs))
    finally:
        live.close()
    tmp = out_path.with_suffix(".jsonl.tmp")
    with open(tmp, "w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    os.replace(tmp, out_path)
    return rows


def check_file(path: Path, model: str, ids: list[str] | None) -> dict:
    """M3a / K9: one line per id, schema, answer recomputable from raw."""
    rows = common.read_jsonl(path)
    problems = []
    seen = Counter(r.get("id") for r in rows)
    dup = [i for i, c in seen.items() if c > 1]
    if dup:
        problems.append(f"duplicate ids {dup[:5]}")
    if ids is not None:
        missing = sorted(set(ids) - set(seen))
        extra = sorted(set(seen) - set(ids))
        if missing:
            problems.append(f"{len(missing)} ids missing")
        if extra:
            problems.append(f"{len(extra)} ids not in manifest")
    mismatch = 0
    for r in rows:
        miss = [k for k in REQUIRED_KEYS if k not in r]
        if miss:
            problems.append(f"{r.get('id')}: missing keys {miss}")
            continue
        if r["tag"] != common.TAG or r["model"] != model:
            problems.append(f"{r['id']}: tag/model {r['tag']}/{r['model']}")
        if r["status"] == 200 and r["request_id"] and not re.fullmatch(r"[0-9a-f]{32}", r["request_id"]):
            problems.append(f"{r['id']}: request_id {r['request_id']!r}")
        again = answer_lib.answer_from_raw(r["raw"]) if r["status"] == 200 else None
        if again != r["answer"]:
            mismatch += 1
        if r["answer"] is None and not r["error"]:
            problems.append(f"{r['id']}: answer null without error")
    ups = Counter(r.get("x_upstream") for r in rows if r.get("status") == 200)
    return {"file": str(path), "lines": len(rows), "errors": sum(1 for r in rows if r.get("error")),
            "json_valid": sum(1 for r in rows if r.get("answer") is not None), "raw_mismatch": mismatch,
            "upstreams": dict(ups), "problems": problems[:20]}


def dry_run(args) -> int:
    nonce = "abcdefghijkl"
    ids = [f"id{i:03d}" for i in range(10)]
    o = order_ids(ids, nonce)
    assert sorted(o) == sorted(ids) and o == sorted(ids, key=lambda i: hashlib.sha256(f"{nonce}:{i}".encode()).hexdigest())
    try:
        check_nonce(nonce)
        raise AssertionError("a foreign nonce must be refused")
    except SystemExit:
        pass
    row = {"tag": common.TAG, "id": "x", "model": "trained", "request_id": "0" * 32, "x_upstream": "127.0.0.1:8001",
           "t_send": common.utc_now(), "t_recv": common.utc_now(), "status": 200,
           "raw": {"text": "", "logprobs": [], "completion_tokens": None}, "answer": None, "truth": None, "error": "e"}
    p = to_prediction(row)
    assert "truth" not in p and list(p) == list(REQUIRED_KEYS)
    system, user_text = common.load_prompt()
    print(f"[dry-run] prompt ok · ORDER ok · schema ok · base_url {args.base_url} · concurrency {CONCURRENCY} · "
          f"timeout {TIMEOUT_S:.0f}s · hidden dir {args.hidden_dir} "
          f"({'found' if (args.hidden_dir / 'manifest.csv').exists() else 'not found yet'})")
    return 0


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.dry_run:
        return dry_run(args)
    qdir = args.results_dir / "quality"
    models = args.model or ["baseline", "trained"]
    ids = None
    if (args.hidden_dir / "manifest.csv").exists():
        ids = [r["id"] for r in read_manifest(args.hidden_dir / "manifest.csv")]
    elif (qdir / "manifest.csv").exists():
        ids = [r["id"] for r in read_manifest(qdir / "manifest.csv")]
    if not args.check_only:
        nonce = load_nonce(args.nonce)
        recs = load_hidden(args.hidden_dir, nonce)
        ids = [r["id"] for r in recs]
        image_size = eval_val.image_size_from_config(args.results_dir / "train", args.image_size)
        qdir.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(args.hidden_dir / "manifest.csv", qdir / "manifest.csv")   # only the manifest is committed
        for model in models:
            out = qdir / OUT_NAMES[model]
            if out.exists() and out.stat().st_size and not args.force:
                raise SystemExit(f"{out} exists · items must not be re-sent (use --force only for a run that never finished)")
            print(f"{model}: {len(recs)} receipts in ORDER · model '{MODEL_NAMES[model]}' · image_size {image_size} · "
                  f"{CONCURRENCY} in flight · {args.base_url}")
            run_model(args, model, recs, image_size, out)
    ok = True
    for model in models:
        out = qdir / OUT_NAMES[model]
        if not out.exists():
            print(f"{out}: not found")
            ok = False
            continue
        rep = check_file(out, model, ids)
        print(json.dumps(rep, ensure_ascii=False))
        ok = ok and not rep["problems"] and rep["raw_mismatch"] == 0
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
