// web/app/api/_lib/session.ts — cookie session แบบลงลายเซ็น HMAC-SHA256 (B08)
// ใช้ Web Crypto (crypto.subtle) อย่างเดียว จึงใช้ได้ทั้ง route handler (Node) และ middleware (Edge)
// ค่าใน cookie: base64url(JSON payload) + "." + base64url(HMAC) · ไม่มีตาราง session ใน schema จึงเก็บใน cookie

export type Role = 'staff' | 'reviewer' | 'admin';

export interface Session {
  uid: number;
  username: string;
  role: Role;
  unit: string | null; // U1 · U2 · null (reviewer · admin)
  exp: number; // epoch วินาที
}

export const SESSION_COOKIE = 'rr_session';
export const SESSION_TTL_SECONDS = 12 * 3600;

const enc = new TextEncoder();
const dec = new TextDecoder();

function secret(): string {
  return process.env.SESSION_SECRET || process.env.AI_API_KEY || 'receiptrush-dev-session-secret';
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
}

async function hmac(data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret()), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

export async function signSession(s: Omit<Session, 'exp'>, ttlSeconds = SESSION_TTL_SECONDS): Promise<string> {
  const payload: Session = { ...s, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64url(await hmac(body))}`;
}

export async function verifySession(token: string | null | undefined): Promise<Session | null> {
  if (!token) return null;
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  try {
    if (!sameBytes(unb64url(token.slice(dot + 1)), await hmac(body))) return null;
    const s = JSON.parse(dec.decode(unb64url(body))) as Session;
    if (!s || typeof s.uid !== 'number' || !['staff', 'reviewer', 'admin'].includes(s.role)) return null;
    if (typeof s.exp !== 'number' || s.exp * 1000 < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

/** session จาก Request (route handler · middleware) */
export async function sessionFromRequest(req: Request): Promise<Session | null> {
  return verifySession(readCookie(req.headers.get('cookie'), SESSION_COOKIE));
}

/** session ใน Server Component / Server Action ของหน้าเว็บ (B09) */
export async function getSession(): Promise<Session | null> {
  const { cookies } = await import('next/headers');
  const store = await cookies();
  return verifySession(store.get(SESSION_COOKIE)?.value);
}

export function sessionCookieHeader(token: string, maxAge = SESSION_TTL_SECONDS): string {
  return `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
}

export function clearSessionCookieHeader(): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

// ───────────────────────── RBAC (G12) ─────────────────────────

/** หน้าแรกของแต่ละบทบาทหลังล็อกอิน */
export const ROLE_HOME: Record<Role, string> = { staff: '/submit', reviewer: '/results', admin: '/telemetry' };

/** สิทธิ์ตามหน้า (DESIGN 7 ส่วนที่ 4) · ใช้ใน middleware / page */
export const PAGE_ROLES: Array<[prefix: string, roles: Role[]]> = [
  ['/submit', ['staff']],
  ['/results', ['staff', 'reviewer']],
  ['/report', ['reviewer']],
  ['/telemetry', ['admin']],
];

/** สิทธิ์ตาม API · เส้นทางที่ไม่อยู่ในรายการและไม่ใช่ PUBLIC_API = ต้องล็อกอิน */
export const API_ROLES: Array<[prefix: string, roles: Role[]]> = [
  ['/api/batches', ['staff']],
  ['/api/results', ['staff', 'reviewer']],
  ['/api/override', ['reviewer']],
  ['/api/report', ['reviewer']],
  ['/api/telemetry', ['admin']],
];

/** ไม่ต้องล็อกอิน (/api/test/* ใช้ X-Test-Key แทน) */
export const PUBLIC_API = ['/api/health', '/api/login', '/api/logout', '/api/build', '/api/test/'];

function matchPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(prefix.endsWith('/') ? prefix : prefix + '/');
}

/**
 * ตัดสินสิทธิ์ของเส้นทาง: 'ok' · 'login' (ยังไม่ล็อกอิน) · 'forbidden' (บทบาทไม่ตรง)
 * ใช้ได้ใน middleware: login → redirect /login (หน้า) หรือ 401 (API) · forbidden → 403
 */
export function checkAccess(pathname: string, s: Session | null): 'ok' | 'login' | 'forbidden' {
  if (PUBLIC_API.some((p) => matchPrefix(pathname, p))) return 'ok';
  if (pathname === '/login' || pathname.startsWith('/_next') || pathname === '/favicon.ico' || pathname === '/logo.png') return 'ok';
  const rule = [...API_ROLES, ...PAGE_ROLES].find(([p]) => matchPrefix(pathname, p));
  if (!rule) return s ? 'ok' : 'login';
  if (!s) return 'login';
  return rule[1].includes(s.role) ? 'ok' : 'forbidden';
}
