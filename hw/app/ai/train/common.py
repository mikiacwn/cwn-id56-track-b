"""ReceiptRush · shared helpers for ai/train and ai/eval (B10).

Light imports only (stdlib + ai/eval/answer.py). PIL is imported inside prep_image() so that
`--dry-run` and `py_compile` work on a machine without the training stack.

    SEED / TAG / BASE_MODEL / MAX_TOKENS     fixed values of this problem
    load_prompt()                            (system_prompt, user_text) from ai/train/prompt.md
    prep_image(data, image_size)             the one image resize used everywhere -> JPEG bytes
    build_target(gt) / truth_from_gt(gt)     CORD-v2 ground_truth -> training target text / truth for metrics
    metrics(rows)                            json_valid_pct · total_exact_pct · items_exact_pct (PROBLEM 6)
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import sys
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

TRAIN_DIR = Path(__file__).resolve().parent            # app/ai/train
APP_DIR = TRAIN_DIR.parent.parent                       # app/
EVAL_DIR = APP_DIR / "ai" / "eval"
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import answer as answer_lib  # noqa: E402  (ai/eval/answer.py from B04 · same logic as web/lib/answer.ts)

TAG = os.environ.get("STUDENT_TAG", "hw-56b-y7d6wx")
SEED = 2029947805
BASE_MODEL = "Qwen/Qwen3-VL-2B-Instruct"
LORA_MODEL_NAME = "receiptrush"          # name given to vLLM --lora-modules
MAX_TOKENS = 512
DATASET_REPO = "naver-clova-ix/cord-v2"
SPLITS = {"train": 800, "validation": 100}  # the test split is never downloaded or read
PROMPT_PATH = TRAIN_DIR / "prompt.md"
JPEG_QUALITY = 90


def hw_dir() -> Path:
    """Root of the submitted hw/ tree (on the GPU machine HW_DIR=/root/hw, same as ai/serve/_common.sh)."""
    return Path(os.environ.get("HW_DIR") or APP_DIR.parent).resolve()


def default_data_dir() -> Path:
    return Path(os.environ.get("CORD_DATA_DIR") or hw_dir() / "data" / "cord-v2")


def default_results_dir() -> Path:
    return Path(os.environ.get("RESULTS_TRAIN_DIR") or hw_dir() / "results" / "train")


def utc_now() -> str:
    """ISO 8601 UTC with milliseconds, e.g. 2026-12-20T08:15:30.123Z"""
    from datetime import datetime, timezone
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%f")[:-3] + "Z"


def sha256_bytes(b: bytes) -> str:
    return hashlib.sha256(b).hexdigest()


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


# ---------------------------------------------------------------- prompt
_SECTION_RE = re.compile(r"^## (.+?)\s*$", re.M)
_FENCE_RE = re.compile(r"```text\n(.*?)\n```", re.S)


def load_prompt(path: str | Path = PROMPT_PATH) -> tuple[str, str]:
    """Returns (system_prompt, user_text): the first ```text block under '## System prompt' / '## User message'."""
    md = Path(path).read_text(encoding="utf-8")
    heads = list(_SECTION_RE.finditer(md))
    out: dict[str, str] = {}
    for i, h in enumerate(heads):
        end = heads[i + 1].start() if i + 1 < len(heads) else len(md)
        m = _FENCE_RE.search(md, h.end(), end)
        if m:
            out[h.group(1).strip().lower()] = m.group(1).strip()
    system, user = out.get("system prompt"), out.get("user message")
    if not system or not user:
        raise ValueError(f"{path}: needs a ```text block under '## System prompt' and '## User message'")
    return system, user


def prompt_sha256(path: str | Path = PROMPT_PATH) -> str:
    return sha256_file(path)


def chat_messages(system: str, user_text: str, image_url: str | None = None) -> list[dict]:
    """OpenAI-style messages (DESIGN 5.2). image_url=None gives the HF-processor form ({"type": "image"})."""
    img = {"type": "image_url", "image_url": {"url": image_url}} if image_url else {"type": "image"}
    # the HF processor wants list content; the chat template renders both forms to the same text
    sys_content = system if image_url else [{"type": "text", "text": system}]
    return [
        {"role": "system", "content": sys_content},
        {"role": "user", "content": [img, {"type": "text", "text": user_text}]},
    ]


# ---------------------------------------------------------------- image
def prep_image(data: bytes | str | Path, image_size: int) -> bytes:
    """The single image step shared by training, ai/eval and ai/loadgen (the Dispatcher does the same):
    EXIF orientation applied · RGB · long side shrunk to image_size (never enlarged) with LANCZOS ·
    JPEG quality 90. Returns JPEG bytes."""
    from PIL import Image, ImageOps

    if isinstance(data, (str, Path)):
        data = Path(data).read_bytes()
    im = Image.open(io.BytesIO(data))
    im = ImageOps.exif_transpose(im).convert("RGB")
    w, h = im.size
    long_side = max(w, h)
    if image_size and long_side > image_size:
        scale = image_size / long_side
        im = im.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="JPEG", quality=JPEG_QUALITY)
    return buf.getvalue()


