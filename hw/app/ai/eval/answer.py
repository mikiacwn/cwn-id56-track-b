"""ReceiptRush · converts a model reply into `answer` (DESIGN.md 4.1 + 5.4).

Same logic as web/lib/answer.ts, step for step (function names map snake_case <-> camelCase).
Both are tested with the same cases in web/lib/answer.cases.json (TEST-DATA.md section 3).

    answer = {"total", "n_items", "sum_items", "conf_pct"}   or   None (= this attempt failed, G5)

Choices kept the same as answer.ts so results match exactly:
  - JSON numbers keep their source text (parse_int/parse_float=str) · NaN/Infinity are rejected like JSON.parse
  - whitespace (trim and \\s in the regex) uses the JavaScript set, written out explicitly
  - to_int of a list/dict follows JavaScript String(v) (list = join(","), dict = "[object Object]")
"""
from __future__ import annotations

import json
import math
import re
from typing import Any

# Whitespace set of JS String.prototype.trim and RegExp \s
_WS = "\t\n\v\f\r    -     　﻿"
_WS_CHARS = "\t\n\v\f\r   " + "".join(chr(c) for c in range(0x2000, 0x200B)) + "    　﻿"
_FENCE_OPEN_RE = re.compile(r"\A```[^\n]*(\n|\Z)")
_FENCE_CLOSE_RE = re.compile(r"```\Z")
# 5.4 rule 2 · the last match in the text is the top-level "total"
_TOTAL_RE = re.compile('"total"[' + _WS + ']*:[' + _WS + ']*("([^"]*)"|null|-?[0-9][0-9.,]*)')
_NON_DIGIT_RE = re.compile(r"[^0-9]")


def js_trim(s: str) -> str:
    return s.strip(_WS_CHARS)


def strip_fence(s: str) -> str:
    """Remove a ```json ... ``` fence if the model wrapped its reply in one."""
    if not s.startswith("```"):
        return s
    t = _FENCE_OPEN_RE.sub("", s, count=1)
    t = js_trim(t)
    t = _FENCE_CLOSE_RE.sub("", t, count=1)
    return js_trim(t)


def _js_string(v: Any) -> str:
    """Same result as JavaScript String(v) for values that come from JSON (numbers are already text)."""
    if v is None:
        return "null"
    if v is True:
        return "true"
    if v is False:
        return "false"
    if isinstance(v, str):
        return v
    if isinstance(v, list):  # Array.prototype.join: null/undefined -> ""
        return ",".join("" if x is None else _js_string(x) for x in v)
    if isinstance(v, dict):
        return "[object Object]"
    return str(v)


def to_int(v: Any) -> int | None:
    """Strip every character that is not 0-9 and read the rest as an integer · no digits left = None
    ("60.000" -> 60000 · "Rp 1,346,000" -> 1346000)"""
    if v is None:
        return None
    d = _NON_DIGIT_RE.sub("", _js_string(v))
    return None if d == "" else int(d)


def _reject_constant(name: str) -> Any:
    raise ValueError(f"invalid JSON constant {name}")


def _parse_json_keep_number_text(s: str) -> Any:
    return json.loads(s, parse_int=str, parse_float=str, parse_constant=_reject_constant)


def parse_answer(text: Any, finish_reason: str | None) -> dict | None:
    """DESIGN 4.1 · {total, n_items, sum_items} (no conf_pct yet) or None."""
    if finish_reason == "length":  # cut off at max_tokens, so it cannot be parsed
        return None
    if not isinstance(text, str):
        return None
    try:
        obj = _parse_json_keep_number_text(strip_fence(js_trim(text)))
    except (ValueError, RecursionError):
        return None
    if not isinstance(obj, dict) or "total" not in obj:
        return None
    raw_items = obj.get("items")
    if isinstance(raw_items, list):
        items = raw_items
    elif isinstance(raw_items, dict):
        items = [raw_items]  # a single object counts as 1 item
    else:
        return None
    total_sum = 0
    for it in items:
        price = it.get("price") if isinstance(it, dict) else None
        p = to_int(price)
        total_sum += 0 if p is None else p  # a price that cannot be parsed counts as 0
    return {"total": to_int(obj["total"]), "n_items": len(items), "sum_items": total_sum}


