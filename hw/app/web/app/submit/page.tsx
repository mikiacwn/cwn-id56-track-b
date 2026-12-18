// web/app/submit/page.tsx — ส่งงาน (FR-02 – FR-05 · US-02 – US-06) · ผู้ส่งงานเท่านั้น
// ตรวจ G1 G2 G3 G6 ที่ API (/api/batches) เท่านั้น หน้าเว็บไม่ฮาร์ดโค้ดเพดาน
import { requirePage } from '../_ui/auth';
import { unitName } from '../_ui/labels';
import SubmitForm from './SubmitForm';

export const dynamic = 'force-dynamic';

export default async function SubmitPage() {
  const s = await requirePage('/submit', ['staff']);
  return (
    <section className="card">
      <h1>ส่งใบเสร็จ</h1>
      <p className="muted">
        หน่วยงาน: <strong data-testid="submit-unit" data-unit={s.unit ?? ''}>{unitName(s.unit)}</strong> · เลือกภาพใบเสร็จ
        (JPG หรือ PNG) หลายไฟล์เป็นชุดเดียว ถ้าต้องปิดรอบเบิกวันนี้ให้ติ๊ก “ชุดด่วน”
      </p>
      <SubmitForm />
      <p className="muted small">
        ส่งแล้วดูผลได้ที่หน้า <a href="/results">ผลการอ่าน</a>
      </p>
    </section>
  );
}
