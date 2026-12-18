// GET /api/report?date=YYYY-MM-DD[&format=csv] — รายงานรายวันแยกแผนก (G9 · G10 · G11 · FR-12 · FR-13)
// ผู้ตรวจทานเท่านั้น · date ว่าง = วันนี้ตาม Asia/Bangkok · นับจากสถานะหลังแก้ · ทุกแผนกมีแถว (ok_rate "NA")
// แถว: unit total ok warn alert invalid error ok_rate ("80.0" | "NA") alert_level ("red" | "none")
// format=csv → text/csv คอลัมน์ date,unit,total,ok,warn,alert,invalid,error,ok_rate จากแถวชุดเดียวกัน
import { fromError, json, requireRole } from '../_lib/http';
import { csvResponse, parseReportDate, reportCsv, reportRows } from '../_lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const s = await requireRole(req, ['reviewer']);
  if (s instanceof Response) return s;
  try {
    const url = new URL(req.url);
    const date = parseReportDate(url.searchParams.get('date'));
    const rows = await reportRows(date);
    if ((url.searchParams.get('format') ?? '').toLowerCase() === 'csv') return csvResponse(date, reportCsv(date, rows));
    return json({
      date,
      timezone: 'Asia/Bangkok',
      rows: rows.map((r) => ({
        unit: r.unit,
        total: r.total,
        ok: r.ok,
        warn: r.warn,
        alert: r.alert,
        invalid: r.invalid,
        error: r.error,
        ok_rate: r.ok_rate,
        alert_level: r.alert_level,
      })),
    });
  } catch (e) {
    return fromError(e, 'GET /api/report');
  }
}
