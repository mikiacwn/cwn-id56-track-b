# TEST-REPORT · ReceiptRush (โจทย์ 8 · แทร็ก B · ผู้สอบ 56)

เว็บโหมดจำลอง `http://127.0.0.1:3430` เปิดด้วย `cd hw/app && cp .env.example .env && docker compose up -d --build` (`BUG_MODE=0`) · ชุดทดสอบ `hw/test/e2e/` (Playwright · chromium · workers 1) · รันด้วย `ALLOW_DOCKER=1 npx playwright test`

## สรุป

| รอบ | หมายเหตุ | จำนวน test | ผ่าน | ไม่ผ่าน | ข้าม | หลักฐาน |
|---|---|---|---|---|---|---|
| 1 | 2026-12-18 รอบแรก (ก่อนเพิ่ม TC-RES-2 · TC-G8-7) | 81 | 79 | 2 | 0 | [`run1.log`](evidence/d4/run1.log) · [`run1-results.json`](evidence/d4/run1-results.json) |
| 2 | 2026-12-19 ครบ 83 TC | 83 | 81 | 2 | 0 | [`run2.log`](evidence/d4/run2.log) · [`run2-results.json`](evidence/d4/run2-results.json) |
| 3 | หลังแก้ upstream ในเว็บ + ลอง `resolve` ใน NGINX | 83 | 82 | 1 | 0 | [`run3.log`](evidence/d4/run3.log) · [`run3-results.json`](evidence/d4/run3-results.json) |
| 4 | หลังถอน `resolve` | 83 | 83 | 0 | 0 | [`run4.log`](evidence/d4/run4.log) · [`run4-results.json`](evidence/d4/run4-results.json) |
| 5 | หลังแก้ 3 จุดจาก D1 (EXP-01 · EXP-06 · EXP-10/16) · ล่าสุด | 83 | 83 | 0 | 0 | [`run5.log`](evidence/d4/run5.log) · [`run5-results.json`](evidence/d4/run5-results.json) |

- Test Case ใน TEST-PLAN.md: **83** ข้อ · test ใน Playwright: **83** ข้อ (1 test ต่อ 1 TC ชื่อขึ้นต้นด้วยรหัส TC) · รหัสตรงกันทุกข้อ: ใช่
- GIF: **83** ไฟล์ใน `hw/evidence/gif/TC-*.gif` (10 fps · กว้าง 960 px · 128 สี · ทุกไฟล์ ≤ 3 MB และ ≤ 20 วินาที · รวม ~62 MB) สร้างด้วย `e2e/scripts/to-gif.sh` จากวิดีโอของรอบ 5

## ข้อที่ไม่ผ่านและการจัดสาเหตุ

| รอบ | TC | ผลที่คาด | ผลจริง | สาเหตุ | การแก้ | ผลหลังแก้ |
|---|---|---|---|---|---|---|
| 1–2 | TC-FO-1 (V16) | `data-upstream` ของทุกแถวเป็นที่อยู่เดียว (`host:port`) | บางแถวเป็น `172.24.0.3:8002, 172.24.0.2:8001` (รายการที่ NGINX ลองซ้ำ) · 20 รายการได้ OK ครบ | **เว็บผิด** · `web/lib/dispatcher.ts` เก็บ `$upstream_addr` ทั้งสตริง | `answeredUpstream()` เก็บเฉพาะที่อยู่สุดท้าย (ตัวที่ตอบ) · telemetry ยังนับทุกที่อยู่ที่ลองจาก `rawUpstream` | ผ่านในรอบ 3–4 |
| 1–2 | TC-FO-2 | upstream-row 2 แถวของที่อยู่จริง · down ทั้งคู่ | มีแถวที่ 3 `data-upstream="receiptrush"` (ชื่อกลุ่ม upstream ของ NGINX) | **เว็บผิด** · `parseUpstreams()` รับค่าที่ไม่ใช่ `host:port` | รับเฉพาะ `host:port` · NGINX ตอบ 502/503/504 โดยไม่มีที่อยู่จริง → บันทึกว่าทุก upstream ล้มเหลว | ผ่านในรอบ 4 |
| 3 | TC-FO-2 | down ทั้งคู่ | up ทั้งคู่ | **สคริปต์ผิดฝั่งสภาพแวดล้อม (การตั้งค่า NGINX ที่ลองเพิ่ม)** · ลองเพิ่ม `resolver` + `server … resolve` ใน NGINX เพื่อกัน IP ของ mock สลับหลัง stop/start แต่ทำให้ NGINX ตัด upstream ที่หยุดออกจากรายการ จึงไม่มีคำขอที่ล้มให้บันทึก (TC-FO-1 ก็ได้ down 0 แถว) | ถอน `resolve` กลับเป็นค่าเดิม · การกัน IP สลับใช้ `compose restart nginx` ในขั้นคืนสภาพของสคริปต์ (`restoreMocks()`) แทน | ผ่านในรอบ 4 |

