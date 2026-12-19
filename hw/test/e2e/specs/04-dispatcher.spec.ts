import { test, expect } from '@playwright/test';
import {
  login, resetAll, setDispatcherPaused, submitBatch, expectAccepted, waitForFinal, readRows, many, mockFile, one, Row,
} from '../helpers';

/** G4 ลำดับ 4:1 · G5 ลองซ้ำ 3 ครั้ง · Outbox (QUEUED) และหน้า /results */

/** เรียงตาม data-seq แล้วคืนรูปแบบ U/N เช่น "UUUUN…" */
function pickPattern(rows: Row[]): { pattern: string; sorted: Row[] } {
  const sorted = [...rows].sort((a, b) => Number(a.seq) - Number(b.seq));
  return { pattern: sorted.map((r) => (r.urgent === 'true' ? 'U' : 'N')).join(''), sorted };
}

/** ตรวจกติกา G4 จากลำดับการหยิบ: ขณะมีปกติรอ ห้ามด่วนติดกันเกิน 4 */
function assertFairness(sorted: Row[]): void {
  let run = 0;
  for (let k = 0; k < sorted.length; k++) {
    const isUrgent = sorted[k].urgent === 'true';
    const normalWaiting = sorted.slice(k).some((r) => r.urgent !== 'true');
    if (isUrgent) {
      if (normalWaiting) expect(run, `seq ${sorted[k].seq}: ด่วนติดกันครบ 4 แล้วขณะมีปกติรอ ถัดไปต้องเป็นปกติ`).toBeLessThan(4);
      run += 1;
    } else {
      run = 0;
    }
  }
}

