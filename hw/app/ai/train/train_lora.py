#!/usr/bin/env python3
"""ReceiptRush · M2 · LoRA fine-tune of Qwen/Qwen3-VL-2B-Instruct on CORD-v2 (train 800 · validation 100).

  * seed 2029947805 for python / numpy / torch / CUDA / transformers / sampler / LoRA init
  * stops on its own: training stops when (elapsed + reserve for the final validation and saving)
    reaches --max-minutes (default 55, hard cap 60). Elapsed time counts from the start of this script.
  * after every epoch: val_loss (teacher forcing) and val_metric = total_exact_pct on validation (greedy,
    max_new_tokens 512, answer parsed with ai/eval/answer.py) -> val-log.csv · adapter saved to weights/epoch-N
  * selected_checkpoint = the epoch with the best val_metric (tie -> lower val_loss) · validation only, never test
  * ETA guard (M4c needs train/val loss of >= 2 epochs): after --eta-probe-steps optimizer steps of epoch 1 the
    script prints the time at which epoch 1 (+ its validation) will end · WARNING when that is later than half of
    --max-minutes (then epoch 2 cannot finish) · --eta-abort stops the run at once (exit 3) so it can be restarted
    with a smaller --image-size and a --max-minutes reduced by the minutes already used in the train phase

Time estimate for the defaults (3 epochs · 2 x RTX 4090 DDP · batch 4/GPU · image_size 1024 · rank 16)
  LAB 2 (same model, same data, 1 x RTX 4090, long side 1280, batch 1, grad ckpt): 800 x 2 epochs in 9.2 min
  = 0.345 s/sample. 1024 px has ~(1024/1280)^2 = 0.64x the image tokens; 2 GPUs split each epoch (400 each).
    train  : 400 x 0.345 x 0.64 x 1.3 (padding + DDP) ~ 1.9 min / epoch
    val    : val_loss 100 + greedy generation 50/GPU (batch 8, <= 512 tokens) ~ 1.5-2.5 min / epoch
    total  : model load ~1.5 min + 3 x ~4.5 min ~ 15 min << 55 min (2 epochs fit even if 3x slower than this)
  `--dry-run` prints the same estimate for the arguments given.
  * the trained text = chat template (system + image + user text from prompt.md, add_generation_prompt)
    + target JSON + <|im_end|>; loss only on the target tokens

Outputs (results dir = $HW_DIR/results/train)
  train-config.json · train-log.csv (1 line per optimizer step) · val-log.csv (1 line per epoch) · prompt.md
  model-card.json · weights/epoch-N/ · weights/adapter.tar.gz · val-epochs/epoch-N.jsonl
  adapter (best epoch) copied to --adapter-out (default $HW_DIR/adapter, read by ai/serve/_common.sh)

Before the train phase (phase setup, does not count toward the 60 min):
  python ai/train/prepare_data.py  &&  huggingface-cli download Qwen/Qwen3-VL-2B-Instruct
  (the clock starts when this script starts, so the model must already be in the HF cache)

Run
  python ai/train/train_lora.py --dry-run                         # CPU: checks only, stops before loading the model
  python ai/train/train_lora.py                                   # 1 GPU
  torchrun --standalone --nproc_per_node 2 ai/train/train_lora.py # 2 GPU (DDP)
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import random
import shutil
import sys
import tarfile
import time
from pathlib import Path

T_START = time.time()

sys.path.insert(0, str(Path(__file__).resolve().parent))
import common  # noqa: E402

LORA_TARGETS = ["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]  # language model only
TRAIN_LOG_HEADER = ["tag", "ts_utc", "step", "epoch", "train_loss", "lr", "gpu_mem_mb"]
VAL_LOG_HEADER = ["tag", "ts_utc", "epoch", "step", "val_loss", "val_metric"]
HARD_CAP_MINUTES = 60.0


def parse_args(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", type=Path, default=common.default_data_dir())
    ap.add_argument("--results-dir", type=Path, default=common.default_results_dir())
    ap.add_argument("--adapter-out", type=Path, default=None, help="default $HW_DIR/adapter")
    ap.add_argument("--base-model", default=common.BASE_MODEL)
    ap.add_argument("--epochs", type=int, default=3)
    ap.add_argument("--per-device-batch-size", type=int, default=4)
    ap.add_argument("--grad-accum", type=int, default=1)
    ap.add_argument("--lr", type=float, default=2e-4, help="LAB 2 used 2e-4 (rank 8, batch 4 x 2 epochs)")
    ap.add_argument("--warmup-ratio", type=float, default=0.05)
    ap.add_argument("--weight-decay", type=float, default=0.0)
    ap.add_argument("--lora-rank", type=int, default=16, help="vLLM --max-lora-rank (LORA_RANK) must be >= this")
    ap.add_argument("--lora-alpha", type=int, default=32)
    ap.add_argument("--lora-dropout", type=float, default=0.05)
    ap.add_argument("--image-size", type=int, default=1024, help="long side in pixels (same at serving)")
    ap.add_argument("--max-seq-len", type=int, default=4096)
    ap.add_argument("--max-minutes", type=float, default=55.0, help="whole run, hard cap 60")
    ap.add_argument("--reserve-minutes", type=float, default=8.0,
                    help="time kept for the last validation + saving until the first validation is measured")
    ap.add_argument("--gen-batch-size", type=int, default=8)
    ap.add_argument("--eta-probe-steps", type=int, default=5,
                    help="optimizer steps (after step 1) used to estimate the end of epoch 1")
    ap.add_argument("--val-estimate-minutes", type=float, default=2.5,
                    help="validation time assumed by the ETA guard before the first validation is measured")
    ap.add_argument("--eta-abort", action="store_true",
                    help="exit 3 when epoch 1 (+ validation) would end after half of --max-minutes")
    ap.add_argument("--num-workers", type=int, default=2)
    ap.add_argument("--attn", default="sdpa", help="sdpa | flash_attention_2 | eager")
    ap.add_argument("--no-gradient-checkpointing", action="store_true")
    ap.add_argument("--dry-run", action="store_true", help="checks only, never imports torch or loads the model")
    ap.add_argument("--cpu-smoke", action="store_true", help=argparse.SUPPRESS)  # code-path test with a tiny model
    args = ap.parse_args(argv)
    if args.adapter_out is None:
        args.adapter_out = common.hw_dir() / "adapter"
    return args


def world_size() -> int:
    return int(os.environ.get("WORLD_SIZE", "1"))


def build_config(args, gpus: int) -> dict:
    return {
        "tag": common.TAG,
        "base_model": args.base_model,
        "method": "lora",
        "seed": common.SEED,
        "epochs": args.epochs,
        "batch_size": args.per_device_batch_size * gpus * args.grad_accum,
        "learning_rate": args.lr,
        "image_size": args.image_size,
        "lora_rank": args.lora_rank,
        "gpus": gpus,
        "selected_checkpoint": None,
        # extra detail (not required by the checker)
        "per_device_batch_size": args.per_device_batch_size,
        "grad_accum": args.grad_accum,
        "lora_alpha": args.lora_alpha,
        "lora_dropout": args.lora_dropout,
        "lora_target_modules": LORA_TARGETS,
        "lr_schedule": f"cosine · warmup {args.warmup_ratio}",
        "max_tokens": common.MAX_TOKENS,
        "max_minutes": args.max_minutes,
        "dataset": common.DATASET_REPO,
        "train_n": common.SPLITS["train"],
        "val_n": common.SPLITS["validation"],
        "prompt_sha256": common.prompt_sha256(),
        "selection_rule": "best val total_exact_pct on validation (tie: lower val_loss)",
    }


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def check_args(args, gpus: int) -> None:
    if args.max_minutes > HARD_CAP_MINUTES:
        raise SystemExit(f"--max-minutes {args.max_minutes} > {HARD_CAP_MINUTES} (train phase limit)")
    if gpus not in (1, 2):
        raise SystemExit(f"gpus must be 1 or 2 (WORLD_SIZE={gpus})")
    for k in ("epochs", "per_device_batch_size", "grad_accum", "lora_rank", "image_size", "gen_batch_size"):
        if getattr(args, k) <= 0:
            raise SystemExit(f"--{k.replace('_', '-')} must be > 0")
    if not (0 < args.lr < 1):
        raise SystemExit("--lr out of range")


# ======================================================================== time estimate
LAB2_S_PER_SAMPLE = 0.345      # LAB 2: 800 x 2 epochs in 9.2 min on 1 x RTX 4090 at long side 1280, batch 1
LAB2_IMAGE_SIDE = 1280
OVERHEAD = 1.3                 # padding inside a batch of 4 + DDP all-reduce


def time_estimate(args, gpus: int) -> dict:
    per_gpu = math.ceil(common.SPLITS["train"] / gpus)
    train_min = per_gpu * LAB2_S_PER_SAMPLE * (args.image_size / LAB2_IMAGE_SIDE) ** 2 * OVERHEAD / 60
    val_min = args.val_estimate_minutes
    load_min = 1.5
    epoch_min = train_min + val_min
    return {"train_min_per_epoch": train_min, "val_min_per_epoch": val_min, "load_min": load_min,
            "epoch1_end_min": load_min + epoch_min, "two_epochs_min": load_min + 2 * epoch_min,
            "total_min": load_min + args.epochs * epoch_min}


def eta_check(elapsed_min: float, step: int, steps_per_epoch: int, sec_per_step: float,
              val_min: float, max_minutes: float) -> tuple[float, bool]:
    """-> (minute from the script start at which epoch 1 + its validation ends, too_late)."""
    end = elapsed_min + max(0, steps_per_epoch - step) * sec_per_step / 60 + val_min
    return end, end > max_minutes / 2


# ======================================================================== dry run
def dry_run(args) -> int:
    gpus = world_size()
    check_args(args, gpus)
    cfg = build_config(args, gpus)
    system, user = common.load_prompt()
    print(f"[dry-run] tag {common.TAG} · seed {common.SEED} · base {args.base_model} · gpus {gpus}")
    print(f"[dry-run] prompt.md sha256 {cfg['prompt_sha256'][:16]}… · system {len(system)} chars · user '{user}'")
    if (args.data_dir / "train.jsonl").exists():
        tr = common.load_split(args.data_dir, "train")
        va = common.load_split(args.data_dir, "validation")
        assert not {r["id"] for r in tr} & {r["id"] for r in va}, "train/validation ids overlap"
        assert all(r["split"] in common.SPLITS for r in tr + va), "unexpected split in data"
        missing = [r["image_path"] for r in (tr + va) if not Path(r["image_path"]).exists()]
        if missing:
            raise SystemExit(f"{len(missing)} images missing, e.g. {missing[0]}")
        for r in tr[:3]:
            common.answer_lib.parse_answer(r["target"], "stop")
        print(f"[dry-run] data ok: train {len(tr)} · validation {len(va)} · sample target {tr[0]['target'][:120]}")
    else:
        print(f"[dry-run] note: {args.data_dir}/train.jsonl not found yet (run prepare_data.py on the GPU machine)")
    micro = math.ceil(common.SPLITS["train"] / (args.per_device_batch_size * gpus))
    steps = math.ceil(micro / args.grad_accum) * args.epochs
    print(f"[dry-run] {micro} micro-batches/epoch/GPU · {steps} optimizer steps planned · "
          f"stop at {args.max_minutes} min (reserve {args.reserve_minutes} min)")
    est = time_estimate(args, gpus)
    print(f"[dry-run] estimate (LAB 2: 0.345 s/sample at 1280 px, 1 GPU): train {est['train_min_per_epoch']:.1f} min/epoch "
          f"+ val ~{est['val_min_per_epoch']:.1f} min/epoch + load {est['load_min']:.1f} min -> "
          f"{args.epochs} epochs ~{est['total_min']:.1f} min · 2 epochs ~{est['two_epochs_min']:.1f} min "
          f"(budget {args.max_minutes} min · epoch 1 must end before {args.max_minutes / 2:.1f} min)")
    if est["epoch1_end_min"] > args.max_minutes / 2:
        print("[dry-run] WARNING: by this estimate epoch 2 would not finish · lower --image-size or --epochs")
    if args.lora_rank > int(os.environ.get("LORA_RANK", "16")):
        print(f"[dry-run] WARNING: lora_rank {args.lora_rank} > LORA_RANK for vLLM ({os.environ.get('LORA_RANK', '16')})")
    print("[dry-run] train-config.json that will be written to", args.results_dir / "train-config.json")
    print(json.dumps(cfg, indent=2, ensure_ascii=False))
    print("[dry-run] OK · stopping before torch import / model load")
    return 0


# ======================================================================== training
class Run:
    """Everything that needs torch lives here, so --dry-run never imports it."""

    def __init__(self, args):
        import numpy as np
        import torch
        import torch.distributed as dist

        self.args, self.torch, self.dist, self.np = args, torch, dist, np
        self.world = world_size()
        self.rank = int(os.environ.get("RANK", "0"))
        self.local_rank = int(os.environ.get("LOCAL_RANK", "0"))
        if args.cpu_smoke:  # test only: tiny model on CPU, 1 process
            self.device = torch.device("cpu")
        elif not torch.cuda.is_available():
            raise SystemExit("CUDA is not available (use --dry-run on CPU)")
        else:
            torch.cuda.set_device(self.local_rank)
            self.device = torch.device("cuda", self.local_rank)
        self.on_cuda = self.device.type == "cuda"
        if self.world > 1:
            dist.init_process_group("nccl")
        self.is_main = self.rank == 0
        check_args(args, self.world)
        self.seed_all(common.SEED)
        self.res = args.results_dir
        self.cfg = build_config(args, self.world)
        self.reserve_min = args.reserve_minutes

    # ------------------------------------------------------------ helpers
    def log(self, *a):
        if self.is_main:
            print(f"[{(time.time() - T_START) / 60:6.2f} min]", *a, flush=True)

    def autocast(self):
        return self.torch.autocast(self.device.type, dtype=self.torch.bfloat16, enabled=self.on_cuda)

    def elapsed_min(self) -> float:
        return (time.time() - T_START) / 60

    def seed_all(self, seed: int):
        import transformers
        random.seed(seed)
        self.np.random.seed(seed % (2 ** 32))
        self.torch.manual_seed(seed)
        self.torch.cuda.manual_seed_all(seed)
        transformers.set_seed(seed)

    def barrier(self):
        if self.world > 1:
            self.dist.barrier()

    def all_mean(self, x: float) -> float:
        if self.world == 1:
            return x
        t = self.torch.tensor([x], device=self.device, dtype=self.torch.float64)
        self.dist.all_reduce(t)
        return t.item() / self.world

    def all_sum(self, *xs: float) -> list[float]:
        if self.world == 1:
            return list(xs)
        t = self.torch.tensor(list(xs), device=self.device, dtype=self.torch.float64)
        self.dist.all_reduce(t)
        return t.tolist()

    def any_flag(self, flag: bool) -> bool:
        """rank 0 decides (one clock) and every rank follows."""
        if self.world == 1:
            return flag
        t = self.torch.tensor([1 if flag else 0], device=self.device)
        self.dist.broadcast(t, src=0)
        return bool(t.item())

    def gather(self, obj):
        if self.world == 1:
            return [obj]
        out = [None] * self.world
        self.dist.all_gather_object(out, obj)
        return out

    # ------------------------------------------------------------ setup
    def setup_files(self):
        if not self.is_main:
            return
        self.res.mkdir(parents=True, exist_ok=True)
        (self.res / "weights").mkdir(exist_ok=True)
        (self.res / "val-epochs").mkdir(exist_ok=True)
        shutil.copyfile(common.PROMPT_PATH, self.res / "prompt.md")
        write_json(self.res / "train-config.json", self.cfg)
        self.train_log = open(self.res / "train-log.csv", "w", newline="", encoding="utf-8")
        self.train_csv = csv.writer(self.train_log)
        self.train_csv.writerow(TRAIN_LOG_HEADER)
        self.train_log.flush()
        self.val_log = open(self.res / "val-log.csv", "w", newline="", encoding="utf-8")
        self.val_csv = csv.writer(self.val_log)
        self.val_csv.writerow(VAL_LOG_HEADER)
        self.val_log.flush()

    def load_data(self):
        self.train_recs = common.load_split(self.args.data_dir, "train")
        self.val_recs = common.load_split(self.args.data_dir, "validation")
        self.system, self.user_text = common.load_prompt()
        self.log(f"data: train {len(self.train_recs)} · validation {len(self.val_recs)} (test split not used)")

    def load_model(self):
        torch = self.torch
        import transformers
        from peft import LoraConfig, get_peft_model
        from transformers import AutoProcessor

        a = self.args
        self.processor = AutoProcessor.from_pretrained(a.base_model)
        self.tok = self.processor.tokenizer
        self.tok.padding_side = "left"  # for batched generate; training pads by hand (right)
        self.pad_id = self.tok.pad_token_id if self.tok.pad_token_id is not None else self.tok.eos_token_id
        self.im_end_id = self.tok.convert_tokens_to_ids("<|im_end|>")
        self.eos_ids = {self.im_end_id}
        if self.tok.eos_token_id is not None:
            self.eos_ids.add(self.tok.eos_token_id)
        model_cls = getattr(transformers, "Qwen3VLForConditionalGeneration", None) or transformers.AutoModelForImageTextToText
        dtype = torch.bfloat16 if self.on_cuda else torch.float32
        model = model_cls.from_pretrained(a.base_model, dtype=dtype, attn_implementation=a.attn)
        model.config.use_cache = False
        if not a.no_gradient_checkpointing:
            model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
            model.enable_input_require_grads()
        self.seed_all(common.SEED)  # same LoRA init on every rank and every run
        lcfg = LoraConfig(r=a.lora_rank, lora_alpha=a.lora_alpha, lora_dropout=a.lora_dropout,
                          target_modules=LORA_TARGETS, bias="none", task_type="CAUSAL_LM")
        model = get_peft_model(model, lcfg)
        bad = [n for n, p in model.named_parameters() if p.requires_grad and ("visual" in n or "lora_" not in n)]
        if bad:
            raise SystemExit(f"unexpected trainable params (vision tower / non-LoRA): {bad[:5]}")
        model.to(self.device)
        if self.is_main:
            model.print_trainable_parameters()
        self.model = model
        if self.world > 1:
            from torch.nn.parallel import DistributedDataParallel as DDP
            self.ddp = DDP(model, device_ids=[self.local_rank], output_device=self.local_rank)
        else:
            self.ddp = model
        msgs = common.chat_messages(self.system, self.user_text)
        self.prompt_text = self.processor.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
        self.log("prompt template tail:", repr(self.prompt_text[-80:]))

    # ------------------------------------------------------------ data
    def load_image(self, path: str):
        import io
        from PIL import Image
        return Image.open(io.BytesIO(common.prep_image(path, self.args.image_size))).convert("RGB")

    # per-token keys besides input_ids / attention_mask that the processor may return
    # (transformers 5.x: mm_token_type_ids, needed for M-RoPE) -> target and padding get 0
    TOKEN_KEYS_SKIP = ("input_ids", "attention_mask")

    def encode_train(self, rec: dict) -> dict:
        torch = self.torch
        enc = self.processor(text=[self.prompt_text], images=[self.load_image(rec["image_path"])], return_tensors="pt")
        p_ids = enc["input_ids"][0].tolist()
        t_ids = self.tok(rec["target"] + "<|im_end|>", add_special_tokens=False)["input_ids"]
        ids = p_ids + t_ids
        labels = [-100] * len(p_ids) + t_ids
        if len(ids) > self.args.max_seq_len:  # cut only the end of the target, never image tokens
            ids, labels = ids[: self.args.max_seq_len], labels[: self.args.max_seq_len]
        out = {"input_ids": torch.tensor(ids), "labels": torch.tensor(labels),
               "pixel_values": enc["pixel_values"], "image_grid_thw": enc["image_grid_thw"], "tok_extra": {}}
        for k, v in enc.items():
            if k in self.TOKEN_KEYS_SKIP or not hasattr(v, "shape") or v.dim() != 2 or v.shape[1] != len(p_ids):
                continue
            row = torch.zeros(len(ids), dtype=v.dtype)
            row[: len(p_ids)] = v[0][: len(ids)]
            out["tok_extra"][k] = row
        return out

    def collate(self, items: list[dict]) -> dict:
        torch = self.torch
        n = max(len(x["input_ids"]) for x in items)
        ids = torch.full((len(items), n), self.pad_id, dtype=torch.long)
        labels = torch.full((len(items), n), -100, dtype=torch.long)
        att = torch.zeros((len(items), n), dtype=torch.long)
        extra = {k: torch.zeros((len(items), n), dtype=v.dtype) for k, v in items[0]["tok_extra"].items()}
        for i, x in enumerate(items):
            k = len(x["input_ids"])
            ids[i, :k], labels[i, :k], att[i, :k] = x["input_ids"], x["labels"], 1
            for name, row in x["tok_extra"].items():
                extra[name][i, :k] = row
        return {"input_ids": ids, "attention_mask": att, "labels": labels, **extra,
                "pixel_values": torch.cat([x["pixel_values"] for x in items]),
                "image_grid_thw": torch.cat([x["image_grid_thw"] for x in items])}

    def make_loader(self, recs: list[dict], shuffle: bool):
        torch = self.torch
        from torch.utils.data import DataLoader, Dataset, DistributedSampler

        run = self

        class DS(Dataset):
            def __len__(self):
                return len(recs)

            def __getitem__(self, i):
                return run.encode_train(recs[i])

        sampler = DistributedSampler(DS(), num_replicas=self.world, rank=self.rank, shuffle=shuffle,
                                     seed=common.SEED, drop_last=False)
        g = torch.Generator()
        g.manual_seed(common.SEED + self.rank)

        def winit(wid):
            s = (common.SEED + 1000 * self.rank + wid) % (2 ** 32)
            random.seed(s)
            self.np.random.seed(s)

        loader = DataLoader(DS(), batch_size=self.args.per_device_batch_size, sampler=sampler,
                            collate_fn=self.collate, num_workers=self.args.num_workers,
                            worker_init_fn=winit, generator=g, pin_memory=self.on_cuda,
                            persistent_workers=self.args.num_workers > 0)
        return loader, sampler

    def to_dev(self, b: dict) -> dict:
        return {k: v.to(self.device, non_blocking=True) for k, v in b.items()}

    # ------------------------------------------------------------ validation
    def validate(self, epoch: int, step: int, hard_deadline_min: float) -> dict:
        torch = self.torch
        t0 = time.time()
        model = self.model
        model.eval()
        # 1) val_loss (teacher forcing, token-weighted over all ranks)
        loss_sum = tok_sum = 0.0
        with torch.no_grad(), self.autocast():
            for b in self.val_loader:
                b = self.to_dev(b)
                out = model(**b)
                n = (b["labels"][:, 1:] != -100).sum().item()
                loss_sum += out.loss.float().item() * n
                tok_sum += n
        loss_sum, tok_sum = self.all_sum(loss_sum, tok_sum)
        val_loss = loss_sum / max(tok_sum, 1)
        # 2) val_metric = total_exact_pct (greedy generation, max_new_tokens 512, answer.py)
        mine = self.val_recs[self.rank::self.world]
        rows, truncated = [], False
        bs = self.args.gen_batch_size
        with torch.no_grad():
            for i in range(0, len(mine), bs):
                chunk = mine[i:i + bs]
                if self.elapsed_min() > hard_deadline_min:
                    truncated = True
                    rows += [{"id": r["id"], "text": None, "finish_reason": None, "answer": None,
                              "truth": r["truth"]} for r in chunk]
                    continue
                enc = self.processor(text=[self.prompt_text] * len(chunk),
                                     images=[self.load_image(r["image_path"]) for r in chunk],
                                     padding=True, return_tensors="pt")
                enc = {k: v.to(self.device) for k, v in enc.items()}
                gen = model.generate(**enc, max_new_tokens=common.MAX_TOKENS, do_sample=False,
                                     temperature=None, top_p=None, top_k=None, use_cache=True,
                                     pad_token_id=self.pad_id, eos_token_id=sorted(self.eos_ids))
                new = gen[:, enc["input_ids"].shape[1]:].tolist()
                for r, ids in zip(chunk, new):
                    cut = next((j for j, t in enumerate(ids) if t in self.eos_ids), None)
                    finish = "length" if cut is None else "stop"
                    text = self.tok.decode(ids if cut is None else ids[:cut], skip_special_tokens=True)
                    rows.append({"id": r["id"], "text": text, "finish_reason": finish,
                                 "answer": common.answer_lib.parse_answer(text, finish), "truth": r["truth"]})
        all_rows = [x for part in self.gather(rows) for x in part]
        truncated = self.any_flag(any(self.gather(truncated)))
        all_rows.sort(key=lambda x: x["id"])
        met = common.metrics(all_rows)
        secs = time.time() - t0
        model.train()
        if self.is_main:
            self.val_csv.writerow([common.TAG, common.utc_now(), epoch, step, f"{val_loss:.6f}",
                                   f"{met['total_exact_pct']:.1f}"])
            self.val_log.flush()
            with open(self.res / "val-epochs" / f"epoch-{epoch}.jsonl", "w", encoding="utf-8") as f:
                for x in all_rows:
                    f.write(json.dumps(x, ensure_ascii=False) + "\n")
        self.log(f"epoch {epoch} step {step}: val_loss {val_loss:.4f} · total_exact {met['total_exact_pct']} · "
                 f"items_exact {met['items_exact_pct']} · json_valid {met['json_valid_pct']} · {secs:.0f}s"
                 + (" · TRUNCATED (time)" if truncated else ""))
        return {"epoch": epoch, "step": step, "val_loss": val_loss, "secs": secs, "truncated": truncated, **met}

    # ------------------------------------------------------------ main loop
    def train(self):
        torch = self.torch
        from transformers import get_cosine_schedule_with_warmup

        a = self.args
        self.load_data()
        self.setup_files()
        self.load_model()
        train_loader, sampler = self.make_loader(self.train_recs, shuffle=True)
        self.val_loader, _ = self.make_loader(self.val_recs, shuffle=False)
        micro_per_epoch = len(train_loader)
        steps_per_epoch = math.ceil(micro_per_epoch / a.grad_accum)
        total_steps = steps_per_epoch * a.epochs
        params = [p for p in self.model.parameters() if p.requires_grad]
        opt = torch.optim.AdamW(params, lr=a.lr, weight_decay=a.weight_decay, betas=(0.9, 0.999))
        sched = get_cosine_schedule_with_warmup(opt, max(1, round(total_steps * a.warmup_ratio)), total_steps)
        self.log(f"{micro_per_epoch} micro-batches/epoch/GPU · {total_steps} optimizer steps · world {self.world}")

        hard_deadline = a.max_minutes - 0.5
        history, step, stopped = [], 0, False
        t_train0 = time.time()
        t_step1 = None              # end of optimizer step 1 (step 1 includes CUDA warm-up, so it is not timed)
        self.model.train()
        for epoch in range(1, a.epochs + 1):
            sampler.set_epoch(epoch)
            acc_loss, acc_n = 0.0, 0
            for mi, batch in enumerate(train_loader):
                batch = self.to_dev(batch)
                last_micro = (mi + 1) % a.grad_accum == 0 or mi + 1 == micro_per_epoch
                ctx = self.ddp.no_sync() if (self.world > 1 and not last_micro) else _null()
                with ctx, self.autocast():
                    loss = self.ddp(**batch).loss
                    (loss / a.grad_accum).backward()
                acc_loss += loss.float().item()
                acc_n += 1
                if not last_micro:
                    continue
                torch.nn.utils.clip_grad_norm_(params, 1.0)
                lr_now = sched.get_last_lr()[0]
                opt.step()
                sched.step()
                opt.zero_grad(set_to_none=True)
                step += 1
                tl = self.all_mean(acc_loss / acc_n)
                acc_loss, acc_n = 0.0, 0
                if self.is_main:
                    mem = int(torch.cuda.max_memory_reserved(self.device) / 2 ** 20) if self.on_cuda else 0
                    self.train_csv.writerow([common.TAG, common.utc_now(), step,
                                             f"{(epoch - 1) + (mi + 1) / micro_per_epoch:.4f}",
                                             f"{tl:.6f}", f"{lr_now:.3e}", mem])
                    self.train_log.flush()
                    if step % 10 == 0:
                        self.log(f"step {step}/{total_steps} epoch {epoch} loss {tl:.4f} lr {lr_now:.2e} mem {mem}MB")
                if step == 1:
                    t_step1 = time.time()
                elif epoch == 1 and t_step1 is not None and step == 1 + a.eta_probe_steps:
                    sps = (time.time() - t_step1) / a.eta_probe_steps
                    end, late = eta_check(self.elapsed_min(), step, steps_per_epoch, sps,
                                          a.val_estimate_minutes, a.max_minutes)
                    self.log(f"ETA: {sps:.2f} s/step · epoch 1 + validation ends at ~{end:.1f} min "
                             f"(2 epochs need it before {a.max_minutes / 2:.1f} min) · "
                             f"{a.epochs} epochs ~{end + (a.epochs - 1) * (end - self.elapsed_min() + step * sps / 60):.0f} min if not stopped")
                    if self.any_flag(late):
                        self.log("WARNING: epoch 1 ends after half of the time budget -> epoch 2 will not finish · "
                                 "M4c needs train/val loss of >= 2 epochs. Restart with a smaller --image-size "
                                 "(e.g. 768) and --max-minutes = 55 - minutes already used in the train phase.")
                        if a.eta_abort:
                            self.log("--eta-abort: stopping now (exit 3)")
                            raise SystemExit(3)
                if self.any_flag(self.elapsed_min() + self.reserve_min >= a.max_minutes):
                    stopped = True
                    self.log(f"time budget reached at step {step} (reserve {self.reserve_min:.1f} min) -> stop")
                    break
            v = self.validate(epoch, step, hard_deadline)
            history.append(v)
            # reserve for the next validation + save = measured validation time x 1.3 + 1.5 min
            self.reserve_min = max(2.0, v["secs"] * 1.3 / 60 + 1.5)
            self.save_epoch(epoch)
            if stopped:
                break
            # stop if another epoch cannot even start meaningfully
            if self.any_flag(self.elapsed_min() + self.reserve_min >= a.max_minutes):
                self.log("no time left for another epoch -> stop")
                break
        train_seconds = time.time() - t_train0
        self.finish(history, step, train_seconds)

    def save_epoch(self, epoch: int):
        if self.is_main:
            d = self.res / "weights" / f"epoch-{epoch}"
            self.model.save_pretrained(str(d))
            self.log(f"saved adapter {d}")
        self.barrier()

    def finish(self, history: list[dict], step: int, train_seconds: float):
        if not self.is_main:
            self.barrier()
            return
        valid = [h for h in history if not h["truncated"]] or history
        best = max(valid, key=lambda h: (h["total_exact_pct"], -h["val_loss"]))
        sel = f"epoch-{best['epoch']}"
        src = self.res / "weights" / sel
        out = self.args.adapter_out
        if out.exists():
            shutil.rmtree(out)
        shutil.copytree(src, out)
        tar_path = self.res / "weights" / "adapter.tar.gz"
        with tarfile.open(tar_path, "w:gz") as tf:
            for f in sorted(out.iterdir()):
                tf.add(f, arcname=f"adapter/{f.name}")
        # files = every Release asset (track B: adapter.tar.gz only)
        files = [{"name": "adapter.tar.gz", "sha256": common.sha256_file(tar_path), "bytes": tar_path.stat().st_size}]
        st = out / "adapter_model.safetensors"
        st_sha = common.sha256_file(st) if st.exists() else None
        total_seconds = time.time() - T_START
        self.cfg.update({"selected_checkpoint": sel, "epochs_completed": len(history), "optimizer_steps": step,
                         "selected_val_total_exact_pct": best["total_exact_pct"],
                         "selected_val_loss": round(best["val_loss"], 6)})
        write_json(self.res / "train-config.json", self.cfg)
        write_json(self.res / "model-card.json", {
            "tag": common.TAG, "base_model": self.args.base_model, "train_seconds": round(total_seconds, 1),
            "best_epoch": best["epoch"], "files": files,
            "method": "lora", "seed": common.SEED, "selected_checkpoint": sel,
            "loop_seconds": round(train_seconds, 1), "adapter_model_safetensors_sha256": st_sha,
            "val_history": [{k: h[k] for k in ("epoch", "step", "val_loss", "total_exact_pct", "items_exact_pct",
                                                "json_valid_pct", "truncated")} for h in history],
        })
        self.train_log.close()
        self.val_log.close()
        self.log(f"selected {sel} (val total_exact_pct {best['total_exact_pct']}) -> {out}")
        for f in files:
            print(f"sha256 {f['sha256']}  {f['name']}  ({f['bytes']} bytes)", flush=True)
        if st_sha:
            print(f"sha256 {st_sha}  {st}", flush=True)
        print(f"done in {total_seconds / 60:.1f} min", flush=True)
        self.barrier()


class _null:
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def main(argv=None) -> int:
    args = parse_args(argv)
    if args.dry_run:
        return dry_run(args)
    run = Run(args)
    try:
        run.train()
    finally:
        if run.world > 1 and run.dist.is_initialized():
            run.dist.destroy_process_group()
    return 0


if __name__ == "__main__":
    sys.exit(main())
