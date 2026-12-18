#!/usr/bin/env python3
"""ReceiptRush · M1 · prepare CORD-v2 (split train 800 · validation 100 ONLY).

The test split is never downloaded: only the parquet files that match data/train-* and
data/validation-* are fetched (huggingface_hub allow_patterns), and every path is checked again.

Writes
  <data-dir>/images/<id>.<ext>         original image bytes (sha256 in split.json = sha256 of this file)
  <data-dir>/train.jsonl · validation.jsonl
        {"id", "split", "index", "image_id", "image", "sha256", "target", "truth"}
        target = training answer text (DESIGN 8) · truth = {total, n_items, sum_items} (PROBLEM 6)
  <results-dir>/split.json             {"train": [{"id", "sha256"}] x 800, "val": [...] x 100}
  <results-dir>/DATA-CARD.md           counts and distributions per split
  <results-dir>/prompt.md              copy of ai/train/prompt.md

Usage
  python ai/train/prepare_data.py                 # on the rented machine (needs huggingface_hub + pyarrow)
  python ai/train/prepare_data.py --dry-run       # CPU, no network: self-test of target/truth building
"""
from __future__ import annotations

import argparse
import collections
import fnmatch
import json
import shutil
import statistics
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402

ALLOW_PATTERNS = ["data/train-*.parquet", "data/validation-*.parquet"]
SPLIT_PREFIX = {"train": "data/train-", "validation": "data/validation-"}
ID_PREFIX = {"train": "cord-train", "validation": "cord-val"}


def assert_not_test(path: str) -> None:
    name = Path(path).name.lower()
    if name.startswith("test") or "/test-" in path.replace("\\", "/").lower():
        raise SystemExit(f"refusing to touch the test split: {path}")


def download(cache_dir: str | None) -> dict[str, list[Path]]:
    from huggingface_hub import snapshot_download

    for p in ALLOW_PATTERNS:
        assert "test" not in p
    root = Path(snapshot_download(common.DATASET_REPO, repo_type="dataset",
                                  allow_patterns=ALLOW_PATTERNS, cache_dir=cache_dir))
    files: dict[str, list[Path]] = {s: [] for s in common.SPLITS}
    for f in sorted((root / "data").glob("*.parquet")):
        rel = f"data/{f.name}"
        assert_not_test(rel)
        for split, prefix in SPLIT_PREFIX.items():
            if rel.startswith(prefix):
                files[split].append(f)
    for split in common.SPLITS:
        if not files[split]:
            raise SystemExit(f"no parquet files for split {split}")
    return files


def read_split(files: list[Path]) -> list[dict]:
    import pyarrow.parquet as pq

    rows: list[dict] = []
    for f in files:  # shards in name order = dataset order
        assert_not_test(str(f))
        t = pq.read_table(f, columns=["image", "ground_truth"])
        rows.extend(t.to_pylist())
    return rows


def _ext(img: dict) -> str:
    b = img.get("bytes") or b""
    if b[:3] == b"\xff\xd8\xff":
        return "jpg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    suffix = Path(img.get("path") or "x.jpg").suffix.lstrip(".").lower()
    return suffix or "jpg"


def build_records(split: str, rows: list[dict], data_dir: Path) -> list[dict]:
    img_dir = data_dir / "images"
    img_dir.mkdir(parents=True, exist_ok=True)
    recs = []
    for i, row in enumerate(rows):
        img = row["image"]
        data = img.get("bytes")
        if not data:
            raise SystemExit(f"{split}[{i}]: image has no bytes")
        rid = f"{ID_PREFIX[split]}-{i:04d}"
        name = f"{rid}.{_ext(img)}"
        (img_dir / name).write_bytes(data)
        gt = json.loads(row["ground_truth"])
        meta = gt.get("meta") or {}
        recs.append({
            "id": rid, "split": split, "index": i, "image_id": meta.get("image_id"),
            "image": f"images/{name}", "sha256": common.sha256_bytes(data),
            "target": common.build_target(gt), "truth": common.truth_from_gt(gt),
        })
    return recs


def image_sizes(data_dir: Path, recs: list[dict]) -> list[tuple[int, int]]:
    try:
        from PIL import Image
    except ImportError:
        return []
    out = []
    for r in recs:
        with Image.open(data_dir / r["image"]) as im:
            out.append(im.size)
    return out


def _bucket(n: int) -> str:
    return "0" if n == 0 else "1" if n == 1 else "2-3" if n <= 3 else "4-6" if n <= 6 else "7-10" if n <= 10 else "11+"


