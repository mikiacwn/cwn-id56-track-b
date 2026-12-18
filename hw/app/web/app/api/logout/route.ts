// POST /api/logout — ลบ cookie session · form → 303 /login · อื่น ๆ → 200
import { json } from '../_lib/http';
import { clearSessionCookieHeader } from '../_lib/session';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const cookie = { 'Set-Cookie': clearSessionCookieHeader() };
  if ((req.headers.get('content-type') ?? '').includes('form')) {
    return new Response(null, { status: 303, headers: { Location: '/login', ...cookie } });
  }
  return json({ status: 'ok' }, 200, cookie);
}

export const GET = POST;
