// web/app/admin/page.tsx — หน้าผู้ดูแลระบบ (US-19 · US-23 · US-24) · ผู้ดูแลระบบเท่านั้น · ไม่แสดงข้อมูลใบเสร็จ
// สรุปค่าการติดตั้ง (build-stamp แบบแยกช่อง) และทางไปหน้าสถานะระบบ /telemetry
import { requirePage } from '../_ui/auth';
import { buildStamp } from '../api/_lib/build';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  const s = await requirePage('/admin', ['admin']);
  const b = buildStamp();
  const rows: Array<[string, string, string]> = [
    ['STUDENT_TAG', 'ป้ายเครื่อง', b.student_tag],
    ['AI_MODE', 'โหมดเครื่องอ่าน', b.ai_mode === 'gpu' ? 'gpu (vLLM บน GPU)' : `${b.ai_mode} (ตัวประมวลผลจำลอง)`],
    ['commit', 'รุ่นของโค้ด', b.commit],
    ['UTC', 'เวลาเซิร์ฟเวอร์ (UTC)', b.utc],
  ];
  if (b.instance_id) rows.push(['instance', 'Vast.ai instance id', b.instance_id]);
  return (
    <section className="card" data-testid="admin-page" data-ai-mode={b.ai_mode} data-student-tag={b.student_tag}>
      <h1>ผู้ดูแลระบบ</h1>
      <p className="muted">
        สวัสดี {s.username} · บัญชีผู้ดูแลระบบดูได้เฉพาะสถานะของระบบ ไม่เห็นข้อมูลใบเสร็จ
      </p>
      <table className="grid" data-testid="admin-info">
        <tbody>
          {rows.map(([k, label, v]) => (
            <tr key={k} data-key={k}>
              <th>{label}</th>
              <td className="code">{v}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="links">
        <li>
          <a href="/telemetry" data-testid="admin-telemetry-link">
            สถานะระบบ (คิวค้างและเครื่องอ่าน)
          </a>
        </li>
        <li>
          <a href="/api/health">ตรวจสุขภาพระบบ (/api/health)</a>
        </li>
      </ul>
    </section>
  );
}
