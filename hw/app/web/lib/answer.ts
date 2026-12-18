/**
 * ReceiptRush · converts a model reply into `answer` (DESIGN.md 4.1 + 5.4).
 *
 * The Python version, ai/eval/answer.py, follows the same steps one for one.
 * Both read the same test cases (web/lib/answer.cases.json = TEST-DATA.md section 3),
 * so the `answer` the web computes matches the one in predictions.jsonl (K9).
 *
 *   answer = { total, n_items, sum_items, conf_pct }   or   null (= this attempt failed, G5)
 *
 * When `answer` is null:
 *   - finish_reason = "length" (cut off at max_tokens 512)
 *   - the JSON does not parse, is not an object, has no "total" key, or `items` is not a list/object
 *   - there are no logprobs, or the "total" value cannot be found in the tokens (5.4 rule 5)
 *
 * Choices made the same way in both languages (so results match exactly):
 *   - JSON numbers keep their source text ("total": 60.000 → "60.000" → 60000), not the parsed float
 *   - whitespace (trim and \s in the regex) uses the JavaScript set, written out explicitly
 *   - toInt of an array/object follows JavaScript String(v) (array = join(","), object = "[object Object]")
 *   - tokens are joined into one string and the regex runs on that string
 *     (offsets use each language's own units: UTF-16 here, code points in Python;
 *     a token boundary is the same position in both, so the same tokens get picked)
 */

export interface TokenLogprob {
  token: string;
  logprob: number;
}

export interface Answer {
  total: bigint | null;
  n_items: number;
  sum_items: bigint;
  conf_pct: number;
}

/** `raw` stored in items.raw / predictions.jsonl (track B) */
export interface RawReply {
  text: string;
  logprobs: TokenLogprob[]; // only the tokens of the top-level "total" value (5.4 rule 3)
  completion_tokens: number | null;
}

export interface ParsedFields {
  total: bigint | null;
  n_items: number;
  sum_items: bigint;
}

// Whitespace set of JS String.prototype.trim and RegExp \s (written out so answer.py uses the same set)
const WS = '\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
const TRIM_RE = new RegExp(`^[${WS}]+|[${WS}]+$`, 'g');
const FENCE_OPEN_RE = /^```[^\n]*(\n|$)/;
const FENCE_CLOSE_RE = /```$/;
// 5.4 rule 2 · the last match in the text is the top-level "total"
const TOTAL_RE = new RegExp(`"total"[${WS}]*:[${WS}]*("([^"]*)"|null|-?[0-9][0-9.,]*)`, 'g');

export function jsTrim(s: string): string {
  return s.replace(TRIM_RE, '');
}

/** Remove a ```json ... ``` fence if the model wrapped its reply in one */
export function stripFence(s: string): string {
  if (!s.startsWith('```')) return s;
  let t = s.replace(FENCE_OPEN_RE, '');
  t = jsTrim(t);
  t = t.replace(FENCE_CLOSE_RE, '');
  return jsTrim(t);
}

// Strip every character that is not 0-9 and read the rest as an integer · no digits left = null
// ("60.000" → 60000 · "Rp 1,346,000" → 1346000)
export function toInt(v: unknown): bigint | null {
  if (v === null || v === undefined) return null;
  const d = String(v).replace(/[^0-9]/g, '');
  return d === '' ? null : BigInt(d);
}

/** JSON.parse that returns every number as its source text (like parse_int/parse_float=str in Python) */
function parseJsonKeepNumberText(s: string): unknown {
  return JSON.parse(s, function (this: unknown, _key: string, value: unknown, context?: { source?: string }) {
    if (typeof value === 'number') return context?.source ?? String(value);
    return value;
  } as (this: unknown, key: string, value: unknown) => unknown);
}

/** DESIGN 4.1 · total · n_items · sum_items (no conf_pct yet) or null */
export function parseAnswer(text: unknown, finishReason: string | null | undefined): ParsedFields | null {
  if (finishReason === 'length') return null; // cut off at max_tokens, so it cannot be parsed
  if (typeof text !== 'string') return null;
  let obj: any;
  try {
    obj = parseJsonKeepNumberText(stripFence(jsTrim(text)));
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj) || !Object.prototype.hasOwnProperty.call(obj, 'total')) {
    return null;
  }
  const items: unknown[] | null = Array.isArray(obj.items)
    ? obj.items
    : obj.items && typeof obj.items === 'object'
      ? [obj.items] // a single object counts as 1 item
      : null;
  if (items === null) return null;
  const sum = items.reduce<bigint>((s, it: any) => {
    const price = it !== null && typeof it === 'object' && !Array.isArray(it) ? it.price : undefined;
    return s + (toInt(price) ?? BigInt(0)); // a price that cannot be parsed counts as 0
  }, BigInt(0));
  return { total: toInt(obj.total), n_items: items.length, sum_items: sum };
}

