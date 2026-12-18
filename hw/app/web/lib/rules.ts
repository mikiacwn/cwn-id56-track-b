// web/lib/rules.ts — ReceiptRush (โจทย์ 8 · แทร็ก B)
// กติกาสถานะ R1–R4 + G7 (DESIGN.md ข้อ 4.2) · ค่าคงที่ G3 · G6 · กติกาแก้ผล G8 · รายงาน G9 · G10
// ตัวเลขเส้นของ R1 · R2 · G3 · G6 อยู่ในไฟล์นี้ไฟล์เดียว เพื่อให้ BUG_MODE เปลี่ยนได้ที่เดียว (FR-18)
//
// BUG_MODE อ่านจาก process.env "ตอนเรียกฟังก์ชัน" (ไม่ cache ตอน import) · BUG_MODE=0 (หรือไม่ตั้ง) ถูกทุกข้อ
// ยอดเงินคิดด้วย BigInt ทั้งหมด · ร้อยละคิดด้วยจำนวนเต็ม (ไม่ใช้เลขทศนิยมลอยตัว)
// ไฟล์นี้เขียนแบบ "erasable TypeScript" (ไม่มี enum/namespace) จึงรันได้ทั้ง Next.js และ node --experimental-strip-types

export type Status = 'OK' | 'WARN' | 'ALERT' | 'INVALID';
export type ItemStatus = Status | 'QUEUED' | 'PROCESSING' | 'ERROR';

/** G7: INVALID > ALERT > WARN > OK */
export const RANK: Readonly<Record<Status, number>> = { OK: 0, WARN: 1, ALERT: 2, INVALID: 3 };

// ───────────────────────────── BUG_MODE ─────────────────────────────

/** 0 | 1 · อ่านใหม่ทุกครั้งที่เรียก */
export function bugMode(): 0 | 1 {
  return process.env.BUG_MODE?.trim() === '1' ? 1 : 0;
}

// ───────────────────────────── ค่าเส้น ─────────────────────────────

const R1_BASE = 500_000n;
const URGENT_BASE = 5;
/** G6 เพดานรายการปกติ QUEUED + PROCESSING (ไม่มีบั๊ก) */
export const NORMAL_QUEUE_CAP = 200;
/** G6 อัตราระบายคิวที่ใช้คิด Retry-After (รายการต่อนาที) */
export const DRAIN_PER_MINUTE = 8;
/** G8 ความยาวเหตุผลขั้นต่ำ (Unicode code point หลัง trim) */
export const OVERRIDE_REASON_MIN = 10;
/** G10 เส้นสีแดงในหน่วย 0.1 (80.0 → 800) · ต่ำกว่าเส้น = แดง */
export const RED_BELOW_TENTHS = 800;

/** R1 เส้นวงเงินต่อใบ · ปกติ 500,000 · BUG-01: BUG_MODE=1 → 500,001 (คือ T > 500,000) */
export function r1Limit(): bigint {
  return R1_BASE + BigInt(bugMode());
}

/** R2 ค่าเผื่อ · ปกติ 0 (diff×100 > T) · BUG-02: BUG_MODE=1 → 1 (diff×100 + 1 > T คือ ≥ T) */
export function r2Slack(): bigint {
  return BigInt(bugMode());
}

/** G3 ขนาดชุดด่วนสูงสุด · ปกติ 5 · BUG-03: BUG_MODE=1 → 4 */
export function urgentMax(): number {
  return URGENT_BASE - bugMode();
}

// ───────────────────────────── R1–R4 + G7 ─────────────────────────────

export type Money = bigint | number | string;

export interface AnswerLike {
  /** T · null = อ่านยอดรวมไม่ได้ */
  total: Money | null;
  /** I */
  n_items: number;
  /** S */
  sum_items: Money;
}

function toBig(v: Money): bigint {
  return typeof v === 'bigint' ? v : BigInt(v);
}

/** รายชื่อกติกาที่เข้า (ใช้แสดงเหตุ/ดีบัก) · ลำดับ R1 R2 R3 R4 */
export function matchedRules(a: AnswerLike): Array<'R1' | 'R2' | 'R3' | 'R4'> {
  const out: Array<'R1' | 'R2' | 'R3' | 'R4'> = [];
  const T = a.total === null || a.total === undefined ? null : toBig(a.total);
  const S = toBig(a.sum_items ?? 0n);
  if (T === null || T <= 0n) {
    out.push('R4');
  } else {
    if (T >= r1Limit()) out.push('R1');
    const diff = S > T ? S - T : T - S;
    if (diff * 100n + r2Slack() > T) out.push('R2'); // ต่างเกิน 1% ของ T (จำนวนเต็ม)
  }
  if (a.n_items === 0) out.push('R3');
  return out.sort();
}

