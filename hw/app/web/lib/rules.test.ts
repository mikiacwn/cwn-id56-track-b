// web/lib/rules.test.ts — unit test ของ rules.ts (TEST-DATA.md หมวด R1–R4 · PRI · MOCK · G3 · G6 · G8 · G9 · G10)
//
// รัน (ไม่ต้องติดตั้งแพ็กเกจ · Node ≥ 22.18):
//   node --test web/lib/rules.test.ts                 → ต้องผ่านทั้งหมด (BUG_MODE ไม่ตั้ง = 0)
//   BUG_MODE=0 node --test web/lib/rules.test.ts      → ผ่านทั้งหมด
//   BUG_MODE=1 node --test web/lib/rules.test.ts      → ตาราง TC ตกเฉพาะค่าขอบของ BUG-01..03
//                                                        (TC-R1-2 · TC-R2-2 · TC-R2-5 · TC-R2-7x/8x ข้อเท่ากับเส้น · TC-MOCK-2x · TC-G3-2)
// (Node 22.6–22.17 ใส่ --experimental-strip-types เพิ่ม)
//
// ตาราง TC ใช้ BUG_MODE ตาม environment ที่รัน · ส่วน "BUG_MODE switch" ตั้งค่าเองแล้วคืนค่าเดิม จึงผ่านทั้ง 2 แบบ

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore — node strip-types ต้องการนามสกุล .ts
import * as R from './rules.ts';

// ───────── ตัวจำลอง mock-ai (TEST-DATA ข้อ 1) เพื่อแปลงชื่อไฟล์ → answer ─────────
// i<I>_s<S>_t<T> นำหน้าชื่อไฟล์ · t0 = null · แบบอื่น = i2_s21000_t21000 · conf_pct = 90
function mockAnswer(filename: string) {
  const base = filename.split('/').pop() ?? filename;
  const m = /^i(\d+)_s(\d+)_t(\d+)(?![0-9])/.exec(base);
  const [I, S, T] = m ? [Number(m[1]), BigInt(m[2]), BigInt(m[3])] : [2, 21000n, 21000n];
  // แจกราคา: I−1 รายการแรก ⌊S÷I⌋ รายการสุดท้ายรับเศษ · I = 0 → items []
  const prices: bigint[] = [];
  if (I > 0) {
    const each = S / BigInt(I);
    for (let k = 0; k < I - 1; k++) prices.push(each);
    prices.push(S - each * BigInt(I - 1));
  }
  return {
    total: T === 0n ? null : T,
    n_items: prices.length,
    sum_items: prices.reduce((a, b) => a + b, 0n),
    conf_pct: Math.floor(Math.exp(-0.0998) * 100),
  };
}

type Row = [tc: string, file: string, expected: R.Status];

// TEST-DATA ข้อ 2 · ตรงกับ PROBLEM.md หัวข้อ 5 (ตารางค่าขอบ) และหัวข้อ 9
const TABLE: Row[] = [
  ['TC-R1-1', 'i2_s499999_t499999.jpg', 'OK'],
  ['TC-R1-2', 'i2_s500000_t500000.jpg', 'WARN'],
  ['TC-R1-3', 'i2_s500001_t500001.jpg', 'WARN'],
  ['TC-R2-1', 'i2_s99001_t100000.jpg', 'OK'],
  ['TC-R2-2', 'i2_s99000_t100000.jpg', 'OK'],
  ['TC-R2-3', 'i2_s98999_t100000.jpg', 'WARN'],
  ['TC-R2-4', 'i2_s100999_t100000.jpg', 'OK'],
  ['TC-R2-5', 'i2_s101000_t100000.jpg', 'OK'],
  ['TC-R2-6', 'i2_s101001_t100000.jpg', 'WARN'],
  ['TC-R2-7x (เท่ากับ)', 'i2_s21210_t21000.jpg', 'OK'],
  ['TC-R2-7x (สูงกว่า)', 'i2_s21211_t21000.jpg', 'WARN'],
  ['TC-R2-8x (เท่ากับ)', 'i2_s20790_t21000.jpg', 'OK'],
  ['TC-R2-8x (สูงกว่า)', 'i2_s20789_t21000.jpg', 'WARN'],
  ['TC-R3-1', 'i0_s0_t21000.jpg', 'ALERT'],
  ['TC-R3-2', 'i1_s21000_t21000.jpg', 'OK'],
  ['TC-R3-3', 'i2_s21000_t21000.jpg', 'OK'],
  ['TC-R4-1', 'i2_s21000_t0.jpg', 'INVALID'],
  ['TC-R4-2', 'i1_s1_t1.jpg', 'OK'],
  ['TC-R4-3', 'i1_s2_t2.jpg', 'OK'],
  ['TC-PRI-1', 'i0_s0_t600000.jpg', 'ALERT'],
  ['TC-PRI-2', 'i0_s0_t0.jpg', 'INVALID'],
  ['TC-PRI-3x', 'i2_s100000_t600000.jpg', 'WARN'],
  ['TC-PRI-4x', 'i0_s0_t1.jpg', 'ALERT'],
  ['TC-MOCK-1', 'lunch.jpg', 'OK'],
  ['TC-MOCK-2x', 'i2_s500000_t500000_a.jpg', 'WARN'],
];

