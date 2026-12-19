import { Page, expect } from '@playwright/test';
import * as fs from 'fs';
import { readData } from './results';

/** แอตทริบิวต์ของ report-row ตาม README ส่วนที่ 4 */
export type ReportRow = {
  unit: string;
  okRate: string;
  alert: string;
  total: string;
  nOk: string;
  nWarn: string;
  nAlert: string;
  nInvalid: string;
  nError: string;
};

export async function readReport(page: Page, opts: { navigate?: boolean } = {}): Promise<ReportRow[]> {
  if (opts.navigate !== false) await page.goto('/report');
  await expect(page.getByTestId('report-date')).toBeVisible();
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

export function unitRow(rows: ReportRow[], unit: string): ReportRow {
  const hit = rows.filter((r) => r.unit === unit);
  expect(hit.length, `ต้องมี report-row data-unit="${unit}" 1 แถว`).toBe(1);
  return hit[0];
}

/** วันนี้ตามเวลา Asia/Bangkok รูปแบบ YYYY-MM-DD */
export function todayBangkok(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );
}

/** คำนวณอัตราปกติแบบจำนวนเต็ม ปัดครึ่งขึ้น ทศนิยม 1 ตำแหน่ง (G9) ใช้เป็น oracle ในการตรวจ */
export function expectedOkRate(ok: number, warn: number, alert: number): string {
  const d = ok + warn + alert;
  if (d === 0) return 'NA';
  const q = Math.floor((ok * 1000) / d);
  const rem = ok * 1000 - q * d;
  const tenths = q + (rem * 2 >= d ? 1 : 0);
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

/** ดาวน์โหลด CSV ด้วยปุ่ม report-export-csv แล้วแยกบรรทัด */
export async function downloadCsv(page: Page): Promise<{ header: string; rows: Record<string, string>[]; raw: string }> {
  const dl = page.waitForEvent('download');
  await page.getByTestId('report-export-csv').click();
  const d = await dl;
  const p = await d.path();
  const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = lines[0] ?? '';
  const cols = header.split(',');
  const rows = lines.slice(1).map((l) => {
    const v = l.split(',');
    const o: Record<string, string> = {};
    cols.forEach((c, i) => (o[c] = (v[i] ?? '').replace(/^"|"$/g, '')));
    return o;
  });
  return { header, rows, raw };
}
