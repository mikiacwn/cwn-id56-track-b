/**
 * ReceiptRush · Outbox Dispatcher + telemetry (DESIGN.md 3 · 4 · 5.2 · 6 · BR-G3–G6)
 *
 * Runs inside the `web` process (call `ensureDispatcherStarted()` once, e.g. from instrumentation.ts).
 *
 *   items (status QUEUED) = Outbox
 *     └─ claim transaction (6.3): dispatcher_state FOR UPDATE → G4 4:1 lane → items FOR UPDATE SKIP LOCKED LIMIT 1
 *        → PROCESSING · seq = next_seq (first pick only) · lease_until = now() + 4 min → COMMIT
 *     └─ HTTP outside the transaction (5.2): POST {AI_BASE_URL}/v1/chat/completions · stream false · logprobs
 *        Bearer AI_API_KEY · X-Attempt 1..3 · X-Item-Id · X-Item-Filename · 60 s timeout incl. body
 *     └─ answer.ts parseCompletion → rules.ts evaluateStatus → status = original_status
 *        failure (HTTP ≠ 200 · timeout · connect error · answer null) → retry after 1 s, max 3 sends → ERROR (6.4)
 *     └─ X-Upstream / X-Request-Id stored as received · upstream_stats updated for /telemetry (6.5)
 *   Recovery: PROCESSING with lease_until < now() is picked again with its attempts/seq kept (attempts = 3 → ERROR).
 *
 * Also exported for the API routes (B08):
 *   admitBatch()            G6 inside the POST /api/batches transaction (advisory lock 56 · P · 429 + Retry-After)
 *   checkUrgentBatch()      G3
 *   setPaused() / resetForTest()   POST /api/test/dispatcher · POST /api/test/reset (next_seq = 1)
 *   getTelemetry() / countPending() /telemetry (telemetry-pending · upstream-row data-state / data-count)
 *
 * Numbers for G3 · G6 come from rules.ts only (BUG_MODE lives there) — nothing is hard-coded here.
 *
 * Env: DATABASE_URL · AI_MODE (mock|gpu) · AI_BASE_URL · AI_API_KEY · AI_MODEL (receiptrush)
 *      DISPATCHER_WORKERS (8) · DISPATCHER_ENABLED (≠ "0") · AI_PROMPT_FILE · AI_IMAGE_SIZE · AI_TRAIN_CONFIG
 *      UPSTREAMS (comma list, overrides the default telemetry rows)
 */

import { promises as fs } from 'node:fs';
import { lookup } from 'node:dns/promises';
import { parseCompletion, stripFence, jsTrim, type Answer, type RawReply } from './answer';
import {
  evaluateStatus,
  normalQueueAccepts,
  retryAfterSeconds,
  queueFullMessage,
  urgentBatchAllowed,
  URGENT_REJECT_MESSAGE,
  type Status,
} from './rules';

// ───────────────────────────── constants (DESIGN 5.2 · 6) ─────────────────────────────

/** G4: at most this many urgent picks in a row while a normal item waits */
export const URGENT_STREAK_MAX = 4;
/** G5: total sends per item */
export const MAX_ATTEMPTS = 3;
/** G5: per-attempt timeout (until the body is read) */
export const REQUEST_TIMEOUT_MS = 60_000;
/** G5: wait between attempts */
export const RETRY_DELAY_MS = 1_000;
/** 6.3: lease of a claimed item (3 × 60 s + 2 × 1 s < 4 min) */
export const LEASE_SECONDS = 240;
/** 6.3 step 1: sleep while paused / idle */
export const IDLE_SLEEP_MS = 100;
/** 6.2: advisory lock key used by the batch API */
export const QUEUE_LOCK_KEY = 56;
/** 6.5: an upstream with no response in this window while another has one is `down` */
export const UPSTREAM_SILENT_MS = 30_000;

export const DEFAULT_WORKERS = 8;
export const DEFAULT_MODEL = 'receiptrush';
export const USER_TEXT = 'Read this receipt and answer with the JSON object only.';
export const DEFAULT_SYSTEM_PROMPT =
  'You read one receipt image and answer with exactly one JSON object and nothing else, in this key order: ' +
  '{"items": [{"name": "...", "qty": "...", "price": "..."}], "total": "..."}. ' +
  'Write every amount as text exactly as printed on the receipt. ' +
  'If the total cannot be read, answer "total": null. Do not add any other keys or text.';

/** 6.2 step 3 · the same query feeds telemetry-pending (6.5) */
export const PENDING_SQL =
  "SELECT count(*)::int AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')";

// ───────────────────────────── minimal DB types (compatible with `pg`) ─────────────────────────────

