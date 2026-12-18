// web/app/api/_lib/testapi.ts — API ทดสอบ (DESIGN 7 ส่วนที่ 3 · FR-17) (B08)
// ENABLE_TEST_API ≠ 1 → 404 · X-Test-Key ไม่ตรง TEST_KEY → 403
import { rm } from 'node:fs/promises';
import { query, tx } from './db';
import { error } from './http';
import { uploadDir } from './uploads';

/** คืน Response เมื่อไม่ผ่าน · null = ผ่าน */
export function testApiGate(req: Request): Response | null {
  if ((process.env.ENABLE_TEST_API ?? '').trim() !== '1') return error(404, 'not found');
  const expected = process.env.TEST_KEY ?? '';
  const got = req.headers.get('x-test-key') ?? '';
  if (!expected || !sameString(got, expected)) return error(403, 'X-Test-Key ไม่ถูกต้อง');
  return null;
}

function sameString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * ตัวเชื่อมกับ Dispatcher (B07) แบบไม่ผูก import: ถ้า dispatcher ลงทะเบียน globalThis.__receiptrushDispatcher
 * ไว้ จะถูกเรียกเพิ่ม · ถ้าไม่มี ใช้สถานะใน DB อย่างเดียว (dispatcher_state.paused · items.status = PROCESSING)
 */
export interface DispatcherHooks {
  /** รอจนไม่มีคำขอที่ส่งค้างอยู่ใน process นี้ */
  waitIdle?: (timeoutMs: number) => Promise<void>;
  /** ปลุก worker ให้หยิบงานทันที (เช่น หลังส่งชุดหรือเปิด dispatcher) */
  wake?: () => void;
}

export function dispatcherHooks(): DispatcherHooks | undefined {
  return (globalThis as unknown as { __receiptrushDispatcher?: DispatcherHooks }).__receiptrushDispatcher;
}

export function wakeDispatcher(): void {
  try { dispatcherHooks()?.wake?.(); } catch { /* ไม่บังคับ */ }
}

export async function setPaused(paused: boolean): Promise<{ paused: boolean }> {
  const r = await query<{ paused: boolean }>(`UPDATE dispatcher_state SET paused = $1 WHERE id = 1 RETURNING paused`, [paused]);
  if (!paused) wakeDispatcher();
  return { paused: r[0]?.paused ?? paused };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * POST /api/test/reset: หยุดหยิบงาน → รอคำขอที่ส่งอยู่จบ → ลบ items · batches · overrides · upstream_stats
 * → paused = false · next_seq = 1 · consecutive_urgent = 0 · คงบัญชี
 */
export async function resetAll(waitMs = Number(process.env.TEST_RESET_WAIT_MS ?? 20_000)) {
  await setPaused(true);
  const deadline = Date.now() + waitMs;
  // รายการที่หยิบแล้ว (PROCESSING) ส่งต่อจนจบหรือหมดเวลารอ
  const hooks = dispatcherHooks();
  if (hooks?.waitIdle) {
    try { await hooks.waitIdle(waitMs); } catch { /* ใช้การรอจาก DB ต่อ */ }
  }
  let waited = false;
  while (Date.now() < deadline) {
    const r = await query<{ n: number }>(`SELECT count(*)::int AS n FROM items WHERE status = 'PROCESSING'`);
    if ((r[0]?.n ?? 0) === 0) break;
    waited = true;
    await sleep(100);
  }
  // เผื่อเวลาให้ worker ที่เพิ่งจบบันทึก upstream_stats เสร็จก่อนล้าง
  if (waited) await sleep(150);

  const out = await tx(async (c) => {
    // ล็อกแถว dispatcher_state ก่อน เพื่อไม่ให้ claim transaction แทรกระหว่างลบ
    await c.query(`SELECT 1 FROM dispatcher_state WHERE id = 1 FOR UPDATE`);
    const o = await c.query(`DELETE FROM overrides`);
    const i = await c.query(`DELETE FROM items`);
    const b = await c.query(`DELETE FROM batches`);
    const u = await c.query(`DELETE FROM upstream_stats`);
    await c.query(
      `INSERT INTO dispatcher_state (id, paused, consecutive_urgent, next_seq) VALUES (1, false, 0, 1)
       ON CONFLICT (id) DO UPDATE SET paused = false, consecutive_urgent = 0, next_seq = 1`,
    );
    return { overrides: o.rowCount ?? 0, items: i.rowCount ?? 0, batches: b.rowCount ?? 0, upstream_stats: u.rowCount ?? 0 };
  });
  try { await rm(uploadDir(), { recursive: true, force: true }); } catch { /* ไม่บังคับ */ }
  wakeDispatcher();
  return { status: 'ok', deleted: out, paused: false, next_seq: 1 };
}
