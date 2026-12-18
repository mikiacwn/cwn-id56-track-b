// POST /api/test/reset (FR-17 · DESIGN 7 ส่วนที่ 3)
// ENABLE_TEST_API=1 และ X-Test-Key ตรง TEST_KEY · ไม่เปิด → 404 · key ผิด → 403
// หยุดหยิบงานและรอคำขอที่ส่งอยู่จบ · ลบ items batches overrides · ล้าง upstream_stats · คงบัญชี
// paused = false · next_seq = 1 · consecutive_urgent = 0
import { fromError, json } from '../../_lib/http';
import { resetAll, testApiGate } from '../../_lib/testapi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const denied = testApiGate(req);
  if (denied) return denied;
  try {
    return json(await resetAll());
  } catch (e) {
    return fromError(e, 'POST /api/test/reset');
  }
}