def jpeg_data_url(jpeg: bytes) -> str:
    import base64
    return "data:image/jpeg;base64," + base64.b64encode(jpeg).decode("ascii")


# ---------------------------------------------------------------- CORD-v2 -> target / truth
def _gt_parse(gt: Any) -> dict:
    if isinstance(gt, str):
        gt = json.loads(gt)
    gp = gt.get("gt_parse", gt) if isinstance(gt, dict) else {}
    return gp if isinstance(gp, dict) else {}


def _menu_list(gp: dict) -> list:
    """gt_parse.menu is a list, or a single object when the receipt has 1 item."""
    menu = gp.get("menu")
    if isinstance(menu, list):
        return menu
    if isinstance(menu, dict):
        return [menu]
    return []


def _total_price(gp: dict) -> Any:
    tot = gp.get("total")
    if isinstance(tot, list):  # rare: several total blocks -> the first one that has total_price
        tot = next((t for t in tot if isinstance(t, dict) and "total_price" in t), None)
    return tot.get("total_price") if isinstance(tot, dict) else None


def _as_text(v: Any) -> str | None:
    """Value as printed. Lists (a field split over several boxes) are joined with ', ',
    which keeps the same digits for to_int() as the official conversion (JS String(list))."""
    if v is None:
        return None
    if isinstance(v, str):
        return v.strip()
    if isinstance(v, list):
        parts = [_as_text(x) for x in v]
        return ", ".join(p for p in parts if p)
    if isinstance(v, dict):
        return None
    return str(v)


def build_target_obj(gt: Any) -> dict:
    """DESIGN 8: menu -> items (name · qty · price), total.total_price -> total (text as printed or null)."""
    gp = _gt_parse(gt)
    items = []
    for it in _menu_list(gp):
        it = it if isinstance(it, dict) else {}
        items.append({"name": _as_text(it.get("nm")), "qty": _as_text(it.get("cnt")),
                      "price": _as_text(it.get("price"))})
    total = _as_text(_total_price(gp))
    return {"items": items, "total": total if total else None}


def build_target(gt: Any) -> str:
    """Training target = the exact text the model should answer (PROBLEM 4 key order)."""
    return json.dumps(build_target_obj(gt), ensure_ascii=False)


def truth_from_gt(gt: Any) -> dict:
    """PROBLEM 6: T = total_price · I = number of menu items · S = sum of price, all with to_int()."""
    gp = _gt_parse(gt)
    menu = _menu_list(gp)
    s = 0
    for it in menu:
        p = answer_lib.to_int(it.get("price")) if isinstance(it, dict) else None
        s += 0 if p is None else p
    return {"total": answer_lib.to_int(_total_price(gp)), "n_items": len(menu), "sum_items": s}


# ---------------------------------------------------------------- metrics (PROBLEM 6)
def pct1(num: int, den: int) -> float:
    """num / den x 100, 1 decimal, half up (exact decimal arithmetic)."""
    if den <= 0:
        return 0.0
    return float((Decimal(num) * 100 / Decimal(den)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP))


def metrics(rows: list[dict]) -> dict:
    """rows: [{"answer": {...} | None, "truth": {...}}] · answer None counts as wrong for every metric."""
    m = len(rows)
    valid = total_ok = items_ok = 0
    for r in rows:
        a, t = r.get("answer"), r.get("truth") or {}
        if a is None:
            continue
        valid += 1
        if a.get("total") == t.get("total"):  # null == null also counts as equal
            total_ok += 1
        if a.get("n_items") == t.get("n_items") and a.get("sum_items") == t.get("sum_items"):
            items_ok += 1
    return {"M": m, "json_valid_pct": pct1(valid, m), "total_exact_pct": pct1(total_ok, m),
            "items_exact_pct": pct1(items_ok, m)}


# ---------------------------------------------------------------- prepared data
def read_jsonl(path: str | Path) -> list[dict]:
    with open(path, encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]


def load_split(data_dir: str | Path, split: str) -> list[dict]:
    """Records written by prepare_data.py: {id, split, index, image, sha256, target, truth}."""
    if split not in SPLITS:
        raise ValueError(f"split {split!r} is not allowed (only {sorted(SPLITS)}) · the test split is never used")
    path = Path(data_dir) / f"{split}.jsonl"
    recs = read_jsonl(path)
    if len(recs) != SPLITS[split]:
        raise ValueError(f"{path}: {len(recs)} records, expected {SPLITS[split]}")
    for r in recs:
        r["image_path"] = str(Path(data_dir) / r["image"])
    return recs
