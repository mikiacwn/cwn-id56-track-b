// web/app/api/_lib/queries.ts — query ที่ใช้ร่วมกันระหว่าง API routes และหน้าเว็บ (B08)
// หน้าเว็บ (B09) เรียกฟังก์ชันเหล่านี้ตรงจาก Server Component ได้ เพื่อให้ตัวเลขตรงกับ API เสมอ
import { lookup } from 'node:dns/promises';
import type { PoolClient } from 'pg';
import { HttpError, query, tx } from './db';
import { money } from './http';
import type { Session } from './session';
import {
  REPORT_CSV_HEADER,
  bangkokDate,
  bangkokDayRange,
  canOverride,
  checkOverride,
  reportRow,
  type ReportRow,
  type StatusCounts,
} from '../../../lib/rules';

// ───────────────────────── /results ─────────────────────────

export interface OverrideEntry {
  reviewer: string;
  old_status: string;
  new_status: string;
  reason: string;
  created_at: string;
}

export interface ResultRow {
  id: string;
  batch_id: string;
  filename: string; // data-item
  unit: string | null; // data-unit
  urgent: boolean; // data-urgent
  status: string; // data-status
  original_status: string | null; // data-original-status
  seq: number | null; // data-seq (null = ยังไม่ถูกหยิบ → แสดงค่าว่าง)
  attempts: number; // data-attempts
  upstream: string | null; // data-upstream
  request_id: string | null; // data-request-id
  total: string | null; // data-total (ตัวเลขจำนวนเต็มเป็นข้อความ · null = อ่านไม่ได้)
  n_items: number | null; // data-n-items
  sum_items: string | null; // data-sum-items
  conf_pct: number | null; // data-conf-pct
  parsed_items: unknown; // FR-19 รายการ name qty price
  raw_text: string | null; // FR-19 raw.text
  finish_reason: string | null;
  last_error: string | null;
  created_at: string;
  finished_at: string | null;
  overrides: OverrideEntry[]; // FR-20 ประวัติการแก้ เรียงเก่า → ใหม่
}

/** G12: staff เห็นเฉพาะแผนกตัวเอง · reviewer เห็นทุกแผนก · admin ไม่เห็นใบเสร็จ (คืน []) · ใหม่อยู่บน ไม่แบ่งหน้า */
export async function listResults(s: Session): Promise<ResultRow[]> {
  if (s.role === 'admin') return [];
  const params: unknown[] = [];
  let where = '';
  if (s.role === 'staff') {
    params.push(s.unit);
    where = 'WHERE i.unit = $1';
  }
  const rows = await query(
    `SELECT i.id, i.batch_id, i.filename, i.unit, i.urgent, i.status, i.original_status, i.seq, i.attempts,
            i.upstream, i.request_id, i.total::text AS total, i.n_items, i.sum_items::text AS sum_items, i.conf_pct,
            i.parsed_items, i.raw->>'text' AS raw_text, i.finish_reason, i.last_error, i.created_at, i.finished_at,
            COALESCE((SELECT json_agg(json_build_object(
                        'reviewer', u.username, 'old_status', o.old_status, 'new_status', o.new_status,
                        'reason', o.reason, 'created_at', o.created_at) ORDER BY o.created_at, o.id)
                      FROM overrides o JOIN users u ON u.id = o.reviewer_id
                      WHERE o.item_id = i.id), '[]'::json) AS overrides
       FROM items i
       ${where}
      ORDER BY i.created_at DESC, i.enqueue_order ASC`,
    params,
  );
  return rows.map((r: any) => ({
    id: r.id,
    batch_id: r.batch_id,
    filename: r.filename,
    unit: r.unit,
    urgent: r.urgent === true,
    status: r.status,
    original_status: r.original_status,
    seq: r.seq,
    attempts: r.attempts,
    upstream: r.upstream,
    request_id: r.request_id,
    total: money(r.total),
    n_items: r.n_items,
    sum_items: money(r.sum_items),
    conf_pct: r.conf_pct,
    parsed_items: r.parsed_items,
    raw_text: r.raw_text,
    finish_reason: r.finish_reason,
    last_error: r.last_error,
    created_at: new Date(r.created_at).toISOString(),
    finished_at: r.finished_at ? new Date(r.finished_at).toISOString() : null,
    overrides: r.overrides ?? [],
  }));
}