ระหว่างรอบ 1–2 ผู้เขียนสคริปต์แก้ **สคริปต์ผิด** 2 จุด (คืนสภาพ mock แล้วต้องรีสตาร์ต nginx เพราะ IP ของ mock สลับ · ใช้ `expect.soft` ใน TC-FO-1/2 ให้รายงานครบทุกเงื่อนไข) และเพิ่ม TC-RES-2 (FR-19) · TC-G8-7 (FR-20) · ไม่มีข้อที่จัดเป็น **แผนผิด**

## แก้เว็บตามผลสำรวจ D1 (ก่อนรอบ 5)

| ข้อค้นพบ | สาเหตุ | การแก้ | ยืนยัน |
|---|---|---|---|
| EXP-01 กดส่งซ้ำเร็ว ๆ ได้ 2 ชุด | **เว็บผิด** · `SubmitForm.tsx` กันกดซ้ำด้วย state ที่ยังเป็นค่าเก่าในรอบ render เดียวกัน | ใช้ `useRef` ล็อกทันทีที่กด | คลิก 3 ครั้งติดกัน → `POST /api/batches` 1 ครั้ง |
| EXP-06 ข้อความต่อท้ายชื่อไฟล์ เช่น `-a` ทำให้ mock คืนค่าเริ่มต้น | **เว็บผิด** (mock) · `mock-ai/app.py` `NAME_RE` รับเฉพาะ `_`/`.` แต่โจทย์ 8 บอก "มีข้อความต่อท้ายได้" | ตัดเงื่อนไขอักขระหลังตัวเลขออก | `i2_s500000_t500000-a.jpg` → `WARN` |
| EXP-10 · EXP-16 พนักงานเห็นข้อความผิดพลาดดิบ (JSON ของ upstream · HTML ของ NGINX 502 ที่บอกเวอร์ชัน) | **เว็บผิด** · `results/page.tsx` แสดง `last_error` ตรง ๆ | `friendlyError()` แปลงเป็นข้อความไทยตามรหัส HTTP · ข้อความดิบยังอยู่ใน DB และล็อก | หน้า `/results` ไม่มี JSON/HTML ดิบ · ภาพ [`C3-fix-friendly-error.png`](evidence/exploration/C3-fix-friendly-error.png) |

## Exit Criteria (จาก TEST-PLAN.md)

รอบ 5 ผ่าน 83/83 (100%) · TC ขั้นต่ำ 18 ข้อของโจทย์ผ่านครบ · ไม่มีข้อบกพร่องประเภทเว็บผิดค้างอยู่ · เกณฑ์ `BUG_MODE=1` ตรวจในระยะ D5 (`BUG-HUNT.md`)

## ผลรายข้อ (รอบ 4 · รอบ 5 ผลเหมือนกันทุกข้อ ดู `run5-results.json`)