export interface QueryResultLike {
  rows: any[];
  rowCount: number | null;
}
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<QueryResultLike>;
}
export interface ClientLike extends Queryable {
  release(err?: unknown): void;
}
export interface PoolLike extends Queryable {
  connect(): Promise<ClientLike>;
}

// ───────────────────────────── G4 · pure lane choice (unit tested) ─────────────────────────────

export type Lane = 'urgent' | 'normal';

export interface LaneInput {
  consecutiveUrgent: number;
  normalWaiting: boolean;
  urgentWaiting: boolean;
}

/**
 * DESIGN 6.3 steps 2–4:
 *   normal waiting and consecutive_urgent ≥ 4 → normal
 *   otherwise urgent if any · no urgent → normal if any · nothing → null
 */
export function chooseLane(s: LaneInput): Lane | null {
  if (s.normalWaiting && s.consecutiveUrgent >= URGENT_STREAK_MAX) return 'normal';
  if (s.urgentWaiting) return 'urgent';
  if (s.normalWaiting) return 'normal';
  return null;
}

/** consecutive_urgent after a pick: urgent += 1 · normal = 0 */
export function nextConsecutiveUrgent(lane: Lane, prev: number): number {
  return lane === 'urgent' ? prev + 1 : 0;
}

export interface QueuedLike {
  id: string;
  urgent: boolean;
}

/**
 * Pure simulation of repeated claims over in-memory queues (each already sorted by created_at, enqueue_order).
 * Returns the picked items in data-seq order (seq = index + startSeq). Used by the unit tests and as a spec.
 */
export function planOrder<T extends QueuedLike>(
  queued: readonly T[],
  state: { consecutiveUrgent: number; nextSeq: number } = { consecutiveUrgent: 0, nextSeq: 1 },
): Array<T & { seq: number }> {
  const urgent = queued.filter((q) => q.urgent);
  const normal = queued.filter((q) => !q.urgent);
  let c = state.consecutiveUrgent;
  let seq = state.nextSeq;
  const out: Array<T & { seq: number }> = [];
  for (;;) {
    const lane = chooseLane({ consecutiveUrgent: c, normalWaiting: normal.length > 0, urgentWaiting: urgent.length > 0 });
    if (lane === null) break;
    const item = (lane === 'urgent' ? urgent : normal).shift() as T;
    c = nextConsecutiveUrgent(lane, c);
    out.push({ ...item, seq: seq++ });
  }
  return out;
}

// ───────────────────────────── G3 · G6 helpers for POST /api/batches ─────────────────────────────

export type AdmitDecision =
  | { ok: true; pending: number | null }
  | { ok: false; httpStatus: 400 | 429; message: string; retryAfter?: number; headers: Record<string, string>; pending?: number };

/** G3 · urgent batch of n items (call after G1/G2, before any INSERT) */
export function checkUrgentBatch(urgent: boolean, n: number): AdmitDecision {
  if (urgent && !urgentBatchAllowed(n)) {
    return { ok: false, httpStatus: 400, message: URGENT_REJECT_MESSAGE, headers: {} };
  }
  return { ok: true, pending: null };
}

/** G6 · pure decision for a normal batch of n items with P pending (6.2 step 3) */
export function queueDecision(pending: number, n: number): AdmitDecision {
  if (normalQueueAccepts(pending, n)) return { ok: true, pending };
  const retryAfter = retryAfterSeconds(pending, n);
  return {
    ok: false,
    httpStatus: 429,
    retryAfter,
    message: queueFullMessage(retryAfter),
    headers: { 'Retry-After': String(retryAfter) },
    pending,
  };
}

/**
 * G6 · DESIGN 6.2 steps 1–3. Call inside the caller's open transaction (after BEGIN, before INSERT):
 *   const d = await admitBatch(client, { urgent, n });
 *   if (!d.ok) { await client.query('ROLLBACK'); return new Response(..., { status: d.httpStatus, headers: d.headers }); }
 * Urgent batches take the lock too (serialises inserts) but skip the count and are never rejected.
 */
export async function admitBatch(client: Queryable, b: { urgent: boolean; n: number }): Promise<AdmitDecision> {
  const g3 = checkUrgentBatch(b.urgent, b.n);
  if (!g3.ok) return g3;
  await client.query('SELECT pg_advisory_xact_lock($1)', [QUEUE_LOCK_KEY]);
  if (b.urgent) return { ok: true, pending: null };
  return queueDecision(await countPending(client), b.n);
}

/** P = normal items QUEUED + PROCESSING (6.2 · telemetry-pending) */
export async function countPending(db: Queryable): Promise<number> {
  const r = await db.query(PENDING_SQL);
  return Number(r.rows[0]?.p ?? 0);
}

