// GET /api/report/csv?date=YYYY-MM-DD — ดาวน์โหลด CSV (G11 · ปุ่ม report-export-csv) · ผู้ตรวจทานเท่านั้น
import { fromError, requireRole } from '../../_lib/http';
import { csvResponse, parseReportDate, reportCsv, reportRows } from '../../_lib/queries';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request): Promise<Response> {
  const s = await requireRole(req, ['reviewer']);
  if (s instanceof Response) return s;
  try {
    const date = parseReportDate(new URL(req.url).searchParams.get('date'));
    return csvResponse(date, reportCsv(date, await reportRows(date)));
  } catch (e) {
    return fromError(e, 'GET /api/report/csv');
  }
}
