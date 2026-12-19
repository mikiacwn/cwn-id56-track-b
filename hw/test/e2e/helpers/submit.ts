import { Page, Request, Response, expect } from '@playwright/test';
import { BASE_URL } from './env';
import { UploadFile } from './files';

export type PostSeen = { url: string; method: string; status: number; headers: Record<string, string> };
export type SubmitResult = {
  /** คำขอ POST ทุกคำขอไปที่ origin ของเว็บที่เกิดหลังกด submit-send (ไม่รวม /api/test/*) */
  posts: PostSeen[];
  /** คำขอ POST แรก (ใช้ replay ใน TC-G12-3) */
  firstRequest: Request | null;
  /** ข้อความใน submit-error (ถ้าแสดง) */
  errorText: string | null;
};

const ORIGIN = new URL(BASE_URL).origin;

function isAppPost(r: Request): boolean {
  if (r.method() !== 'POST') return false;
  let u: URL;
  try {
    u = new URL(r.url());
  } catch {
    return false;
  }
  return u.origin === ORIGIN && !u.pathname.startsWith('/api/test/');
}

/**
 * ส่งงาน 1 ชุดผ่านหน้า /submit:
 *   setInputFiles(submit-files, buffers) → ตั้ง submit-urgent → กด submit-send
 * ไม่สมมุติเส้นทาง API ภายในของเว็บ: เก็บทุก POST ไปที่ origin เดียวกันที่เกิดหลังกดส่ง
 */
export async function submitBatch(
  page: Page,
  files: UploadFile[],
  opts: { urgent?: boolean; settleMs?: number } = {},
): Promise<SubmitResult> {
  // เปิด /submit ใหม่ทุกครั้ง กัน submit-error ค้างจากชุดก่อน
  await page.goto('/submit');
  const input = page.getByTestId('submit-files');
  await expect(input).toBeAttached();
  await input.setInputFiles(files.map((f) => ({ name: f.name, mimeType: f.mimeType, buffer: f.buffer })));

  const urgent = page.getByTestId('submit-urgent');
  if (opts.urgent) await urgent.check();
  else if (await urgent.isChecked().catch(() => false)) await urgent.uncheck();

  const posts: PostSeen[] = [];
  let firstRequest: Request | null = null;
  const onResponse = async (res: Response) => {
    const req = res.request();
    if (!isAppPost(req)) return;
    if (!firstRequest) firstRequest = req;
    posts.push({ url: res.url(), method: req.method(), status: res.status(), headers: await res.allHeaders() });
  };
  page.on('response', onResponse);
  try {
    const firstPost = page.waitForResponse((r) => isAppPost(r.request()), { timeout: 20_000 }).catch(() => null);
    await page.getByTestId('submit-send').click();
    await firstPost;
    await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);
    await page.waitForTimeout(opts.settleMs ?? 300);
  } finally {
    page.off('response', onResponse);
  }

  let errorText: string | null = null;
  const err = page.getByTestId('submit-error');
  if (await err.isVisible().catch(() => false)) {
    const t = ((await err.textContent()) ?? '').trim();
    errorText = t.length > 0 ? t : null;
  }
  return { posts, firstRequest, errorText };
}

/** ชุดถูกรับ: ไม่มี submit-error และไม่มี POST ที่ได้ 4xx/5xx */
export function expectAccepted(r: SubmitResult, label = 'ชุดนี้'): void {
  const bad = r.posts.filter((p) => p.status >= 400);
  expect(bad, `${label} ต้องถูกรับ แต่มี POST ที่ล้มเหลว: ${JSON.stringify(bad)}`).toEqual([]);
  expect(r.errorText, `${label} ต้องไม่มี submit-error`).toBeNull();
}

/** ชุดถูกปฏิเสธ: แสดงข้อความใน submit-error (README ส่วนที่ 4) */
export function expectRejected(r: SubmitResult, label = 'ชุดนี้'): void {
  expect(r.errorText, `${label} ต้องถูกปฏิเสธและแสดงข้อความใน submit-error`).not.toBeNull();
}

/** หา POST ที่ได้ 429 แล้วคืนค่า Retry-After (วินาที) */
export function retryAfterOf429(r: SubmitResult): number {
  const hit = r.posts.find((p) => p.status === 429);
  expect(hit, `ต้องมีคำขอส่งชุดที่ได้ HTTP 429 (เห็น: ${JSON.stringify(r.posts.map((p) => [p.url, p.status]))})`).toBeTruthy();
  const v = hit!.headers['retry-after'];
  expect(v, 'คำตอบ 429 ต้องมี header Retry-After').toBeTruthy();
  return Number(v);
}

/** ส่งหลายชุดต่อกัน (เช่นเติมคิวให้ P = 200) ทุกชุดต้องถูกรับ */
export async function submitAllAccepted(page: Page, batches: UploadFile[][], urgent = false): Promise<void> {
  for (const [i, b] of batches.entries()) {
    const r = await submitBatch(page, b, { urgent });
    expectAccepted(r, `ชุดที่ ${i + 1} (${b.length} รายการ)`);
  }
}