// ───────────────────────────── X-Upstream · telemetry (6.5) ─────────────────────────────

/** `$upstream_addr` → addresses in order ("a, b" after a retry · "a : b" after an internal redirect) */
export function parseUpstreams(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(/\s*,\s*|\s+:\s+/)
    .map((s) => s.trim())
    .filter((s) => /^[^\s:,]+:\d+$/.test(s)); // เฉพาะ host:port · ตัดชื่อกลุ่ม upstream (เช่น "receiptrush" เมื่อล่มทั้งกลุ่ม) และ "-"
}

/** upstream ที่ตอบจริง = ที่อยู่สุดท้ายใน $upstream_addr (ใช้เป็น data-upstream) · ไม่มีที่อยู่ที่ถูกต้อง → null */
export function answeredUpstream(header: string | null | undefined): string | null {
  const a = parseUpstreams(header);
  return a.length ? a[a.length - 1] : null;
}

export interface UpstreamEvent {
  upstream: string;
  /** true = an HTTP answer came from this upstream (response_count += 1) */
  responded: boolean;
  ok: boolean;
}

/**
 * 6.5: earlier addresses in X-Upstream failed (NGINX retried) · the last one counts the answer.
 * 502/504 are generated by NGINX when no upstream answered → every address failed, none counted.
 * `ok` = HTTP 200 from the upstream.
 */
export function upstreamEvents(header: string | null | undefined, httpStatus: number): UpstreamEvent[] {
  const list = parseUpstreams(header);
  const nginxMade = httpStatus === 502 || httpStatus === 504;
  return list.map((upstream, i) => {
    const last = i === list.length - 1;
    if (!last || nginxMade) return { upstream, responded: false, ok: false };
    return { upstream, responded: true, ok: httpStatus === 200 };
  });
}

export interface UpstreamRow {
  upstream: string;
  response_count: number;
  last_response_at: Date | string | null;
  last_ok_at?: Date | string | null;
  last_fail_at?: Date | string | null;
  last_ok: boolean | null;
}

const ms = (v: Date | string | null | undefined): number | null =>
  v === null || v === undefined ? null : new Date(v).getTime();

/**
 * 6.5 data-state: down when (a) the latest request to it failed, or
 * (b) it has no answer in the last 30 s while another upstream has one · otherwise up.
 */
export function upstreamState(row: UpstreamRow, all: readonly UpstreamRow[], now: number = Date.now()): 'up' | 'down' {
  if (row.last_ok === false) return 'down';
  const recent = (r: UpstreamRow) => {
    const t = ms(r.last_response_at);
    return t !== null && now - t <= UPSTREAM_SILENT_MS;
  };
  if (!recent(row) && all.some((o) => o.upstream !== row.upstream && recent(o))) return 'down';
  return 'up';
}

async function recordUpstreams(db: Queryable, events: UpstreamEvent[]): Promise<void> {
  for (const e of events) {
    await db.query(
      `INSERT INTO upstream_stats AS u (upstream, response_count, last_response_at, last_ok_at, last_fail_at, last_ok)
       VALUES ($1, $2::int, CASE WHEN $2::int > 0 THEN now() END, CASE WHEN $3 THEN now() END, CASE WHEN $3 THEN NULL ELSE now() END, $3)
       ON CONFLICT (upstream) DO UPDATE SET
         response_count   = u.response_count + EXCLUDED.response_count,
         last_response_at = COALESCE(EXCLUDED.last_response_at, u.last_response_at),
         last_ok_at       = COALESCE(EXCLUDED.last_ok_at, u.last_ok_at),
         last_fail_at     = COALESCE(EXCLUDED.last_fail_at, u.last_fail_at),
         last_ok          = EXCLUDED.last_ok`,
      [e.upstream, e.responded ? 1 : 0, e.ok],
    );
  }
}

async function markAllUpstreamsFailed(db: Queryable): Promise<void> {
  await db.query(`UPDATE upstream_stats SET last_fail_at = now(), last_ok = false`);
}

/** Default telemetry rows (6.5): mock → resolve mock-ai-0:8001 / mock-ai-1:8002 to the address NGINX reports · gpu → 127.0.0.1:8001/8002 */
export async function defaultUpstreams(): Promise<string[]> {
  const env = process.env.UPSTREAMS?.trim();
  if (env) return parseUpstreams(env);
  if ((process.env.AI_MODE ?? 'mock').trim() === 'gpu') return ['127.0.0.1:8001', '127.0.0.1:8002'];
  const out: string[] = [];
  for (const [host, port] of [
    ['mock-ai-0', 8001],
    ['mock-ai-1', 8002],
  ] as const) {
    try {
      const { address } = await lookup(host, { family: 4 });
      out.push(`${address}:${port}`);
    } catch {
      out.push(`${host}:${port}`); // not resolvable (outside compose) – keep the name
    }
  }
  return out;
}

