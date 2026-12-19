import { Page, Request, expect } from '@playwright/test';
import { BASE_URL } from './env';
import { rowLocator } from './results';

const ORIGIN = new URL(BASE_URL).origin;

export type OverrideOutcome = {
  /** override-error แสดงหรือไม่ และข้อความ */
  errorText: string | null;
  /** คำขอที่ไม่ใช่ GET ตัวแรกหลังกด override-submit (ใช้ replay ใน TC-G8-6) */
  request: Request | null;
};

/**
 * แก้ผลผ่านกล่องโต้ตอบ: override-open (ในแถว) → override-status → override-reason → override-submit
 * ต้องอยู่ในฐานะผู้ตรวจทาน
 */
export async function overrideItem(page: Page, item: string, status: string, reason: string): Promise<OverrideOutcome> {
  await page.goto('/results');
  const row = rowLocator(page, item);
  await expect(row, `ต้องพบแถว ${item}`).toHaveCount(1);
  await row.getByTestId('override-open').click();

  const sel = page.getByTestId('override-status');
  await expect(sel).toBeVisible();
  await sel.selectOption(status);
  await page.getByTestId('override-reason').fill(reason);

  const reqPromise = page
    .waitForRequest(
      (r) => r.method() !== 'GET' && new URL(r.url()).origin === ORIGIN && !new URL(r.url()).pathname.startsWith('/api/test/'),
      { timeout: 8_000 },
    )
    .catch(() => null);
  await page.getByTestId('override-submit').click();
  const request = await reqPromise;
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(300);

  let errorText: string | null = null;
  const err = page.getByTestId('override-error');
  if (await err.isVisible().catch(() => false)) {
    const t = ((await err.textContent()) ?? '').trim();
    errorText = t.length > 0 ? t : null;
  }
  return { errorText, request };
}

/**
 * ส่งคำขอแก้ผลที่จับได้ซ้ำด้วย cookie ของผู้ใช้ปัจจุบันใน page (ไม่สมมุติเส้นทาง API ของเว็บ)
 * คืน HTTP status
 */
export async function replayRequest(page: Page, req: Request): Promise<number> {
  const headers = await req.allHeaders();
  const keep: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (['cookie', 'host', 'content-length', 'connection', 'origin', 'referer'].includes(k) || k.startsWith(':')) continue;
    keep[k] = v;
  }
  keep['origin'] = ORIGIN;
  const res = await page.request.fetch(req.url(), {
    method: req.method(),
    headers: keep,
    data: req.postDataBuffer() ?? undefined,
    maxRedirects: 0,
    failOnStatusCode: false,
  });
  return res.status();
}
