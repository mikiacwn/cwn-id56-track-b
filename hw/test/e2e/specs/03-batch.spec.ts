import { test, expect, Page } from '@playwright/test';
import {
  login, resetAll, submitBatch, expectAccepted, expectRejected, waitForFinal, readRows, many, makeFile, mockFile, MAX_BYTES,
} from '../helpers';

/**
 * G1 ขนาดชุด · G2 ขนาดรายการ (ภาพ JPG/PNG ≤ 5 × 1024 × 1024 ไบต์) · G3 งานด่วน (README กติกากลาง · V7 · V8)
 * โจทย์ 8 เป็นแทร็ก B ที่รับภาพใบเสร็จ (`submit-files`) · กติกา G2 ส่วนข้อความ 1–500 ตัวอักษรไม่ใช้กับข้อนี้
 */

async function rowCount(page: Page): Promise<number> {
  return (await readRows(page)).length;
}

test.describe('G1 ขนาดชุด', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G1-1 ชุด 0 รายการถูกปฏิเสธ', async ({ page }) => {
    await login(page, 'staff1');
    await page.goto('/submit');
    const send = page.getByTestId('submit-send');
    if (await send.isDisabled()) {
      // ปุ่มส่งถูกปิดเมื่อไม่มีไฟล์ = ส่งไม่ได้ (ยอมรับ) · ต้องไม่มีรายการใหม่
      expect(await rowCount(page)).toBe(0);
      return;
    }
    await send.click();
    await page.waitForTimeout(1_000);
    const errVisible = await page.getByTestId('submit-error').isVisible().catch(() => false);
    // ยอมรับการกันด้วย HTML required (valueMissing) ด้วย เพราะไม่มีชุดใดถูกส่ง
    const valueMissing = await page
      .getByTestId('submit-files')
      .evaluate((el) => (el as HTMLInputElement).validity?.valueMissing === true)
      .catch(() => false);
    expect(errVisible || valueMissing, 'ชุด 0 รายการต้องแสดง submit-error (หรือถูกกันไม่ให้ส่ง)').toBe(true);
    expect(await rowCount(page), 'ต้องไม่บันทึกรายการใด').toBe(0);
  });

  test('TC-G1-2 ชุด 1 รายการถูกรับ และ data-urgent=false', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 21000, 21000);
    expectAccepted(await submitBatch(page, [f]));
    const rows = await waitForFinal(page, [f.name]);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe('OK');
    expect(rows[0].urgent).toBe('false');
    expect(rows[0].unit).toBe('U1');
  });

  test('TC-G1-3 ชุด 30 รายการถูกรับครบ 30 แถว และได้สถานะสุดท้ายภายใน 60 วินาที', async ({ page }) => {
    await login(page, 'staff1');
    const files = many(30, 'b');
    const t0 = Date.now();
    expectAccepted(await submitBatch(page, files));
    const rows = await waitForFinal(page, files.map((f) => f.name), { timeoutMs: 60_000, intervalMs: 1_000 });
    expect(rows).toHaveLength(30);
    expect(Date.now() - t0, 'ชุด 30 รายการต้องได้สถานะสุดท้ายครบใน 60 วินาที').toBeLessThanOrEqual(60_000);
    expect(rows.every((r) => r.status === 'OK')).toBe(true);
  });

  test('TC-G1-4 ชุด 31 รายการถูกปฏิเสธทั้งชุด ไม่มีแถวใหม่', async ({ page }) => {
    await login(page, 'staff1');
    const r = await submitBatch(page, many(31, 'x'));
    expectRejected(r);
    expect(await rowCount(page), 'ต้องไม่บันทึกรายการใดในชุด 31 (ไม่ตัดเหลือ 30)').toBe(0);
  });
});