export async function seedUpstreams(db: Queryable, list?: string[]): Promise<void> {
  for (const u of list ?? (await defaultUpstreams())) {
    await db.query('INSERT INTO upstream_stats (upstream) VALUES ($1) ON CONFLICT DO NOTHING', [u]);
  }
}

export interface Telemetry {
  pending: number;
  upstreams: Array<{ upstream: string; state: 'up' | 'down'; count: number; last_ok: boolean | null; last_response_at: string | null }>;
  dispatcher: DispatcherStatus;
}

/** Data for /telemetry · no receipt data (G12) */
export async function getTelemetry(db: Queryable = getPool()): Promise<Telemetry> {
  const pending = await countPending(db);
  const r = await db.query(
    'SELECT upstream, response_count, last_response_at, last_ok_at, last_fail_at, last_ok FROM upstream_stats ORDER BY upstream',
  );
  const rows = r.rows as UpstreamRow[];
  const now = Date.now();
  return {
    pending,
    upstreams: rows.map((row) => ({
      upstream: row.upstream,
      state: upstreamState(row, rows, now),
      count: Number(row.response_count),
      last_ok: row.last_ok,
      last_response_at: row.last_response_at === null ? null : new Date(row.last_response_at).toISOString(),
    })),
    dispatcher: getDispatcherStatus(),
  };
}

// ───────────────────────────── request building (5.2) ─────────────────────────────

/** JPG / PNG by magic bytes (G2) */
export function imageMime(buf: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length >= 8 && png.every((b, i) => buf[i] === b)) return 'image/png';
  return null;
}

let promptCache: string | null = null;
/** System prompt from AI_PROMPT_FILE (results/train/prompt.md · first fenced block if any) or the built-in one */
export async function systemPrompt(): Promise<string> {
  if (promptCache !== null) return promptCache;
  let p = DEFAULT_SYSTEM_PROMPT;
  const file = process.env.AI_PROMPT_FILE?.trim();
  if (file) {
    try {
      const txt = await fs.readFile(file, 'utf8');
      const m = /```[^\n]*\n([\s\S]*?)```/.exec(txt);
      const body = jsTrim(m ? m[1] : txt);
      if (body) p = body;
    } catch (e) {
      console.warn(`[dispatcher] AI_PROMPT_FILE ${file} unreadable, using built-in prompt: ${errText(e)}`);
    }
  }
  promptCache = p;
  return p;
}

let imageSizeCache: number | null | undefined;
async function imageSize(): Promise<number | null> {
  if (imageSizeCache !== undefined) return imageSizeCache;
  let size: number | null = null;
  const env = Number(process.env.AI_IMAGE_SIZE);
  if (Number.isFinite(env) && env > 0) size = Math.floor(env);
  else if (process.env.AI_TRAIN_CONFIG) {
    try {
      const cfg = JSON.parse(await fs.readFile(process.env.AI_TRAIN_CONFIG, 'utf8'));
      if (Number(cfg?.image_size) > 0) size = Math.floor(Number(cfg.image_size));
    } catch {
      /* no config → original size */
    }
  }
  imageSizeCache = size;
  return size;
}

// keeps bundlers from resolving optional modules at build time
const optionalImport = (m: string): Promise<any> => import(/* webpackIgnore: true */ m);

/** JPEG quality of the resized image · same as ai/train/common.py prep_image() and prompt.md (quality 90) */
export const JPEG_QUALITY = 90;
let sharpWarned = false;

/**
 * Reads the stored file and returns a data URL · when a size is set (AI_IMAGE_SIZE / AI_TRAIN_CONFIG) the image gets
 * the same step as common.prep_image(): EXIF rotation → RGB → long side shrunk to image_size (never enlarged,
 * lanczos3) → JPEG quality 90. sharp missing → the original image is sent and a warning is logged once.
 */
export async function imageDataUrl(filePath: string): Promise<string> {
  let buf: Buffer = await fs.readFile(filePath);
  let mime = imageMime(buf) ?? 'image/jpeg';
  const size = await imageSize();
  if (size) {
    try {
      const sharp = (await optionalImport('sharp')).default;
      buf = await sharp(buf)
        .rotate()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' })
        .jpeg({ quality: JPEG_QUALITY })
        .toBuffer();
      mime = 'image/jpeg';
    } catch (e) {
      if (!sharpWarned) {
        sharpWarned = true;
        console.warn(`[dispatcher] sharp unavailable, sending original images (not resized to ${size}): ${errText(e)}`);
      }
    }
  }
  return `data:${mime};base64,${buf.toString('base64')}`;
}

