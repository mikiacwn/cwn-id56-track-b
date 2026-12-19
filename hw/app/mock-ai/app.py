"""mock-ai — OpenAI chat completions จำลอง (DESIGN §5 · §7 ส่วนที่ 3)
อ่านชื่อไฟล์จาก X-Item-Filename (percent-encoded) รูปแบบ i<I>_s<S>_t<T> แล้วสร้าง JSON ใบเสร็จ
"""
import asyncio
import json
import math
import os
import re
import time
import uuid
from urllib.parse import unquote

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

app = FastAPI()
DELAY_MS = float(os.environ.get("MOCK_DELAY_MS", "200"))
INSTANCE = os.environ.get("MOCK_INSTANCE", "mock-ai")
NAME_RE = re.compile(r"^i([0-9]+)_s([0-9]+)_t([0-9]+)")  # ข้อความต่อท้ายแบบใดก็ได้ เช่น _a · -a · " (1)" (EXP-06)
CONF_LOGPROB = math.log(0.905)
MODELS = ["Qwen/Qwen3-VL-2B-Instruct", "receiptrush"]


def parse_name(filename: str):
    m = NAME_RE.match(filename)
    if not m:
        return 2, 21000, 21000
    return int(m.group(1)), int(m.group(2)), int(m.group(3))


def build_content(i: int, s: int, t: int):
    """คืน (content, total_value_text | None)"""
    if i == 0:
        items = []
    else:
        base = s // i
        items = [{"name": f"Item {k + 1}", "qty": "1", "price": str(base)} for k in range(i - 1)]
        items.append({"name": f"Item {i}", "qty": "1", "price": str(s - base * (i - 1))})
    total = None if t == 0 else str(t)
    return items, total


@app.get("/v1/models")
async def models():
    return {"object": "list", "data": [{"id": m, "object": "model", "owned_by": INSTANCE} for m in MODELS]}


@app.get("/health")
async def health():
    return {"status": "ok", "instance": INSTANCE}


@app.post("/v1/chat/completions")
async def chat(request: Request):
    filename = unquote(request.headers.get("x-item-filename", ""))
    attempt = request.headers.get("x-attempt", "1")
    try:
        body = await request.json()
    except Exception:
        return JSONResponse({"error": {"message": "bad request"}}, status_code=400)
    if not isinstance(body, dict) or "messages" not in body:
        return JSONResponse({"error": {"message": "bad request"}}, status_code=400)

    await asyncio.sleep(DELAY_MS / 1000.0)

    low = filename.lower()
    if "poison" in low:
        return JSONResponse({"error": {"message": "poison"}}, status_code=500)
    if "fail2" in low and attempt in ("1", "2"):
        return JSONResponse({"error": {"message": "fail2"}}, status_code=500)

    i, s, t = parse_name(filename)
    items, total = build_content(i, s, t)
    head = '{"items": ' + json.dumps(items, ensure_ascii=False) + ', "total": '
    if total is None:
        pre, val, post = head, "null", "}"
    else:
        pre, val, post = head + '"', total, '"}'
    content = pre + val + post
    tokens = [{"token": pre, "logprob": 0.0}, {"token": val, "logprob": CONF_LOGPROB}, {"token": post, "logprob": 0.0}]
    for tk in tokens:
        tk["top_logprobs"] = []
    ctoks = len(tokens)
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:8]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": body.get("model", "receiptrush"),
        "choices": [{
            "index": 0,
            "finish_reason": "stop",
            "message": {"role": "assistant", "content": content},
            "logprobs": {"content": tokens},
        }],
        "usage": {"prompt_tokens": 1000, "completion_tokens": ctoks, "total_tokens": 1000 + ctoks},
    }
