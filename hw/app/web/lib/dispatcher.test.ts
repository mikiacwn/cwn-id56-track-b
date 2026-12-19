// Unit tests for dispatcher.ts · G4 4:1 order + data-seq · G6 429 Retry-After · G3 · G5 X-Attempt / retries · X-Upstream telemetry
// Run: npx vitest run lib/dispatcher.test.ts   (from web/)
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  admitBatch,
  chatRequestBody,
  checkUrgentBatch,
  chooseLane,
  nextConsecutiveUrgent,
  parseUpstreams,
  planOrder,
  processItem,
  queueDecision,
  sendAttempt,
  upstreamEvents,
  upstreamState,
  type ClaimedItem,
  type PoolLike,
  type QueuedLike,
} from './dispatcher';

// ───────── helpers ─────────
const q = (spec: string): QueuedLike[] => {
  let u = 0;
  let n = 0;
  return [...spec].map((ch) => (ch === 'U' ? { id: `u${++u}`, urgent: true } : { id: `n${++n}`, urgent: false }));
};
const lanes = (picked: QueuedLike[]) => picked.map((p) => (p.urgent ? 'U' : 'N')).join('');

describe('G4 · chooseLane (DESIGN 6.3)', () => {
  it('urgent streak 3 → next may be urgent', () => {
    expect(chooseLane({ consecutiveUrgent: 3, normalWaiting: true, urgentWaiting: true })).toBe('urgent');
  });
  it('urgent streak 4 with normal waiting → next must be normal', () => {
    expect(chooseLane({ consecutiveUrgent: 4, normalWaiting: true, urgentWaiting: true })).toBe('normal');
  });
  it('no normal waiting → urgent any number of times', () => {
    expect(chooseLane({ consecutiveUrgent: 4, normalWaiting: false, urgentWaiting: true })).toBe('urgent');
    expect(chooseLane({ consecutiveUrgent: 57, normalWaiting: false, urgentWaiting: true })).toBe('urgent');
  });
  it('urgent first, normal when no urgent, null when empty', () => {
    expect(chooseLane({ consecutiveUrgent: 0, normalWaiting: true, urgentWaiting: true })).toBe('urgent');
    expect(chooseLane({ consecutiveUrgent: 0, normalWaiting: true, urgentWaiting: false })).toBe('normal');
    expect(chooseLane({ consecutiveUrgent: 2, normalWaiting: false, urgentWaiting: false })).toBeNull();
  });
  it('counter: urgent +1 · normal resets to 0', () => {
    expect(nextConsecutiveUrgent('urgent', 3)).toBe(4);
    expect(nextConsecutiveUrgent('normal', 4)).toBe(0);
  });
});

