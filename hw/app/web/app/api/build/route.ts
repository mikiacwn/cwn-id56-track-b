// GET /api/build — ค่าของ build-stamp (STUDENT_TAG · AI_MODE · commit สั้น · เวลา UTC · instance id โหมด GPU)
import { buildStamp, buildStampText } from '../_lib/build';
import { json } from '../_lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(): Promise<Response> {
  const b = buildStamp();
  return json({ ...b, text: buildStampText(b) });
}
