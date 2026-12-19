import { test, expect, Page } from '@playwright/test';
import {
  login, switchUser, resetAll, submitBatch, expectAccepted, waitForFinal, readRows, one, mockFile, overrideItem, replayRequest,
} from '../helpers';

/**
 * G8 การแก้ผล: ผู้ตรวจทานเท่านั้น · เหตุผล ≥ 10 ตัวอักษร (Unicode code point หลังตัดช่องว่างหัวท้าย)
 * เก็บสถานะเดิม (data-original-status)
 */
const ITEM = mockFile(2, 21000, 21000, 'ov'); // OK
const ITEM2 = mockFile(2, 21000, 21000, 'ov2'); // OK

async function prepare(page: Page): Promise<void> {
  await resetAll();
  await login(page, 'staff1');
  expectAccepted(await submitBatch(page, [ITEM, ITEM2]));
  const rows = await waitForFinal(page, [ITEM.name, ITEM2.name]);
  expect(rows.every((r) => r.status === 'OK')).toBe(true);
  await switchUser(page, 'reviewer1');
}

async function rowOf(page: Page, item: string) {
  return one(await readRows(page), item);
}

const cp = (s: string) => [...s.trim()].length;

test.describe('G8 การแก้ผล', () => {
  test('TC-G8-1 เหตุผล 9 ตัวอักษรถูกปฏิเสธ แสดง override-error และสถานะไม่เปลี่ยน', async ({ page }) => {
    await prepare(page);
    const reason = 'abcdefghi';
    expect(cp(reason)).toBe(9);
    const o = await overrideItem(page, ITEM.name, 'WARN', reason);
    expect(o.errorText, 'ต้องแสดง override-error').not.toBeNull();
    const r = await rowOf(page, ITEM.name);
    expect(r.status).toBe('OK');
  });

  test('TC-G8-2 เหตุผล 10 ตัวอักษรถูกรับ: data-status ใหม่ · data-original-status คงเดิม', async ({ page }) => {
    await prepare(page);
    const reason = 'abcdefghij';
    expect(cp(reason)).toBe(10);
    const o = await overrideItem(page, ITEM.name, 'WARN', reason);
    expect(o.errorText).toBeNull();
    const r = await rowOf(page, ITEM.name);
    expect(r.status).toBe('WARN');
    expect(r.originalStatus).toBe('OK');
  });

  test('TC-G8-3 เหตุผล 11 ตัวอักษรถูกรับ', async ({ page }) => {
    await prepare(page);
    const reason = 'abcdefghijk';
    expect(cp(reason)).toBe(11);
    const o = await overrideItem(page, ITEM.name, 'ALERT', reason);
    expect(o.errorText).toBeNull();
    const r = await rowOf(page, ITEM.name);
    expect(r.status).toBe('ALERT');
    expect(r.originalStatus).toBe('OK');
  });

  test('TC-G8-4 นับเป็น code point: ภาษาไทย 9 ตัว (ยอดไม่ตรง) ปฏิเสธ · 10 ตัว (ยอดอ่านผิด) รับ', async ({ page }) => {
    await prepare(page);
    const r9 = 'ยอดไม่ตรง';
    const r10 = 'ยอดอ่านผิด';
    expect(cp(r9)).toBe(9);
    expect(cp(r10)).toBe(10);
    const bad = await overrideItem(page, ITEM.name, 'WARN', r9);
    expect(bad.errorText, '9 code point ต้องถูกปฏิเสธ').not.toBeNull();
    expect((await rowOf(page, ITEM.name)).status).toBe('OK');
    const ok = await overrideItem(page, ITEM.name, 'WARN', r10);
    expect(ok.errorText, '10 code point ต้องถูกรับ').toBeNull();
    const r = await rowOf(page, ITEM.name);
    expect(r.status).toBe('WARN');
    expect(r.originalStatus).toBe('OK');
  });

  test('TC-G8-5 ตัดช่องว่างหัวท้ายก่อนนับ: "   abcdefghi   " ปฏิเสธ · "  abcdefghij  " รับ', async ({ page }) => {
    await prepare(page);
    const padded9 = '   abcdefghi   ';
    const padded10 = '  abcdefghij  ';
    expect(cp(padded9)).toBe(9);
    expect(cp(padded10)).toBe(10);
    const bad = await overrideItem(page, ITEM.name, 'WARN', padded9);
    expect(bad.errorText).not.toBeNull();
    expect((await rowOf(page, ITEM.name)).status).toBe('OK');
    const ok = await overrideItem(page, ITEM.name, 'WARN', padded10);
    expect(ok.errorText).toBeNull();
    expect((await rowOf(page, ITEM.name)).status).toBe('WARN');
  });

  test('TC-G8-6 ผู้ส่งงานแก้ผลไม่ได้: ไม่เห็น override-open และส่งคำขอแก้ผลซ้ำด้วยสิทธิ์ staff1 ไม่มีผล', async ({ page }) => {
    await prepare(page);
    // ผู้ตรวจทานแก้ OK → WARN (จับคำขอไว้) แล้วแก้ต่อเป็น ALERT
    const first = await overrideItem(page, ITEM.name, 'WARN', 'abcdefghij');
    expect(first.errorText).toBeNull();
    expect(first.request, 'ต้องจับคำขอแก้ผลได้').not.toBeNull();
    const second = await overrideItem(page, ITEM.name, 'ALERT', 'abcdefghijk');
    expect(second.errorText).toBeNull();
    expect((await rowOf(page, ITEM.name)).status).toBe('ALERT');

    await switchUser(page, 'staff1');
    await page.goto('/results');
    await expect(page.getByTestId('result-row').first()).toBeVisible();
    await expect(page.getByTestId('override-open'), 'staff1 ต้องไม่เห็นปุ่ม override-open').toHaveCount(0);
    const status = await replayRequest(page, first.request!);
    test.info().annotations.push({ type: 'replay-status', description: String(status) });

    await switchUser(page, 'reviewer1');
    const r = await rowOf(page, ITEM.name);
    expect(r.status, 'คำขอแก้ผลจาก staff1 ต้องไม่เปลี่ยนสถานะ').toBe('ALERT');
    expect(r.originalStatus).toBe('OK');
  });
  test('TC-G8-7 เก็บประวัติการแก้ผล: แก้ 2 ครั้งแล้วเห็นผู้แก้ · สถานะเดิม → ใหม่ ครบ 2 รายการ และ data-original-status ยังเป็นผลของระบบ', async ({ page }) => {
    await prepare(page);
    expect((await overrideItem(page, ITEM.name, 'WARN', 'ยอดรวมอ่านผิดหลักพัน')).errorText).toBeNull();
    expect((await overrideItem(page, ITEM.name, 'ALERT', 'ใบเสร็จไม่มีรายการจริง')).errorText).toBeNull();
    await page.goto('/results');
    const loc = page.locator(`[data-testid="result-row"][data-item="${ITEM.name}"]`);
    await loc.locator('details summary').first().click();
    const hist = loc.getByTestId('override-history-row');
    await expect(hist).toHaveCount(2);
    const h = await hist.evaluateAll((els) =>
      els.map((e) => [e.getAttribute('data-reviewer'), e.getAttribute('data-old-status'), e.getAttribute('data-new-status')]),
    );
    // README ไม่กำหนดลำดับการแสดง → เทียบแบบไม่สนลำดับ
    expect(h.map((x) => x.join('|')).sort()).toEqual(['reviewer1|OK|WARN', 'reviewer1|WARN|ALERT']);
    await expect(hist.first()).toContainText(/\d{1,2}:\d{2}/);
    const r = await rowOf(page, ITEM.name);
    expect(r.status).toBe('ALERT');
    expect(r.originalStatus).toBe('OK');
  });
});