describe('G4 · 4:1 order and data-seq (planOrder = repeated claims)', () => {
  it('10 urgent + 3 normal queued → UUUUN UUUUN UUN · seq 1..13', () => {
    const picked = planOrder([...q('NNN'), ...q('UUUUUUUUUU')]);
    expect(lanes(picked)).toBe('UUUUNUUUUNUUN');
    expect(picked.map((p) => p.seq)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  });
  it('never more than 4 urgent in a row while a normal waits', () => {
    const picked = planOrder([...q('N'.repeat(20)), ...q('U'.repeat(40))]);
    const s = lanes(picked);
    const lastNormal = s.lastIndexOf('N');
    expect(/UUUUU/.test(s.slice(0, lastNormal))).toBe(false);
    expect(s.startsWith('UUUUNUUUUN')).toBe(true);
  });
  it('only urgent queued → all urgent consecutively', () => {
    expect(lanes(planOrder(q('UUUUUUU')))).toBe('UUUUUUU');
  });
  it('within a lane the order is kept (created_at, enqueue_order)', () => {
    const picked = planOrder([...q('NN'), ...q('UUUUU')]);
    expect(picked.map((p) => p.id)).toEqual(['u1', 'u2', 'u3', 'u4', 'n1', 'u5', 'n2']);
  });
  it('streak carried from dispatcher_state: consecutive_urgent 4 → normal first', () => {
    const picked = planOrder([...q('N'), ...q('UU')], { consecutiveUrgent: 4, nextSeq: 1 });
    expect(lanes(picked)).toBe('NUU');
  });
  it('after reset next_seq = 1 → first pick gets data-seq 1', () => {
    expect(planOrder(q('N'), { consecutiveUrgent: 0, nextSeq: 1 })[0].seq).toBe(1);
  });
});

describe('G6 · 429 + Retry-After (DESIGN 6.2)', () => {
  it('P + n = 199 / 200 → accepted', () => {
    expect(queueDecision(190, 9).ok).toBe(true);
    expect(queueDecision(170, 30).ok).toBe(true);
  });
  it('P + n = 201 → 429 Retry-After 60', () => {
    const d = queueDecision(171, 30);
    expect(d).toMatchObject({ ok: false, httpStatus: 429, retryAfter: 60, headers: { 'Retry-After': '60' } });
    if (!d.ok) expect(d.message).toBe('ตอนนี้คิวเต็ม ลองใหม่ในอีก 1 นาที');
  });
  it('P + n = 208 → 60 · 209 → 120 · 400 → 1500', () => {
    expect(queueDecision(200, 8)).toMatchObject({ retryAfter: 60 });
    expect(queueDecision(200, 9)).toMatchObject({ retryAfter: 120, headers: { 'Retry-After': '120' } });
    const d = queueDecision(370, 30);
    expect(d).toMatchObject({ retryAfter: 1500 });
    if (!d.ok) expect(d.message).toBe('ตอนนี้คิวเต็ม ลองใหม่ในอีก 25 นาที');
  });

  function fakeClient(p: number) {
    const sql: string[] = [];
    return {
      sql,
      async query(text: string, params?: unknown[]) {
        sql.push(params ? `${text} ${JSON.stringify(params)}` : text);
        if (/count\(\*\)/.test(text)) return { rows: [{ p }], rowCount: 1 };
        return { rows: [], rowCount: 0 };
      },
    };
  }
  it('normal batch: advisory lock 56 then counts P → 429', async () => {
    const c = fakeClient(195);
    const d = await admitBatch(c, { urgent: false, n: 6 });
    expect(d).toMatchObject({ ok: false, httpStatus: 429, retryAfter: 60 });
    expect(c.sql[0]).toBe('SELECT pg_advisory_xact_lock($1) [56]');
    expect(c.sql[1]).toMatch(/urgent = false AND status IN \('QUEUED','PROCESSING'\)/);
  });
  it('urgent batch is not counted and never 429', async () => {
    const c = fakeClient(10_000);
    expect(await admitBatch(c, { urgent: true, n: 5 })).toEqual({ ok: true, pending: null });
    expect(c.sql.some((s) => /count/.test(s))).toBe(false);
  });
});

describe('G3 · urgent batch ≤ 5', () => {
  it('4 / 5 accepted · 6 → 400', () => {
    expect(checkUrgentBatch(true, 4).ok).toBe(true);
    expect(checkUrgentBatch(true, 5).ok).toBe(true);
    expect(checkUrgentBatch(true, 6)).toMatchObject({ ok: false, httpStatus: 400, message: 'ชุดด่วนไม่เกิน 5 ใบ' });
    expect(checkUrgentBatch(false, 30).ok).toBe(true);
  });
});

// ───────── fake OpenAI chat completions (same shape as mock-ai) ─────────
function completion(total: string | null, prices: string[], finish = 'stop') {
  const content = JSON.stringify({ items: prices.map((p, i) => ({ name: `x${i}`, qty: '1', price: p })), total });
  const head = content.slice(0, content.lastIndexOf('"total":') + '"total": '.length - 1);
  const tokens =
    total === null
      ? [{ token: content, logprob: 0 }]
      : [
          { token: head + '"', logprob: 0 },
          { token: total, logprob: Math.log(0.905) },
          { token: '"}', logprob: 0 },
        ];
  if (tokens.map((t) => t.token).join('') !== content) throw new Error('bad fake tokens');
  return {
    id: 'chatcmpl-x',
    choices: [{ index: 0, finish_reason: finish, message: { role: 'assistant', content }, logprobs: { content: tokens } }],
    usage: { prompt_tokens: 10, completion_tokens: 12, total_tokens: 22 },
  };
}

type Call = { url: string; headers: Record<string, string>; body: any };
function fakeFetch(replies: Array<{ status: number; body?: unknown; upstream?: string } | 'throw'>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: any) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r === 'throw') throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } } as any);
    return new Response(r.body === undefined ? 'boom' : JSON.stringify(r.body), {
      status: r.status,
      headers: { 'X-Upstream': r.upstream ?? '172.18.0.5:8001', 'X-Request-Id': `rid${calls.length}` },
    });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('5.2 request · sendAttempt', () => {
  it('stream false · logprobs · Bearer · X-Attempt · X-Item-Filename percent-encoded', async () => {
    process.env.AI_API_KEY = 'k-test';
    const f = fakeFetch([{ status: 200, body: completion('21000', ['10500', '10500']) }]);
    const body = JSON.stringify(chatRequestBody('sys', 'data:image/png;base64,AA=='));
    const r = await sendAttempt({ id: 'id-1', filename: 'i2_s21000_t21000 ก.jpg' }, 2, body, { fetchImpl: f.impl, baseUrl: 'http://nginx:8080/' });
    expect(r.ok).toBe(true);
    expect(f.calls[0].url).toBe('http://nginx:8080/v1/chat/completions');
    expect(f.calls[0].headers).toMatchObject({
      Authorization: 'Bearer k-test',
      'X-Attempt': '2',
      'X-Item-Id': 'id-1',
      'X-Item-Filename': encodeURIComponent('i2_s21000_t21000 ก.jpg'),
    });
    expect(f.calls[0].body).toMatchObject({ model: 'receiptrush', temperature: 0, max_tokens: 512, logprobs: true, top_logprobs: 1, stream: false });
    expect(r.answer).toEqual({ total: 21000n, n_items: 2, sum_items: 21000n, conf_pct: 90 });
    expect(r.upstream).toBe('172.18.0.5:8001');
    expect(r.requestId).toBe('rid1');
  });
  it('HTTP 500 · connect error · length cut · timeout are failures', async () => {
    const body = '{}';
    const it1 = { id: 'a', filename: 'poison.jpg' };
    expect((await sendAttempt(it1, 1, body, { fetchImpl: fakeFetch([{ status: 500 }]).impl })).ok).toBe(false);
    const conn = await sendAttempt(it1, 1, body, { fetchImpl: fakeFetch(['throw']).impl });
    expect(conn.ok).toBe(false);
    expect(conn.error).toMatch(/connect error/);
    const cut = await sendAttempt(it1, 1, body, { fetchImpl: fakeFetch([{ status: 200, body: completion('5', ['5'], 'length') }]).impl });
    expect(cut.ok).toBe(false);
    const slow = (async (_u: string, init: any) =>
      new Promise((_, rej) => init.signal.addEventListener('abort', () => rej(new Error('aborted'))))) as unknown as typeof fetch;
    const t = await sendAttempt(it1, 1, body, { fetchImpl: slow, timeoutMs: 30 });
    expect(t.ok).toBe(false);
    expect(t.error).toMatch(/timeout/);
  });
});

