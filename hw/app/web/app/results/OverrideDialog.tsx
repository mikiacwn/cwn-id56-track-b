'use client';
// web/app/results/OverrideDialog.tsx — ปุ่ม override-open + กล่องแก้ผล (G8 · FR-11) เฉพาะผู้ตรวจทาน
// POST /api/override {item_id, status, reason} · API ตรวจ role · สถานะ · เหตุผล ≥ 10 ตัวอักษร (code point) เอง
// ไม่สำเร็จ → ข้อความจาก API ใน override-error และไม่บันทึกอะไร · สำเร็จ → ปิดกล่องแล้วโหลดตารางใหม่
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';

const CHOICES: Array<[string, string]> = [
  ['OK', 'OK · ปกติ'],
  ['WARN', 'WARN · เตือน'],
  ['ALERT', 'ALERT · ต้องจัดการทันที'],
  ['INVALID', 'INVALID · ใช้ไม่ได้'],
];

export default function OverrideDialog({ itemId, filename, status }: { itemId: string; filename: string; status: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [next, setNext] = useState('OK');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function openDialog() {
    setNext(CHOICES.some(([v]) => v === status) ? status : 'OK');
    setReason('');
    setError(null);
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/override', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ item_id: itemId, status: next, reason }),
      });
      let body: any = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.ok) {
        setOpen(false);
        router.refresh();
        return;
      }
      setError(body?.error || `แก้ผลไม่สำเร็จ (HTTP ${res.status})`);
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="small-btn" data-testid="override-open" data-item={filename} onClick={openDialog}>
        แก้ผล
      </button>
      {open && (
        <div className="overlay" onClick={() => !busy && setOpen(false)}>
          <div
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`ov-title-${itemId}`}
            data-testid="override-dialog"
            data-item={filename}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id={`ov-title-${itemId}`}>แก้ผลใบเสร็จ</h2>
            <p className="small muted">
              ไฟล์ <strong>{filename}</strong> · สถานะปัจจุบัน <strong>{status}</strong> · ระบบเก็บสถานะเดิม ผู้แก้ และเวลาแก้ไว้
            </p>
            <form onSubmit={onSubmit} className="form">
              <label>
                สถานะใหม่
                <select data-testid="override-status" name="status" value={next} onChange={(e) => setNext(e.target.value)}>
                  {CHOICES.map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                เหตุผล (อย่างน้อย 10 ตัวอักษร)
                <textarea
                  data-testid="override-reason"
                  name="reason"
                  rows={3}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoFocus
                />
              </label>
              {error && (
                <p className="error" data-testid="override-error" role="alert">
                  {error}
                </p>
              )}
              <div className="actions">
                <button type="button" className="link" onClick={() => setOpen(false)} disabled={busy} data-testid="override-cancel">
                  ยกเลิก
                </button>
                <button type="submit" className="primary" data-testid="override-submit" disabled={busy}>
                  {busy ? 'กำลังบันทึก…' : 'บันทึกการแก้ผล'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
