import { test, expect, Page } from '@playwright/test';
import {
  switchUser, resetAll, setDispatcherPaused, submitBatch, expectAccepted, waitForFinal, chunk, fileOf, many,
  readReport, unitRow, todayBangkok, expectedOkRate, downloadCsv, overrideItem, CSV_HEADER, UploadFile, UserName, ReportRow,
} from '../helpers';
import { readData } from '../helpers/results';

/**
 * G9 อัตราปกติรายวัน · G10 สีแดง (โจทย์ 8: < 80.0) · G11 CSV · หน้า /report
 * ตัวเลขทุกชุดสร้างจากไฟล์รูปแบบจำลองของวันนี้ (Asia/Bangkok)
 *   OK i2_s21000_t21000 · WARN i2_s600000_t600000 (R1) · ALERT i0_s0_t21000 (R3) · INVALID i2_s21000_t0 (R4) · ERROR …_poison
 */
type Counts = Partial<Record<'OK' | 'WARN' | 'ALERT' | 'INVALID' | 'ERROR', number>>;

function filesFor(c: Counts, tag: string): UploadFile[] {
  const out: UploadFile[] = [];
  for (const [status, n] of Object.entries(c) as [keyof typeof fileOf, number][]) {
    for (let i = 1; i <= n; i++) out.push(fileOf[status](`${tag}${status.toLowerCase()}${String(i).padStart(3, '0')}`));
  }
  return out;
}

/** ผู้ส่งงานส่งรายการตามจำนวนสถานะที่ต้องการ แล้วรอสถานะสุดท้ายครบ */
async function seed(page: Page, user: UserName, c: Counts, tag: string): Promise<UploadFile[]> {
  await switchUser(page, user);
  const files = filesFor(c, tag);
  for (const b of chunk(files, 30)) expectAccepted(await submitBatch(page, b));
  await waitForFinal(page, files.map((f) => f.name), { timeoutMs: 180_000, intervalMs: 2_000 });
  return files;
}

async function u1(page: Page) {
  await switchUser(page, 'reviewer1');
  return unitRow(await readReport(page), 'U1');
}

/** อ่าน report-row บนหน้าปัจจุบันโดยไม่ navigate */
async function currentRows(page: Page): Promise<ReportRow[]> {
  const raw = await readData(page.getByTestId('report-row'));
  return raw.map((d) => ({
    unit: d['data-unit'] ?? '',
    okRate: d['data-ok-rate'] ?? '',
    alert: d['data-alert'] ?? '',
    total: d['data-total'] ?? '',
    nOk: d['data-n-ok'] ?? '',
    nWarn: d['data-n-warn'] ?? '',
    nAlert: d['data-n-alert'] ?? '',
    nInvalid: d['data-n-invalid'] ?? '',
    nError: d['data-n-error'] ?? '',
  }));
}

/** total ของ U1 บนหน้าปัจจุบัน ('' = ไม่มีแถว U1) */
async function u1Total(page: Page): Promise<string> {
  const r = (await currentRows(page)).find((x) => x.unit === 'U1');
  return r ? r.total : '';
}

