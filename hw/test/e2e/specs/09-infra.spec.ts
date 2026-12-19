import { test, expect, Page } from '@playwright/test';
import * as fs from 'fs';
import {
  login, switchUser, resetAll, submitBatch, expectAccepted, waitForFinal, many, readTelemetry, readNginxLog, NGINX_LOG, compose,
  ALLOW_DOCKER, getHealth, Upstream,
} from '../helpers';

/**
 * V15 กระจายโหลด 2 upstream · V16 Failover เมื่อหยุด mock-ai-1 (README ส่วนที่ 1 · 4 · 5)
 * upstream-row: 1 แถวต่อ 1 upstream · data-upstream = ค่าเดียวกับ X-Upstream (ที่อยู่ host:port 1 ที่อยู่)
 * data-state: down เมื่อคำขอล่าสุดที่ส่งไป upstream นี้ล้มเหลว หรือไม่มีคำตอบใน 30 วินาทีล่าสุดขณะที่ upstream อื่นมี
 */

/** ที่อยู่ upstream 1 ที่อยู่: host:port (ไม่มีจุลภาค ไม่ใช่ชื่อกลุ่ม upstream ของ NGINX) */
const SINGLE_ADDR = /^[A-Za-z0-9.\-\[\]:]+:\d{1,5}$/;

/** ใช้ expect.soft เพื่อให้ตรวจข้อถัดไปของ Test Case ต่อได้ (Test Case ยังไม่ผ่านถ้าข้อใดผิด) */
function expectRealUpstreams(ups: Upstream[], label: string): void {
  expect.soft(ups, `${label}: upstream-row ต้องมี 2 แถวพอดี (mock-ai-0 · mock-ai-1) ได้ ${JSON.stringify(ups)}`).toHaveLength(2);
  for (const u of ups) {
    expect.soft(u.upstream, `${label}: data-upstream "${u.upstream}" ต้องเป็นที่อยู่ host:port 1 ที่อยู่`).toMatch(SINGLE_ADDR);
  }
  expect.soft(new Set(ups.map((u) => u.upstream)).size, `${label}: data-upstream ต้องไม่ซ้ำกัน`).toBe(ups.length);
}

async function waitHealthy(): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if ((await getHealth().catch(() => ({ status: 0 }))).status === 200) break;
    await new Promise((r) => setTimeout(r, 1_000));
  }
}

/**
 * เปิด mock-ai คืนแล้วรอจน 2 upstream ตอบได้อีกครั้ง (กันผลกระทบต่อ test ถัดไป)
 * Docker อาจแจก IP ใหม่ (สลับกัน) ให้ container ที่เปิดคืน แต่ NGINX resolve ชื่อ upstream ครั้งเดียวตอนเริ่ม
 * → restart nginx ให้ resolve ใหม่ (เป็นการคืนสภาพแวดล้อมทดสอบ ไม่ได้แก้ไฟล์ของเว็บ)
 */
async function restoreMocks(page: Page): Promise<void> {
  compose('start', 'mock-ai-0');
  compose('start', 'mock-ai-1');
  compose('restart', 'nginx');
  await waitHealthy();
  // nginx เริ่มใหม่ → สถานะ fail_timeout ของ upstream ถูกล้าง รอให้พร้อมสั้น ๆ
  await page.waitForTimeout(3_000);
}

