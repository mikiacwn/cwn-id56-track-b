import { Page, expect } from '@playwright/test';
import { PASSWORD, UserName } from './env';

/** ล็อกอินด้วย data-testid ของหน้า /login แล้วรอให้ออกจาก /login */
export async function login(page: Page, user: UserName | string, password: string = PASSWORD): Promise<void> {
  await page.goto('/login');
  await page.getByTestId('login-username').fill(user);
  await page.getByTestId('login-password').fill(password);
  await page.getByTestId('login-submit').click();
  await expect
    .poll(() => new URL(page.url()).pathname, { message: `ล็อกอิน ${user} ต้องออกจาก /login`, timeout: 15_000 })
    .not.toMatch(/^\/login/);
}

/**
 * เปลี่ยนผู้ใช้ใน page เดิม (ล้าง cookie + storage แล้วล็อกอินใหม่)
 * ใช้ page เดียวต่อ test เพื่อให้ได้วิดีโอเดียวต่อ Test Case
 */
export async function switchUser(page: Page, user: UserName): Promise<void> {
  await page.context().clearCookies();
  try {
    await page.evaluate(() => {
      try {
        localStorage.clear();
        sessionStorage.clear();
      } catch {
        /* about:blank */
      }
    });
  } catch {
    /* ignore */
  }
  await login(page, user);
}

/**
 * ตรวจว่าผู้ใช้ปัจจุบันเข้า path ไม่ได้: ได้ HTTP 403 หรือถูกพากลับ /login (README ส่วนที่ 4)
 */
export async function expectDenied(page: Page, path: string): Promise<void> {
  const res = await page.goto(path);
  const status = res?.status() ?? 0;
  if (status === 403) return;
  await expect
    .poll(() => new URL(page.url()).pathname, {
      message: `${path} ต้องได้ 403 หรือถูกพากลับ /login (ได้ HTTP ${status} ที่ ${page.url()})`,
      timeout: 8_000,
    })
    .toMatch(/^\/login/);
}

/** ตรวจว่าผู้ใช้ปัจจุบันเข้า path ได้ (ไม่ใช่ 403 และไม่ถูกพากลับ /login) */
export async function expectAllowed(page: Page, path: string): Promise<void> {
  const res = await page.goto(path);
  expect(res?.status() ?? 0, `${path} ต้องเปิดได้`).toBeLessThan(400);
  await page.waitForLoadState('networkidle').catch(() => undefined);
  expect(new URL(page.url()).pathname, `${path} ต้องไม่ถูกพากลับ /login`).not.toMatch(/^\/login/);
}