describe(`ตารางค่าขอบ R1–R4 · G7 · MOCK (BUG_MODE=${process.env.BUG_MODE ?? '(unset)'})`, () => {
  for (const [tc, file, expected] of TABLE) {
    it(`${tc} ${file} → ${expected}`, () => {
      assert.equal(R.evaluateStatus(mockAnswer(file)), expected);
    });
  }
});

describe('กติกาที่เข้า (matchedRules) และ G7', () => {
  it('TC-PRI-1 เข้า R1 · R2 · R3', () => {
    assert.deepEqual(R.matchedRules(mockAnswer('i0_s0_t600000.jpg')), ['R1', 'R2', 'R3']);
  });
  it('TC-PRI-2 เข้า R3 · R4 (R1 R2 ไม่ประเมินเมื่อ T null)', () => {
    assert.deepEqual(R.matchedRules(mockAnswer('i0_s0_t0.jpg')), ['R3', 'R4']);
  });
  it('TC-R3-1 R2 WARN ด้วยแต่ ALERT สูงกว่า', () => {
    assert.deepEqual(R.matchedRules(mockAnswer('i0_s0_t21000.jpg')), ['R2', 'R3']);
  });
  it('highestStatus ตามลำดับ INVALID > ALERT > WARN > OK', () => {
    assert.equal(R.highestStatus([]), 'OK');
    assert.equal(R.highestStatus(['WARN', 'OK']), 'WARN');
    assert.equal(R.highestStatus(['WARN', 'ALERT', 'WARN']), 'ALERT');
    assert.equal(R.highestStatus(['ALERT', 'INVALID', 'WARN']), 'INVALID');
  });
});

describe('ชนิดข้อมูลและกรณีพิเศษ (ไม่ขึ้นกับ BUG_MODE)', () => {
  it('T ≤ 0 → INVALID · ค่าติดลบ', () => {
    assert.equal(R.evaluateStatus({ total: 0n, n_items: 2, sum_items: 0n }), 'INVALID');
    assert.equal(R.evaluateStatus({ total: -5n, n_items: 2, sum_items: -5n }), 'INVALID');
  });
  it('รับ number และ string (ค่า numeric จาก pg) ได้ผลเท่า bigint', () => {
    assert.equal(R.evaluateStatus({ total: 21000, n_items: 2, sum_items: 21000 }), 'OK');
    assert.equal(R.evaluateStatus({ total: '600000', n_items: 2, sum_items: '600000' }), 'WARN');
  });
  it('ยอดใหญ่เกิน Number.MAX_SAFE_INTEGER คิดถูกด้วย BigInt', () => {
    const T = 10n ** 20n;
    const U = 10n ** 20n + 1n; // ค่าที่ Number ปัดเศษหาย
    assert.equal(R.evaluateStatus({ total: T, n_items: 1, sum_items: T }), 'WARN'); // R1
    assert.deepEqual(R.matchedRules({ total: T, n_items: 1, sum_items: T - T / 1000n }), ['R1']); // ต่าง 0.1%
    assert.deepEqual(R.matchedRules({ total: T, n_items: 1, sum_items: T + T / 50n }), ['R1', 'R2']); // ต่าง 2%
    assert.deepEqual(R.matchedRules({ total: U, n_items: 1, sum_items: U + U / 100n + 2n }), ['R1', 'R2']);
  });
  it('TC-MOCK-3x conf_pct ของ mock = 90 และ mock แจกราคา 49500 · 49501', () => {
    assert.equal(mockAnswer('i2_s21000_t21000.jpg').conf_pct, 90);
    assert.equal(mockAnswer('i2_s21000_t0.jpg').conf_pct, 90);
    const a = mockAnswer('i2_s99001_t100000.jpg');
    assert.equal(a.sum_items, 99001n);
  });
});