def _is_token_list(x: Any) -> bool:
    if not isinstance(x, list):
        return False
    for t in x:
        if not isinstance(t, dict):
            return False
        tok, lp = t.get("token"), t.get("logprob")
        if not isinstance(tok, str):
            return False
        if isinstance(lp, bool) or not isinstance(lp, (int, float)) or not math.isfinite(lp):
            return False
    return True


def select_total_logprobs(content: Any) -> list[dict] | None:
    """DESIGN 5.4 rules 1-3 · picks the tokens whose span overlaps the top-level "total" value.
    content = choices[0].logprobs.content · returns None if there are no logprobs or "total" is not found."""
    if not _is_token_list(content) or len(content) == 0:
        return None
    spans: list[tuple[int, int]] = []
    pos = 0
    parts: list[str] = []
    for t in content:
        parts.append(t["token"])
        spans.append((pos, pos + len(t["token"])))
        pos += len(t["token"])
    joined = "".join(parts)
    m = None
    for m in _TOTAL_RE.finditer(joined):
        pass
    if m is None:
        return None
    if m.group(2) is not None:
        val_start, val_end = m.start(2), m.end(2)  # inside the quotes (quotes not included)
    else:
        val_start, val_end = m.start(1), m.end(1)  # the word null or the number
    picked = []
    for t, (s, e) in zip(content, spans):
        if val_start == val_end:
            hit = s <= val_start < e
        else:
            hit = s < val_end and e > val_start
        if hit:
            picked.append({"token": t["token"], "logprob": t["logprob"]})
    return picked or None


def conf_pct(logprobs: Any) -> int | None:
    """DESIGN 5.4 rule 4 · conf_pct = min(100, max(0, floor(exp(sum logprob) * 100))) · None if there are no logprobs."""
    if not _is_token_list(logprobs) or len(logprobs) == 0:
        return None
    s = 0.0
    for t in logprobs:
        s += t["logprob"]
    if math.isnan(s):
        return None
    if s >= 0:  # exp(sum) >= 1 (avoids OverflowError; answer.ts does the same)
        return 100
    conf = math.exp(s)
    return min(100, max(0, math.floor(conf * 100)))


def build_answer(text: Any, finish_reason: str | None, logprob_content: Any,
                 completion_tokens: int | None = None) -> dict:
    """Splits one choice's reply into raw + answer · returns {"raw", "answer", "finish_reason"}."""
    selected = select_total_logprobs(logprob_content)
    raw = {
        "text": text if isinstance(text, str) else "",
        "logprobs": selected or [],
        "completion_tokens": completion_tokens,
    }
    fields = parse_answer(text, finish_reason)
    pct = conf_pct(selected)
    answer = None if fields is None or pct is None else {**fields, "conf_pct": pct}
    return {"raw": raw, "answer": answer, "finish_reason": finish_reason}


def parse_completion(body: Any) -> dict:
    """Takes the whole 200 response body from /v1/chat/completions (DESIGN 5.3)."""
    ch = None
    if isinstance(body, dict) and isinstance(body.get("choices"), list) and body["choices"]:
        ch = body["choices"][0] if isinstance(body["choices"][0], dict) else None
    ch = ch or {}
    msg = ch.get("message") if isinstance(ch.get("message"), dict) else {}
    lp = ch.get("logprobs") if isinstance(ch.get("logprobs"), dict) else {}
    usage = body.get("usage") if isinstance(body, dict) and isinstance(body.get("usage"), dict) else {}
    ct = usage.get("completion_tokens")
    return build_answer(msg.get("content"), ch.get("finish_reason"), lp.get("content"),
                        ct if isinstance(ct, int) and not isinstance(ct, bool) else None)


def answer_from_raw(raw: Any) -> dict | None:
    """Recomputes answer from a stored raw (K9 · M3b) · raw["logprobs"] = the already selected "total" tokens."""
    if not isinstance(raw, dict):
        return None
    fields = parse_answer(raw.get("text"), raw.get("finish_reason") or "stop")
    pct = conf_pct(raw.get("logprobs"))
    return None if fields is None or pct is None else {**fields, "conf_pct": pct}
