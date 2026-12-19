import { test, expect } from '@playwright/test';
import { getHealth, login, resetAll, rawTestApi, submitBatch, expectAccepted, waitForFinal, many, readRows, USERS, STUDENT_TAG, TEST_KEY, UserName } from '../helpers';

/** V1 · build-stamp · API ทดสอบ (README ส่วนที่ 1–4) */
test.describe('การเปิดระบบ · บัญชี · build-stamp · API ทดสอบ', () => {
  test('TC-V1-1 GET /api/health ตอบ 200 {"status":"ok"}', async ({ page }) => {
    const h = await getHealth();
    expect(h.status).toBe(200);
    expect(h.body).toEqual(expect.objectContaining({ status: 'ok' }));
    // ให้มีภาพในวิดีโอ: เปิด endpoint เดียวกันในเบราว์เซอร์
    await page.goto('/api/health');
    await expect(page.locator('body')).toContainText('ok');
  });

  test('TC-V1-2 ล็อกอินได้ครบ 4 บัญชีด้วยรหัสผ่านของโหมดจำลอง', async ({ page }) => {
    for (const u of Object.keys(USERS) as UserName[]) {
      await page.context().clearCookies();
      await login(page, u);
      await expect(page.getByTestId('build-stamp')).toBeVisible();
    }
  });

  test('TC-V1-3 รหัสผ่านผิดเข้าไม่ได้และแสดง login-error', async ({ page }) => {
    await page.goto('/login');
    await page.getByTestId('login-username').fill('staff1');
    await page.getByTestId('login-password').fill('wrong-password');
    await page.getByTestId('login-submit').click();
    await expect(page.getByTestId('login-error')).toBeVisible();
    expect(new URL(page.url()).pathname).toMatch(/^\/login/);
    // ยังเข้า /submit ไม่ได้
    const res = await page.goto('/submit');
    if ((res?.status() ?? 0) !== 403) {
      await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/login/);
    }
  });

  test('TC-STAMP-1 build-stamp ทุกหน้าแสดง STUDENT_TAG · AI_MODE · commit สั้น · เวลา UTC', async ({ page }) => {
    const pages: Array<[UserName | null, string]> = [
      [null, '/login'],
      ['staff1', '/submit'],
      ['staff1', '/results'],
      ['reviewer1', '/report'],
      ['admin1', '/telemetry'],
    ];
    let current: UserName | null = null;
    for (const [user, path] of pages) {
      if (user && user !== current) {
        await page.context().clearCookies();
        await login(page, user);
        current = user;
      }
      await page.goto(path);
      const stamp = page.getByTestId('build-stamp');
      await expect(stamp, `${path} ต้องมี build-stamp`).toBeVisible();
      const t = (await stamp.textContent()) ?? '';
      expect(t, `${path}: STUDENT_TAG`).toContain(STUDENT_TAG);
      expect(t, `${path}: AI_MODE`).toMatch(/mock/i);
      expect(t, `${path}: commit แบบสั้น`).toMatch(/\b[0-9a-f]{7,12}\b/);
      expect(t, `${path}: เวลา UTC`).toMatch(/\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}|\d{2}:\d{2}(:\d{2})?\s*(UTC|Z)/);
    }
  });

  test('TC-API-1 API ทดสอบปฏิเสธเมื่อไม่มีหรือผิด X-Test-Key และไม่ล้างข้อมูล', async ({ page }) => {
    await resetAll();
    await login(page, 'staff1');
    const files = many(2, 'k');
    expectAccepted(await submitBatch(page, files));
    await waitForFinal(page, files.map((f) => f.name));

    const noKey = await rawTestApi('/api/test/reset', {});
    const badKey = await rawTestApi('/api/test/reset', { 'X-Test-Key': `${TEST_KEY}-wrong` });
    const badPause = await rawTestApi('/api/test/dispatcher', { 'X-Test-Key': 'nope', 'Content-Type': 'application/json' }, { paused: true });
    expect(noKey, 'reset ไม่มี key ต้องไม่สำเร็จ').toBeGreaterThanOrEqual(400);
    expect(badKey, 'reset key ผิดต้องไม่สำเร็จ').toBeGreaterThanOrEqual(400);
    expect(badPause, 'dispatcher key ผิดต้องไม่สำเร็จ').toBeGreaterThanOrEqual(400);

    const rows = await readRows(page);
    expect(rows.filter((r) => files.some((f) => f.name === r.item)).length, 'ข้อมูลต้องยังอยู่').toBe(2);
  });
});