function shiftDate(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

test.describe('G9 อัตราปกติรายวัน', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G9-1 ตัวหารเป็น 0 (มีแต่ INVALID และ ERROR) → data-ok-rate=NA · total นับ INVALID และ ERROR', async ({ page }) => {
    await seed(page, 'staff1', { INVALID: 1, ERROR: 1 }, 'g91');
    const r = await u1(page);
    expect(r.okRate).toBe('NA');
    expect(r.total).toBe('2');
    expect(r.nInvalid).toBe('1');
    expect(r.nError).toBe('1');
  });

  test('TC-G9-2 OK 8 · WARN 1 · ALERT 1 · INVALID 1 · ERROR 1 → 80.0 (ไม่นับ INVALID/ERROR) total 12 · ไม่แดง', async ({ page }) => {
    await seed(page, 'staff1', { OK: 8, WARN: 1, ALERT: 1, INVALID: 1, ERROR: 1 }, 'g92');
    const r = await u1(page);
    expect(expectedOkRate(8, 1, 1)).toBe('80.0');
    expect(r.okRate).toBe('80.0');
    expect([r.total, r.nOk, r.nWarn, r.nAlert, r.nInvalid, r.nError]).toEqual(['12', '8', '1', '1', '1', '1']);
    expect(r.alert).toBe('none');
  });

  test('TC-G9-3 ใช้สถานะหลังแก้ผล: OK 8 · WARN 1 · ALERT 1 แก้ OK 1 รายการเป็น WARN → 70.0 และขึ้นแดง', async ({ page }) => {
    const files = await seed(page, 'staff1', { OK: 8, WARN: 1, ALERT: 1 }, 'g93');
    const before = await u1(page);
    expect(before.okRate).toBe('80.0');
    expect(before.alert).toBe('none');
    const target = files.find((f) => f.name.includes('g93ok'))!;
    const o = await overrideItem(page, target.name, 'WARN', 'ยอดรวมไม่ตรงกับใบเสร็จจริง');
    expect(o.errorText).toBeNull();
    const r = unitRow(await readReport(page), 'U1');
    expect(expectedOkRate(7, 2, 1)).toBe('70.0');
    expect(r.okRate).toBe('70.0');
    expect(r.nOk).toBe('7');
    expect(r.nWarn).toBe('2');
    expect(r.total).toBe('10');
    expect(r.alert).toBe('red');
  });

  test('TC-G9-4 ปัดครึ่งขึ้น: OK 1 · WARN 15 (6.25) → 6.3 · OK 2 · WARN 1 (66.66…) → 66.7', async ({ page }) => {
    await seed(page, 'staff1', { OK: 1, WARN: 15 }, 'g94');
    await seed(page, 'staff2', { OK: 2, WARN: 1 }, 'g94b');
    expect(expectedOkRate(1, 15, 0)).toBe('6.3');
    expect(expectedOkRate(2, 1, 0)).toBe('66.7');
    await switchUser(page, 'reviewer1');
    const rows = await readReport(page);
    expect(unitRow(rows, 'U1').okRate).toBe('6.3');
    expect(unitRow(rows, 'U1').alert).toBe('red');
    expect(unitRow(rows, 'U2').okRate).toBe('66.7');
  });
});

test.describe('G10 สีแดงที่ค่าขอบ 80.0', () => {
  test.beforeEach(async () => resetAll());

  test('TC-G10-1 OK 107 · WARN 27 (79.85 → 79.9) ต่ำกว่าเกณฑ์ 0.1 → red', async ({ page }) => {
    test.setTimeout(360_000);
    await seed(page, 'staff1', { OK: 107, WARN: 27 }, 'g101');
    expect(expectedOkRate(107, 27, 0)).toBe('79.9');
    const r = await u1(page);
    expect(r.okRate).toBe('79.9');
    expect(r.alert).toBe('red');
  });

  test('TC-G10-2 OK 4 · ALERT 1 (80.0) เท่ากับเกณฑ์ → none (ALERT อยู่ในตัวหาร)', async ({ page }) => {
    await seed(page, 'staff1', { OK: 4, ALERT: 1 }, 'g102');
    const r = await u1(page);
    expect(r.okRate).toBe('80.0');
    expect(r.alert).toBe('none');
  });

  test('TC-G10-3 OK 109 · WARN 27 (80.147 → 80.1) สูงกว่าเกณฑ์ 0.1 → none', async ({ page }) => {
    test.setTimeout(360_000);
    await seed(page, 'staff1', { OK: 109, WARN: 27 }, 'g103');
    expect(expectedOkRate(109, 27, 0)).toBe('80.1');
    const r = await u1(page);
    expect(r.okRate).toBe('80.1');
    expect(r.alert).toBe('none');
  });
});