def data_card(by_split: dict[str, list[dict]], sizes: dict[str, list[tuple[int, int]]]) -> str:
    lines = [
        f"# DATA-CARD · CORD-v2 · `{common.TAG}`", "",
        f"- Source: [`{common.DATASET_REPO}`](https://huggingface.co/datasets/{common.DATASET_REPO}) · CC BY 4.0",
        "- Used: split `train` (all 800 receipts) for training · split `validation` (all 100) for validation and "
        "checkpoint selection · **split `test` is never downloaded or used**",
        f"- Files fetched: `{'` · `'.join(ALLOW_PATTERNS)}` only · seed {common.SEED} (training order)",
        "- Target per receipt (DESIGN 8): `{\"items\": [{\"name\", \"qty\", \"price\"}], \"total\"}` from "
        "`gt_parse.menu` (list, or 1 object) and `gt_parse.total.total_price` (text as printed, null if missing)",
        "- Truth (PROBLEM 6): T = to_int(total_price) · I = number of menu items · S = sum of to_int(price)", "",
        "## Counts", "",
        "| split | receipts | items (sum of I) | total present | total null | S = T | I = 1 |",
        "|---|---|---|---|---|---|---|",
    ]
    for split, recs in by_split.items():
        n_items = sum(r["truth"]["n_items"] for r in recs)
        has_t = sum(1 for r in recs if r["truth"]["total"] is not None)
        s_eq_t = sum(1 for r in recs if r["truth"]["total"] is not None and r["truth"]["sum_items"] == r["truth"]["total"])
        one = sum(1 for r in recs if r["truth"]["n_items"] == 1)
        lines.append(f"| {split} | {len(recs)} | {n_items} | {has_t} | {len(recs) - has_t} | {s_eq_t} | {one} |")
    lines.append(f"| **total** | **{sum(len(r) for r in by_split.values())}** | | | | | |")
    lines += ["", "## Items per receipt (I)", "", "| split | " + " | ".join(["0", "1", "2-3", "4-6", "7-10", "11+"]) + " |",
              "|---|---|---|---|---|---|---|"]
    for split, recs in by_split.items():
        c = collections.Counter(_bucket(r["truth"]["n_items"]) for r in recs)
        lines.append(f"| {split} | " + " | ".join(str(c.get(b, 0)) for b in ["0", "1", "2-3", "4-6", "7-10", "11+"]) + " |")
    lines += ["", "## Total amount (T, receipts with a total)", "",
              "| split | min | median | max | < 50,000 | 50,000–199,999 | ≥ 200,000 | ≥ 500,000 (R1) |",
              "|---|---|---|---|---|---|---|---|"]
    for split, recs in by_split.items():
        ts = sorted(r["truth"]["total"] for r in recs if r["truth"]["total"] is not None)
        if not ts:
            lines.append(f"| {split} | – | – | – | 0 | 0 | 0 | 0 |")
            continue
        lines.append(f"| {split} | {ts[0]:,} | {int(statistics.median(ts)):,} | {ts[-1]:,} | "
                     f"{sum(t < 50000 for t in ts)} | {sum(50000 <= t < 200000 for t in ts)} | "
                     f"{sum(t >= 200000 for t in ts)} | {sum(t >= 500000 for t in ts)} |")
    if any(sizes.values()):
        lines += ["", "## Image size (pixels, original)", "", "| split | width median | height median | long side min | long side max |",
                  "|---|---|---|---|---|"]
        for split, sz in sizes.items():
            if sz:
                longs = [max(w, h) for w, h in sz]
                lines.append(f"| {split} | {int(statistics.median(w for w, _ in sz))} | "
                             f"{int(statistics.median(h for _, h in sz))} | {min(longs)} | {max(longs)} |")
    lens = [len(r["target"]) for recs in by_split.values() for r in recs]
    lines += ["", f"Target length (characters): median {int(statistics.median(lens))} · max {max(lens)}", ""]
    return "\n".join(lines)


