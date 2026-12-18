// GET /api/me — ผู้ใช้ปัจจุบันจาก cookie session · ไม่ล็อกอิน → 401
import { error, json } from '../_lib/http';
import { ROLE_HOME, sessionFromRequest } from '../_lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const s = await sessionFromRequest(req);
  if (!s) return error(401, 'กรุณาเข้าสู่ระบบ');
  return json({ user: { id: s.uid, username: s.username, role: s.role, unit: s.unit }, home: ROLE_HOME[s.role] });
}