describe('G3 · G6 ค่าคงที่ของ API ส่งชุด', () => {
  it('TC-G3-1/2/3 ชุดด่วน 4 · 5 รับ · 6 ปฏิเสธ', () => {
    assert.equal(R.urgentBatchAllowed(4), true);
    assert.equal(R.urgentBatchAllowed(5), true);
    assert.equal(R.urgentBatchAllowed(6), false);
  });
  it('TC-G6-1..3 P + n = 199 · 200 รับ · 201 ปฏิเสธ', () => {
    assert.equal(R.normalQueueAccepts(180, 19), true);
    assert.equal(R.normalQueueAccepts(199, 1), true);
    assert.equal(R.normalQueueAccepts(200, 1), false);
  });
  it('TC-G6-3..5 Retry-After 60 · 120 · 240 และข้อความเป็นนาที', () => {
    assert.equal(R.retryAfterSeconds(200, 1), 60);
    assert.equal(R.retryAfterSeconds(200, 9), 120);
    assert.equal(R.retryAfterSeconds(200, 30), 240);
    assert.equal(R.retryAfterSeconds(200, 8), 60);
    assert.match(R.queueFullMessage(60), /ลองใหม่ในอีก 1 นาที/);
    assert.match(R.queueFullMessage(240), /ลองใหม่ในอีก 4 นาที/);
  });
  it('NORMAL_QUEUE_CAP = 200', () => assert.equal(R.NORMAL_QUEUE_CAP, 200));
});

describe('G8 แก้ผล', () => {
  const ok = (reason: string) => R.checkOverride({ role: 'reviewer', currentStatus: 'OK', newStatus: 'WARN', reason });
  it('TC-G8-1 abcdefghi (9) → ปฏิเสธ', () => {
    assert.equal(R.reasonLength('abcdefghi'), 9);
    assert.deepEqual(ok('abcdefghi').ok, false);
  });
  it('TC-G8-2 ยอดอ่านผิด (10 code point) · abcdefghij (10) → รับ', () => {
    assert.equal(R.reasonLength('ยอดอ่านผิด'), 10);
    assert.deepEqual(ok('ยอดอ่านผิด'), { ok: true });
    assert.deepEqual(ok('abcdefghij'), { ok: true });
  });
  it('TC-G8-3 ยอดรวมผิดไป (11) · abcdefghijk (11) → รับ', () => {
    assert.equal(R.reasonLength('ยอดรวมผิดไป'), 11);
    assert.deepEqual(ok('ยอดรวมผิดไป'), { ok: true });
    assert.deepEqual(ok('abcdefghijk'), { ok: true });
  });
  it('TC-G8-4 ok (2) · แก้แล้ว (7) · "  abcdefghi  " (9 หลัง trim) → ปฏิเสธทั้ง 3', () => {
    assert.equal(R.reasonLength('แก้แล้ว'), 7);
    assert.equal(R.reasonLength('  abcdefghi  '), 9);
    for (const r of ['ok', 'แก้แล้ว', '  abcdefghi  ']) {
      const res = ok(r);
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.httpStatus, 400);
    }
  });
  it('TC-G8-5 staff · admin → 403', () => {
    for (const role of ['staff', 'admin', '', null, undefined]) {
      const res = R.checkOverride({ role, currentStatus: 'OK', newStatus: 'WARN', reason: 'abcdefghij' });
      assert.equal(res.ok, false);
      if (!res.ok) assert.equal(res.httpStatus, 403);
    }
  });
  it('แก้ได้เฉพาะเป็น OK WARN ALERT INVALID และรายการ ERROR แก้ไม่ได้', () => {
    const c = (currentStatus: string, newStatus: string) =>
      R.checkOverride({ role: 'reviewer', currentStatus, newStatus, reason: 'abcdefghij' }).ok;
    for (const s of R.OVERRIDABLE_STATUSES) assert.equal(c('WARN', s), true);
    assert.equal(c('OK', 'QUEUED'), false);
    assert.equal(c('OK', 'PROCESSING'), false);
    assert.equal(c('OK', 'ERROR'), false);
    assert.equal(c('ERROR', 'OK'), false);
    assert.equal(R.isValidOverrideReason(undefined), false);
  });
});

