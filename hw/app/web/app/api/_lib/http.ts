// web/app/api/_lib/http.ts — ตัวช่วยตอบ JSON และตรวจสิทธิ์ของ API (B08)
import { HttpError } from './db';
import { sessionFromRequest, type Role, type Session } from './session';

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

export function error(status: number, message: string, headers: Record<string, string> = {}): Response {
  return json({ error: message }, status, headers);
}

/**
 * G12: ต้องล็อกอิน (401) และบทบาทต้องอยู่ใน roles (403)
 * คืน Session หรือ Response ที่ route ต้อง return ทันที
 */
export async function requireRole(req: Request, roles: readonly Role[]): Promise<Session | Response> {
  const s = await sessionFromRequest(req);
  if (!s) return error(401, 'กรุณาเข้าสู่ระบบ');
  if (!roles.includes(s.role)) return error(403, 'ไม่มีสิทธิ์');
  return s;
}

/** แปลง exception เป็น Response (HttpError → status ของมัน · อื่น ๆ → 500) */
export function fromError(e: unknown, where: string): Response {
  if (e instanceof HttpError) return error(e.status, e.message, e.headers);
  console.error(`[api] ${where}`, e);
  return error(500, 'เกิดข้อผิดพลาดภายในระบบ');
}

/** อ่าน body เป็น object จาก JSON หรือ form (urlencoded / multipart) */
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  const ct = req.headers.get('content-type') ?? '';
  try {
    if (ct.includes('application/json')) {
      const v = await req.json();
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
    }
    if (ct.includes('form')) {
      const fd = await req.formData();
      const out: Record<string, unknown> = {};
      fd.forEach((v, k) => { if (typeof v === 'string') out[k] = v; });
      return out;
    }
    const text = await req.text();
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** ค่าจริงจาก checkbox / JSON: true · "true" · "on" · "1" · "yes" */
export function truthy(v: unknown): boolean {
  if (v === true || v === 1) return true;
  if (typeof v !== 'string') return false;
  return ['true', 'on', '1', 'yes'].includes(v.trim().toLowerCase());
}

/** bigint/numeric จาก pg (string) → string ตัวเลข หรือ null (ไม่แปลงเป็น number เพื่อไม่เสียความแม่น) */
export function money(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  return String(v);
}
