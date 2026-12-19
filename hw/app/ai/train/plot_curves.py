#!/usr/bin/env python3
"""ReceiptRush · M2 · curves.png จาก train-log.csv และ val-log.csv (ไฟล์ที่ train_lora.py เขียน)

ภาพ 2 ช่อง (แต่ละช่องมีแกน y เดียว):
  ซ้าย  loss: train_loss ทุก optimizer step (แกน x = epoch ทศนิยมจากคอลัมน์ epoch) + val_loss ท้ายทุก epoch
  ขวา   val_metric = total_exact_pct บน validation ท้ายทุก epoch · เส้นเป้าหมาย 85.0 · จุดของ epoch ที่ถูกเลือก
        (selected_checkpoint ใน train-config.json ถ้ามี)
ใต้ภาพมีตารางตัวเลข train_loss เฉลี่ยของแต่ละ epoch เทียบ val_loss (ใช้อ้างใน COMPARE.md ข้อ M4c)

  python3 ai/train/plot_curves.py                                   # อ่าน/เขียนที่ $HW_DIR/results/train
  python3 ai/train/plot_curves.py --results-dir hw/results/train --out /tmp/curves.png
  python3 ai/train/plot_curves.py --self-test                       # ข้อมูลสังเคราะห์ ไม่แตะ results/
ต้องมี matplotlib (pip install matplotlib) · ไม่แก้ไฟล์ csv ใด ๆ · ไม่เขียนทับ curves.png ที่มีอยู่ถ้าไม่ใส่ --force
"""
from __future__ import annotations

import argparse
import csv
import json
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402

TARGET = 85.0   # PROBLEM 8 §7


def read_csv(path: Path) -> list[dict]:
    if not path.exists():
        return []
    with open(path, newline="", encoding="utf-8") as f:
        return list(csv.DictReader(f))


def fnum(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def per_epoch_train_loss(train: list[dict]) -> dict[int, float]:
    """mean train_loss of the steps inside epoch e (epoch column in (e-1, e])."""
    import math
    acc: dict[int, list[float]] = {}
    for r in train:
        ep, loss = fnum(r.get("epoch")), fnum(r.get("train_loss"))
        if ep is None or loss is None:
            continue
        acc.setdefault(max(1, math.ceil(ep - 1e-9)), []).append(loss)
    return {e: sum(v) / len(v) for e, v in sorted(acc.items())}


def summary_rows(train: list[dict], val: list[dict]) -> list[dict]:
    tr = per_epoch_train_loss(train)
    out = []
    for r in val:
        e = int(float(r["epoch"]))
        out.append({"epoch": e, "step": int(float(r["step"])), "train_loss_mean": tr.get(e),
                    "val_loss": fnum(r.get("val_loss")), "val_metric": fnum(r.get("val_metric"))})
    return out


def plot(results_dir: Path, out: Path) -> list[dict]:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    train = read_csv(results_dir / "train-log.csv")
    val = read_csv(results_dir / "val-log.csv")
    if not train:
        raise SystemExit(f"{results_dir}/train-log.csv ว่างหรือไม่มี")
    cfg_path = results_dir / "train-config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
    sel = str(cfg.get("selected_checkpoint") or "")
    sel_epoch = int(sel.split("-")[-1]) if sel.startswith("epoch-") else None

    xs = [fnum(r["epoch"]) for r in train]
    ys = [fnum(r["train_loss"]) for r in train]
    rows = summary_rows(train, val)

    fig, (ax1, ax2) = plt.subplots(1, 2, figsize=(12.8, 5.4), dpi=100)
    ax1.plot(xs, ys, color="#4C78A8", linewidth=1.0, alpha=0.85, label="train_loss (every step)")
    if rows:
        ax1.plot([r["epoch"] for r in rows], [r["val_loss"] for r in rows], "o-", color="#E45756",
                 linewidth=2, label="val_loss (end of epoch)")
        for r in rows:
            ax1.annotate(f"{r['val_loss']:.4f}", (r["epoch"], r["val_loss"]), textcoords="offset points",
                         xytext=(4, 6), fontsize=8, color="#E45756")
    ax1.set_xlabel("epoch")
    ax1.set_ylabel("loss (answer tokens only)")
    ax1.set_yscale("log")
    ax1.set_title("Loss · Qwen3-VL-2B + LoRA · CORD-v2 train 800 / val 100")
    ax1.grid(True, alpha=0.3)
    ax1.legend(loc="upper right", fontsize=9)

    if rows:
        ex = [r["epoch"] for r in rows]
        ey = [r["val_metric"] for r in rows]
        ax2.plot(ex, ey, "o-", color="#54A24B", linewidth=2, label="val total_exact_pct")
        for e, y in zip(ex, ey):
            ax2.annotate(f"{y:.1f}", (e, y), textcoords="offset points", xytext=(0, 8), ha="center", fontsize=9)
        if sel_epoch in ex:
            y = ey[ex.index(sel_epoch)]
            ax2.plot([sel_epoch], [y], marker="*", markersize=16, color="#F58518", label=f"selected {sel}")
        ax2.set_xticks(ex)
    ax2.axhline(TARGET, color="#888888", linestyle="--", linewidth=1, label=f"target {TARGET}")
    ax2.set_ylim(0, 102)
    ax2.set_xlabel("epoch")
    ax2.set_ylabel("total_exact_pct (%)")
    ax2.set_title("Validation metric (main field: total)")
    ax2.grid(True, alpha=0.3)
    ax2.legend(loc="lower right", fontsize=9)

    fig.suptitle(f"{common.TAG} · seed {common.SEED} · {len(train)} optimizer steps · {len(rows)} epochs", fontsize=11)
    fig.tight_layout()
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out)
    plt.close(fig)
    return rows


