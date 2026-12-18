'use client';
// web/app/report/ReportDateForm.tsx — เลือกวันที่ของรายงาน (report-date) · เปลี่ยนวันแล้วโหลดรายงานใหม่ทันที
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function ReportDateForm({ date }: { date: string }) {
  const router = useRouter();
  const [value, setValue] = useState(date);
  useEffect(() => setValue(date), [date]);

  function go(v: string) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(v) && v !== date) router.push(`/report?date=${v}`);
  }

  return (
    <form method="get" action="/report" className="inline-form" onSubmit={(e) => { e.preventDefault(); go(value); }}>
      <label>
        วันที่
        <input
          data-testid="report-date"
          type="date"
          name="date"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            go(e.target.value);
          }}
        />
      </label>
      <button type="submit" className="small-btn">
        แสดงรายงาน
      </button>
    </form>
  );
}
