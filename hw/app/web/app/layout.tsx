// web/app/layout.tsx — โครงทุกหน้า: โลโก้ (public/logo.png) · เมนูตามบทบาท · ออกจากระบบ · build-stamp (B09)
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { getSession, type Role } from './api/_lib/session';
import BuildStamp from './_ui/BuildStamp';
import LogoutButton from './_ui/LogoutButton';
import { ROLE_LABEL, unitName } from './_ui/labels';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'ReceiptRush · อ่านใบเสร็จ',
  description: 'ReceiptRush — อัปโหลดใบเสร็จเป็นชุด อ่านยอดรวม ตรวจวงเงิน และรายงานรายวัน',
  icons: { icon: '/logo.png' },
};

const NAV: Record<Role, Array<[href: string, label: string]>> = {
  staff: [['/submit', 'ส่งงาน'], ['/results', 'ผลการอ่าน']],
  reviewer: [['/results', 'ผลการอ่าน'], ['/report', 'รายงานรายวัน']],
  admin: [['/telemetry', 'สถานะระบบ'], ['/admin', 'ผู้ดูแลระบบ']],
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const s = await getSession();
  return (
    <html lang="th">
      <body>
        <header className="topbar">
          <a className="brand" href={s ? NAV[s.role][0][0] : '/login'}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="โลโก้ ReceiptRush" width={40} height={40} data-testid="logo" />
            <span>ReceiptRush</span>
          </a>
          {s && (
            <nav className="nav">
              {NAV[s.role].map(([href, label]) => (
                <a key={href} href={href}>
                  {label}
                </a>
              ))}
            </nav>
          )}
          {s && (
            <div className="who">
              <span data-testid="current-user" data-role={s.role} data-unit={s.unit ?? ''}>
                {s.username} · {ROLE_LABEL[s.role]}
                {s.unit ? ` · ${unitName(s.unit)}` : ''}
              </span>
              <LogoutButton />
            </div>
          )}
        </header>
        <main className="main">{children}</main>
        <BuildStamp />
      </body>
    </html>
  );
}