test.describe('G4 ลำดับ 4 : 1 (data-seq)', () => {
  test.beforeEach(async () => resetAll());
  test.afterEach(async () => setDispatcherPaused(false).catch(() => undefined));

  test('TC-G4-1 หยุด → ปกติ 10 + ด่วน 5 + ด่วน 5 → เปิด: ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ และด่วนทุกรายการถูกหยิบก่อนปกติรายการที่ 3', async ({ page }) => {
    await login(page, 'staff1');
    await setDispatcherPaused(true);
    const normals = many(10, 'n');
    const urgentA = many(5, 'ua');
    const urgentB = many(5, 'ub');
    expectAccepted(await submitBatch(page, normals), 'ปกติ 10');
    expectAccepted(await submitBatch(page, urgentA, { urgent: true }), 'ด่วนชุด A');
    expectAccepted(await submitBatch(page, urgentB, { urgent: true }), 'ด่วนชุด B');
    await setDispatcherPaused(false);

    const all = [...normals, ...urgentA, ...urgentB].map((f) => f.name);
    const rows = await waitForFinal(page, all, { timeoutMs: 90_000 });
    const { pattern, sorted } = pickPattern(rows);

    expect(sorted.map((r) => Number(r.seq)), 'data-seq หลัง reset ต้องเป็น 1..20 ไม่ซ้ำ').toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
    assertFairness(sorted);
    const thirdNormalSeq = Number(sorted.filter((r) => r.urgent !== 'true')[2].seq);
    const maxUrgentSeq = Math.max(...sorted.filter((r) => r.urgent === 'true').map((r) => Number(r.seq)));
    expect(maxUrgentSeq, 'ด่วนทุกรายการต้องถูกหยิบก่อนปกติรายการที่ 3').toBeLessThan(thirdNormalSeq);
    expect(pattern, 'ลำดับที่กติกา G4 กำหนด').toBe('UUUUNUUUUNUUNNNNNNNN');
    // ในกลุ่มเดียวกันเรียงตามเวลาที่รับ: ด่วนชุด A ทั้งหมดก่อนด่วนชุด B
    const seqOf = (names: string[]) => rows.filter((r) => names.includes(r.item)).map((r) => Number(r.seq));
    expect(Math.max(...seqOf(urgentA.map((f) => f.name)))).toBeLessThan(Math.min(...seqOf(urgentB.map((f) => f.name))));
  });

  test('TC-G4-2 ค่าขอบ: ด่วนติดกัน 3 → ถัดไปเป็นด่วนได้ · ด่วนติดกัน 4 → ถัดไปต้องเป็นปกติ', async ({ page }) => {
    await login(page, 'staff1');
    await setDispatcherPaused(true);
    const normals = many(2, 'n');
    const urgent = many(5, 'u');
    expectAccepted(await submitBatch(page, normals), 'ปกติ 2');
    expectAccepted(await submitBatch(page, urgent, { urgent: true }), 'ด่วน 5');
    await setDispatcherPaused(false);
    const rows = await waitForFinal(page, [...normals, ...urgent].map((f) => f.name));
    const { pattern, sorted } = pickPattern(rows);
    expect(pattern[3], 'หลังด่วนติดกัน 3 รายการ (มีปกติรอ) รายการที่ 4 ยังเป็นด่วนได้').toBe('U');
    expect(pattern[4], 'หลังด่วนติดกัน 4 รายการ รายการที่ 5 ต้องเป็นปกติ').toBe('N');
    expect(pattern).toBe('UUUUNUN');
    assertFairness(sorted);
  });

  test('TC-G4-3 ไม่มีปกติรอ: ด่วน 10 รายการถูกหยิบติดกันได้ data-seq 1–10', async ({ page }) => {
    await login(page, 'staff1');
    await setDispatcherPaused(true);
    const a = many(5, 'ua');
    const b = many(5, 'ub');
    expectAccepted(await submitBatch(page, a, { urgent: true }));
    expectAccepted(await submitBatch(page, b, { urgent: true }));
    await setDispatcherPaused(false);
    const rows = await waitForFinal(page, [...a, ...b].map((f) => f.name));
    const { pattern, sorted } = pickPattern(rows);
    expect(pattern).toBe('UUUUUUUUUU');
    expect(sorted.map((r) => Number(r.seq))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });
});

test.describe('G5 ลองซ้ำ 3 ครั้ง', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G5-1 fail2: ล้มเหลว 2 ครั้งแล้วครั้งที่ 3 สำเร็จ → ผลปกติ data-attempts=3', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 21000, 21000, 'fail2');
    expectAccepted(await submitBatch(page, [f]));
    const row = one(await waitForFinal(page, [f.name]), f.name);
    expect(row.status).toBe('OK');
    expect(row.attempts).toBe('3');
  });

  test('TC-G5-5 fail2 กับใบที่เข้า R1: ครั้งที่ 3 สำเร็จแล้วใช้กติกาตามปกติ → WARN data-attempts=3', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 600000, 600000, 'fail2');
    expectAccepted(await submitBatch(page, [f]));
    const row = one(await waitForFinal(page, [f.name]), f.name);
    expect(row.status).toBe('WARN');
    expect(row.attempts).toBe('3');
  });

  test('TC-G5-2 poison: ล้มเหลว 3 ครั้ง → ERROR data-attempts=3 ไม่มีครั้งที่ 4 · รายการอื่นในชุดได้ผลครบ', async ({ page }) => {
    await login(page, 'staff1');
    const poison = mockFile(2, 21000, 21000, 'poison');
    const others = [mockFile(2, 600000, 600000, 'o1'), mockFile(2, 21000, 21000, 'o2')];
    expectAccepted(await submitBatch(page, [others[0], poison, others[1]]));
    const rows = await waitForFinal(page, [poison.name, ...others.map((f) => f.name)]);
    const p = one(rows, poison.name);
    expect(p.status).toBe('ERROR');
    expect(p.attempts).toBe('3');
    expect(one(rows, others[0].name).status).toBe('WARN');
    expect(one(rows, others[1].name).status).toBe('OK');
    // ไม่มีครั้งที่ 4: รอเพิ่มแล้วอ่านซ้ำ
    await page.waitForTimeout(5_000);
    const again = one(await readRows(page), poison.name);
    expect(again.attempts).toBe('3');
    expect(again.status).toBe('ERROR');
  });

  test('TC-G5-3 สำเร็จครั้งแรก → data-attempts=1 และมี data-seq · data-upstream · data-request-id', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 21000, 21000);
    expectAccepted(await submitBatch(page, [f]));
    const row = one(await waitForFinal(page, [f.name]), f.name);
    expect(row.status).toBe('OK');
    expect(row.attempts).toBe('1');
    expect(row.seq).toBe('1');
    expect(row.upstream).not.toBe('');
    expect(row.requestId).not.toBe('');
  });

  test('TC-G5-4 ผู้ส่งงานส่งรายการที่ได้ ERROR ใหม่ได้ (ได้แถวใหม่ แถวเดิมไม่ถูกลองครั้งที่ 4)', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 21000, 21000, 'poison');
    expectAccepted(await submitBatch(page, [f]));
    await waitForFinal(page, [f.name]);
    expectAccepted(await submitBatch(page, [f]), 'ส่งรายการเดิมซ้ำ');
    const rows = await waitForFinal(page, [f.name]);
    expect(rows, 'ต้องมี 2 แถวของชื่อไฟล์เดียวกัน').toHaveLength(2);
    for (const r of rows) {
      expect(r.status).toBe('ERROR');
      expect(Number(r.attempts)).toBeLessThanOrEqual(3);
    }
  });
});