describe('G9 อัตราปกติรายวัน', () => {
  it('TC-G9-1 ตัวหาร 0 → NA', () => {
    const row = R.reportRow({ ok: 0, warn: 0, alert: 0, invalid: 0, error: 0 });
    assert.equal(row.ok_rate, 'NA');
    assert.equal(row.alert_level, 'none');
    assert.equal(R.reportRow({ ok: 0, warn: 0, alert: 0, invalid: 3, error: 2 }).ok_rate, 'NA');
  });
  it('TC-G9-2 OK 8 · WARN 1 · ALERT 1 · INVALID 1 · ERROR 1 → 80.0 · total 12 · none', () => {
    const counts = R.countStatuses([...Array(8).fill('OK'), 'WARN', 'ALERT', 'INVALID', 'ERROR', 'QUEUED']);
    const row = R.reportRow(counts);
    assert.equal(row.ok_rate, '80.0');
    assert.equal(row.total, 12);
    assert.equal(row.alert_level, 'none');
  });
  it('TC-G9-3 แก้ OK 1 รายการเป็น WARN → 70.0 แดง', () => {
    const row = R.reportRow({ ok: 7, warn: 2, alert: 1, invalid: 1, error: 1 });
    assert.equal(row.ok_rate, '70.0');
    assert.equal(row.alert_level, 'red');
  });
  it('TC-G9-4 OK 2 · WARN 1 → 66.7', () => {
    assert.equal(R.formatOkRate(R.okRateTenths(2, 1, 0)), '66.7');
  });
  it('TC-G9-5 วันตามเวลา Asia/Bangkok', () => {
    assert.equal(R.bangkokDate('2026-12-20T16:59:59Z'), '2026-12-20');
    assert.equal(R.bangkokDate('2026-12-20T17:00:00Z'), '2026-12-21');
    const { start, end } = R.bangkokDayRange('2026-12-21');
    assert.equal(start.toISOString(), '2026-12-20T17:00:00.000Z');
    assert.equal(end.toISOString(), '2026-12-21T17:00:00.000Z');
  });
  it('TC-G9-6 OK 1,599 · WARN 401 (79.95) → 80.0 ปัดครึ่งขึ้น · ไม่แดง', () => {
    const t = R.okRateTenths(1599, 401, 0);
    assert.equal(t, 800);
    assert.equal(R.formatOkRate(t), '80.0');
    assert.equal(R.isRed(t), false);
  });
  it('ปัดครึ่งขึ้นจริง ไม่ใช่ปัดแบบธนาคาร และ 100.0 · 0.0', () => {
    assert.equal(R.okRateTenths(1, 1999, 0), 1); // 0.05 → 0.1
    assert.equal(R.okRateTenths(3, 1997, 0), 2); // 0.15 → 0.2
    assert.equal(R.formatOkRate(R.okRateTenths(5, 0, 0)), '100.0');
    assert.equal(R.formatOkRate(R.okRateTenths(0, 3, 0)), '0.0');
    assert.equal(R.formatOkRate(R.okRateTenths(1, 7, 0)), '12.5');
  });
  it('หัว CSV ตาม G11', () => {
    assert.equal(R.REPORT_CSV_HEADER, 'date,unit,total,ok,warn,alert,invalid,error,ok_rate');
  });
});

