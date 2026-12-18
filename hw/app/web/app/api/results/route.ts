// GET /api/results — ทุกรายการที่ผู้ใช้มีสิทธิ์ ใหม่อยู่บน ไม่แบ่งหน้า (FR-10 · FR-19 · FR-20 · G12)
// ผู้ส่งงาน: แผนกตัวเอง · ผู้ตรวจทาน: ทุกแผนก · ผู้ดูแลระบบ: 403 (ไม่เห็นใบเสร็จ)
// แต่ละแถวมีค่าของ data-* ใน result-row: filename (data-item) unit urgent status original_status seq attempts
// upstream request_id total n_items sum_items conf_pct · total/sum_items เป็นข้อความตัวเลข (BigInt) หรือ null
import { fromError, json, requireRole } from '../_lib/http';
import { listResults } from '../_lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const s = await requireRole(req, ['staff', 'reviewer']);
  if (s instanceof Response) return s;
  try {
    const items = await listResults(s);
    return json({ count: items.length, can_override: s.role === 'reviewer', items });
  } catch (e) {
    return fromError(e, 'GET /api/results');
  }
}
