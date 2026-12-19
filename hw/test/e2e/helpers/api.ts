import { APIRequestContext, expect, request as pwRequest } from '@playwright/test';
import { BASE_URL, TEST_KEY } from './env';

/**
 * API ทดสอบตาม README ส่วนที่ 3 เท่านั้น:
 *   POST /api/test/reset
 *   POST /api/test/dispatcher  {"paused": true|false}
 * ต้องมี header X-Test-Key
 */
async function ctx(): Promise<APIRequestContext> {
  return pwRequest.newContext({ baseURL: BASE_URL });
}

export async function resetAll(key: string = TEST_KEY): Promise<void> {
  const c = await ctx();
  try {
    const res = await c.post('/api/test/reset', { headers: { 'X-Test-Key': key } });
    expect(res.status(), `POST /api/test/reset ต้องสำเร็จ (ได้ ${res.status()})`).toBeLessThan(300);
  } finally {
    await c.dispose();
  }
}

export async function setDispatcherPaused(paused: boolean, key: string = TEST_KEY): Promise<void> {
  const c = await ctx();
  try {
    const res = await c.post('/api/test/dispatcher', {
      headers: { 'X-Test-Key': key, 'Content-Type': 'application/json' },
      data: { paused },
    });
    expect(res.status(), `POST /api/test/dispatcher paused=${paused} ต้องสำเร็จ (ได้ ${res.status()})`).toBeLessThan(300);
  } finally {
    await c.dispose();
  }
}

/** เรียก API ทดสอบแบบดิบ (ไม่ assert) ใช้ใน TC-API-1 */
export async function rawTestApi(
  path: '/api/test/reset' | '/api/test/dispatcher',
  headers: Record<string, string>,
  data?: unknown,
): Promise<number> {
  const c = await ctx();
  try {
    const res = await c.post(path, { headers, data });
    return res.status();
  } finally {
    await c.dispose();
  }
}

/** GET /api/health */
export async function getHealth(): Promise<{ status: number; body: unknown }> {
  const c = await ctx();
  try {
    const res = await c.get('/api/health');
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = await res.text();
    }
    return { status: res.status(), body };
  } finally {
    await c.dispose();
  }
}