# ---------------------------------------------------------------- dry run
SELF_TEST = [
    ({"gt_parse": {"menu": [{"nm": "Nasi Goreng", "cnt": "1", "price": "35.000"},
                            {"nm": "Es Teh", "cnt": "1", "price": "25.000"}],
                   "total": {"total_price": "60.000"}}},
     '{"items": [{"name": "Nasi Goreng", "qty": "1", "price": "35.000"}, '
     '{"name": "Es Teh", "qty": "1", "price": "25.000"}], "total": "60.000"}',
     {"total": 60000, "n_items": 2, "sum_items": 60000}),
    ({"gt_parse": {"menu": {"nm": "KOPI SUSU", "cnt": "2", "price": "Rp 1,346,000"},
                   "total": {"total_price": "Rp 1,346,000", "cashprice": "1,400,000"}}},
     '{"items": [{"name": "KOPI SUSU", "qty": "2", "price": "Rp 1,346,000"}], "total": "Rp 1,346,000"}',
     {"total": 1346000, "n_items": 1, "sum_items": 1346000}),
    ({"gt_parse": {"menu": [{"nm": "AIR", "price": "5.000"}, {"nm": "Bonus"}], "sub_total": {"subtotal_price": "5.000"}}},
     '{"items": [{"name": "AIR", "qty": null, "price": "5.000"}, {"name": "Bonus", "qty": null, "price": null}], "total": null}',
     {"total": None, "n_items": 2, "sum_items": 5000}),
    ({"gt_parse": {"total": {"total_price": "12.000"}}},
     '{"items": [], "total": "12.000"}', {"total": 12000, "n_items": 0, "sum_items": 0}),
]


def dry_run(args) -> int:
    print(f"[dry-run] repo {common.DATASET_REPO} · allow_patterns {ALLOW_PATTERNS} · splits {common.SPLITS}")
    for p in ALLOW_PATTERNS:
        assert "test" not in p
    for f in ["data/test-00000-of-00001.parquet"]:
        assert not any(fnmatch.fnmatch(f, p) for p in ALLOW_PATTERNS), f
    for gt, want_target, want_truth in SELF_TEST:
        got_t, got_truth = common.build_target(gt), common.truth_from_gt(json.dumps(gt))
        assert got_t == want_target, (got_t, want_target)
        assert got_truth == want_truth, (got_truth, want_truth)
        # the target answered verbatim must give the same total / items as the truth (answer.py)
        parsed = common.answer_lib.parse_answer(got_t, "stop")
        assert parsed == want_truth, (parsed, want_truth)
    system, user = common.load_prompt()
    print(f"[dry-run] prompt.md ok · system {len(system)} chars · user '{user}'")
    print(f"[dry-run] {len(SELF_TEST)} target/truth self-tests passed · sample target: {SELF_TEST[0][1]}")
    print(f"[dry-run] would write {args.data_dir}/(train|validation).jsonl + images/ · "
          f"{args.results_dir}/split.json · DATA-CARD.md · prompt.md")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", type=Path, default=common.default_data_dir())
    ap.add_argument("--results-dir", type=Path, default=common.default_results_dir())
    ap.add_argument("--cache-dir", default=None, help="huggingface cache dir (default HF_HOME)")
    ap.add_argument("--dry-run", action="store_true", help="no network, no files: self-test only")
    args = ap.parse_args()
    if args.dry_run:
        return dry_run(args)

    files = download(args.cache_dir)
    args.data_dir.mkdir(parents=True, exist_ok=True)
    args.results_dir.mkdir(parents=True, exist_ok=True)
    by_split: dict[str, list[dict]] = {}
    sizes: dict[str, list[tuple[int, int]]] = {}
    for split, want in common.SPLITS.items():
        rows = read_split(files[split])
        if len(rows) != want:
            raise SystemExit(f"split {split}: {len(rows)} rows, expected {want}")
        recs = build_records(split, rows, args.data_dir)
        with open(args.data_dir / f"{split}.jsonl", "w", encoding="utf-8") as f:
            for r in recs:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        by_split[split] = recs
        sizes[split] = image_sizes(args.data_dir, recs)
        print(f"{split}: {len(recs)} receipts -> {args.data_dir / (split + '.jsonl')}")

    ids = [r["id"] for recs in by_split.values() for r in recs]
    assert len(ids) == len(set(ids)) == sum(common.SPLITS.values())
    split_json = {"train": [{"id": r["id"], "sha256": r["sha256"]} for r in by_split["train"]],
                  "val": [{"id": r["id"], "sha256": r["sha256"]} for r in by_split["validation"]]}
    (args.results_dir / "split.json").write_text(json.dumps(split_json, indent=1) + "\n", encoding="utf-8")
    (args.results_dir / "DATA-CARD.md").write_text(data_card(by_split, sizes), encoding="utf-8")
    shutil.copyfile(common.PROMPT_PATH, args.results_dir / "prompt.md")
    print(f"wrote {args.results_dir}/split.json · DATA-CARD.md · prompt.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