// ───────── G5 · processItem against an in-memory items row ─────────
function fakePool(row: { attempts: number }) {
  const log: Array<{ kind: string; params: unknown[] }> = [];
  const pool: PoolLike = {
    async query(text: string, params: unknown[] = []) {
      if (/SET attempts = attempts \+ 1/.test(text)) {
        if (row.attempts >= 3) return { rows: [], rowCount: 0 };
        row.attempts += 1;
        log.push({ kind: 'attempt', params: [row.attempts] });
        return { rows: [{ attempts: row.attempts }], rowCount: 1 };
      }
      if (/INSERT INTO upstream_stats/.test(text)) log.push({ kind: 'upstream', params });
      else if (/status = 'ERROR'/.test(text)) log.push({ kind: 'error', params });
      else if (/original_status = \$2/.test(text)) log.push({ kind: 'ok', params });
      else if (/SET last_error/.test(text)) log.push({ kind: 'retry', params });
      return { rows: [], rowCount: 1 };
    },
    async connect() {
      throw new Error('not used');
    },
  };
  return { pool, log };
}

describe('G5 · retry ≤ 3 with X-Attempt (DESIGN 6.4)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'b07-'));
  const file = join(dir, 'r.jpg');
  writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]));
  const item = (name: string, attempts = 0): ClaimedItem => ({ id: 'it', filename: name, file_path: file, urgent: false, seq: 7, attempts, recovered: false });
  const ok = { status: 200, body: completion('600000', ['300000', '300000']) };

  it('success first time → attempts 1 · status from rules.ts (R1 → WARN)', async () => {
    const { pool, log } = fakePool({ attempts: 0 });
    const f = fakeFetch([ok]);
    await processItem(item('i2_s600000_t600000.jpg'), pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(f.calls.map((c) => c.headers['X-Attempt'])).toEqual(['1']);
    const done = log.find((l) => l.kind === 'ok')!;
    expect(done.params.slice(1, 6)).toEqual(['WARN', '600000', 2, '600000', 90]);
    expect(f.calls[0].body.messages[1].content[0].image_url.url).toMatch(/^data:image\/jpeg;base64,/);
  });
  it('fail2: 500, 500, then OK → X-Attempt 1,2,3 and a normal result', async () => {
    const { pool, log } = fakePool({ attempts: 0 });
    const f = fakeFetch([{ status: 500 }, { status: 500 }, ok]);
    await processItem(item('i2_s600000_t600000_fail2.jpg'), pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(f.calls.map((c) => c.headers['X-Attempt'])).toEqual(['1', '2', '3']);
    expect(log.filter((l) => l.kind === 'retry')).toHaveLength(2);
    expect(log.some((l) => l.kind === 'ok')).toBe(true);
    expect(log.some((l) => l.kind === 'error')).toBe(false);
  });
  it('3 failures → ERROR, no 4th send', async () => {
    const row = { attempts: 0 };
    const { pool, log } = fakePool(row);
    const f = fakeFetch([{ status: 500 }]);
    await processItem(item('poison.jpg'), pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(f.calls).toHaveLength(3);
    expect(row.attempts).toBe(3);
    expect(log.filter((l) => l.kind === 'error')).toHaveLength(1);
  });
  it('lease recovery with attempts 3 → ERROR without sending', async () => {
    const { pool, log } = fakePool({ attempts: 3 });
    const f = fakeFetch([ok]);
    await processItem({ ...item('x.jpg', 3), recovered: true }, pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(f.calls).toHaveLength(0);
    expect(log.map((l) => l.kind)).toEqual(['error']);
  });
  it('lease recovery with attempts 1 → continues at X-Attempt 2', async () => {
    const { pool } = fakePool({ attempts: 1 });
    const f = fakeFetch([ok]);
    await processItem({ ...item('x.jpg', 1), recovered: true }, pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(f.calls.map((c) => c.headers['X-Attempt'])).toEqual(['2']);
  });
  it('records X-Upstream for telemetry (failover: first address failed, last one answered)', async () => {
    const { pool, log } = fakePool({ attempts: 0 });
    const f = fakeFetch([{ ...ok, upstream: '172.18.0.6:8002, 172.18.0.5:8001' }]);
    await processItem(item('a.jpg'), pool, { fetchImpl: f.impl, retryDelayMs: 0 });
    expect(log.filter((l) => l.kind === 'upstream').map((l) => l.params)).toEqual([
      ['172.18.0.6:8002', 0, false],
      ['172.18.0.5:8001', 1, true],
    ]);
    // data-upstream = ที่อยู่เดียวของ upstream ที่ตอบจริง (ที่อยู่สุดท้าย) · telemetry ยังนับทุกที่อยู่ที่ลอง (TC-FO-1)
    expect(log.find((l) => l.kind === 'ok')!.params[9]).toBe('172.18.0.5:8001');
  });
});

describe('6.5 · X-Upstream and data-state', () => {
  it('parses $upstream_addr lists', () => {
    expect(parseUpstreams('10.0.0.2:8001')).toEqual(['10.0.0.2:8001']);
    expect(parseUpstreams('10.0.0.3:8002, 10.0.0.2:8001')).toEqual(['10.0.0.3:8002', '10.0.0.2:8001']);
    expect(parseUpstreams('10.0.0.3:8002 : 10.0.0.2:8001')).toEqual(['10.0.0.3:8002', '10.0.0.2:8001']);
    expect(parseUpstreams(null)).toEqual([]);
  });
  it('500 from upstream counts as a response that failed · 502 from NGINX counts nothing', () => {
    expect(upstreamEvents('a:1', 500)).toEqual([{ upstream: 'a:1', responded: true, ok: false }]);
    expect(upstreamEvents('a:1, b:2', 502)).toEqual([
      { upstream: 'a:1', responded: false, ok: false },
      { upstream: 'b:2', responded: false, ok: false },
    ]);
  });
  it('down when last request failed, or silent 30 s while another answered', () => {
    const now = Date.parse('2026-12-18T10:00:00Z');
    const a = { upstream: 'a', response_count: 5, last_response_at: new Date(now - 1_000), last_ok: true };
    const b = { upstream: 'b', response_count: 5, last_response_at: new Date(now - 31_000), last_ok: true };
    const c = { upstream: 'c', response_count: 5, last_response_at: new Date(now - 1_000), last_ok: false };
    expect(upstreamState(a, [a, b], now)).toBe('up');
    expect(upstreamState(b, [a, b], now)).toBe('down');
    expect(upstreamState(c, [a, c], now)).toBe('down');
    const fresh = { upstream: 'x', response_count: 0, last_response_at: null, last_ok: null };
    const fresh2 = { ...fresh, upstream: 'y' };
    expect(upstreamState(fresh, [fresh, fresh2], now)).toBe('up');
  });
});
