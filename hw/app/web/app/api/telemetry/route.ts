// GET /api/telemetry — สถานะระบบ (FR-14 · DESIGN 6.5) · ผู้ดูแลระบบเท่านั้น · ไม่มีข้อมูลใบเสร็จ
// { pending (telemetry-pending = P ของ G6), upstreams: [{ upstream, state "up"|"down", count }] }
import { fromError, json, requireRole } from '../_lib/http';
import { telemetry } from '../_lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const s = await requireRole(req, ['admin']);
  if (s instanceof Response) return s;
  try {
    return json(await telemetry());
  } catch (e) {
    return fromError(e, 'GET /api/telemetry');
  }
}
