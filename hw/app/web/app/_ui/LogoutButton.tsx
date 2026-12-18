'use client';
// web/app/_ui/LogoutButton.tsx — ออกจากระบบ: POST /api/logout แล้วไป /login ด้วย path แบบ relative
// (ไม่ตาม redirect ของ API ที่ใช้ URL เต็มจาก req.url) · ไม่มี JavaScript → ส่งฟอร์มปกติ
export default function LogoutButton() {
  return (
    <form
      method="post"
      action="/api/logout"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
        } finally {
          window.location.assign('/login');
        }
      }}
    >
      <button type="submit" className="link" data-testid="logout">
        ออกจากระบบ
      </button>
    </form>
  );
}
