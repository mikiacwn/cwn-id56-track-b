// web/app/report/page.tsx — รายงานรายวันแยกแผนก (FR-12 · FR-13 · G9 · G10 · G11 · US-16 – US-18) · ผู้ตรวจทานเท่านั้น
// ข้อมูลจาก reportRows() ของ B08 (query เดียวกับ GET /api/report และ CSV) · ค่าเริ่มต้น = วันนี้ตาม Asia/Bangkok
// report-row: data-unit · data-ok-rate (80.0 | NA) · data-alert (red | none) · data-total · data-n-ok · data-n-warn
//             data-n-alert · data-n-invalid · data-n-error
import { requirePage } from '../_ui/auth';
import { UNIT_LABEL } from '../_ui/labels';
import { parseReportDate, reportRows, todayBangkok } from '../api/_lib/queries';
import ReportDateForm from './ReportDateForm';

export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function ReportPage({ searchParams }: { searchParams: SP }) {
  await requirePage('/report', ['reviewer']);
  const sp = await searchParams;
  const raw = typeof sp.date === 'string' ? sp.date : '';
  let date: string;
  let dateError: string | null = null;
  try {
    date = parseReportDate(raw);
  } catch {
    date = todayBangkok();
    dateError = `วันที่ “${raw}” ไม่ถูกต้อง แสดงรายงานของวันนี้แทน`;
  }
  const rows = await reportRows(date);

  return (
    <section className="card wide">
      <h1>รายงานรายวันแยกแผนก</h1>
      <p className="muted">
        นับจากสถานะปัจจุบัน (หลังผู้ตรวจทานแก้ผล) ของใบเสร็จที่ส่งในวันที่เลือกตามเวลา Asia/Bangkok · อัตราใบปกติ = OK ÷ (OK +
        WARN + ALERT) ปัดทศนิยม 1 ตำแหน่ง · ต่ำกว่า 80.0 ขึ้นสีแดง
      </p>
      <ReportDateForm date={date} />
      {dateError && (
        <p className="error" data-testid="report-date-error" role="alert">
          {dateError}
        </p>
      )}
      <div className="table-wrap">
        <table className="grid" data-testid="report-table" data-date={date}>
          <thead>
            <tr>
              <th>แผนก</th>
              <th className="num">ทั้งหมด</th>
              <th className="num">OK</th>
              <th className="num">WARN</th>
              <th className="num">ALERT</th>
              <th className="num">INVALID</th>
              <th className="num">ERROR</th>
              <th className="num">อัตราใบปกติ (%)</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.unit}
                data-testid="report-row"
                data-unit={r.unit}
                data-ok-rate={r.ok_rate}
                data-alert={r.alert_level}
                data-total={r.total}
                data-n-ok={r.ok}
                data-n-warn={r.warn}
                data-n-alert={r.alert}
                data-n-invalid={r.invalid}
                data-n-error={r.error}
                className={r.alert_level === 'red' ? 'red' : undefined}
              >
                <td>
                  {r.unit}
                  {UNIT_LABEL[r.unit] ? ` · ${UNIT_LABEL[r.unit]}` : ''}
                </td>
                <td className="num">{r.total}</td>
                <td className="num">{r.ok}</td>
                <td className="num">{r.warn}</td>
                <td className="num">{r.alert}</td>
                <td className="num">{r.invalid}</td>
                <td className="num">{r.error}</td>
                <td className="num strong">
                  {r.ok_rate === 'NA' ? 'NA (ไม่มีใบที่อ่านได้)' : r.ok_rate}
                  {r.alert_level === 'red' && <span className="badge st-ALERT"> ต่ำกว่า 80.0</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p>
        <a
          className="button"
          data-testid="report-export-csv"
          href={`/api/report/csv?date=${encodeURIComponent(date)}`}
          download={`report-${date}.csv`}
        >
          ดาวน์โหลด CSV
        </a>
      </p>
    </section>
  );
}
