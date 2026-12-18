'use client';
// web/app/_ui/AutoRefresh.tsx — โหลดข้อมูลใหม่จากเซิร์ฟเวอร์เป็นระยะ (router.refresh)
// ข้ามรอบเมื่อกล่องแก้ผลเปิดอยู่ หรือผู้ใช้กำลังพิมพ์ในช่องกรอก
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export default function AutoRefresh({ intervalMs = 3000, enabled = true }: { intervalMs?: number; enabled?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!enabled) return;
    const t = setInterval(() => {
      if (document.hidden) return;
      if (document.querySelector('[role="dialog"]')) return;
      const a = document.activeElement;
      if (a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.tagName === 'SELECT')) return;
      router.refresh();
    }, intervalMs);
    return () => clearInterval(t);
  }, [router, intervalMs, enabled]);
  return null;
}
