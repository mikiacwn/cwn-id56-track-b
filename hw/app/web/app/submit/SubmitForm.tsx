'use client';
// web/app/submit/SubmitForm.tsx — ฟอร์มส่งชุดใบเสร็จ → POST /api/batches (multipart: files + urgent)
// 201 → แจ้งรับแล้ว · 400/403/429 → ข้อความจาก API ใน submit-error (429 มีจำนวนนาทีจาก Retry-After)
import { useRef, useState, type FormEvent } from 'react';

type Done = { size: number; urgent: boolean; batchId: string };

export default function SubmitForm() {
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false); // กันกดส่งซ้ำ: ref เปลี่ยนทันที ต่างจาก state ที่รอ render ใหม่ (EXP-01)
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [count, setCount] = useState(0);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const fd = new FormData(e.currentTarget);
      const res = await fetch('/api/batches', { method: 'POST', body: fd, credentials: 'same-origin' });
      let body: any = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.status === 201) {
        setDone({ size: Number(body?.size ?? 0), urgent: body?.urgent === true, batchId: String(body?.batch_id ?? '') });
        formRef.current?.reset();
        setCount(0);
        return;
      }
      let msg: string = body?.error || `ส่งไม่สำเร็จ (HTTP ${res.status})`;
      if (res.status === 429 && !body?.error) {
        const ra = Number(res.headers.get('Retry-After') ?? 0);
        msg = `ตอนนี้คิวเต็ม ลองใหม่ในอีก ${Math.max(1, Math.round(ra / 60))} นาที`;
      }
      if (res.status === 401) msg = body?.error || 'กรุณาเข้าสู่ระบบใหม่';
      setError(msg);
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <form ref={formRef} onSubmit={onSubmit} className="form" encType="multipart/form-data">
      <label>
        ไฟล์ใบเสร็จ
        <input
          data-testid="submit-files"
          type="file"
          name="files"
          multiple
          accept=".jpg,.jpeg,.png"
          onChange={(e) => setCount(e.currentTarget.files?.length ?? 0)}
        />
      </label>
      <p className="muted small" data-testid="submit-count" data-count={count}>
        เลือกแล้ว {count} ไฟล์
      </p>
      <label className="check">
        <input data-testid="submit-urgent" type="checkbox" name="urgent" value="true" />
        ชุดด่วน (ใบเสร็จที่ต้องปิดรอบเบิกวันนี้)
      </label>
      {error && (
        <p className="error" data-testid="submit-error" role="alert">
          {error}
        </p>
      )}
      {done && (
        <p className="success" data-testid="submit-ok" data-size={done.size} data-urgent={String(done.urgent)} data-batch={done.batchId}>
          รับแล้ว {done.size} ใบ{done.urgent ? ' (ชุดด่วน)' : ''} · ดูสถานะได้ที่ <a href="/results">ผลการอ่าน</a>
        </p>
      )}
      <button type="submit" className="primary" data-testid="submit-send" disabled={busy}>
        {busy ? 'กำลังส่ง…' : 'ส่งชุดนี้'}
      </button>
    </form>
  );
}