// ───────────────────────── G8 แก้ผล ─────────────────────────

/** แก้สถานะ 1 รายการ · ตรวจ role/สถานะ/เหตุผลด้วย checkOverride ของ rules.ts · original_status ไม่เปลี่ยน */
export async function overrideItem(s: Session, itemId: string, newStatus: string, reason: unknown) {
  // ตรวจ role ก่อนหาแถว → บทบาทอื่นได้ 403 เสมอ
  if (!canOverride(s.role)) throw new HttpError(403, 'ไม่มีสิทธิ์แก้ผล');
  if (!/^[0-9a-f-]{36}$/i.test(itemId)) throw new HttpError(404, 'ไม่พบรายการ');
  return tx(async (c) => {
    const r = await c.query(`SELECT id, status, original_status FROM items WHERE id = $1 FOR UPDATE`, [itemId]);
    if (r.rowCount === 0) throw new HttpError(404, 'ไม่พบรายการ');
    const cur = r.rows[0];
    const chk = checkOverride({ role: s.role, currentStatus: cur.status, newStatus, reason });
    if (!chk.ok) throw new HttpError(chk.httpStatus, chk.message);
    const why = String(reason).trim();
    await c.query(
      `INSERT INTO overrides (item_id, reviewer_id, old_status, new_status, reason) VALUES ($1, $2, $3, $4, $5)`,
      [itemId, s.uid, cur.status, newStatus, why],
    );
    await c.query(`UPDATE items SET status = $2 WHERE id = $1`, [itemId, newStatus]);
    return { id: itemId, old_status: cur.status as string, status: newStatus, original_status: cur.original_status as string | null };
  });
}

// ───────────────────────── G9 · G10 · G11 รายงาน ─────────────────────────

export const REPORT_UNITS = ['U1', 'U2'] as const;
const FINAL = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'];

export interface ReportUnitRow extends ReportRow {
  unit: string;
}

export function todayBangkok(): string {
  return bangkokDate(Date.now());
}

/** ค่า date จาก query ('' หรือไม่ส่ง = วันนี้ Asia/Bangkok) · ผิดรูป → HttpError 400 */
export function parseReportDate(v: string | null | undefined): string {
  const d = (v ?? '').trim();
  if (!d) return todayBangkok();
  try {
    bangkokDayRange(d);
  } catch {
    throw new HttpError(400, 'วันที่ต้องเป็นรูปแบบ YYYY-MM-DD');
  }
  return d;
}

/**
 * แถวรายงานของวัน (สถานะปัจจุบันหลังแก้ · วันของรายการ = created_at ตามเวลา Asia/Bangkok)
 * ทุกแผนกมีแถวแม้ไม่มีรายการ (NA) · query เดียวนี้ใช้ทั้ง report-row และ CSV
 */
export async function reportRows(date: string): Promise<ReportUnitRow[]> {
  const { start, end } = bangkokDayRange(date);
  const rows = await query<{ unit: string | null; status: string; n: string }>(
    `SELECT unit, status, count(*)::text AS n
       FROM items
      WHERE created_at >= $1 AND created_at < $2 AND status = ANY($3::text[])
      GROUP BY unit, status`,
    [start, end, FINAL],
  );
  const counts = new Map<string, StatusCounts>();
  const get = (u: string) => {
    let c = counts.get(u);
    if (!c) counts.set(u, (c = { ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 }));
    return c;
  };
  for (const u of REPORT_UNITS) get(u);
  for (const r of rows) {
    const c = get(r.unit ?? '-');
    const k = r.status.toLowerCase() as keyof StatusCounts;
    if (k in c) c[k] += Number(r.n);
  }
  return [...counts.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([unit, c]) => ({ unit, ...reportRow(c) }));
}

/** G11: CSV จากแถวเดียวกับ report-row · คอลัมน์ date,unit,total,ok,warn,alert,invalid,error,ok_rate */
export function reportCsv(date: string, rows: ReportUnitRow[]): string {
  const lines = [REPORT_CSV_HEADER];
  for (const r of rows) {
    lines.push([date, r.unit, r.total, r.ok, r.warn, r.alert, r.invalid, r.error, r.ok_rate].join(','));
  }
  return lines.join('\n') + '\n';
}