export function chatRequestBody(prompt: string, dataUrl: string, model: string = process.env.AI_MODEL?.trim() || DEFAULT_MODEL) {
  return {
    model,
    temperature: 0,
    max_tokens: 512,
    logprobs: true,
    top_logprobs: 1,
    stream: false,
    messages: [
      { role: 'system', content: prompt },
      {
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: dataUrl } },
          { type: 'text', text: USER_TEXT },
        ],
      },
    ],
  };
}

export function chatHeaders(item: { id: string; filename: string }, attempt: number): Record<string, string> {
  return {
    Authorization: `Bearer ${process.env.AI_API_KEY ?? ''}`,
    'Content-Type': 'application/json',
    'X-Attempt': String(attempt),
    'X-Item-Id': item.id,
    'X-Item-Filename': encodeURIComponent(item.filename),
  };
}

/** `items` of the reply as [{name, qty, price}] (FR-19) · null when the JSON does not parse */
export function parsedItems(text: string): Array<{ name: unknown; qty: unknown; price: unknown }> | null {
  try {
    const obj = JSON.parse(stripFence(jsTrim(text)));
    const list = Array.isArray(obj?.items) ? obj.items : obj?.items && typeof obj.items === 'object' ? [obj.items] : [];
    return list.map((it: any) => ({ name: it?.name ?? null, qty: it?.qty ?? null, price: it?.price ?? null }));
  } catch {
    return null;
  }
}

// ───────────────────────────── one attempt ─────────────────────────────

export interface AttemptResult {
  ok: boolean;
  httpStatus: number | null;
  upstream: string | null; // ที่อยู่เดียวของ upstream ที่ตอบ (data-upstream)
  rawUpstream?: string | null; // $upstream_addr ตามที่ได้รับ (ใช้นับ telemetry ของทุกที่อยู่ที่ลอง)
  requestId: string | null;
  error: string | null;
  answer: Answer | null;
  raw: RawReply | null;
  finishReason: string | null;
}

/**
 * One POST /v1/chat/completions. Failure (G5) = HTTP ≠ 200 · timeout 60 s (incl. body) · connect error ·
 * body not JSON · answer null (length cut · bad JSON · no logprobs · no total value).
 */
export async function sendAttempt(
  item: { id: string; filename: string },
  attempt: number,
  body: string,
  opts: { baseUrl?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<AttemptResult> {
  const baseUrl = (opts.baseUrl ?? process.env.AI_BASE_URL ?? 'http://nginx:8080').replace(/\/+$/, '');
  const doFetch = opts.fetchImpl ?? fetch;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? REQUEST_TIMEOUT_MS);
  const res: AttemptResult = { ok: false, httpStatus: null, upstream: null, requestId: null, error: null, answer: null, raw: null, finishReason: null };
  try {
    const r = await doFetch(`${baseUrl}/v1/chat/completions`, {
      method: 'POST',
      headers: chatHeaders(item, attempt),
      body,
      signal: ctrl.signal,
    });
    res.httpStatus = r.status;
    res.rawUpstream = r.headers.get('x-upstream'); // ตามที่ได้รับ ไม่แต่งเอง (5.3)
    res.upstream = answeredUpstream(res.rawUpstream);
    res.requestId = r.headers.get('x-request-id');
    const text = await r.text(); // still under the 60 s timer
    if (r.status !== 200) {
      res.error = `HTTP ${r.status}${text ? `: ${text.slice(0, 200)}` : ''}`;
      return res;
    }
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      res.error = 'response body is not JSON';
      return res;
    }
    const parsed = parseCompletion(json);
    res.raw = parsed.raw;
    res.finishReason = parsed.finish_reason;
    res.answer = parsed.answer;
    if (parsed.answer === null) {
      res.error =
        parsed.finish_reason === 'length' ? 'answer cut at max_tokens (finish_reason=length)' : 'answer not parseable (JSON / total / logprobs)';
      return res;
    }
    res.ok = true;
    return res;
  } catch (e) {
    res.error = ctrl.signal.aborted ? `timeout after ${(opts.timeoutMs ?? REQUEST_TIMEOUT_MS) / 1000} s` : `connect error: ${errText(e)}`;
    return res;
  } finally {
    clearTimeout(timer);
  }
}

// ───────────────────────────── DB pool ─────────────────────────────

interface Runtime {
  pool: PoolLike | null;
  started: boolean;
  stopping: boolean;
  /** claims blocked (reset in progress) */
  hold: number;
  /** bumped by reset → in-flight items stop retrying */
  generation: number;
  inflight: number;
  workers: Promise<void>[];
  processed: number;
  lastError: string | null;
}

