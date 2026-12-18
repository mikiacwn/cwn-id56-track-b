// web/app/login/page.tsx — เข้าสู่ระบบ (FR-01 · US-01)
// LoginForm ส่ง JSON ไป /api/login (B08): 200 → ไปหน้าของบทบาท · 401 → login-error
// ไม่มี JavaScript: ฟอร์ม POST ปกติ → 303 /login?error=1 → แสดง login-error เช่นกัน
import { ROLE_LABEL } from '../_ui/labels';
import { getSession } from '../api/_lib/session';
import LoginForm from './LoginForm';

export const dynamic = 'force-dynamic';

type SP = Promise<Record<string, string | string[] | undefined>>;

const PAGE_NAME: Record<string, string> = {
  '/submit': 'ส่งงาน',
  '/results': 'ผลการอ่าน',
  '/report': 'รายงานรายวัน',
  '/telemetry': 'สถานะระบบ',
  '/admin': 'ผู้ดูแลระบบ',
};

export default async function LoginPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const hasError = sp.error !== undefined;
  const denied = typeof sp.denied === 'string' ? sp.denied : null;
  const s = await getSession();
  return (
    <section className="card narrow">
      <h1>เข้าสู่ระบบ</h1>
      <p className="muted">ใช้ชื่อผู้ใช้และรหัสผ่านที่ได้รับ ระบบจะพาไปหน้าตามบทบาทของคุณ</p>
      {denied && (
        <p className="notice" data-testid="access-denied" role="alert">
          {s ? `บัญชี ${s.username} (${ROLE_LABEL[s.role]}) ` : ''}ไม่มีสิทธิ์เปิดหน้า{' '}
          {PAGE_NAME[denied] ?? denied} กรุณาเข้าสู่ระบบด้วยบัญชีที่มีสิทธิ์
        </p>
      )}
      <LoginForm initialError={hasError} />
    </section>
  );
}