test.describe('G11 CSV และหน้า /report', () => {
  test.beforeEach(async () => resetAll());
  test.afterEach(async () => setDispatcherPaused(false).catch(() => undefined));

  test('TC-G11-1 CSV คอลัมน์ตามลำดับ และตัวเลขตรงกับ report-row ทุกหน่วยงาน', async ({ page }) => {
    await seed(page, 'staff1', { OK: 8, WARN: 1, ALERT: 1, INVALID: 1, ERROR: 1 }, 'g111');
    await seed(page, 'staff2', { OK: 1, ALERT: 1 }, 'g112');
    await switchUser(page, 'reviewer1');
    const rows = await readReport(page);
    const date = await page.getByTestId('report-date').inputValue();
    const csv = await downloadCsv(page);
    expect(csv.header).toBe(CSV_HEADER);
    for (const unit of ['U1', 'U2']) {
      const r = unitRow(rows, unit);
      const c = csv.rows.filter((x) => x.unit === unit);
      expect(c, `CSV ต้องมีแถว ${unit} 1 แถว`).toHaveLength(1);
      expect(c[0].date).toBe(date);
      expect([c[0].total, c[0].ok, c[0].warn, c[0].alert, c[0].invalid, c[0].error, c[0].ok_rate]).toEqual([
        r.total, r.nOk, r.nWarn, r.nAlert, r.nInvalid, r.nError, r.okRate,
      ]);
    }
    expect(csv.rows.find((x) => x.unit === 'U1')).toEqual(
      expect.objectContaining({ total: '12', ok: '8', warn: '1', alert: '1', invalid: '1', error: '1', ok_rate: '80.0' }),
    );
    expect(unitRow(rows, 'U2').okRate).toBe('50.0');
  });

  test('TC-RPT-1 /report เปิดมาเป็นวันนี้ (Asia/Bangkok) · 1 แถวต่อหน่วยงาน · total นับเฉพาะสถานะสุดท้าย', async ({ page }) => {
    await seed(page, 'staff1', { OK: 2 }, 'r1');
    await seed(page, 'staff2', { WARN: 1 }, 'r2');
    // รายการที่ยังไม่ได้สถานะสุดท้ายต้องไม่ถูกนับใน total
    await setDispatcherPaused(true);
    await switchUser(page, 'staff1');
    expectAccepted(await submitBatch(page, many(2, 'pend')));
    await switchUser(page, 'reviewer1');
    const rows = await readReport(page);
    expect(await page.getByTestId('report-date').inputValue()).toBe(todayBangkok());
    const units = rows.map((r) => r.unit);
    expect(new Set(units).size, 'data-unit ต้องไม่ซ้ำ').toBe(units.length);
    expect(unitRow(rows, 'U1').total).toBe('2');
    expect(unitRow(rows, 'U2').total).toBe('1');
    expect(unitRow(rows, 'U2').nWarn).toBe('1');
  });

  test('TC-RPT-2 เปลี่ยน report-date แล้วรายงานเปลี่ยนตามทันทีโดยไม่ต้องกด Enter หรือปุ่ม', async ({ page }) => {
    await seed(page, 'staff1', { OK: 3 }, 'rd');
    await switchUser(page, 'reviewer1');
    await readReport(page);
    const today = todayBangkok();
    expect(await page.getByTestId('report-date').inputValue()).toBe(today);
    expect(await u1Total(page)).toBe('3');

    // เปลี่ยนเป็นเมื่อวาน (ไม่มีรายการ) ด้วย fill เท่านั้น ไม่กด Enter ไม่กดปุ่ม
    const yesterday = shiftDate(today, -1);
    await page.getByTestId('report-date').fill(yesterday);
    await expect
      .poll(async () => ['', '0'].includes(await u1Total(page)), {
        message: `เลือก ${yesterday} แล้ว report-row ของ U1 ต้องเป็นของวันนั้น (ไม่มีแถว หรือ total 0) โดยไม่ต้องกด Enter`,
        timeout: 10_000,
      })
      .toBe(true);
    await expect(page.getByTestId('report-date')).toHaveValue(yesterday);

    // เปลี่ยนกลับเป็นวันนี้
    await page.getByTestId('report-date').fill(today);
    await expect
      .poll(async () => u1Total(page), { message: 'เลือกวันนี้แล้ว total ของ U1 ต้องกลับเป็น 3', timeout: 10_000 })
      .toBe('3');
  });
});