def print_table(rows: list[dict]) -> None:
    print("| epoch | step | train_loss (เฉลี่ยใน epoch) | val_loss | val total_exact_pct |")
    print("|---|---|---|---|---|")
    for r in rows:
        tl = "-" if r["train_loss_mean"] is None else f"{r['train_loss_mean']:.4f}"
        print(f"| {r['epoch']} | {r['step']} | {tl} | {r['val_loss']:.4f} | {r['val_metric']:.1f} |")


def self_test() -> int:
    import math
    import random
    with tempfile.TemporaryDirectory() as td:
        d = Path(td)
        rnd = random.Random(1)
        with open(d / "train-log.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"])
            for s in range(1, 301):
                w.writerow([common.TAG, "2026-12-20T08:00:00.000Z", s, f"{s / 100:.4f}",
                            f"{0.02 + 0.6 * math.exp(-s / 25) + rnd.random() * 0.01:.6f}", "2e-4", 9000])
        with open(d / "val-log.csv", "w", newline="") as f:
            w = csv.writer(f)
            w.writerow(["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric"])
            for e, vl, vm in ((1, 0.031, 91.0), (2, 0.024, 95.0), (3, 0.026, 94.0)):
                w.writerow([common.TAG, "2026-12-20T08:10:00.000Z", e, e * 100, vl, vm])
        (d / "train-config.json").write_text(json.dumps({"selected_checkpoint": "epoch-2"}))
        rows = plot(d, d / "curves.png")
        assert len(rows) == 3 and rows[1]["val_metric"] == 95.0
        assert rows[0]["train_loss_mean"] is not None and rows[0]["train_loss_mean"] > rows[2]["train_loss_mean"]
        size = (d / "curves.png").stat().st_size
        assert size > 10_000, size
        print_table(rows)
        print(f"[self-test] curves.png {size} bytes · 3 epochs · OK")
    return 0


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--results-dir", type=Path, default=common.default_results_dir())
    ap.add_argument("--out", type=Path, default=None, help="default: <results-dir>/curves.png")
    ap.add_argument("--force", action="store_true", help="overwrite an existing png")
    ap.add_argument("--self-test", action="store_true")
    a = ap.parse_args(argv)
    if a.self_test:
        return self_test()
    out = a.out or a.results_dir / "curves.png"
    if out.exists() and not a.force:
        raise SystemExit(f"{out} มีอยู่แล้ว (ใส่ --force เพื่อเขียนทับ)")
    rows = plot(a.results_dir, out)
    print(f"wrote {out}")
    print_table(rows)
    return 0


if __name__ == "__main__":
    sys.exit(main())