test.describe('Load balance และ Failover (โหมดจำลอง)', () => {
  test.beforeEach(async () => resetAll());

  test('TC-LB-1 ส่ง 30 รายการ → upstream-row 2 แถว data-count > 0 ทั้งคู่ และ nginx_access.log มี upstream 2 ที่อยู่', async ({ page }) => {
    await login(page, 'staff1');
    const files = many(30, 'lb');
    expectAccepted(await submitBatch(page, files));
    const rows = await waitForFinal(page, files.map((f) => f.name), { timeoutMs: 60_000 });
    expect(rows.every((r) => r.status === 'OK')).toBe(true);
    for (const r of rows) expect(r.upstream, `${r.item} data-upstream ต้องเป็น 1 ที่อยู่`).toMatch(SINGLE_ADDR);
    const usedUpstreams = new Set(rows.map((r) => r.upstream));
    expect(usedUpstreams.size, 'data-upstream ของ 30 แถวต้องมี 2 ค่า').toBe(2);

    await switchUser(page, 'admin1');
    const t = await readTelemetry(page);
    expectRealUpstreams(t.upstreams, 'หลังส่ง 30 รายการ');
    for (const u of t.upstreams) {
      expect(u.count, `${u.upstream} data-count > 0`).toBeGreaterThan(0);
      expect(u.state, `${u.upstream} data-state`).toBe('up');
    }
    expect(t.upstreams.reduce((s, u) => s + u.count, 0), 'ผลรวม data-count = จำนวนคำตอบหลัง reset').toBe(30);
    // data-upstream ของ upstream-row ใช้ค่าเดียวกับ X-Upstream ที่บันทึกในแถวผล
    for (const u of usedUpstreams) expect(t.upstreams.map((x) => x.upstream)).toContain(u);

    // ล็อก NGINX (mount ที่ hw/app/logs/nginx_access.log)
    expect(fs.existsSync(NGINX_LOG), `ต้องมี ${NGINX_LOG}`).toBe(true);
    const log = readNginxLog();
    expect(log.upstreams.size, 'nginx_access.log ต้องมี upstream ≥ 2 ที่อยู่').toBeGreaterThanOrEqual(2);
    const ids = rows.map((r) => r.requestId).filter((x) => x);
    expect(ids.length).toBe(30);
    const found = ids.filter((id) => log.byRequestId.has(id));
    expect(found.length, 'data-request-id ทุกแถวต้องพบในล็อก NGINX').toBe(30);
    for (const id of ids) {
      const addr = log.byRequestId.get(id) ?? '';
      const row = rows.find((r) => r.requestId === id)!;
      expect(addr.split(',').map((s) => s.trim()), `ล็อกของ ${id} ต้องมี upstream ของแถว`).toContain(row.upstream);
    }
    expect(log.lines.slice(-30).every((l) => l.trim().endsWith('hw-56b-y7d6wx')), 'บรรทัดล็อกลงท้ายด้วย STUDENT_TAG').toBe(true);
  });

  test('TC-FO-1 docker compose stop mock-ai-1 → รอ 10 วินาที → ส่ง 20 รายการ → ได้สถานะสุดท้ายไม่ใช่ ERROR ครบ 20', async ({ page }) => {
    test.skip(!ALLOW_DOCKER, 'ต้องตั้ง ALLOW_DOCKER=1 จึงหยุด/เปิด container ได้');
    test.setTimeout(300_000);
    await login(page, 'staff1');
    try {
      compose('stop', 'mock-ai-1');
      await page.waitForTimeout(10_000);
      const files = many(20, 'fo');
      expectAccepted(await submitBatch(page, files));
      const rows = await waitForFinal(page, files.map((f) => f.name), { timeoutMs: 120_000 });
      expect(rows).toHaveLength(20);
      const errs = rows.filter((r) => r.status === 'ERROR');
      expect(errs.map((r) => r.item), 'ต้องไม่มี ERROR').toEqual([]);
      expect(rows.every((r) => r.status === 'OK')).toBe(true);
      // แถวผลต้องเก็บ upstream ที่ตอบจริง 1 ที่อยู่ (ไม่ใช่รายการที่อยู่ที่ NGINX ลองทั้งหมด)
      const multi = rows.filter((r) => !SINGLE_ADDR.test(r.upstream)).map((r) => `${r.item}=${r.upstream}`);
      expect.soft(multi, `data-upstream ทุกแถวต้องเป็น 1 ที่อยู่ (${multi.length} แถวไม่ใช่)`).toEqual([]);
      // upstream ที่ตอบจริง = ที่อยู่สุดท้ายของรายการ (ใช้ตรวจข้อถัดไปแม้ข้อบนไม่ผ่าน)
      const answered = new Set(rows.map((r) => r.upstream.split(',').pop()!.trim()));
      expect(answered.size, 'หยุด mock-ai-1 แล้วทุกคำตอบต้องมาจาก upstream ที่เหลือ 1 ตัว').toBe(1);

      // data-state: upstream ที่ถูกหยุดต้องเป็น down อีกตัว up · ยังเป็น 2 แถวของ upstream จริง
      await switchUser(page, 'admin1');
      await expect
        .poll(async () => (await readTelemetry(page)).upstreams.map((u) => u.state).sort(), {
          message: 'upstream-row ต้องเป็น down 1 แถว และ up 1 แถว (ภายใน 35 วินาที)',
          timeout: 35_000,
          intervals: [2_000],
        })
        .toEqual(['down', 'up']);
      const t = await readTelemetry(page);
      expectRealUpstreams(t.upstreams, 'ขณะ mock-ai-1 หยุด');
      const up = t.upstreams.find((u) => u.state === 'up')!;
      expect([...answered][0], 'upstream ที่ up ต้องเป็นตัวที่ตอบ 20 รายการ').toBe(up.upstream);
      expect(up.count).toBeGreaterThanOrEqual(20);
    } finally {
      await restoreMocks(page);
    }
  });

  test('TC-FO-2 หยุด mock-ai ทั้ง 2 ตัว → รายการได้ ERROR data-attempts=3 · upstream-row ยังเป็น 2 แถวของ upstream จริง (ไม่มีแถวชื่อกลุ่ม) และ down ทั้งคู่', async ({ page }) => {
    test.skip(!ALLOW_DOCKER, 'ต้องตั้ง ALLOW_DOCKER=1 จึงหยุด/เปิด container ได้');
    test.setTimeout(300_000);
    await login(page, 'staff1');
    // ให้ทั้ง 2 upstream มีคำตอบก่อน (มีแถวและที่อยู่จริง)
    const warm = many(6, 'w');
    expectAccepted(await submitBatch(page, warm));
    await waitForFinal(page, warm.map((f) => f.name));
    try {
      compose('stop', 'mock-ai-0', 'mock-ai-1');
      await page.waitForTimeout(3_000);
      const f = many(1, 'down');
      expectAccepted(await submitBatch(page, f));
      const rows = await waitForFinal(page, f.map((x) => x.name), { timeoutMs: 150_000 });
      expect(rows[0].status, 'ไม่มี upstream ใดตอบ → ERROR (G5)').toBe('ERROR');
      expect(rows[0].attempts).toBe('3');

      await switchUser(page, 'admin1');
      const t = await readTelemetry(page);
      expectRealUpstreams(t.upstreams, 'ขณะ mock-ai ทั้ง 2 หยุด');
      const real = t.upstreams.filter((u) => SINGLE_ADDR.test(u.upstream));
      expect(real.map((u) => u.state), 'คำขอล่าสุดที่ส่งไปทั้ง 2 upstream จริงล้มเหลว → down ทั้งคู่').toEqual(['down', 'down']);
    } finally {
      await restoreMocks(page);
    }
  });
});
