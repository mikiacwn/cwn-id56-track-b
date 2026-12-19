import { Locator, Page, expect } from '@playwright/test';
import { FINAL_STATUSES } from './env';

/** แอตทริบิวต์ของ result-row ตาม README ส่วนที่ 4 */
export type Row = {
  item: string;
  unit: string;
  urgent: string;
  status: string;
  originalStatus: string;
  seq: string;
  attempts: string;
  upstream: string;
  requestId: string;
  /** ลำดับแถวบนหน้า (0 = บนสุด) */
  index: number;
};

/** อ่าน data-* ของ element ทุกตัวที่ตรง locator */
export async function readData(locator: Locator): Promise<Record<string, string>[]> {
  return locator.evaluateAll((els) =>
    els.map((e) => {
      const o: Record<string, string> = {};
      for (const a of Array.from(e.attributes)) if (a.name.startsWith('data-')) o[a.name] = a.value;
      return o;
    }),
  );
}

/** อ่านทุก result-row ของหน้า /results (หน้าเดียว ไม่แบ่งหน้า) */
export async function readRows(page: Page, opts: { navigate?: boolean } = {}): Promise<Row[]> {
  if (opts.navigate !== false) await page.goto('/results');
  await page.waitForLoadState('domcontentloaded');
  const raw = await readData(page.getByTestId('result-row'));
  return raw.map((d, index) => ({
    item: d['data-item'] ?? '',
    unit: d['data-unit'] ?? '',
    urgent: d['data-urgent'] ?? '',
    status: d['data-status'] ?? '',
    originalStatus: d['data-original-status'] ?? '',
    seq: d['data-seq'] ?? '',
    attempts: d['data-attempts'] ?? '',
    upstream: d['data-upstream'] ?? '',
    requestId: d['data-request-id'] ?? '',
    index,
  }));
}

export const isFinal = (s: string) => (FINAL_STATUSES as readonly string[]).includes(s);

/**
 * โพลหน้า /results จนทุกแถวของ items (data-item = ชื่อไฟล์) มี data-status สุดท้าย
 * คืนแถวทั้งหมดของ items (ชื่อซ้ำได้หลายแถว)
 */
export async function waitForFinal(
  page: Page,
  items: string[],
  opts: { timeoutMs?: number; intervalMs?: number } = {},
): Promise<Row[]> {
  const timeoutMs = opts.timeoutMs ?? 90_000;
  const intervalMs = opts.intervalMs ?? 1_000;
  const want = new Set(items);
  const deadline = Date.now() + timeoutMs;
  let last: Row[] = [];
  for (;;) {
    const rows = await readRows(page);
    last = rows.filter((r) => want.has(r.item));
    const seen = new Set(last.map((r) => r.item));
    const missing = items.filter((i) => !seen.has(i));
    const pending = last.filter((r) => !isFinal(r.status));
    if (missing.length === 0 && pending.length === 0) return last;
    if (Date.now() > deadline) {
      throw new Error(
        `รอสถานะสุดท้ายเกิน ${timeoutMs} ms · ไม่พบแถว: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ' …' : ''}` +
          ` · ยังไม่สุดท้าย: ${pending.slice(0, 5).map((r) => `${r.item}=${r.status}`).join(', ')}`,
      );
    }
    await page.waitForTimeout(intervalMs);
  }
}

/** แถวเดียวของชื่อไฟล์นี้ (ต้องมีพอดี 1 แถว) */
export function one(rows: Row[], item: string): Row {
  const hit = rows.filter((r) => r.item === item);
  expect(hit.length, `ต้องมี result-row data-item="${item}" 1 แถว`).toBe(1);
  return hit[0];
}

/** locator ของแถวที่ data-item ตรง */
export function rowLocator(page: Page, item: string): Locator {
  return page.locator(`[data-testid="result-row"][data-item="${item.replace(/"/g, '\\"')}"]`);
}

/** จำนวน result-row บนหน้า /results */
export async function countRows(page: Page): Promise<number> {
  return (await readRows(page)).length;
}
