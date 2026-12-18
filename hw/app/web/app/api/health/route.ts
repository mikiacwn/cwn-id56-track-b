// GET /api/health → 200 {"status":"ok"} เมื่อเว็บและฐานข้อมูลพร้อม (DESIGN 7 ส่วนที่ 1) · ไม่ต้องล็อกอิน
import { query } from '../_lib/db';
import { json } from '../_lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  try {
    await query('SELECT 1');
    return json({ status: 'ok' });
  } catch {
    return json({ status: 'db_unavailable' }, 503);
  }
}
