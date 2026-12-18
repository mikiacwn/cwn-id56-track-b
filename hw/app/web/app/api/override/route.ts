// POST /api/override — ผู้ตรวจทานแก้ผล (G8 · FR-11 · FR-20 · V12)
// body JSON หรือ form: { item_id, status (หรือ new_status), reason }
// role ไม่ใช่ reviewer → 403 · เหตุผล < 10 code point หลัง trim → 400 · สถานะใหม่ต้องเป็น OK WARN ALERT INVALID → 400
// รายการ QUEUED PROCESSING ERROR แก้ไม่ได้ → 400 · ไม่พบ → 404
// บันทึก overrides (สถานะเดิม ผู้แก้ เวลา เหตุผล) · items.status เปลี่ยน · items.original_status ไม่เปลี่ยน
import { fromError, json, readBody, requireRole } from '../_lib/http';
import { overrideItem } from '../_lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request): Promise<Response> {
  const s = await requireRole(req, ['reviewer']);
  if (s instanceof Response) return s;
  try {
    const b = await readBody(req);
    const itemId = String(b.item_id ?? b.itemId ?? b.id ?? '').trim();
    const status = String(b.status ?? b.new_status ?? '').trim().toUpperCase();
    const r = await overrideItem(s, itemId, status, b.reason ?? '');
    return json({ message: 'แก้ผลแล้ว', item: r });
  } catch (e) {
    return fromError(e, 'POST /api/override');
  }
}