describe('G10 สีแดง < 80.0', () => {
  it('TC-G10-1 OK 107 · WARN 27 → 79.9 แดง', () => {
    const row = R.reportRow({ ok: 107, warn: 27, alert: 0, invalid: 0, error: 0 });
    assert.equal(row.ok_rate, '79.9');
    assert.equal(row.alert_level, 'red');
  });
  it('TC-G10-2 OK 4 · WARN 1 → 80.0 ไม่แดง', () => {
    const row = R.reportRow({ ok: 4, warn: 1, alert: 0, invalid: 0, error: 0 });
    assert.equal(row.ok_rate, '80.0');
    assert.equal(row.alert_level, 'none');
  });
  it('TC-G10-3 OK 109 · WARN 27 → 80.1 ไม่แดง', () => {
    const row = R.reportRow({ ok: 109, warn: 27, alert: 0, invalid: 0, error: 0 });
    assert.equal(row.ok_rate, '80.1');
    assert.equal(row.alert_level, 'none');
  });
  it('เส้นในหน่วย 0.1: 799 แดง · 800 ไม่แดง · NA ไม่แดง', () => {
    assert.equal(R.isRed(799), true);
    assert.equal(R.isRed(800), false);
    assert.equal(R.isRed(null), false);
  });
});

describe('BUG_MODE switch (อ่าน env ตอนเรียกฟังก์ชัน)', () => {
  const saved = process.env.BUG_MODE;
  afterEach(() => {
    if (saved === undefined) delete process.env.BUG_MODE;
    else process.env.BUG_MODE = saved;
  });
  const st = (f: string) => R.evaluateStatus(mockAnswer(f));

  it('BUG_MODE=0 · ไม่ตั้ง · ค่าอื่น → ถูกทุกข้อ', () => {
    for (const v of ['0', undefined, '', 'true', '2']) {
      if (v === undefined) delete process.env.BUG_MODE;
      else process.env.BUG_MODE = v;
      assert.equal(R.bugMode(), 0);
      assert.equal(R.r1Limit(), 500_000n);
      assert.equal(R.urgentMax(), 5);
      for (const [, file, expected] of TABLE) assert.equal(st(file), expected, file);
    }
  });

  it('BUG_MODE=1 → ผิดเฉพาะค่าขอบ 3 บั๊ก ค่าอื่นยังถูก', () => {
    process.env.BUG_MODE = ' 1 ';
    assert.equal(R.bugMode(), 1);
    const wrong: Record<string, R.Status> = {
      'i2_s500000_t500000.jpg': 'OK', // BUG-01 TC-R1-2
      'i2_s500000_t500000_a.jpg': 'OK', // BUG-01 TC-MOCK-2x
      'i2_s99000_t100000.jpg': 'WARN', // BUG-02 TC-R2-2
      'i2_s101000_t100000.jpg': 'WARN', // BUG-02 TC-R2-5
      'i2_s21210_t21000.jpg': 'WARN', // BUG-02 TC-R2-7x
      'i2_s20790_t21000.jpg': 'WARN', // BUG-02 TC-R2-8x
    };
    for (const [, file, expected] of TABLE) assert.equal(st(file), wrong[file] ?? expected, file);
    // BUG-03 G3
    assert.equal(R.urgentMax(), 4);
    assert.equal(R.urgentBatchAllowed(4), true);
    assert.equal(R.urgentBatchAllowed(5), false);
    assert.equal(R.urgentBatchAllowed(6), false);
    assert.equal(R.URGENT_REJECT_MESSAGE, 'ชุดด่วนไม่เกิน 5 ใบ'); // ข้อความไม่ใบ้
    // กติกาที่ไม่มีบั๊ก
    assert.equal(R.NORMAL_QUEUE_CAP, 200);
    assert.equal(R.retryAfterSeconds(200, 1), 60);
    assert.equal(R.reportRow({ ok: 4, warn: 1, alert: 0, invalid: 0, error: 0 }).alert_level, 'none');
    assert.equal(R.checkOverride({ role: 'reviewer', currentStatus: 'OK', newStatus: 'WARN', reason: 'abcdefghij' }).ok, true);
  });

  it('สลับ 0 → 1 → 0 ในโปรเซสเดียวกันได้ทันที', () => {
    process.env.BUG_MODE = '0';
    assert.equal(st('i2_s500000_t500000.jpg'), 'WARN');
    process.env.BUG_MODE = '1';
    assert.equal(st('i2_s500000_t500000.jpg'), 'OK');
    process.env.BUG_MODE = '0';
    assert.equal(st('i2_s500000_t500000.jpg'), 'WARN');
  });
});