export function csvResponse(date: string, csv: string): Response {
  return new Response(csv, {
    status: 200,
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="report-${date}.csv"`,
      'cache-control': 'no-store',
    },
  });
}

// ───────────────────────── /telemetry ─────────────────────────

/** P ของ G6 (query เดียวกับ POST /api/batches) */
export const PENDING_SQL = `SELECT count(*)::int AS p FROM items WHERE urgent = false AND status IN ('QUEUED','PROCESSING')`;

export async function pendingNormal(c?: PoolClient): Promise<number> {
  const r = c ? (await c.query(PENDING_SQL)).rows : await query(PENDING_SQL);
  return Number(r[0]?.p ?? 0);
}

export interface UpstreamRow {
  upstream: string; // data-upstream
  state: 'up' | 'down'; // data-state
  count: number; // data-count
  last_response_at: string | null;
  last_ok: boolean | null;
}

/** แถวตั้งต้น (DESIGN 6.5): ตั้งด้วย UPSTREAMS (คั่นจุลภาค) หรือค่าตาม AI_MODE */
async function defaultUpstreams(): Promise<string[]> {
  const env = (process.env.UPSTREAMS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  const list = env.length
    ? env
    : process.env.AI_MODE === 'gpu'
      ? ['127.0.0.1:8001', '127.0.0.1:8002']
      : ['mock-ai-0:8001', 'mock-ai-1:8002'];
  // โหมดจำลอง: NGINX รายงาน X-Upstream เป็น IP:port จึง resolve ชื่อ container ก่อน
  return Promise.all(
    list.map(async (hp) => {
      const i = hp.lastIndexOf(':');
      const host = i > 0 ? hp.slice(0, i) : hp;
      const port = i > 0 ? hp.slice(i) : '';
      if (/^[0-9.]+$/.test(host)) return hp;
      try {
        const a = await lookup(host, { family: 4 });
        return `${a.address}${port}`;
      } catch {
        return hp;
      }
    }),
  );
}

const DOWN_AFTER_MS = 30_000;

export async function telemetry(): Promise<{ pending: number; upstreams: UpstreamRow[]; now: string }> {
  const [p, stats, base, nowRow] = await Promise.all([
    pendingNormal(),
    query(`SELECT upstream, response_count, last_response_at, last_ok FROM upstream_stats`),
    defaultUpstreams(),
    query<{ now: Date }>(`SELECT now() AS now`),
  ]);
  const now = new Date(nowRow[0].now).getTime();
  const map = new Map<string, { count: number; last: number | null; ok: boolean | null }>();
  const seen = (stats as any[]).map((r) => String(r.upstream));
  const hostOf = (hp: string) => (hp.lastIndexOf(':') > 0 ? hp.slice(0, hp.lastIndexOf(':')) : hp);
  for (const u of base) {
    // แถวตั้งต้นแสดงจนกว่าจะมีสถิติจริงของ host นั้น (กันแถวซ้ำเมื่อพอร์ต/ชื่อที่ตั้งไว้ต่างจาก X-Upstream)
    const shadowed = seen.some((x) => hostOf(x) === hostOf(u)) || (!/^[0-9.]+$/.test(hostOf(u)) && seen.length > 0);
    if (!shadowed) map.set(u, { count: 0, last: null, ok: null });
  }
  for (const r of stats as any[]) {
    map.set(r.upstream, {
      count: Number(r.response_count ?? 0),
      last: r.last_response_at ? new Date(r.last_response_at).getTime() : null,
      ok: r.last_ok ?? null,
    });
  }
  const recent = (x: { last: number | null }) => x.last !== null && now - x.last <= DOWN_AFTER_MS;
  const entries = [...map.entries()];
  const upstreams = entries
    .map(([upstream, x]) => {
      const othersRecent = entries.some(([u, y]) => u !== upstream && recent(y));
      // down: (ก) คำขอล่าสุดล้ม หรือ (ข) ไม่มีคำตอบใน 30 วินาทีล่าสุดขณะที่ upstream อื่นมี
      const down = x.ok === false || (!recent(x) && othersRecent);
      return {
        upstream,
        state: (down ? 'down' : 'up') as 'up' | 'down',
        count: x.count,
        last_response_at: x.last === null ? null : new Date(x.last).toISOString(),
        last_ok: x.ok,
      };
    })
    .sort((a, b) => a.upstream.localeCompare(b.upstream));
  return { pending: p, upstreams, now: new Date(now).toISOString() };
}
