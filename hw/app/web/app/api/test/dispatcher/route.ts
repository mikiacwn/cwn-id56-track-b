// POST /api/test/dispatcher body {"paused": true|false} — หยุดหรือเปิด Dispatcher (FR-17)
// ENABLE_TEST_API=1 และ X-Test-Key ตรง TEST_KEY · รายการที่หยิบแล้วส่งต่อจนจบ (Dispatcher อ่าน paused ก่อน claim)
import { error, fromError, json, readBody } from '../../_lib/http';
import { setPaused, testApiGate } from '../../_lib/testapi';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const denied = testApiGate(req);
  if (denied) return denied;
  try {
    const b = await readBody(req);
    const p = b.paused;
    const paused = p === true || p === 'true' ? true : p === false || p === 'false' ? false : null;
    if (paused === null) return error(400, 'body ต้องเป็น {"paused": true} หรือ {"paused": false}');
    return json(await setPaused(paused));
  } catch (e) {
    return fromError(e, 'POST /api/test/dispatcher');
  }
}