const G = globalThis as unknown as { __receiptrushDispatcher?: Runtime };
const rt: Runtime = (G.__receiptrushDispatcher ??= {
  pool: null,
  started: false,
  stopping: false,
  hold: 0,
  generation: 0,
  inflight: 0,
  workers: [],
  processed: 0,
  lastError: null,
});

/** Lazily makes a `pg` Pool from DATABASE_URL unless one was given to setPool()/ensureDispatcherStarted() */
export function setPool(pool: PoolLike): void {
  rt.pool = pool;
}

export function getPool(): PoolLike {
  if (rt.pool) return rt.pool;
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Pool } = require('pg');
  rt.pool = new Pool({ connectionString: process.env.DATABASE_URL, max: Number(process.env.PG_POOL_MAX ?? 20) }) as PoolLike;
  return rt.pool;
}

async function tx<T>(pool: PoolLike, fn: (c: ClientLike) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('BEGIN');
    const out = await fn(c);
    await c.query('COMMIT');
    return out;
  } catch (e) {
    await c.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    c.release();
  }
}

// ───────────────────────────── claim (6.3 + lease recovery 6.4) ─────────────────────────────

export interface ClaimedItem {
  id: string;
  filename: string;
  file_path: string | null;
  urgent: boolean;
  seq: number;
  attempts: number;
  recovered: boolean;
}

const ITEM_COLS = 'id, filename, file_path, urgent, seq, attempts';

/**
 * One claim transaction. Returns null when paused or nothing is waiting.
 * The single dispatcher_state row is locked FOR UPDATE so seq/lane decisions are serial across workers and processes.
 */