const RULE_STATUS: Record<'R1' | 'R2' | 'R3' | 'R4', Status> = {
  R1: 'WARN',
  R2: 'WARN',
  R3: 'ALERT',
  R4: 'INVALID',
};

/** G7: คืนสถานะที่สำคัญที่สุด */
export function highestStatus(list: readonly Status[]): Status {
  return list.reduce<Status>((x, y) => (RANK[y] > RANK[x] ? y : x), 'OK');
}

/**
 * คิดสถานะจาก answer ด้วย R1–R4 และ G7 (DESIGN.md ข้อ 4.2) · ใช้ทั้งโหมด mock และ gpu
 * - R4: T เป็น null หรือ T ≤ 0 → INVALID (ไม่ประเมิน R1 · R2)
 * - R1: T ≥ 500,000 → WARN
 * - R2: |S − T| × 100 > T → WARN
 * - R3: I = 0 → ALERT
 */
export function evaluateStatus(a: AnswerLike): Status {
  return highestStatus(matchedRules(a).map((r) => RULE_STATUS[r]));
}

// ───────────────────────────── G3 · G6 (ค่าคงที่ใช้ที่ API ส่งชุด) ─────────────────────────────

/** ข้อความคงที่ ไม่ใบ้ถึง BUG_MODE */
export const URGENT_REJECT_MESSAGE = 'ชุดด่วนไม่เกิน 5 ใบ';

/** G3: ชุดด่วนขนาด n รับได้หรือไม่ (ชุดปกติไม่ถูกจำกัดโดยข้อนี้) */
export function urgentBatchAllowed(n: number): boolean {
  return n <= urgentMax();
}

/** G6: ชุดปกติขนาด n รับได้เมื่อ P + n ≤ 200 · ชุดด่วนไม่ต้องเรียก */
export function normalQueueAccepts(pending: number, n: number): boolean {
  return pending + n <= NORMAL_QUEUE_CAP;
}

/** G6: Retry-After (วินาที) = max(60, ⌈(P + n − 200) ÷ 8⌉ × 60) */
export function retryAfterSeconds(pending: number, n: number): number {
  const over = pending + n - NORMAL_QUEUE_CAP;
  const minutes = Math.ceil(over / DRAIN_PER_MINUTE);
  return Math.max(60, minutes * 60);
}

/** ข้อความของ 429 ใน submit-error */
export function queueFullMessage(retryAfter: number): string {
  return `ตอนนี้คิวเต็ม ลองใหม่ในอีก ${Math.ceil(retryAfter / 60)} นาที`;
}

// ───────────────────────────── G8 แก้ผล ─────────────────────────────

export const OVERRIDABLE_STATUSES: readonly Status[] = ['OK', 'WARN', 'ALERT', 'INVALID'];

/** จำนวนตัวอักษรของเหตุผล = Unicode code point หลังตัดช่องว่างหัวท้าย */
export function reasonLength(reason: string): number {
  return [...String(reason ?? '').trim()].length;
}

/** G8: เหตุผล ≥ 10 ตัวอักษร */
export function isValidOverrideReason(reason: unknown): boolean {
  return typeof reason === 'string' && reasonLength(reason) >= OVERRIDE_REASON_MIN;
}

/** G8 · G12: แก้ผลได้เฉพาะผู้ตรวจทาน (role 'reviewer') */
export function canOverride(role: string | null | undefined): boolean {
  return role === 'reviewer';
}

export type OverrideCheck = { ok: true } | { ok: false; httpStatus: 400 | 403; message: string };

/**
 * ตรวจคำขอแก้ผลครบ: role (403) · สถานะเดิมต้องแก้ได้ · สถานะใหม่ต้องเป็น OK WARN ALERT INVALID · เหตุผล ≥ 10
 * (การเก็บ original_status ผู้แก้ และเวลา เป็นหน้าที่ของ API)
 */