test.describe('Outbox และหน้า /results', () => {
  test.beforeEach(async () => resetAll());
  test.afterEach(async () => setDispatcherPaused(false).catch(() => undefined));

  test('TC-RES-1 ก่อนถูกหยิบ: QUEUED · data-seq ว่าง · data-attempts=0 · แถวใหม่อยู่บน', async ({ page }) => {
    await login(page, 'staff1');
    await setDispatcherPaused(true);
    const first = many(3, 'a');
    const second = many(2, 'b');
    expectAccepted(await submitBatch(page, first));
    expectAccepted(await submitBatch(page, second));
    const rows = await readRows(page);
    expect(rows).toHaveLength(5);
    for (const r of rows) {
      expect(r.status, `${r.item}`).toBe('QUEUED');
      expect(r.seq, `${r.item} data-seq ต้องว่าง`).toBe('');
      expect(r.attempts, `${r.item} data-attempts`).toBe('0');
    }
    const secondNames = second.map((f) => f.name);
    expect(rows.slice(0, 2).every((r) => secondNames.includes(r.item)), 'ชุดที่ส่งทีหลังต้องอยู่บน').toBe(true);

    await setDispatcherPaused(false);
    const done = await waitForFinal(page, [...first, ...second].map((f) => f.name));
    expect(done.every((r) => r.status === 'OK' && r.seq !== '')).toBe(true);
  });
  test('TC-RES-2 รายละเอียดแถวแสดงรายการ items และ raw.text ที่โมเดลตอบ (JSON items + total)', async ({ page }) => {
    await login(page, 'staff1');
    const f = mockFile(2, 99001, 100000);
    expectAccepted(await submitBatch(page, [f]));
    const row = one(await waitForFinal(page, [f.name]), f.name);
    expect(row.status).toBe('OK');
    const loc = page.locator(`[data-testid="result-row"][data-item="${f.name}"]`);
    await loc.locator('details summary').first().click();
    const raw = ((await loc.getByTestId('raw-text').textContent()) ?? '').trim();
    // โจทย์ 8 หัวข้อ 4: raw.text = JSON {"items": [...], "total": "..."} · mock ได้ I = 2 · T = 100000
    const j = JSON.parse(raw);
    expect(Array.isArray(j.items), 'raw.text ต้องมี items เป็น array').toBe(true);
    expect(j.items).toHaveLength(2);
    expect(String(j.total).replace(/[^0-9]/g, '')).toBe('100000');
    // รายการ items แสดงเป็นตาราง 1 แถวต่อ 1 รายการ
    await expect(loc.getByTestId('parsed-items').locator('tbody tr')).toHaveCount(2);
  });
});
