import { test, expect, Page } from '@playwright/test';
import {
  login, switchUser, resetAll, setDispatcherPaused, submitBatch, submitAllAccepted, expectAccepted, expectRejected,
  retryAfterOf429, readRows, readTelemetry, many,
} from '../helpers';

/**
 * G6 เพดาน 429: P = รายการปกติ QUEUED + PROCESSING · รับเมื่อ P + n ≤ 200
 * Retry-After = max(60, ⌈(P + n − 200) ÷ 8⌉ × 60) · ชุดด่วนไม่นับและไม่ถูกปฏิเสธ
 * วิธี: หยุด Dispatcher → เติมคิวปกติ → ส่งชุดที่ค่าขอบ (README ส่วนที่ 3)
 */

/** เติมคิวปกติให้ P = target ด้วยชุดละ ≤ 30 (ต้องหยุด Dispatcher ก่อน) */
async function fillBacklog(page: Page, target: number, tag = 'q'): Promise<void> {
  const batches: ReturnType<typeof many>[] = [];
  let made = 0;
  let b = 0;
  while (made < target) {
    const n = Math.min(30, target - made);
    batches.push(many(n, `${tag}${b}_`));
    made += n;
    b += 1;
  }
  await submitAllAccepted(page, batches);
}

test.describe('G6 เพดาน 200 และ HTTP 429', () => {
  test.beforeEach(async () => {
    await resetAll();
    await setDispatcherPaused(true);
  });
  test.afterEach(async () => {
    await setDispatcherPaused(false).catch(() => undefined);
    await resetAll().catch(() => undefined);
  });

  test('TC-G6-1 P + n = 199 รับ และ P + n = 200 รับ', async ({ page }) => {
    await login(page, 'staff1');
    await fillBacklog(page, 180); // P = 180
    expectAccepted(await submitBatch(page, many(19, 'e199_')), 'P 180 + n 19 = 199');
    expectAccepted(await submitBatch(page, many(1, 'e200_')), 'P 199 + n 1 = 200');
    const rows = await readRows(page);
    expect(rows.filter((r) => r.urgent === 'false')).toHaveLength(200);
  });

  test('TC-G6-2 P = 200 ส่งปกติ 1 (P + n = 201) → 429 + Retry-After: 60 และไม่บันทึกรายการ', async ({ page }) => {
    await login(page, 'staff1');
    await fillBacklog(page, 200);
    const r = await submitBatch(page, many(1, 'e201_'));
    expect(retryAfterOf429(r)).toBe(60);
    expectRejected(r);
    const rows = await readRows(page);
    expect(rows, 'ไม่มีรายการของชุดที่ถูกปฏิเสธ').toHaveLength(200);
    expect(rows.some((x) => x.item.includes('e201_'))).toBe(false);
  });

  test('TC-G6-3 P = 200 ส่งปกติ 9 (P + n = 209) → 429 + Retry-After: 120', async ({ page }) => {
    await login(page, 'staff1');
    await fillBacklog(page, 200);
    const r = await submitBatch(page, many(9, 'e209_'));
    expect(retryAfterOf429(r), 'max(60, ⌈9 ÷ 8⌉ × 60) = 120').toBe(120);
    expectRejected(r);
    expect(await readRows(page)).toHaveLength(200);
  });

  test('TC-G6-5 P = 200 ส่งปกติ 30 (P + n = 230) → 429 + Retry-After: 240', async ({ page }) => {
    await login(page, 'staff1');
    await fillBacklog(page, 200);
    const r = await submitBatch(page, many(30, 'e230_'));
    expect(retryAfterOf429(r), 'max(60, ⌈30 ÷ 8⌉ × 60) = 240').toBe(240);
    expectRejected(r);
    expect(await readRows(page)).toHaveLength(200);
  });

  test('TC-G6-4 P = 200 ชุดด่วน 5 รายการยังถูกรับ (ด่วนไม่นับใน P)', async ({ page }) => {
    await login(page, 'staff1');
    await fillBacklog(page, 200);
    const r = await submitBatch(page, many(5, 'urg_'), { urgent: true });
    expectAccepted(r, 'ชุดด่วน 5 ที่ P = 200');
    expect(r.posts.some((p) => p.status === 429)).toBe(false);
    const rows = await readRows(page);
    expect(rows.filter((x) => x.urgent === 'true')).toHaveLength(5);
    // ด่วนไม่ถูกนับ: telemetry-pending ยัง 200
    await switchUser(page, 'admin1');
    const t = await readTelemetry(page);
    expect(t.pending).toBe(200);
  });

  test('TC-TEL-1 telemetry-pending นับเฉพาะรายการปกติ QUEUED + PROCESSING', async ({ page }) => {
    await login(page, 'staff1');
    expectAccepted(await submitBatch(page, many(7, 'n')));
    expectAccepted(await submitBatch(page, many(3, 'u'), { urgent: true }));
    await switchUser(page, 'admin1');
    const t = await readTelemetry(page);
    expect(t.pending, 'ปกติ 7 รอ · ด่วน 3 ไม่นับ').toBe(7);
    await setDispatcherPaused(false);
    await expect.poll(async () => (await readTelemetry(page)).pending, { timeout: 60_000, intervals: [1_000] }).toBe(0);
  });
});
