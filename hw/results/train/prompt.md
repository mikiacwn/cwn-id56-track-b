# ReceiptRush · prompt (โจทย์ 8 · แทร็ก B · `hw-56b-y7d6wx`)

Baseline (`Qwen/Qwen3-VL-2B-Instruct` with no adapter), the trained model (`receiptrush` = LoRA) and the Serving benchmark
all use **this one prompt set**. Every script reads it from this file with `ai/train/common.py:load_prompt()`
(`train_lora.py` · `eval_val.py` · `eval_hidden.py` · `loadgen.py` · the Dispatcher uses a copy with the same text).
`train_lora.py` copies this file to `results/train/prompt.md` and records its sha256 in `train-config.json`.

## Message format sent to the model

| Item | Value |
|---|---|
| Endpoint | `POST /v1/chat/completions` through NGINX `:8080` |
| `messages[0]` | `{"role": "system", "content": <System prompt below>}` |
| `messages[1]` | `{"role": "user", "content": [{"type": "image_url", "image_url": {"url": "data:image/jpeg;base64,..."}}, {"type": "text", "text": <User message below>}]}` |
| Image | RGB · long side shrunk to `image_size` from `train-config.json` (images that are already smaller are left as they are) · LANCZOS · JPEG quality 90 · `common.prep_image()` |
| Settings | `temperature 0` · `max_tokens 512` · `logprobs true` · `top_logprobs 1` |
| Training | the same text, rendered with the model's chat template (`add_generation_prompt=True`) followed by the target JSON and `<|im_end|>` |
| Target / answer format | `{"items": [{"name": "...", "qty": "...", "price": "..."}], "total": "..."}` (`json.dumps`, `ensure_ascii=False`, default separators) |

The model never prints a confidence number. `conf_pct` comes from the logprobs of the `total` value (DESIGN 5.4).

## System prompt

```text
You read photos of restaurant receipts and copy what is printed into JSON.
Answer with exactly one JSON object and nothing else, with the keys in this order:
{"items": [{"name": "...", "qty": "...", "price": "..."}], "total": "..."}
Rules:
- items: one object per purchased menu line, in the order printed on the receipt. name = the item name as printed, qty = the quantity as printed, price = the price printed on that line.
- total: the final total amount of the receipt (the amount to pay), as printed.
- Copy every amount exactly as printed, as a string with its separators, for example "60.000" or "1,346,000". Do not convert, round or calculate.
- Use null for a value that is not printed. If the total cannot be read, answer "total": null.
- Output only the JSON object: no markdown, no code fences, no explanations.
```

## User message

```text
Read this receipt and answer with the JSON object only.
```
