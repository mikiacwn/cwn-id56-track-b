// web/app/page.tsx — หน้าแรก: ส่งไปหน้าของบทบาท (ROLE_HOME) หรือ /login
import { redirect } from 'next/navigation';
import { ROLE_HOME, getSession } from './api/_lib/session';

export const dynamic = 'force-dynamic';

export default async function Home() {
  const s = await getSession();
  redirect(s ? ROLE_HOME[s.role] : '/login');
}