| # | TC | ชื่อ | ไฟล์ spec | ผล | เวลา (วินาที) | GIF |
|---|---|---|---|---|---|---|
| 1 | TC-R1-1 | R1 T = S = 499,999 ต่ำกว่าเส้น: i2_s499999_t499999 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R1-1.gif](../evidence/gif/TC-R1-1.gif) |
| 2 | TC-R1-2 | R1 T = S = 500,000 เท่ากับเส้น: i2_s500000_t500000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R1-2.gif](../evidence/gif/TC-R1-2.gif) |
| 3 | TC-R1-3 | R1 T = S = 500,001 สูงกว่าเส้น: i2_s500001_t500001 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R1-3.gif](../evidence/gif/TC-R1-3.gif) |
| 4 | TC-R2-1 | R2 ด้านขาด ต่าง 999: i2_s99001_t100000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.2 | [TC-R2-1.gif](../evidence/gif/TC-R2-1.gif) |
| 5 | TC-R2-2 | R2 ด้านขาด ต่าง 1,000 (เท่ากับเส้น): i2_s99000_t100000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.2 | [TC-R2-2.gif](../evidence/gif/TC-R2-2.gif) |
| 6 | TC-R2-3 | R2 ด้านขาด ต่าง 1,001: i2_s98999_t100000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R2-3.gif](../evidence/gif/TC-R2-3.gif) |
| 7 | TC-R2-4 | R2 ด้านเกิน ต่าง 999: i2_s100999_t100000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R2-4.gif](../evidence/gif/TC-R2-4.gif) |
| 8 | TC-R2-5 | R2 ด้านเกิน ต่าง 1,000 (เท่ากับเส้น): i2_s101000_t100000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R2-5.gif](../evidence/gif/TC-R2-5.gif) |
| 9 | TC-R2-6 | R2 ด้านเกิน ต่าง 1,001: i2_s101001_t100000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R2-6.gif](../evidence/gif/TC-R2-6.gif) |
| 10 | TC-R2-7 | R2 T = 21,000 ด้านเกิน ต่าง 210 / 211: i2_s21210_t21000 → OK · i2_s21211_t21000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.2 | [TC-R2-7.gif](../evidence/gif/TC-R2-7.gif) |
| 11 | TC-R2-8 | R2 T = 21,000 ด้านขาด ต่าง 210 / 211: i2_s20790_t21000 → OK · i2_s20789_t21000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R2-8.gif](../evidence/gif/TC-R2-8.gif) |
| 12 | TC-R3-1 | R3 I = 0 ต่ำกว่าเส้น: i0_s0_t21000 → ALERT | 01-rules.spec.ts | ✅ ผ่าน | 1.2 | [TC-R3-1.gif](../evidence/gif/TC-R3-1.gif) |
| 13 | TC-R3-2 | R3 I = 1 เท่ากับเส้น: i1_s21000_t21000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R3-2.gif](../evidence/gif/TC-R3-2.gif) |
| 14 | TC-R3-3 | R3 I = 2 สูงกว่าเส้น: i2_s21000_t21000 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R3-3.gif](../evidence/gif/TC-R3-3.gif) |
| 15 | TC-R4-1 | R4 t0 (total null) ต่ำกว่าเส้น: i2_s21000_t0 → INVALID | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R4-1.gif](../evidence/gif/TC-R4-1.gif) |
| 16 | TC-R4-2 | R4 T = 1 เท่ากับเส้น: i1_s1_t1 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R4-2.gif](../evidence/gif/TC-R4-2.gif) |
| 17 | TC-R4-3 | R4 T = 2 สูงกว่าเส้น: i1_s2_t2 → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-R4-3.gif](../evidence/gif/TC-R4-3.gif) |
| 18 | TC-PRI-1 | G7 i0_s0_t600000 เข้า R1 · R2 · R3: i0_s0_t600000 → ALERT | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-PRI-1.gif](../evidence/gif/TC-PRI-1.gif) |
| 19 | TC-PRI-2 | G7 i0_s0_t0 เข้า R3 · R4: i0_s0_t0 → INVALID | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-PRI-2.gif](../evidence/gif/TC-PRI-2.gif) |
| 20 | TC-PRI-3 | G7 i2_s100000_t600000 เข้า R1 · R2 (WARN ทั้งคู่): i2_s100000_t600000 → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-PRI-3.gif](../evidence/gif/TC-PRI-3.gif) |
| 21 | TC-PRI-4 | G7 i0_s0_t1 เข้า R2 · R3 ที่ T เล็กสุด: i0_s0_t1 → ALERT | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-PRI-4.gif](../evidence/gif/TC-PRI-4.gif) |
| 22 | TC-MOCK-1 | ชื่อไฟล์ไม่ตรงรูปแบบ lunch.jpg ได้ค่าตั้งต้น i2_s21000_t21000: lunch → OK | 01-rules.spec.ts | ✅ ผ่าน | 1.2 | [TC-MOCK-1.gif](../evidence/gif/TC-MOCK-1.gif) |
| 23 | TC-MOCK-2 | ข้อความต่อท้าย i2_s500000_t500000_a.jpg อ่านเฉพาะส่วนนำหน้า: i2_s500000_t500000_a → WARN | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-MOCK-2.gif](../evidence/gif/TC-MOCK-2.gif) |
| 24 | TC-MOCK-3 | ไฟล์ PNG i0_s0_t21000.png ใช้รูปแบบเดียวกัน: i0_s0_t21000 → ALERT | 01-rules.spec.ts | ✅ ผ่าน | 1.3 | [TC-MOCK-3.gif](../evidence/gif/TC-MOCK-3.gif) |
| 25 | TC-V1-1 | GET /api/health ตอบ 200 {"status":"ok"} | 02-auth.spec.ts | ✅ ผ่าน | 0.1 | [TC-V1-1.gif](../evidence/gif/TC-V1-1.gif) |
| 26 | TC-V1-2 | ล็อกอินได้ครบ 4 บัญชีด้วยรหัสผ่านของโหมดจำลอง | 02-auth.spec.ts | ✅ ผ่าน | 0.8 | [TC-V1-2.gif](../evidence/gif/TC-V1-2.gif) |
| 27 | TC-V1-3 | รหัสผ่านผิดเข้าไม่ได้และแสดง login-error | 02-auth.spec.ts | ✅ ผ่าน | 0.3 | [TC-V1-3.gif](../evidence/gif/TC-V1-3.gif) |
| 28 | TC-STAMP-1 | build-stamp ทุกหน้าแสดง STUDENT_TAG · AI_MODE · commit สั้น · เวลา UTC | 02-auth.spec.ts | ✅ ผ่าน | 0.7 | [TC-STAMP-1.gif](../evidence/gif/TC-STAMP-1.gif) |
| 29 | TC-API-1 | API ทดสอบปฏิเสธเมื่อไม่มีหรือผิด X-Test-Key และไม่ล้างข้อมูล | 02-auth.spec.ts | ✅ ผ่าน | 1.3 | [TC-API-1.gif](../evidence/gif/TC-API-1.gif) |
| 30 | TC-G1-1 | ชุด 0 รายการถูกปฏิเสธ | 03-batch.spec.ts | ✅ ผ่าน | 1.5 | [TC-G1-1.gif](../evidence/gif/TC-G1-1.gif) |
| 31 | TC-G1-2 | ชุด 1 รายการถูกรับ และ data-urgent=false | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G1-2.gif](../evidence/gif/TC-G1-2.gif) |
| 32 | TC-G1-3 | ชุด 30 รายการถูกรับครบ 30 แถว และได้สถานะสุดท้ายภายใน 60 วินาที | 03-batch.spec.ts | ✅ ผ่าน | 2.4 | [TC-G1-3.gif](../evidence/gif/TC-G1-3.gif) |
| 33 | TC-G1-4 | ชุด 31 รายการถูกปฏิเสธทั้งชุด ไม่มีแถวใหม่ | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G1-4.gif](../evidence/gif/TC-G1-4.gif) |
| 34 | TC-G2-1 | ภาพ 5,242,879 ไบต์ (ต่ำกว่าเพดาน 1 ไบต์) ถูกรับ | 03-batch.spec.ts | ✅ ผ่าน | 1.4 | [TC-G2-1.gif](../evidence/gif/TC-G2-1.gif) |
| 35 | TC-G2-2 | ภาพ 5,242,880 ไบต์ (เท่าเพดาน 5 MB) ถูกรับ | 03-batch.spec.ts | ✅ ผ่าน | 1.4 | [TC-G2-2.gif](../evidence/gif/TC-G2-2.gif) |
| 36 | TC-G2-3 | ภาพ 5,242,881 ไบต์ปนกับภาพปกติ 2 ภาพ ปฏิเสธทั้งชุด | 03-batch.spec.ts | ✅ ผ่าน | 1.4 | [TC-G2-3.gif](../evidence/gif/TC-G2-3.gif) |
| 37 | TC-G2-4 | ภาพ PNG ถูกรับ | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G2-4.gif](../evidence/gif/TC-G2-4.gif) |
| 38 | TC-G2-5 | ไฟล์ PDF (ไม่ใช่ JPG/PNG) ปนกับภาพปกติ ปฏิเสธทั้งชุด | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G2-5.gif](../evidence/gif/TC-G2-5.gif) |
| 39 | TC-G2-6 | ไฟล์ข้อความที่ตั้งนามสกุล .jpg ปนกับภาพปกติ ปฏิเสธทั้งชุด | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G2-6.gif](../evidence/gif/TC-G2-6.gif) |
| 40 | TC-G3-1 | ชุดด่วน 4 รายการถูกรับ data-urgent=true | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G3-1.gif](../evidence/gif/TC-G3-1.gif) |
| 41 | TC-G3-2 | ชุดด่วน 5 รายการถูกรับ data-urgent=true | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G3-2.gif](../evidence/gif/TC-G3-2.gif) |
| 42 | TC-G3-3 | ชุดด่วน 6 รายการถูกปฏิเสธทั้งชุด | 03-batch.spec.ts | ✅ ผ่าน | 1.3 | [TC-G3-3.gif](../evidence/gif/TC-G3-3.gif) |
| 43 | TC-G4-1 | หยุด → ปกติ 10 + ด่วน 5 + ด่วน 5 → เปิด: ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ และด่วนทุกรายการถูกหยิบก่อนปกติรายการที่ 3 | 04-dispatcher.spec.ts | ✅ ผ่าน | 4.2 | [TC-G4-1.gif](../evidence/gif/TC-G4-1.gif) |
| 44 | TC-G4-2 | ค่าขอบ: ด่วนติดกัน 3 → ถัดไปเป็นด่วนได้ · ด่วนติดกัน 4 → ถัดไปต้องเป็นปกติ | 04-dispatcher.spec.ts | ✅ ผ่าน | 3.3 | [TC-G4-2.gif](../evidence/gif/TC-G4-2.gif) |
| 45 | TC-G4-3 | ไม่มีปกติรอ: ด่วน 10 รายการถูกหยิบติดกันได้ data-seq 1–10 | 04-dispatcher.spec.ts | ✅ ผ่าน | 3.3 | [TC-G4-3.gif](../evidence/gif/TC-G4-3.gif) |
| 46 | TC-G5-1 | fail2: ล้มเหลว 2 ครั้งแล้วครั้งที่ 3 สำเร็จ → ผลปกติ data-attempts=3 | 04-dispatcher.spec.ts | ✅ ผ่าน | 3.4 | [TC-G5-1.gif](../evidence/gif/TC-G5-1.gif) |
| 47 | TC-G5-5 | fail2 กับใบที่เข้า R1: ครั้งที่ 3 สำเร็จแล้วใช้กติกาตามปกติ → WARN data-attempts=3 | 04-dispatcher.spec.ts | ✅ ผ่าน | 3.4 | [TC-G5-5.gif](../evidence/gif/TC-G5-5.gif) |
| 48 | TC-G5-2 | poison: ล้มเหลว 3 ครั้ง → ERROR data-attempts=3 ไม่มีครั้งที่ 4 · รายการอื่นในชุดได้ผลครบ | 04-dispatcher.spec.ts | ✅ ผ่าน | 8.6 | [TC-G5-2.gif](../evidence/gif/TC-G5-2.gif) |
| 49 | TC-G5-3 | สำเร็จครั้งแรก → data-attempts=1 และมี data-seq · data-upstream · data-request-id | 04-dispatcher.spec.ts | ✅ ผ่าน | 1.3 | [TC-G5-3.gif](../evidence/gif/TC-G5-3.gif) |
| 50 | TC-G5-4 | ผู้ส่งงานส่งรายการที่ได้ ERROR ใหม่ได้ (ได้แถวใหม่ แถวเดิมไม่ถูกลองครั้งที่ 4) | 04-dispatcher.spec.ts | ✅ ผ่าน | 6.4 | [TC-G5-4.gif](../evidence/gif/TC-G5-4.gif) |
| 51 | TC-RES-1 | ก่อนถูกหยิบ: QUEUED · data-seq ว่าง · data-attempts=0 · แถวใหม่อยู่บน | 04-dispatcher.spec.ts | ✅ ผ่าน | 3.2 | [TC-RES-1.gif](../evidence/gif/TC-RES-1.gif) |
| 52 | TC-RES-2 | รายละเอียดแถวแสดงรายการ items และ raw.text ที่โมเดลตอบ (JSON items + total) | 04-dispatcher.spec.ts | ✅ ผ่าน | 1.2 | [TC-RES-2.gif](../evidence/gif/TC-RES-2.gif) |
| 53 | TC-G6-1 | P + n = 199 รับ และ P + n = 200 รับ | 05-backlog.spec.ts | ✅ ผ่าน | 7.7 | [TC-G6-1.gif](../evidence/gif/TC-G6-1.gif) |
| 54 | TC-G6-2 | P = 200 ส่งปกติ 1 (P + n = 201) → 429 + Retry-After: 60 และไม่บันทึกรายการ | 05-backlog.spec.ts | ✅ ผ่าน | 7.7 | [TC-G6-2.gif](../evidence/gif/TC-G6-2.gif) |
| 55 | TC-G6-3 | P = 200 ส่งปกติ 9 (P + n = 209) → 429 + Retry-After: 120 | 05-backlog.spec.ts | ✅ ผ่าน | 7.7 | [TC-G6-3.gif](../evidence/gif/TC-G6-3.gif) |
| 56 | TC-G6-5 | P = 200 ส่งปกติ 30 (P + n = 230) → 429 + Retry-After: 240 | 05-backlog.spec.ts | ✅ ผ่าน | 7.6 | [TC-G6-5.gif](../evidence/gif/TC-G6-5.gif) |
| 57 | TC-G6-4 | P = 200 ชุดด่วน 5 รายการยังถูกรับ (ด่วนไม่นับใน P) | 05-backlog.spec.ts | ✅ ผ่าน | 7.8 | [TC-G6-4.gif](../evidence/gif/TC-G6-4.gif) |
| 58 | TC-TEL-1 | telemetry-pending นับเฉพาะรายการปกติ QUEUED + PROCESSING | 05-backlog.spec.ts | ✅ ผ่าน | 3.4 | [TC-TEL-1.gif](../evidence/gif/TC-TEL-1.gif) |
| 59 | TC-G8-1 | เหตุผล 9 ตัวอักษรถูกปฏิเสธ แสดง override-error และสถานะไม่เปลี่ยน | 06-override.spec.ts | ✅ ผ่าน | 2.4 | [TC-G8-1.gif](../evidence/gif/TC-G8-1.gif) |
| 60 | TC-G8-2 | เหตุผล 10 ตัวอักษรถูกรับ: data-status ใหม่ · data-original-status คงเดิม | 06-override.spec.ts | ✅ ผ่าน | 2.4 | [TC-G8-2.gif](../evidence/gif/TC-G8-2.gif) |
| 61 | TC-G8-3 | เหตุผล 11 ตัวอักษรถูกรับ | 06-override.spec.ts | ✅ ผ่าน | 2.4 | [TC-G8-3.gif](../evidence/gif/TC-G8-3.gif) |
| 62 | TC-G8-4 | นับเป็น code point: ภาษาไทย 9 ตัว (ยอดไม่ตรง) ปฏิเสธ · 10 ตัว (ยอดอ่านผิด) รับ | 06-override.spec.ts | ✅ ผ่าน | 3.4 | [TC-G8-4.gif](../evidence/gif/TC-G8-4.gif) |
| 63 | TC-G8-5 | ตัดช่องว่างหัวท้ายก่อนนับ: "   abcdefghi   " ปฏิเสธ · "  abcdefghij  " รับ | 06-override.spec.ts | ✅ ผ่าน | 3.4 | [TC-G8-5.gif](../evidence/gif/TC-G8-5.gif) |
| 64 | TC-G8-6 | ผู้ส่งงานแก้ผลไม่ได้: ไม่เห็น override-open และส่งคำขอแก้ผลซ้ำด้วยสิทธิ์ staff1 ไม่มีผล | 06-override.spec.ts | ✅ ผ่าน | 3.7 | [TC-G8-6.gif](../evidence/gif/TC-G8-6.gif) |
| 65 | TC-G8-7 | เก็บประวัติการแก้ผล: แก้ 2 ครั้งแล้วเห็นผู้แก้ · สถานะเดิม → ใหม่ ครบ 2 รายการ และ data-original-status ยังเป็นผลของระบบ | 06-override.spec.ts | ✅ ผ่าน | 3.4 | [TC-G8-7.gif](../evidence/gif/TC-G8-7.gif) |
| 66 | TC-G9-1 | ตัวหารเป็น 0 (มีแต่ INVALID และ ERROR) → data-ok-rate=NA · total นับ INVALID และ ERROR | 07-report.spec.ts | ✅ ผ่าน | 3.5 | [TC-G9-1.gif](../evidence/gif/TC-G9-1.gif) |
| 67 | TC-G9-2 | OK 8 · WARN 1 · ALERT 1 · INVALID 1 · ERROR 1 → 80.0 (ไม่นับ INVALID/ERROR) total 12 · ไม่แดง | 07-report.spec.ts | ✅ ผ่าน | 3.5 | [TC-G9-2.gif](../evidence/gif/TC-G9-2.gif) |
| 68 | TC-G9-3 | ใช้สถานะหลังแก้ผล: OK 8 · WARN 1 · ALERT 1 แก้ OK 1 รายการเป็น WARN → 70.0 และขึ้นแดง | 07-report.spec.ts | ✅ ผ่าน | 2.5 | [TC-G9-3.gif](../evidence/gif/TC-G9-3.gif) |
| 69 | TC-G9-4 | ปัดครึ่งขึ้น: OK 1 · WARN 15 (6.25) → 6.3 · OK 2 · WARN 1 (66.66…) → 66.7 | 07-report.spec.ts | ✅ ผ่าน | 2.5 | [TC-G9-4.gif](../evidence/gif/TC-G9-4.gif) |
| 70 | TC-G10-1 | OK 107 · WARN 27 (79.85 → 79.9) ต่ำกว่าเกณฑ์ 0.1 → red | 07-report.spec.ts | ✅ ผ่าน | 5.2 | [TC-G10-1.gif](../evidence/gif/TC-G10-1.gif) |
| 71 | TC-G10-2 | OK 4 · ALERT 1 (80.0) เท่ากับเกณฑ์ → none (ALERT อยู่ในตัวหาร) | 07-report.spec.ts | ✅ ผ่าน | 1.4 | [TC-G10-2.gif](../evidence/gif/TC-G10-2.gif) |
| 72 | TC-G10-3 | OK 109 · WARN 27 (80.147 → 80.1) สูงกว่าเกณฑ์ 0.1 → none | 07-report.spec.ts | ✅ ผ่าน | 5.2 | [TC-G10-3.gif](../evidence/gif/TC-G10-3.gif) |
| 73 | TC-G11-1 | CSV คอลัมน์ตามลำดับ และตัวเลขตรงกับ report-row ทุกหน่วยงาน | 07-report.spec.ts | ✅ ผ่าน | 4.6 | [TC-G11-1.gif](../evidence/gif/TC-G11-1.gif) |
| 74 | TC-RPT-1 | /report เปิดมาเป็นวันนี้ (Asia/Bangkok) · 1 แถวต่อหน่วยงาน · total นับเฉพาะสถานะสุดท้าย | 07-report.spec.ts | ✅ ผ่าน | 3.5 | [TC-RPT-1.gif](../evidence/gif/TC-RPT-1.gif) |
| 75 | TC-RPT-2 | เปลี่ยน report-date แล้วรายงานเปลี่ยนตามทันทีโดยไม่ต้องกด Enter หรือปุ่ม | 07-report.spec.ts | ✅ ผ่าน | 1.6 | [TC-RPT-2.gif](../evidence/gif/TC-RPT-2.gif) |
| 76 | TC-G12-1 | ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง: staff2 ไม่เห็น U1 · staff1 ไม่เห็น U2 | 08-access.spec.ts | ✅ ผ่าน | 2.5 | [TC-G12-1.gif](../evidence/gif/TC-G12-1.gif) |
| 77 | TC-G12-2 | ผู้ตรวจทานเห็นทุกหน่วยงาน มีปุ่ม override-open และเปิด /report ได้ | 08-access.spec.ts | ✅ ผ่าน | 3.1 | [TC-G12-2.gif](../evidence/gif/TC-G12-2.gif) |
| 78 | TC-G12-3 | ผู้ดูแลระบบเปิดได้เฉพาะ /telemetry: /submit · /results · /report ถูกปฏิเสธ และส่งงานซ้ำด้วยสิทธิ์ admin1 ไม่บันทึก | 08-access.spec.ts | ✅ ผ่าน | 2.1 | [TC-G12-3.gif](../evidence/gif/TC-G12-3.gif) |
| 79 | TC-G12-4 | ผู้ส่งงานเปิด /telemetry และ /report ไม่ได้ และไม่เห็น override-open | 08-access.spec.ts | ✅ ผ่าน | 1.3 | [TC-G12-4.gif](../evidence/gif/TC-G12-4.gif) |
| 80 | TC-G12-5 | ผู้ที่ยังไม่ล็อกอินถูกพากลับ /login หรือได้ 403 ทุกหน้า | 08-access.spec.ts | ✅ ผ่าน | 0.2 | [TC-G12-5.gif](../evidence/gif/TC-G12-5.gif) |
| 81 | TC-LB-1 | ส่ง 30 รายการ → upstream-row 2 แถว data-count > 0 ทั้งคู่ และ nginx_access.log มี upstream 2 ที่อยู่ | 09-infra.spec.ts | ✅ ผ่าน | 2.5 | [TC-LB-1.gif](../evidence/gif/TC-LB-1.gif) |
| 82 | TC-FO-1 | docker compose stop mock-ai-1 → รอ 10 วินาที → ส่ง 20 รายการ → ได้สถานะสุดท้ายไม่ใช่ ERROR ครบ 20 | 09-infra.spec.ts | ✅ ผ่าน | 17.4 | [TC-FO-1.gif](../evidence/gif/TC-FO-1.gif) |
| 83 | TC-FO-2 | หยุด mock-ai ทั้ง 2 ตัว → รายการได้ ERROR data-attempts=3 · upstream-row ยังเป็น 2 แถวของ upstream จริง (ไม่มีแถวชื่อกลุ่ม) และ down ทั้งคู่ | 09-infra.spec.ts | ✅ ผ่าน | 14.6 | [TC-FO-2.gif](../evidence/gif/TC-FO-2.gif) |