test.describe('G2 ขนาดและชนิดรายการ', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G2-1 ภาพ 5,242,879 ไบต์ (ต่ำกว่าเพดาน 1 ไบต์) ถูกรับ', async ({ page }) => {
    await login(page, 'staff1');
    const f = makeFile('i2_s21000_t21000_5mbm1.jpg', { sizeBytes: MAX_BYTES - 1 });
    expect(f.buffer.length).toBe(5_242_879);
    expectAccepted(await submitBatch(page, [f]));
    const rows = await waitForFinal(page, [f.name]);
    expect(rows[0].status).toBe('OK');
  });

  test('TC-G2-2 ภาพ 5,242,880 ไบต์ (เท่าเพดาน 5 MB) ถูกรับ', async ({ page }) => {
    await login(page, 'staff1');
    const f = makeFile('i2_s21000_t21000_5mb.jpg', { sizeBytes: MAX_BYTES });
    expect(f.buffer.length).toBe(5_242_880);
    expectAccepted(await submitBatch(page, [f]));
    const rows = await waitForFinal(page, [f.name]);
    expect(rows[0].status).toBe('OK');
  });

  test('TC-G2-3 ภาพ 5,242,881 ไบต์ปนกับภาพปกติ 2 ภาพ ปฏิเสธทั้งชุด', async ({ page }) => {
    await login(page, 'staff1');
    const big = makeFile('i2_s21000_t21000_5mbp1.jpg', { sizeBytes: MAX_BYTES + 1 });
    expect(big.buffer.length).toBe(5_242_881);
    const r = await submitBatch(page, [mockFile(2, 21000, 21000, 'ok1'), big, mockFile(2, 21000, 21000, 'ok2')]);
    expectRejected(r);
    expect(await rowCount(page), 'ต้องไม่บันทึกรายการใดของชุด').toBe(0);
  });

  test('TC-G2-4 ภาพ PNG ถูกรับ', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 21000, 21000, 'png', 'png');
    expectAccepted(await submitBatch(page, [f]));
    const rows = await waitForFinal(page, [f.name]);
    expect(rows[0].status).toBe('OK');
  });

  test('TC-G2-5 ไฟล์ PDF (ไม่ใช่ JPG/PNG) ปนกับภาพปกติ ปฏิเสธทั้งชุด', async ({ page }) => {
    await login(page, 'staff1');
    const r = await submitBatch(page, [mockFile(2, 21000, 21000, 'ok1'), makeFile('receipt.pdf')]);
    expectRejected(r);
    expect(await rowCount(page)).toBe(0);
  });

  test('TC-G2-6 ไฟล์ข้อความที่ตั้งนามสกุล .jpg ปนกับภาพปกติ ปฏิเสธทั้งชุด', async ({ page }) => {
    await login(page, 'staff1');
    const fake = makeFile('i2_s21000_t21000_fake.jpg', { type: 'txt', mimeType: 'image/jpeg' });
    expect(fake.buffer.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(false);
    const r = await submitBatch(page, [mockFile(2, 21000, 21000, 'ok1'), fake]);
    expectRejected(r);
    expect(await rowCount(page)).toBe(0);
  });
});

test.describe('G3 งานด่วน', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G3-1 ชุดด่วน 4 รายการถูกรับ data-urgent=true', async ({ page }) => {
    await login(page, 'staff1');
    const files = many(4, 'u');
    expectAccepted(await submitBatch(page, files, { urgent: true }));
    const rows = await waitForFinal(page, files.map((f) => f.name));
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.urgent === 'true')).toBe(true);
  });

  test('TC-G3-2 ชุดด่วน 5 รายการถูกรับ data-urgent=true', async ({ page }) => {
    await login(page, 'staff1');
    const files = many(5, 'u');
    expectAccepted(await submitBatch(page, files, { urgent: true }));
    const rows = await waitForFinal(page, files.map((f) => f.name));
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.urgent === 'true')).toBe(true);
  });

  test('TC-G3-3 ชุดด่วน 6 รายการถูกปฏิเสธทั้งชุด', async ({ page }) => {
    await login(page, 'staff1');
    const r = await submitBatch(page, many(6, 'u'), { urgent: true });
    expectRejected(r);
    expect(await rowCount(page)).toBe(0);
  });
});
