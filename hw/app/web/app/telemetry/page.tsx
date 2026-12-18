// web/app/telemetry/page.tsx — สถานะระบบ (FR-14 · US-19 · US-22) · ผู้ดูแลระบบเท่านั้น · ไม่แสดงข้อมูลใบเสร็จ
// ข้อมูลจาก telemetry() ของ B08 (เดียวกับ GET /api/telemetry)
// telemetry-pending = P ของ G6 (ใบปกติที่ QUEUED หรือ PROCESSING) · upstream-row: data-upstream · data-state · data-count
import { requirePage } from '../_ui/auth';
import AutoRefresh from '../_ui/AutoRefresh';
import { fmtTime } from '../_ui/labels';
import { telemetry } from '../api/_lib/queries';

export const dynamic = 'force-dynamic';

export default async function TelemetryPage() {
  await requirePage('/telemetry', ['admin']);
  const t = await telemetry();
  return (
    <section className="card">
      <AutoRefresh intervalMs={3000} />
      <h1>สถานะระบบ</h1>
      <p className="muted">หน้านี้อัปเดตเองทุก 3 วินาที · เวลาฐานข้อมูล {fmtTime(t.now)}</p>
      <div className="stat">
        <span className="stat-label">ใบปกติที่ค้างในคิว (รอคิว + กำลังอ่าน)</span>
        <span className="stat-value" data-testid="telemetry-pending" data-pending={t.pending}>
          {t.pending}
        </span>
      </div>
      <h2>เครื่องอ่าน (upstream)</h2>
      <div className="table-wrap">
        <table className="grid" data-testid="upstream-table">
          <thead>
            <tr>
              <th>ที่อยู่</th>
              <th>สถานะ</th>
              <th className="num">จำนวนคำตอบตั้งแต่ reset</th>
              <th>ตอบล่าสุด</th>
              <th>ผลล่าสุด</th>
            </tr>
          </thead>
          <tbody>
            {t.upstreams.map((u) => (
              <tr key={u.upstream} data-testid="upstream-row" data-upstream={u.upstream} data-state={u.state} data-count={u.count}>
                <td className="code">{u.upstream}</td>
                <td>
                  <span className={`badge ${u.state === 'up' ? 'st-OK' : 'st-ERROR'}`}>
                    {u.state === 'up' ? 'ทำงาน (up)' : 'ล่ม (down)'}
                  </span>
                </td>
                <td className="num">{u.count}</td>
                <td className="small">{fmtTime(u.last_response_at)}</td>
                <td className="small">{u.last_ok === null ? '—' : u.last_ok ? 'สำเร็จ' : 'ล้มเหลว'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