export async function claimNext(pool: PoolLike = getPool()): Promise<ClaimedItem | null | 'paused'> {
  return tx(pool, async (c) => {
    const st = await c.query('SELECT paused, consecutive_urgent, next_seq FROM dispatcher_state WHERE id = 1 FOR UPDATE');
    if (st.rows.length === 0) {
      await c.query('INSERT INTO dispatcher_state (id) VALUES (1) ON CONFLICT DO NOTHING');
      return null;
    }
    const s = st.rows[0];
    if (s.paused) return 'paused';

    // 6.4 recovery: PROCESSING whose lease ran out (web restarted) · keeps seq + attempts, not a new G4 pick
    const stale = await c.query(
      `SELECT ${ITEM_COLS} FROM items WHERE status = 'PROCESSING' AND lease_until < now()
       ORDER BY seq NULLS LAST, created_at, enqueue_order FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    if (stale.rows.length > 0) {
      const it = stale.rows[0];
      await c.query(`UPDATE items SET lease_until = now() + make_interval(secs => $2) WHERE id = $1`, [it.id, LEASE_SECONDS]);
      return { ...it, seq: Number(it.seq), attempts: Number(it.attempts), recovered: true } as ClaimedItem;
    }

    const w = await c.query(
      `SELECT EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND urgent = false) AS normal,
              EXISTS (SELECT 1 FROM items WHERE status = 'QUEUED' AND urgent = true)  AS urgent`,
    );
    let lane = chooseLane({
      consecutiveUrgent: Number(s.consecutive_urgent),
      normalWaiting: Boolean(w.rows[0].normal),
      urgentWaiting: Boolean(w.rows[0].urgent),
    });
    while (lane !== null) {
      const pick = await c.query(
        `SELECT ${ITEM_COLS} FROM items WHERE status = 'QUEUED' AND urgent = $1
         ORDER BY created_at, enqueue_order, id FOR UPDATE SKIP LOCKED LIMIT 1`,
        [lane === 'urgent'],
      );
      if (pick.rows.length > 0) {
        const it = pick.rows[0];
        const seq = Number(s.next_seq);
        const cu = nextConsecutiveUrgent(lane, Number(s.consecutive_urgent));
        await c.query(
          `UPDATE items SET status = 'PROCESSING', seq = COALESCE(seq, $2), picked_at = now(),
                  lease_until = now() + make_interval(secs => $3)
           WHERE id = $1`,
          [it.id, seq, LEASE_SECONDS],
        );
        await c.query('UPDATE dispatcher_state SET next_seq = next_seq + 1, consecutive_urgent = $1 WHERE id = 1', [cu]);
        return { ...it, seq: it.seq === null ? seq : Number(it.seq), attempts: Number(it.attempts), recovered: false } as ClaimedItem;
      }
      // every row of that lane is locked by someone else (SKIP LOCKED) → try the other lane once
      lane = lane === 'urgent' && w.rows[0].normal ? 'normal' : null;
    }
    return null;
  });
}

// ───────────────────────────── process one item (6.4) ─────────────────────────────

const sleep = (msec: number) => new Promise<void>((r) => setTimeout(r, msec));
function errText(e: unknown): string {
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  const cause = err?.cause?.code ?? err?.cause?.message;
  return `${err?.message ?? String(e)}${cause ? ` (${cause})` : ''}`;
}

async function finishError(pool: PoolLike, id: string, error: string | null, last?: AttemptResult): Promise<void> {
  await pool.query(
    `UPDATE items SET status = 'ERROR', original_status = 'ERROR', finished_at = now(), lease_until = NULL,
            last_error = $2, upstream = COALESCE($3, upstream), request_id = COALESCE($4, request_id),
            raw = COALESCE($5::jsonb, raw), finish_reason = COALESCE($6, finish_reason)
     WHERE id = $1 AND status = 'PROCESSING'`,
    [id, error, last?.upstream ?? null, last?.requestId ?? null, last?.raw ? JSON.stringify(last.raw) : null, last?.finishReason ?? null],
  );
}

async function finishOk(pool: PoolLike, id: string, r: AttemptResult): Promise<Status> {
  const a = r.answer as Answer;
  const status = evaluateStatus(a);
  await pool.query(
    `UPDATE items SET status = $2, original_status = $2, total = $3::numeric, n_items = $4, sum_items = $5::numeric,
            conf_pct = $6, raw = $7::jsonb, parsed_items = $8::jsonb, finish_reason = $9,
            upstream = $10, request_id = $11, last_error = NULL, finished_at = now(), lease_until = NULL
     WHERE id = $1 AND status = 'PROCESSING'`,
    [
      id,
      status,
      a.total === null ? null : a.total.toString(),
      a.n_items,
      a.sum_items.toString(),
      a.conf_pct,
      JSON.stringify(r.raw),
      JSON.stringify(parsedItems(r.raw?.text ?? '') ?? []),
      r.finishReason,
      r.upstream,
      r.requestId,
    ],
  );
  return status;
}

/**
 * Sends a claimed item until it succeeds or reaches 3 sends (G5).
 * attempts += 1 before each send (first = 1) and X-Attempt = attempts · seq never changes.
 */
export async function processItem(
  item: ClaimedItem,
  pool: PoolLike = getPool(),
  opts: { fetchImpl?: typeof fetch; retryDelayMs?: number; timeoutMs?: number; baseUrl?: string } = {},
): Promise<'done' | 'abandoned'> {
  const gen = rt.generation;
  let attempts = item.attempts;
  let last: AttemptResult | undefined;
  let body: string | null = null;
  let bodyError: string | null = null;

  for (;;) {
    if (attempts >= MAX_ATTEMPTS) {
      // only reachable on lease recovery: 3 sends already started → ERROR, never a 4th
      await finishError(pool, item.id, last?.error ?? 'lease expired after attempt 3', last);
      return 'done';
    }
    const up = await pool.query(
      `UPDATE items SET attempts = attempts + 1, lease_until = now() + make_interval(secs => $2)
       WHERE id = $1 AND status = 'PROCESSING' AND attempts < $3 RETURNING attempts`,
      [item.id, LEASE_SECONDS, MAX_ATTEMPTS],
    );
    if (up.rows.length === 0) return 'abandoned'; // deleted by reset / finished elsewhere
    attempts = Number(up.rows[0].attempts);

    if (body === null && bodyError === null) {
      try {
        if (!item.file_path) throw new Error('item has no file_path');
        body = JSON.stringify(chatRequestBody(await systemPrompt(), await imageDataUrl(item.file_path)));
      } catch (e) {
        bodyError = `cannot read image: ${errText(e)}`;
      }
    }
    if (body !== null) {
      last = await sendAttempt(item, attempts, body, opts);
      if (last.httpStatus !== null) {
        const events = upstreamEvents(last.rawUpstream ?? last.upstream, last.httpStatus);
        // NGINX ตอบ 502/503/504 โดยไม่มีที่อยู่ upstream จริง (ทุกตัวล่ม/resolve ไม่ได้) → ถือว่าคำขอล่าสุดของทุก upstream ล้มเหลว
        const allFailed = events.length === 0 && [502, 503, 504].includes(last.httpStatus);
        await (allFailed ? markAllUpstreamsFailed(pool) : recordUpstreams(pool, events)).catch((e) =>
          console.warn(`[dispatcher] upstream_stats: ${errText(e)}`),
        );
      }
    } else {
      last = { ok: false, httpStatus: null, upstream: null, requestId: null, error: bodyError, answer: null, raw: null, finishReason: null };
    }

    if (last.ok) {
      await finishOk(pool, item.id, last);
      return 'done';
    }
    if (attempts >= MAX_ATTEMPTS) {
      await finishError(pool, item.id, last.error, last);
      return 'done';
    }
    await pool.query(
      `UPDATE items SET last_error = $2, upstream = COALESCE($3, upstream), request_id = COALESCE($4, request_id)
       WHERE id = $1 AND status = 'PROCESSING'`,
      [item.id, last.error, last.upstream, last.requestId],
    );
    if (rt.generation !== gen) return 'abandoned'; // test reset: finish the request in flight, no new sends
    await sleep(opts.retryDelayMs ?? RETRY_DELAY_MS);
    if (rt.generation !== gen) return 'abandoned';
  }
}

// ───────────────────────────── worker loop · lifecycle ─────────────────────────────

async function workerLoop(idx: number, pool: PoolLike): Promise<void> {
  while (!rt.stopping) {
    if (rt.hold > 0) {
      await sleep(IDLE_SLEEP_MS);
      continue;
    }
    let item: ClaimedItem | null | 'paused' = null;
    rt.inflight++;
    try {
      item = await claimNext(pool);
      if (item && item !== 'paused') {
        await processItem(item, pool);
        rt.processed++;
      }
    } catch (e) {
      rt.lastError = errText(e);
      console.error(`[dispatcher] worker ${idx}: ${rt.lastError}`);
      item = null;
      await sleep(1_000);
    } finally {
      rt.inflight--;
    }
    if (!item || item === 'paused') await sleep(IDLE_SLEEP_MS);
  }
}

export interface DispatcherStatus {
  started: boolean;
  workers: number;
  inflight: number;
  processed: number;
  lastError: string | null;
}

export function getDispatcherStatus(): DispatcherStatus {
  return { started: rt.started, workers: rt.workers.length, inflight: rt.inflight, processed: rt.processed, lastError: rt.lastError };
}

/**
 * Starts the workers once per process (idempotent · survives Next.js hot reload via globalThis).
 * DISPATCHER_ENABLED=0 disables it (e.g. during `next build`).
 */
export function ensureDispatcherStarted(opts: { pool?: PoolLike; workers?: number } = {}): DispatcherStatus {
  if (opts.pool) rt.pool = opts.pool;
  if (rt.started || process.env.DISPATCHER_ENABLED === '0') return getDispatcherStatus();
  rt.started = true;
  rt.stopping = false;
  const pool = getPool();
  const n = Math.max(1, Math.floor(opts.workers ?? (Number(process.env.DISPATCHER_WORKERS) || DEFAULT_WORKERS)));
  seedUpstreams(pool).catch((e) => console.warn(`[dispatcher] seed upstream_stats: ${errText(e)}`));
  for (let i = 0; i < n; i++) rt.workers.push(workerLoop(i, pool));
  console.log(`[dispatcher] started ${n} workers · AI_MODE=${process.env.AI_MODE ?? 'mock'} · AI_BASE_URL=${process.env.AI_BASE_URL ?? 'http://nginx:8080'}`);
  return getDispatcherStatus();
}

/** Stops the loops after their current item (tests / shutdown) */
export async function stopDispatcher(): Promise<void> {
  rt.stopping = true;
  await Promise.all(rt.workers);
  rt.workers = [];
  rt.started = false;
  rt.stopping = false;
}

/** POST /api/test/dispatcher {"paused": bool} · items already picked are sent until done */
export async function setPaused(paused: boolean, db: Queryable = getPool()): Promise<void> {
  await db.query('UPDATE dispatcher_state SET paused = $1 WHERE id = 1', [paused]);
}

/**
 * POST /api/test/reset (DESIGN 7 part 3): stop claiming · wait for requests in flight · delete overrides/items/batches ·
 * clear upstream_stats · paused = false · next_seq = 1 (first item after reset gets data-seq 1) · consecutive_urgent = 0.
 * Accounts are kept.
 */
export async function resetForTest(pool: PoolLike = getPool(), waitMs = REQUEST_TIMEOUT_MS + 5_000): Promise<void> {
  rt.hold++;
  rt.generation++;
  try {
    const until = Date.now() + waitMs;
    while (rt.inflight > 0 && Date.now() < until) await sleep(50);
    await tx(pool, async (c) => {
      await c.query('SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE'); // waits for any claim in another process
      await c.query('DELETE FROM overrides');
      await c.query('DELETE FROM items');
      await c.query('DELETE FROM batches');
      await c.query('DELETE FROM upstream_stats');
      await c.query(
        `INSERT INTO dispatcher_state (id, paused, consecutive_urgent, next_seq) VALUES (1, false, 0, 1)
         ON CONFLICT (id) DO UPDATE SET paused = false, consecutive_urgent = 0, next_seq = 1`,
      );
    });
    await seedUpstreams(pool);
  } finally {
    rt.hold--;
  }
}
