// web/app/_ui/auth.ts — ตรวจสิทธิ์ของหน้าเว็บ (B09 · G12)
// ใช้ getSession() / checkAccess() ของ B08 เพื่อให้กติกาตรงกับ API
// ยังไม่ล็อกอิน → redirect /login · บทบาทไม่ตรง → redirect /login?denied=<path>
import { redirect } from 'next/navigation';
import { checkAccess, getSession, type Role, type Session } from '../api/_lib/session';

export async function requirePage(path: string, roles?: readonly Role[]): Promise<Session> {
  const s = await getSession();
  if (!s) redirect('/login');
  const access = checkAccess(path, s);
  if (access === 'login') redirect('/login');
  if (access === 'forbidden' || (roles && !roles.includes(s.role))) {
    redirect(`/login?denied=${encodeURIComponent(path)}`);
  }
  return s;
}
