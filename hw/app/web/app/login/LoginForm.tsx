'use client';
// web/app/login/LoginForm.tsx — ฟอร์มเข้าสู่ระบบ
// ส่ง JSON ไป /api/login แล้วไปหน้าของบทบาทด้วย path แบบ relative
// (โหมด form ของ API redirect ด้วย URL เต็มจาก req.url ซึ่งอาจเป็น localhost ทั้งที่ผู้ใช้เปิด 127.0.0.1 → cookie หาย)
// ถ้าไม่มี JavaScript ฟอร์มยังส่งแบบ POST ปกติได้ (fallback)
import { useState, type FormEvent } from 'react';

export default function LoginForm({ initialError }: { initialError: boolean }) {
  const [error, setError] = useState<string | null>(initialError ? 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง' : null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fd = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username: String(fd.get('username') ?? ''), password: String(fd.get('password') ?? '') }),
      });
      let body: any = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.ok) {
        const home = typeof body?.home === 'string' && body.home.startsWith('/') ? body.home : '/';
        window.location.assign(home);
        return;
      }
      setError(body?.error || 'ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง');
      setBusy(false);
    } catch {
      setError('เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ กรุณาลองใหม่');
      setBusy(false);
    }
  }

  return (
    <form method="post" action="/api/login" className="form" onSubmit={onSubmit}>
      <label>
        ชื่อผู้ใช้
        <input data-testid="login-username" name="username" type="text" autoComplete="username" required autoFocus />
      </label>
      <label>
        รหัสผ่าน
        <input data-testid="login-password" name="password" type="password" autoComplete="current-password" required />
      </label>
      {error && (
        <p className="error" data-testid="login-error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary" data-testid="login-submit" disabled={busy}>
        {busy ? 'กำลังเข้าสู่ระบบ…' : 'เข้าสู่ระบบ'}
      </button>
    </form>
  );
}
