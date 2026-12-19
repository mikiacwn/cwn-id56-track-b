import { test, expect } from '@playwright/test';
import {
  login, switchUser, resetAll, submitBatch, expectAccepted, waitForFinal, readRows, many, expectDenied, expectAllowed, replayRequest,
} from '../helpers';

/** G12 สิทธิ์ (README กติกากลาง · ส่วนที่ 4 · V14) */
test.describe('G12 สิทธิ์ตามบทบาท', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G12-1 ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง: staff2 ไม่เห็น U1 · staff1 ไม่เห็น U2', async ({ page }) => {
    await login(page, 'staff1');
    const a = many(3, 's1_');
    expectAccepted(await submitBatch(page, a));
    await waitForFinal(page, a.map((f) => f.name));
    await switchUser(page, 'staff2');
    const b = many(2, 's2_');
    expectAccepted(await submitBatch(page, b));
    const rows2 = await waitForFinal(page, b.map((f) => f.name));
    expect(rows2.every((r) => r.unit === 'U2')).toBe(true);
    const all2 = await readRows(page);
    expect(all2.filter((r) => r.unit === 'U1'), 'staff2 ต้องไม่เห็นแถว U1').toHaveLength(0);
    expect(all2).toHaveLength(2);

    await switchUser(page, 'staff1');
    const all1 = await readRows(page);
    expect(all1.filter((r) => r.unit === 'U2'), 'staff1 ต้องไม่เห็นแถว U2').toHaveLength(0);
    expect(all1).toHaveLength(3);
  });

  test('TC-G12-2 ผู้ตรวจทานเห็นทุกหน่วยงาน มีปุ่ม override-open และเปิด /report ได้', async ({ page }) => {
    await login(page, 'staff1');
    const a = many(2, 'a');
    expectAccepted(await submitBatch(page, a));
    await switchUser(page, 'staff2');
    const b = many(2, 'b');
    expectAccepted(await submitBatch(page, b));
    await waitForFinal(page, b.map((f) => f.name));
    await switchUser(page, 'reviewer1');
    const rows = await waitForFinal(page, [...a, ...b].map((f) => f.name));
    expect(new Set(rows.map((r) => r.unit))).toEqual(new Set(['U1', 'U2']));
    await page.goto('/results');
    await expect(page.getByTestId('override-open')).toHaveCount(4);
    await expectAllowed(page, '/report');
    await expect(page.getByTestId('report-row').first()).toBeVisible();
  });

  test('TC-G12-3 ผู้ดูแลระบบเปิดได้เฉพาะ /telemetry: /submit · /results · /report ถูกปฏิเสธ และส่งงานซ้ำด้วยสิทธิ์ admin1 ไม่บันทึก', async ({ page }) => {
    // จับคำขอส่งงานของ staff1 ไว้ใช้ replay
    await login(page, 'staff1');
    const f = many(1, 'adm');
    const sub = await submitBatch(page, f);
    expectAccepted(sub);
    expect(sub.firstRequest, 'ต้องจับคำขอส่งงานได้').not.toBeNull();
    await waitForFinal(page, f.map((x) => x.name));

    await switchUser(page, 'admin1');
    await expectAllowed(page, '/telemetry');
    await expect(page.getByTestId('telemetry-pending')).toBeVisible();
    await expectDenied(page, '/submit');
    await expectDenied(page, '/results');
    await expectDenied(page, '/report');
    const status = await replayRequest(page, sub.firstRequest!);
    test.info().annotations.push({ type: 'replay-status', description: String(status) });

    await switchUser(page, 'reviewer1');
    const rows = await readRows(page);
    expect(rows.filter((r) => r.item === f[0].name), 'คำขอส่งงานด้วยสิทธิ์ admin1 ต้องไม่สร้างรายการ').toHaveLength(1);
  });

  test('TC-G12-4 ผู้ส่งงานเปิด /telemetry และ /report ไม่ได้ และไม่เห็น override-open', async ({ page }) => {
    await login(page, 'staff1');
    const f = many(1, 'st');
    expectAccepted(await submitBatch(page, f));
    await waitForFinal(page, f.map((x) => x.name));
    await expect(page.getByTestId('override-open')).toHaveCount(0);
    await expectDenied(page, '/telemetry');
    await expectDenied(page, '/report');
  });

  test('TC-G12-5 ผู้ที่ยังไม่ล็อกอินถูกพากลับ /login หรือได้ 403 ทุกหน้า', async ({ page }) => {
    for (const p of ['/submit', '/results', '/report', '/telemetry']) {
      await expectDenied(page, p);
    }
  });
});