function isTokenList(x: unknown): x is TokenLogprob[] {
  return (
    Array.isArray(x) &&
    x.every(
      (t) =>
        t !== null &&
        typeof t === 'object' &&
        typeof (t as any).token === 'string' &&
        typeof (t as any).logprob === 'number' &&
        Number.isFinite((t as any).logprob),
    )
  );
}

/**
 * DESIGN 5.4 rules 1–3 · picks the tokens whose span overlaps the top-level "total" value
 * content = choices[0].logprobs.content · returns null if there are no logprobs or "total" is not found
 */
export function selectTotalLogprobs(content: unknown): TokenLogprob[] | null {
  if (!isTokenList(content) || content.length === 0) return null;
  const spans: Array<[number, number]> = [];
  let joined = '';
  for (const t of content) {
    const start = joined.length;
    joined += t.token;
    spans.push([start, joined.length]);
  }
  let m: RegExpExecArray | null = null;
  TOTAL_RE.lastIndex = 0;
  for (let x = TOTAL_RE.exec(joined); x !== null; x = TOTAL_RE.exec(joined)) m = x;
  if (m === null) return null;
  const g1Start = m.index + m[0].length - m[1].length;
  let valStart: number;
  let valEnd: number;
  if (m[2] !== undefined) {
    valStart = g1Start + 1; // inside the quotes (quotes not included)
    valEnd = valStart + m[2].length;
  } else {
    valStart = g1Start; // the word null or the number
    valEnd = g1Start + m[1].length;
  }
  const picked: TokenLogprob[] = [];
  content.forEach((t, i) => {
    const [s, e] = spans[i];
    const hit = valStart === valEnd ? s <= valStart && valStart < e : s < valEnd && e > valStart;
    if (hit) picked.push({ token: t.token, logprob: t.logprob });
  });
  return picked.length > 0 ? picked : null;
}

/** DESIGN 5.4 rule 4 · conf_pct = min(100, max(0, ⌊exp(Σ logprob) × 100⌋)) · null if there are no logprobs */
export function confPct(logprobs: unknown): number | null {
  if (!isTokenList(logprobs) || logprobs.length === 0) return null;
  let sum = 0;
  for (const t of logprobs) sum += t.logprob;
  if (Number.isNaN(sum)) return null;
  if (sum >= 0) return 100; // exp(Σ) ≥ 1 (avoids overflow; answer.py does the same)
  const conf = Math.exp(sum);
  return Math.min(100, Math.max(0, Math.floor(conf * 100)));
}

export interface ReplyResult {
  raw: RawReply;
  answer: Answer | null;
  finish_reason: string | null;
}

/**
 * Splits one choice's reply into `raw` + `answer` (used by the Dispatcher)
 * text = message.content · finishReason = finish_reason · logprobContent = logprobs.content
 */
export function buildAnswer(
  text: unknown,
  finishReason: string | null | undefined,
  logprobContent: unknown,
  completionTokens: number | null = null,
): ReplyResult {
  const selected = selectTotalLogprobs(logprobContent);
  const raw: RawReply = {
    text: typeof text === 'string' ? text : '',
    logprobs: selected ?? [],
    completion_tokens: completionTokens,
  };
  const fields = parseAnswer(text, finishReason);
  const pct = confPct(selected);
  const answer = fields === null || pct === null ? null : { ...fields, conf_pct: pct };
  return { raw, answer, finish_reason: finishReason ?? null };
}

/** Takes the whole 200 response body from /v1/chat/completions (DESIGN 5.3) */
export function parseCompletion(body: any): ReplyResult {
  const ch = body?.choices?.[0];
  const ct = body?.usage?.completion_tokens;
  return buildAnswer(
    ch?.message?.content,
    ch?.finish_reason,
    ch?.logprobs?.content,
    typeof ct === 'number' ? ct : null,
  );
}

/** Recomputes `answer` from a stored `raw` (K9 · M3b) · raw.logprobs = the already selected "total" tokens */
export function answerFromRaw(raw: { text?: unknown; logprobs?: unknown; finish_reason?: string | null }): Answer | null {
  const fields = parseAnswer(raw?.text, raw?.finish_reason ?? 'stop');
  const pct = confPct(raw?.logprobs);
  return fields === null || pct === null ? null : { ...fields, conf_pct: pct };
}

/** Converts bigint fields to JSON values (Number when it is a safe integer, otherwise a digit string) */
export function answerToJSON(a: Answer | null): Record<string, number | string | null> | null {
  if (a === null) return null;
  const n = (v: bigint | null) => (v === null ? null : v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString());
  return { total: n(a.total), n_items: a.n_items, sum_items: n(a.sum_items), conf_pct: a.conf_pct };
}
