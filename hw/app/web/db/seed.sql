-- บัญชีทดสอบ (DESIGN.md หัวข้อ 7 ส่วนที่ 2) · รหัสผ่าน Hw-test-pass เก็บเป็น bcrypt hash
CREATE EXTENSION IF NOT EXISTS pgcrypto;

INSERT INTO users (username, password_hash, role, unit) VALUES
  ('staff1',    crypt('Hw-test-pass', gen_salt('bf', 10)), 'staff',    'U1'),
  ('staff2',    crypt('Hw-test-pass', gen_salt('bf', 10)), 'staff',    'U2'),
  ('reviewer1', crypt('Hw-test-pass', gen_salt('bf', 10)), 'reviewer', NULL),
  ('admin1',    crypt('Hw-test-pass', gen_salt('bf', 10)), 'admin',    NULL)
ON CONFLICT (username) DO NOTHING;
