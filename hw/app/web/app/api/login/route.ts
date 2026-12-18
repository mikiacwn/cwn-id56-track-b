// POST /api/login — เข้าสู่ระบบ (FR-01 · G12)
// body JSON หรือ form: { username, password } · ตรวจรหัสผ่านด้วย pgcrypto crypt() กับ bcrypt hash ใน users.password_hash
// สำเร็จ: ตั้ง cookie rr_session (HttpOnly) · JSON → 200 { user, home } · form → 303 ไปหน้าแรกของบทบาท
// ผิด: JSON → 401 { error } (แสดงใน login-error) · form → 303 /login?error=1
import { query } from '../_lib/db';
import { error, fromError, json, readBody } from '../_lib/http';
import { ROLE_HOME, sessionCookieHeader, signSession, type Role } from '../_lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const LOGIN_ERROR_MESSAGE = 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง';

export async function POST(req: Request): Promise<Response> {
  const isForm = !(req.headers.get('content-type') ?? '').includes('application/json') &&
    (req.headers.get('content-type') ?? '').includes('form');
  try {
    const body = await readBody(req);
    const username = typeof body.username === 'string' ? body.username.trim() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const rows = username && password
      ? await query<{ id: number; username: string; role: Role; unit: string | null }>(
          `SELECT id, username, role, unit FROM users
            WHERE username = $1 AND password_hash = crypt($2, password_hash)`,
          [username, password],
        )
      : [];
    const u = rows[0];
    if (!u) {
      if (isForm) return redirect(req, '/login?error=1');
      return error(401, LOGIN_ERROR_MESSAGE);
    }
    const token = await signSession({ uid: u.id, username: u.username, role: u.role, unit: u.unit });
    const cookie = { 'Set-Cookie': sessionCookieHeader(token) };
    const home = ROLE_HOME[u.role];
    if (isForm) return redirect(req, home, cookie);
    return json({ user: { id: u.id, username: u.username, role: u.role, unit: u.unit }, home }, 200, cookie);
  } catch (e) {
    return fromError(e, 'POST /api/login');
  }
}

function redirect(req: Request, to: string, headers: Record<string, string> = {}): Response {
  return new Response(null, { status: 303, headers: { Location: to, ...headers } });
}