export function checkOverride(input: {
  role: string | null | undefined;
  currentStatus: string;
  newStatus: string;
  reason: unknown;
}): OverrideCheck {
  if (!canOverride(input.role)) return { ok: false, httpStatus: 403, message: 'ไม่มีสิทธิ์แก้ผล' };
  if (!(OVERRIDABLE_STATUSES as readonly string[]).includes(input.currentStatus))
    return { ok: false, httpStatus: 400, message: 'รายการนี้แก้ผลไม่ได้' };
  if (!(OVERRIDABLE_STATUSES as readonly string[]).includes(input.newStatus))
    return { ok: false, httpStatus: 400, message: 'สถานะใหม่ต้องเป็น OK WARN ALERT หรือ INVALID' };
  if (!isValidOverrideReason(input.reason))
    return { ok: false, httpStatus: 400, message: `เหตุผลต้องมีอย่างน้อย ${OVERRIDE_REASON_MIN} ตัวอักษร` };
  return { ok: true };
}

// ───────────────────────────── G9 · G10 รายงาน ─────────────────────────────

/**
 * G9: อัตราปกติในหน่วย 0.1 = round_half_up(ok × 1000 ÷ (ok + warn + alert)) · ตัวหาร 0 → null (NA)
 * คิดด้วยจำนวนเต็ม: ⌊(2 × ok × 1000 + d) ÷ 2d⌋
 */
export function okRateTenths(ok: number, warn: number, alert: number): number | null {
  const o = BigInt(ok);
  const d = o + BigInt(warn) + BigInt(alert);
  if (d === 0n) return null;
  return Number((2n * o * 1000n + d) / (2n * d));
}

/** แสดงผล G9: null → "NA" · 800 → "80.0" · 667 → "66.7" */
export function formatOkRate(tenths: number | null): string {
  if (tenths === null) return 'NA';
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** G10: ต่ำกว่า 80.0 (< 800) → แดง · NA ไม่แดง */
export function isRed(tenths: number | null): boolean {
  return tenths !== null && tenths < RED_BELOW_TENTHS;
}

/** ค่าของ data-alert */
export function alertLevel(tenths: number | null): 'red' | 'none' {
  return isRed(tenths) ? 'red' : 'none';
}

export interface StatusCounts {
  ok: number;
  warn: number;
  alert: number;
  invalid: number;
  error: number;
}

export interface ReportRow extends StatusCounts {
  /** ทุกสถานะสุดท้ายรวม INVALID · ERROR */
  total: number;
  ok_rate: string;
  ok_rate_tenths: number | null;
  alert_level: 'red' | 'none';
}

/** แถวรายงานรายวันของ 1 แผนก (นับจากสถานะหลังแก้) · ใช้ทั้ง report-row และ CSV (G11) */
export function reportRow(c: StatusCounts): ReportRow {
  const t = okRateTenths(c.ok, c.warn, c.alert);
  return {
    ...c,
    total: c.ok + c.warn + c.alert + c.invalid + c.error,
    ok_rate: formatOkRate(t),
    ok_rate_tenths: t,
    alert_level: alertLevel(t),
  };
}

/** นับสถานะจากรายการ (สถานะปัจจุบันหลังแก้) · QUEUED/PROCESSING ไม่นับ */
export function countStatuses(statuses: Iterable<string>): StatusCounts {
  const c: StatusCounts = { ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 };
  for (const s of statuses) {
    switch (s) {
      case 'OK': c.ok++; break;
      case 'WARN': c.warn++; break;
      case 'ALERT': c.alert++; break;
      case 'INVALID': c.invalid++; break;
      case 'ERROR': c.error++; break;
    }
  }
  return c;
}

/** G11 หัว CSV */
export const REPORT_CSV_HEADER = 'date,unit,total,ok,warn,alert,invalid,error,ok_rate';

/** G9: วันของรายการ = วันที่ส่งตามเวลา Asia/Bangkok (UTC+7 ไม่มี DST) → "YYYY-MM-DD" */
export function bangkokDate(at: Date | string | number): string {
  const ms = new Date(at).getTime();
  if (Number.isNaN(ms)) throw new RangeError('invalid date');
  return new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
}

/** ช่วงเวลา UTC [start, end) ของวันที่ตามเวลา Asia/Bangkok "YYYY-MM-DD" (ใช้ใน WHERE created_at) */
export function bangkokDayRange(date: string): { start: Date; end: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new RangeError('date must be YYYY-MM-DD');
  const start = new Date(`${date}T00:00:00+07:00`);
  if (Number.isNaN(start.getTime())) throw new RangeError('invalid date');
  return { start, end: new Date(start.getTime() + 24 * 3600_000) };
}
