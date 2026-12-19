import { test, expect } from '@playwright/test';
import { login, resetAll, submitBatch, expectAccepted, waitForFinal, one, makeFile } from '../helpers';

/**
 * R1–R4 · G7 · รูปแบบจำลอง (โจทย์ 8 หัวข้อ 4–5 และ 9)
 * 1 Test Case = 1 test = 1 วิดีโอ · ผู้ส่งงาน staff1 ส่ง 1 ชุด แล้วรอสถานะสุดท้าย
 * ชื่อไฟล์เข้ารหัสผล mock: i<I>_s<S>_t<T> · t0 = total null · ชื่อแบบอื่น = i2_s21000_t21000
 *   R1 T ≥ 500,000 → WARN · R2 |S − T| × 100 > T → WARN · R3 I = 0 → ALERT · R4 T null หรือ ≤ 0 → INVALID
 */
type Case = { id: string; title: string; files: Array<[string, string]> };

const CASES: Case[] = [
  // R1 · เส้น T = 500,000 (โจทย์หัวข้อ 9: TC-R1-1 ถึง TC-R1-3)
  { id: 'TC-R1-1', title: 'R1 T = S = 499,999 ต่ำกว่าเส้น', files: [['i2_s499999_t499999.jpg', 'OK']] },
  { id: 'TC-R1-2', title: 'R1 T = S = 500,000 เท่ากับเส้น', files: [['i2_s500000_t500000.jpg', 'WARN']] },
  { id: 'TC-R1-3', title: 'R1 T = S = 500,001 สูงกว่าเส้น', files: [['i2_s500001_t500001.jpg', 'WARN']] },
  // R2 ด้านขาด · T = 100,000 เส้นต่าง 1,000
  { id: 'TC-R2-1', title: 'R2 ด้านขาด ต่าง 999', files: [['i2_s99001_t100000.jpg', 'OK']] },
  { id: 'TC-R2-2', title: 'R2 ด้านขาด ต่าง 1,000 (เท่ากับเส้น)', files: [['i2_s99000_t100000.jpg', 'OK']] },
  { id: 'TC-R2-3', title: 'R2 ด้านขาด ต่าง 1,001', files: [['i2_s98999_t100000.jpg', 'WARN']] },
  // R2 ด้านเกิน
  { id: 'TC-R2-4', title: 'R2 ด้านเกิน ต่าง 999', files: [['i2_s100999_t100000.jpg', 'OK']] },
  { id: 'TC-R2-5', title: 'R2 ด้านเกิน ต่าง 1,000 (เท่ากับเส้น)', files: [['i2_s101000_t100000.jpg', 'OK']] },
  { id: 'TC-R2-6', title: 'R2 ด้านเกิน ต่าง 1,001', files: [['i2_s101001_t100000.jpg', 'WARN']] },
  // R2 เส้นเป็น 1% ของ T ไม่ใช่ค่าคงที่ 1,000 (T = 21,000 → เส้น 210)
  {
    id: 'TC-R2-7',
    title: 'R2 T = 21,000 ด้านเกิน ต่าง 210 / 211',
    files: [['i2_s21210_t21000.jpg', 'OK'], ['i2_s21211_t21000.jpg', 'WARN']],
  },
  {
    id: 'TC-R2-8',
    title: 'R2 T = 21,000 ด้านขาด ต่าง 210 / 211',
    files: [['i2_s20790_t21000.jpg', 'OK'], ['i2_s20789_t21000.jpg', 'WARN']],
  },
  // R3 · เส้น I = 1
  { id: 'TC-R3-1', title: 'R3 I = 0 ต่ำกว่าเส้น', files: [['i0_s0_t21000.jpg', 'ALERT']] },
  { id: 'TC-R3-2', title: 'R3 I = 1 เท่ากับเส้น', files: [['i1_s21000_t21000.jpg', 'OK']] },
  { id: 'TC-R3-3', title: 'R3 I = 2 สูงกว่าเส้น', files: [['i2_s21000_t21000.jpg', 'OK']] },
  // R4 · เส้น T = 1
  { id: 'TC-R4-1', title: 'R4 t0 (total null) ต่ำกว่าเส้น', files: [['i2_s21000_t0.jpg', 'INVALID']] },
  { id: 'TC-R4-2', title: 'R4 T = 1 เท่ากับเส้น', files: [['i1_s1_t1.jpg', 'OK']] },
  { id: 'TC-R4-3', title: 'R4 T = 2 สูงกว่าเส้น', files: [['i1_s2_t2.jpg', 'OK']] },
  // G7 · ลำดับสถานะ
  { id: 'TC-PRI-1', title: 'G7 i0_s0_t600000 เข้า R1 · R2 · R3', files: [['i0_s0_t600000.jpg', 'ALERT']] },
  { id: 'TC-PRI-2', title: 'G7 i0_s0_t0 เข้า R3 · R4', files: [['i0_s0_t0.jpg', 'INVALID']] },
  { id: 'TC-PRI-3', title: 'G7 i2_s100000_t600000 เข้า R1 · R2 (WARN ทั้งคู่)', files: [['i2_s100000_t600000.jpg', 'WARN']] },
  { id: 'TC-PRI-4', title: 'G7 i0_s0_t1 เข้า R2 · R3 ที่ T เล็กสุด', files: [['i0_s0_t1.jpg', 'ALERT']] },
  // รูปแบบจำลอง
  { id: 'TC-MOCK-1', title: 'ชื่อไฟล์ไม่ตรงรูปแบบ lunch.jpg ได้ค่าตั้งต้น i2_s21000_t21000', files: [['lunch.jpg', 'OK']] },
  { id: 'TC-MOCK-2', title: 'ข้อความต่อท้าย i2_s500000_t500000_a.jpg อ่านเฉพาะส่วนนำหน้า', files: [['i2_s500000_t500000_a.jpg', 'WARN']] },
  { id: 'TC-MOCK-3', title: 'ไฟล์ PNG i0_s0_t21000.png ใช้รูปแบบเดียวกัน', files: [['i0_s0_t21000.png', 'ALERT']] },
];

test.describe('กติกาสถานะ R1–R4 · G7 · รูปแบบจำลอง', () => {
  test.beforeEach(async () => {
    await resetAll();
  });

  for (const c of CASES) {
    const summary = c.files.map(([f, s]) => `${f.replace(/\.(jpg|png)$/, '')} → ${s}`).join(' · ');
    test(`${c.id} ${c.title}: ${summary}`, async ({ page }) => {
      await login(page, 'staff1');
      const names = c.files.map(([f]) => f);
      const r = await submitBatch(page, names.map((n) => makeFile(n)));
      expectAccepted(r);
      const rows = await waitForFinal(page, names, { timeoutMs: 60_000 });
      for (const [file, expected] of c.files) {
        const row = one(rows, file);
        await expect(page.locator(`[data-testid="result-row"][data-item="${file}"]`)).toBeVisible();
        expect(row.status, `${file} → data-status`).toBe(expected);
        // README ไม่กำหนดค่าก่อนแก้ผล: ยอมรับค่าว่างหรือค่าเท่าผลของระบบ
        expect(['', expected], `${file}: ยังไม่แก้ผล data-original-status ต้องว่างหรือเท่าผลของระบบ`).toContain(row.originalStatus);
        expect(row.unit).toBe('U1');
        expect(row.urgent).toBe('false');
      }
    });
  }
});
