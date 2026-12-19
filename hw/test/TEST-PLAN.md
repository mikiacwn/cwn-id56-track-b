# Test Plan · ReceiptRush (โจทย์ 8 · แทร็ก B)

**ป้ายเครื่อง:** `hw-56b-y7d6wx` · **ระยะ:** D2 (Verification · โหมดจำลอง) · **อ้างอิง:** [README กลาง](https://github.com/Tuchsanai/Teaching_CWN2026/blob/main/05_Final_Homework/README.md) (กติกากลาง G1–G12 · ข้อกำหนดของเว็บเพื่อการตรวจ · V1–V17) · [โจทย์ 8](https://github.com/Tuchsanai/Teaching_CWN2026/blob/main/05_Final_Homework/problems/08_receiptrush.md) (หัวข้อ 4 · 5 · 9) · [REQUIREMENTS.md](../docs/REQUIREMENTS.md) · [TEST-DATA.md](../docs/TEST-DATA.md) · [CHARTERS.md](CHARTERS.md) · สคริปต์ [`e2e/`](e2e/)

> ผลที่คาดทุกข้อมาจากไฟล์โจทย์ 8 และ README เท่านั้น ไม่ได้มาจากโค้ดของเว็บ · แผนนี้เขียนโดยไม่เปิด `docs/BUGS-SECRET.md` (ข้อกำหนดของ D5) และให้ทุกกติกามีค่าขอบครบ 3 จุดเท่ากัน

## 1. ขอบเขต

| อยู่ในขอบเขต | นอกขอบเขต (ไม่อยู่ในแผนนี้) |
|---|---|
| เว็บโหมดจำลอง (`AI_MODE=mock`) ที่ `http://127.0.0.1:3430` · กติกา R1–R4 · G1–G12 · หน้า `/login` `/submit` `/results` `/report` `/telemetry` · API ทดสอบ · NGINX + `mock-ai-0` `mock-ai-1` (V15 · V16) | โหมด GPU · คุณภาพโมเดล (NFR-04 · NFR-05 · NFR-11) · Serving SLO (NFR-01 – NFR-03) · ซึ่งวัดในระยะ M/C (`results/train/` · `results/quality/` · `results/serving/`) · การแปลงคำตอบที่โหมดจำลองสร้างไม่ได้ (ยอดมีจุด/จุลภาค · JSON เสีย · ถูกตัดที่ `max_tokens`) ตรวจด้วย unit test `web/lib/answer.test.ts` · การเปลี่ยนวันตอนเที่ยงคืน Asia/Bangkok (สำรวจใน CH-04) · G2 ส่วน "ข้อความ 1–500 ตัวอักษร" (ข้อนี้เป็นแทร็กภาพ ใช้ `submit-files`) |

## 2. สภาพแวดล้อมทดสอบ

| เรื่อง | ค่า |
|---|---|
| การเปิดระบบ | `cd hw/app && cp .env.example .env && docker compose up -d --build` · รอ `GET /api/health` → `200 {"status":"ok"}` |
| `.env` | `AI_MODE=mock` · `ENABLE_TEST_API=1` · `TEST_KEY=hw-test-key` · `BUG_MODE=0` (D4) / `1` (D5) · `MOCK_DELAY_MS=200` · `STUDENT_TAG=hw-56b-y7d6wx` |
| บัญชี | `staff1` (U1 แผนกขาย) · `staff2` (U2 แผนกที่ปรึกษา) · `reviewer1` · `admin1` · รหัสผ่าน `Hw-test-pass` (ค่าสาธารณะของโหมดจำลอง) |
| API ทดสอบ | `POST /api/test/reset` · `POST /api/test/dispatcher {"paused": true\|false}` · header `X-Test-Key: hw-test-key` |
| เครื่องมือ | Playwright Test (TypeScript) · Chromium · `workers: 1` (ทุก test ใช้สถานะร่วมของเซิร์ฟเวอร์) · วิดีโอ 960 × 540 ทุก test → `e2e/scripts/to-gif.sh` → `hw/evidence/gif/TC-<id>.gif` (10 fps · กว้าง 960 · ≤ 3 MB · ≤ 20 วินาที) · json reporter → `e2e/test-results/results.json` |
| ตัวแปร | `BASE_URL` (ค่าเริ่มต้น `http://127.0.0.1:3430`) · `TEST_KEY` · `ALLOW_DOCKER=1` (เปิดให้ TC-FO-1 · TC-FO-2 หยุด/เปิด `mock-ai-*` และเปิดคืนใน `finally`) |

**คำสั่งรัน**

```bash
cd hw/test/e2e
npm install && npx playwright install chromium
npx tsc --noEmit && npx playwright test --list
ALLOW_DOCKER=1 npx playwright test          # D4 (BUG_MODE=0) · D5 รันซ้ำเมื่อเว็บเปิด BUG_MODE=1
bash scripts/to-gif.sh                       # วิดีโอ → hw/evidence/gif/TC-*.gif
```

## 3. ข้อตกลงร่วมของทุก Test Case

| รหัส | ข้อตกลง |
|---|---|
| P0 | ก่อนทุก Test Case (ยกเว้น TC-V1-1 · TC-V1-2 · TC-V1-3 · TC-STAMP-1 · TC-G12-5) เรียก `POST /api/test/reset` → ไม่มีรายการเหลือ · Dispatcher ทำงาน · `data-seq` เริ่มใหม่ |
| S-SUBMIT | ส่งงาน = เปิด `/submit` → `setInputFiles` ที่ `submit-files` (ไฟล์สร้างในหน่วยความจำ) → ติ๊ก/ไม่ติ๊ก `submit-urgent` → กด `submit-send` · **ถูกรับ** = ไม่มี `submit-error` และไม่มีคำขอ POST ที่ได้ 4xx/5xx · **ถูกปฏิเสธ** = `submit-error` แสดงข้อความ และไม่มีแถวใดของชุดนั้นใน `/results` |
| S-WAIT | รอผล = เปิด `/results` ซ้ำทุก 1–2 วินาที จนทุก `result-row` ของชื่อไฟล์ที่ส่ง (`data-item`) มี `data-status` เป็น `OK` `WARN` `ALERT` `INVALID` หรือ `ERROR` (หมดเวลา 60–180 วินาทีตามข้อ) |
| S-DENY | ถูกปฏิเสธสิทธิ์ = เปิดหน้าแล้วได้ HTTP 403 **หรือ** ถูกพากลับ `/login` (README ส่วนที่ 4) |
| D-MOCK | ชื่อไฟล์ `i<I>_s<S>_t<T>[_<ต่อท้าย>].jpg` กำหนดผลของ mock (I = `n_items` · S = `sum_items` · T = `total`) · `t0` = `total` เป็น `null` · `conf_pct` = 90 · ชื่อแบบอื่น = `i2_s21000_t21000` · มี `poison` → 500 ทุกครั้ง · มี `fail2` → 500 สองครั้งแรก · ภาพเป็น JPG/PNG จริง (`e2e/fixtures/`) |
| D-STATUS | ไฟล์ของแต่ละสถานะ (ใช้สร้างตัวเลขรายงาน · เลือกให้ห่างจากเส้นของกติกา): OK `i2_s21000_t21000_<n>` · WARN `i2_s600000_t600000_<n>` (R1) · ALERT `i0_s0_t21000_<n>` (R3) · INVALID `i2_s21000_t0_<n>` (R4) · ERROR `i2_s21000_t21000_poison_<n>` (G5) |
| D-ITEM | `data-item` = ชื่อไฟล์ที่อัปโหลด (รวมนามสกุล) ตาม README ส่วนที่ 4 |
| D-429 | ค่า HTTP 429 และ `Retry-After` อ่านจากคำตอบของคำขอ POST ที่เบราว์เซอร์ส่งตอนกด `submit-send` (ไม่สมมุติชื่อเส้นทาง API ของเว็บ) |

## 4. Test Case

รูปแบบของแต่ละข้อ: **รหัส · ชื่อ · FR/BR · เงื่อนไขก่อน · ขั้นตอน · ข้อมูลทดสอบ · ผลที่คาด** · ทุกข้อมี test 1 ตัวใน `e2e/specs/` ที่ชื่อขึ้นต้นด้วยรหัสเดียวกัน (1 ข้อ = 1 วิดีโอ = 1 GIF) · รวม **83 ข้อ**

### 4.1 กติกาสถานะ R1–R4 · G7 · รูปแบบจำลอง (`specs/01-rules.spec.ts`) · 24 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · ล็อกอิน `staff1` · **ขั้นตอนร่วม:** S-SUBMIT ชุดปกติ (1–2 ไฟล์ตามตาราง) → S-WAIT → อ่าน `result-row` ของไฟล์นั้น · **ตรวจร่วม:** `data-unit="U1"` · `data-urgent="false"` · `data-original-status` ว่างหรือเท่ากับ `data-status`

| รหัส | ชื่อ | FR / BR | ข้อมูล (ไฟล์ · I · S · T) | ผลที่คาด `data-status` |
|---|---|---|---|---|
| TC-R1-1 | R1 ต่ำกว่าเส้น T = 500,000 | FR-08 · FR-09 · BR-R1 | `i2_s499999_t499999.jpg` · 2 · 499,999 · 499,999 | `OK` |
| TC-R1-2 | R1 เท่ากับเส้น | FR-09 · BR-R1 | `i2_s500000_t500000.jpg` · 2 · 500,000 · 500,000 | `WARN` |
| TC-R1-3 | R1 สูงกว่าเส้น | FR-09 · BR-R1 | `i2_s500001_t500001.jpg` · 2 · 500,001 · 500,001 | `WARN` |
| TC-R2-1 | R2 ด้านขาด ต่าง 999 (< 1% ของ 100,000) | FR-09 · BR-R2 | `i2_s99001_t100000.jpg` | `OK` |
| TC-R2-2 | R2 ด้านขาด ต่าง 1,000 (= 1%) | FR-09 · BR-R2 | `i2_s99000_t100000.jpg` | `OK` |
| TC-R2-3 | R2 ด้านขาด ต่าง 1,001 (> 1%) | FR-09 · BR-R2 | `i2_s98999_t100000.jpg` | `WARN` |
| TC-R2-4 | R2 ด้านเกิน ต่าง 999 | FR-09 · BR-R2 | `i2_s100999_t100000.jpg` | `OK` |
| TC-R2-5 | R2 ด้านเกิน ต่าง 1,000 | FR-09 · BR-R2 | `i2_s101000_t100000.jpg` | `OK` |
| TC-R2-6 | R2 ด้านเกิน ต่าง 1,001 | FR-09 · BR-R2 | `i2_s101001_t100000.jpg` | `WARN` |
| TC-R2-7 | R2 เส้นเป็น 1% ของ T: T = 21,000 ด้านเกิน ต่าง 210 / 211 (1 ชุด 2 ไฟล์) | FR-09 · BR-R2 | `i2_s21210_t21000.jpg` · `i2_s21211_t21000.jpg` | `OK` · `WARN` |
| TC-R2-8 | R2 T = 21,000 ด้านขาด ต่าง 210 / 211 (1 ชุด 2 ไฟล์) | FR-09 · BR-R2 | `i2_s20790_t21000.jpg` · `i2_s20789_t21000.jpg` | `OK` · `WARN` |
| TC-R3-1 | R3 I = 0 ต่ำกว่าเส้น I = 1 | FR-09 · BR-R3 | `i0_s0_t21000.jpg` | `ALERT` |
| TC-R3-2 | R3 I = 1 เท่ากับเส้น | FR-09 · BR-R3 | `i1_s21000_t21000.jpg` | `OK` |
| TC-R3-3 | R3 I = 2 สูงกว่าเส้น (V1 รายการปกติได้ `OK`) | FR-09 · BR-R3 | `i2_s21000_t21000.jpg` | `OK` |
| TC-R4-1 | R4 `t0` (T = `null`) ต่ำกว่าเส้น T = 1 | FR-08 · FR-09 · BR-R4 | `i2_s21000_t0.jpg` | `INVALID` |
| TC-R4-2 | R4 T = 1 เท่ากับเส้น | FR-09 · BR-R4 | `i1_s1_t1.jpg` | `OK` |
| TC-R4-3 | R4 T = 2 สูงกว่าเส้น | FR-09 · BR-R4 | `i1_s2_t2.jpg` | `OK` |
| TC-PRI-1 | G7 R1 · R2 · R3 ชนกัน | FR-09 · BR-G7 · BR-R1 · BR-R2 · BR-R3 | `i0_s0_t600000.jpg` | `ALERT` |
| TC-PRI-2 | G7 R3 · R4 ชนกัน | FR-09 · BR-G7 · BR-R4 | `i0_s0_t0.jpg` | `INVALID` |
| TC-PRI-3 | G7 R1 · R2 (`WARN` ทั้งคู่) | FR-09 · BR-G7 | `i2_s100000_t600000.jpg` | `WARN` |
| TC-PRI-4 | G7 R2 · R3 ที่ T เล็กสุด (T = 1) | FR-09 · BR-G7 | `i0_s0_t1.jpg` | `ALERT` |
| TC-MOCK-1 | ชื่อไฟล์ไม่ตรงรูปแบบ → ค่าตั้งต้น `i2_s21000_t21000` | FR-16 · FR-08 | `lunch.jpg` | `OK` |
| TC-MOCK-2 | ชื่อไฟล์มีข้อความต่อท้าย | FR-16 · FR-08 | `i2_s500000_t500000_a.jpg` | `WARN` |
| TC-MOCK-3 | ไฟล์ PNG ใช้รูปแบบเดียวกัน | FR-16 · FR-02 | `i0_s0_t21000.png` | `ALERT` |

### 4.2 การเปิดระบบ · บัญชี · build-stamp · API ทดสอบ (`specs/02-auth.spec.ts`) · 5 ข้อ

| รหัส | ชื่อ | FR / BR | เงื่อนไขก่อน | ขั้นตอน | ข้อมูล | ผลที่คาด |
|---|---|---|---|---|---|---|
| TC-V1-1 | health check | NFR-10 | ระบบเปิดด้วย 3 คำสั่ง | `GET /api/health` | — | HTTP 200 · body `{"status":"ok"}` |
| TC-V1-2 | ล็อกอินครบ 4 บัญชี | FR-01 · BR-G12 | ไม่มี session | ทีละบัญชี: `/login` → `login-username` · `login-password` → `login-submit` | `staff1` `staff2` `reviewer1` `admin1` · `Hw-test-pass` | ทุกบัญชีออกจาก `/login` และเห็น `build-stamp` |
| TC-V1-3 | รหัสผ่านผิดเข้าไม่ได้ | FR-01 | ไม่มี session | กรอกรหัสผิด → `login-submit` → เปิด `/submit` | `staff1` · `wrong-password` | `login-error` แสดง · ยังอยู่ `/login` · `/submit` ได้ 403 หรือกลับ `/login` |
| TC-STAMP-1 | `build-stamp` ทุกหน้า | FR-15 | — | เปิด `/login` · `/submit` · `/results` (staff1) · `/report` (reviewer1) · `/telemetry` (admin1) | — | ทุกหน้ามี `build-stamp` ที่มี `hw-56b-y7d6wx` · `mock` · commit hex 7–12 ตัว · เวลา UTC |
| TC-API-1 | API ทดสอบต้องมี `X-Test-Key` ที่ถูก | FR-17 | P0 · staff1 ส่ง 2 รายการจนได้ผล | `POST /api/test/reset` ไม่มี key · key ผิด · `POST /api/test/dispatcher` key ผิด | `X-Test-Key: hw-test-key-wrong` | ทั้ง 3 คำขอได้ ≥ 400 · 2 รายการเดิมยังอยู่ใน `/results` |

### 4.3 G1 · G2 · G3 การรับชุด (`specs/03-batch.spec.ts`) · 13 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · ล็อกอิน `staff1`

| รหัส | ชื่อ | FR / BR | ขั้นตอน | ข้อมูล | ผลที่คาด |
|---|---|---|---|---|---|
| TC-G1-1 | ชุด 0 รายการ | FR-03 · BR-G1 | เปิด `/submit` ไม่เลือกไฟล์ → `submit-send` | — | ถูกปฏิเสธ (`submit-error` หรือฟอร์มไม่ยอมส่ง) · 0 แถว |
| TC-G1-2 | ชุด 1 รายการ | FR-02 · FR-04 · FR-05 · BR-G1 | S-SUBMIT → S-WAIT | `i2_s21000_t21000.jpg` | รับ · 1 แถว `OK` `data-urgent="false"` `data-unit="U1"` |
| TC-G1-3 | ชุด 30 รายการ (เพดาน) | FR-02 · BR-G1 · NFR-07 | S-SUBMIT → S-WAIT (≤ 60 วินาที) | `i2_s21000_t21000_b01.jpg` … `_b30.jpg` | รับ 30 แถว · `OK` ครบภายใน 60 วินาทีนับจากกดส่ง |
| TC-G1-4 | ชุด 31 รายการ | FR-03 · BR-G1 | S-SUBMIT | `_x01` … `_x31` | ปฏิเสธทั้งชุด (ไม่ตัดเหลือ 30) · `submit-error` · 0 แถว |
| TC-G2-1 | ภาพ 5,242,879 ไบต์ | FR-03 · BR-G2 | S-SUBMIT → S-WAIT | `i2_s21000_t21000_5mbm1.jpg` (JPG เติม `0x00` หลัง `FF D9`) | รับ · `OK` |
| TC-G2-2 | ภาพ 5,242,880 ไบต์ (= 5 × 1024 × 1024) | FR-03 · BR-G2 | S-SUBMIT → S-WAIT | `i2_s21000_t21000_5mb.jpg` | รับ · `OK` |
| TC-G2-3 | ภาพ 5,242,881 ไบต์ ปนภาพปกติ 2 ภาพ | FR-03 · BR-G2 | S-SUBMIT | `_ok1.jpg` · `_5mbp1.jpg` · `_ok2.jpg` | ปฏิเสธทั้งชุด · `submit-error` · 0 แถว |
| TC-G2-4 | ภาพ PNG | FR-02 · BR-G2 | S-SUBMIT → S-WAIT | `i2_s21000_t21000_png.png` | รับ · `OK` |
| TC-G2-5 | ไฟล์ PDF ปนภาพปกติ | FR-03 · BR-G2 | S-SUBMIT | `i2_s21000_t21000_ok1.jpg` · `receipt.pdf` (ขึ้นต้น `%PDF`) | ปฏิเสธทั้งชุด · 0 แถว |
| TC-G2-6 | ไฟล์ข้อความที่ตั้งชื่อ `.jpg` ปนภาพปกติ | FR-03 · BR-G2 | S-SUBMIT | `_ok1.jpg` · `i2_s21000_t21000_fake.jpg` (เนื้อ `not an image` · MIME `image/jpeg`) | ปฏิเสธทั้งชุด (ไม่ใช่ JPG) · 0 แถว |
| TC-G3-1 | ชุดด่วน 4 รายการ | FR-04 · BR-G3 | ติ๊ก `submit-urgent` → S-SUBMIT → S-WAIT | `_u01` … `_u04` | รับ 4 แถว `data-urgent="true"` |
| TC-G3-2 | ชุดด่วน 5 รายการ (เพดาน) | FR-04 · BR-G3 | ติ๊ก `submit-urgent` → S-SUBMIT → S-WAIT | `_u01` … `_u05` | รับ 5 แถว `data-urgent="true"` |
| TC-G3-3 | ชุดด่วน 6 รายการ | FR-03 · BR-G3 | ติ๊ก `submit-urgent` → S-SUBMIT | `_u01` … `_u06` | ปฏิเสธทั้งชุด · `submit-error` · 0 แถว |

### 4.4 G4 · G5 · Outbox · `/results` (`specs/04-dispatcher.spec.ts`) · 10 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · ล็อกอิน `staff1` · ข้อที่หยุด Dispatcher เปิดคืนใน `afterEach`

| รหัส | ชื่อ | FR / BR | ขั้นตอน | ข้อมูล | ผลที่คาด |
|---|---|---|---|---|---|
| TC-G4-1 | ลำดับ 4 : 1 ตาม V9 | FR-06 · FR-17 · BR-G4 | `paused=true` → ส่งปกติ 10 → ด่วน 5 (A) → ด่วน 5 (B) → `paused=false` → S-WAIT → เรียงตาม `data-seq` | `_n01`–`_n10` · `_ua01`–`_ua05` · `_ub01`–`_ub05` | `data-seq` = 1…20 ไม่ซ้ำ · ไม่มีด่วนติดกันเกิน 4 ขณะมีปกติรอ · ด่วนทุกรายการ `seq` < ปกติรายการที่ 3 · ลำดับชนิด `UUUUNUUUUNUUNNNNNNNN` · ด่วน A ทั้งหมดก่อน B |
| TC-G4-2 | ค่าขอบด่วนติดกัน 3 และ 4 | FR-06 · BR-G4 | หยุด → ปกติ 2 → ด่วน 5 → เปิด → S-WAIT | `_n01`–`_n02` · `_u01`–`_u05` | หยิบที่ 4 (หลังด่วน 3) เป็นด่วน · หยิบที่ 5 (หลังด่วน 4) เป็นปกติ · ลำดับ `UUUUNUN` |
| TC-G4-3 | ไม่มีปกติรอ ด่วนติดกันได้ไม่จำกัด | FR-06 · BR-G4 | หยุด → ด่วน 5 → ด่วน 5 → เปิด → S-WAIT | `_ua01`–`_ua05` · `_ub01`–`_ub05` | `data-seq` 1–10 เป็นด่วนทั้งหมด |
| TC-G5-1 | `fail2` สำเร็จครั้งที่ 3 | FR-07 · BR-G5 | S-SUBMIT → S-WAIT | `i2_s21000_t21000_fail2.jpg` | `OK` · `data-attempts="3"` |
| TC-G5-5 | `fail2` กับใบที่เข้า R1 | FR-07 · FR-09 · BR-G5 · BR-R1 | S-SUBMIT → S-WAIT | `i2_s600000_t600000_fail2.jpg` | `WARN` · `data-attempts="3"` (ผลครั้งที่ 3 ใช้กติกาตามปกติ) |
| TC-G5-2 | `poison` ครบ 3 ครั้ง → `ERROR` | FR-07 · BR-G5 | S-SUBMIT → S-WAIT → รอเพิ่ม 5 วินาที อ่านซ้ำ | `i2_s600000_t600000_o1.jpg` · `i2_s21000_t21000_poison.jpg` · `i2_s21000_t21000_o2.jpg` | poison `ERROR` `data-attempts="3"` และยัง 3 หลังรอ (ไม่มีครั้งที่ 4) · o1 `WARN` · o2 `OK` |
| TC-G5-3 | สำเร็จครั้งแรก | FR-06 · FR-07 · FR-10 · BR-G5 | S-SUBMIT → S-WAIT | `i2_s21000_t21000.jpg` | `OK` · `data-attempts="1"` · `data-seq="1"` · `data-upstream` และ `data-request-id` ไม่ว่าง |
| TC-G5-4 | ส่งรายการที่ได้ `ERROR` ใหม่ได้ | FR-07 · BR-G5 | ส่ง poison → S-WAIT → ส่งไฟล์เดิมอีกครั้ง → S-WAIT | `i2_s21000_t21000_poison.jpg` 2 ครั้ง | ชุดที่ 2 ถูกรับ · 2 แถวชื่อเดียวกัน · ทุกแถว `ERROR` และ `data-attempts` ≤ 3 |
| TC-RES-1 | สถานะก่อนถูกหยิบ และแถวใหม่อยู่บน | FR-05 · FR-10 | หยุด → ส่ง 3 (a) → ส่ง 2 (b) → อ่าน `/results` → เปิด → S-WAIT | `_a01`–`_a03` · `_b01`–`_b02` | ก่อนเปิด: 5 แถว `QUEUED` · `data-seq` ว่าง · `data-attempts="0"` · 2 แถวบนสุดเป็นชุด b · หลังเปิด: `OK` ทุกแถว มี `data-seq` |
| TC-RES-2 | รายละเอียดแถว: `items` และ `raw.text` | FR-19 · FR-08 | S-SUBMIT → S-WAIT → เปิดรายละเอียดของแถว | `i2_s99001_t100000.jpg` | `OK` · `raw.text` เป็น JSON ที่มี `items` 2 รายการ และ `total` ที่ตัดเหลือตัวเลขได้ `100000` (โจทย์หัวข้อ 4) · ตารางรายการแสดง 2 แถว |

### 4.5 G6 เพดาน 429 และ telemetry (`specs/05-backlog.spec.ts`) · 6 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · `dispatcher paused=true` · ล็อกอิน `staff1` · หลังจบ: เปิด Dispatcher + reset · "เติมคิว P = x" = ส่งชุดปกติชุดละ ≤ 30 จนมีปกติ `QUEUED` x รายการ

| รหัส | ชื่อ | FR / BR | ขั้นตอน | ข้อมูล | ผลที่คาด |
|---|---|---|---|---|---|
| TC-G6-1 | P + n = 199 และ 200 | FR-03 · FR-05 · BR-G6 | เติมคิว P = 180 → ส่งปกติ 19 → ส่งปกติ 1 | `_q*` · `_e199_01…19` · `_e200_01` | รับทั้ง 2 ชุด · 200 แถวปกติ |
| TC-G6-2 | P + n = 201 | FR-03 · BR-G6 | เติมคิว P = 200 → ส่งปกติ 1 | `_e201_01` | HTTP 429 · `Retry-After: 60` · `submit-error` · ยัง 200 แถว ไม่มีแถว `e201_` |
| TC-G6-3 | P + n = 209 | FR-03 · BR-G6 | เติมคิว P = 200 → ส่งปกติ 9 | `_e209_01…09` | 429 · `Retry-After: 120` (= max(60, ⌈9 ÷ 8⌉ × 60)) · ยัง 200 แถว |
| TC-G6-5 | P + n = 230 | FR-03 · BR-G6 | เติมคิว P = 200 → ส่งปกติ 30 | `_e230_01…30` | 429 · `Retry-After: 240` (= ⌈30 ÷ 8⌉ × 60) · ยัง 200 แถว |
| TC-G6-4 | ชุดด่วนไม่ถูกนับและไม่ถูกปฏิเสธ | FR-04 · FR-14 · BR-G6 · BR-G3 | เติมคิว P = 200 → ส่งด่วน 5 → admin1 เปิด `/telemetry` | `_urg_01…05` | รับ (ไม่มี 429) · 5 แถว `data-urgent="true"` · `telemetry-pending` = 200 |
| TC-TEL-1 | `telemetry-pending` นับเฉพาะปกติ `QUEUED` + `PROCESSING` | FR-14 · BR-G6 · BR-G12 | ส่งปกติ 7 · ด่วน 3 → admin1 `/telemetry` → เปิด Dispatcher → โพลจนเสร็จ | `_n01…07` · `_u01…03` | ขณะหยุด `telemetry-pending` = 7 · หลังประมวลผลครบ = 0 |

### 4.6 G8 การแก้ผล (`specs/06-override.spec.ts`) · 7 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · staff1 ส่ง `i2_s21000_t21000_ov.jpg` · `_ov2.jpg` จนได้ `OK` · สลับเป็น `reviewer1` · แก้ผล = `override-open` → `override-status` → `override-reason` → `override-submit`

| รหัส | ชื่อ | FR / BR | ข้อมูล (สถานะใหม่ · เหตุผล) | ผลที่คาด |
|---|---|---|---|---|
| TC-G8-1 | เหตุผล 9 ตัวอักษร | FR-11 · BR-G8 | `WARN` · `abcdefghi` | `override-error` · ยัง `OK` |
| TC-G8-2 | เหตุผล 10 ตัวอักษร | FR-11 · BR-G8 | `WARN` · `abcdefghij` | รับ · `data-status="WARN"` · `data-original-status="OK"` |
| TC-G8-3 | เหตุผล 11 ตัวอักษร | FR-11 · BR-G8 | `ALERT` · `abcdefghijk` | รับ · `ALERT` · original `OK` |
| TC-G8-4 | นับเป็น code point (ไทย) | FR-11 · BR-G8 | `ยอดไม่ตรง` (9) แล้ว `ยอดอ่านผิด` (10) | 9 → ปฏิเสธ ยัง `OK` · 10 → รับ `WARN` original `OK` |
| TC-G8-5 | ตัดช่องว่างหัวท้ายก่อนนับ | FR-11 · BR-G8 | `␣␣␣abcdefghi␣␣␣` (9) แล้ว `␣␣abcdefghij␣␣` (10) | 9 → ปฏิเสธ · 10 → รับ |
| TC-G8-6 | ผู้ส่งงานแก้ผลไม่ได้ | FR-11 · BR-G8 · BR-G12 | reviewer1 แก้ OK → WARN (จับคำขอ) → ALERT · staff1 เปิด `/results` แล้ว replay คำขอแรกด้วย cookie ของ staff1 | staff1 ไม่เห็น `override-open` · สถานะยัง `ALERT` · original `OK` |
| TC-G8-7 | เก็บผู้แก้ เวลา และประวัติ | FR-20 · FR-11 · BR-G8 | แก้ OK → WARN แล้ว WARN → ALERT (เหตุผลไทย ≥ 10) → เปิดรายละเอียดแถว | ประวัติ 2 รายการ: `reviewer1` OK → WARN และ `reviewer1` WARN → ALERT พร้อมเวลา · `data-original-status` ยัง `OK` |

### 4.7 G9 · G10 · G11 รายงาน (`specs/07-report.spec.ts`) · 10 ข้อ

**เงื่อนไขก่อนร่วม:** P0 · ผู้ส่งงานส่งไฟล์ตาม D-STATUS จนได้สถานะสุดท้าย · `reviewer1` เปิด `/report` (วันนี้ Asia/Bangkok) · อ่าน `report-row` ของหน่วยงาน · เกณฑ์แดงของโจทย์ 8 = **อัตราปกติ < 80.0**

| รหัส | ชื่อ | FR / BR | ข้อมูล (จำนวนต่อสถานะ) | ผลที่คาด |
|---|---|---|---|---|
| TC-G9-1 | ตัวหาร 0 | FR-12 · BR-G9 | U1: INVALID 1 · ERROR 1 | `data-ok-rate="NA"` · `data-total="2"` · invalid 1 · error 1 |
| TC-G9-2 | ไม่นับ INVALID / ERROR ในตัวหาร | FR-12 · BR-G9 · BR-G10 | U1: OK 8 · WARN 1 · ALERT 1 · INVALID 1 · ERROR 1 | `80.0` · total 12 · ok 8 · warn 1 · alert 1 · invalid 1 · error 1 · `data-alert="none"` |
| TC-G9-3 | ใช้สถานะหลังแก้ผล | FR-11 · FR-12 · BR-G9 · BR-G10 | U1: OK 8 · WARN 1 · ALERT 1 → reviewer1 แก้ OK 1 ใบเป็น WARN | ก่อนแก้ `80.0` none · หลังแก้ `70.0` · ok 7 · warn 2 · total 10 · `red` |
| TC-G9-4 | ปัดครึ่งขึ้น | FR-12 · BR-G9 · BR-G10 | U1: OK 1 · WARN 15 (6.25) · U2: OK 2 · WARN 1 (66.66…) | U1 `6.3` `red` · U2 `66.7` |
| TC-G10-1 | ต่ำกว่าเกณฑ์ 0.1 | FR-12 · BR-G10 | U1: OK 107 · WARN 27 (79.85…) | `79.9` · `red` |
| TC-G10-2 | เท่ากับเกณฑ์ | FR-12 · BR-G10 | U1: OK 4 · ALERT 1 | `80.0` · `none` (ALERT อยู่ในตัวหาร) |
| TC-G10-3 | สูงกว่าเกณฑ์ 0.1 | FR-12 · BR-G10 | U1: OK 109 · WARN 27 (80.147…) | `80.1` · `none` |
| TC-G11-1 | CSV ตรงกับหน้าเว็บ | FR-13 · BR-G11 | U1 ตาม TC-G9-2 · U2: OK 1 · ALERT 1 → กด `report-export-csv` | หัว `date,unit,total,ok,warn,alert,invalid,error,ok_rate` · แถว U1 `…,12,8,1,1,1,1,80.0` · ทุกค่าและ `date` ตรงกับ `report-row`/`report-date` · U2 `50.0` |
| TC-RPT-1 | `/report` เปิดมาเป็นวันนี้ · total นับเฉพาะสถานะสุดท้าย | FR-12 · BR-G9 | U1 OK 2 · U2 WARN 1 · หยุด Dispatcher แล้ว staff1 ส่งเพิ่ม 2 (ค้าง `QUEUED`) | `report-date` = วันนี้ (Asia/Bangkok) · `data-unit` ไม่ซ้ำ · U1 total 2 · U2 total 1 warn 1 |
| TC-RPT-2 | เปลี่ยน `report-date` แล้วรายงานเปลี่ยนทันทีโดยไม่กด Enter | FR-12 | U1 OK 3 → `fill` วันเมื่อวาน (ไม่กด Enter ไม่กดปุ่ม) → `fill` วันนี้ | ภายใน 10 วินาที: เมื่อวาน U1 ไม่มีแถวหรือ total 0 · กลับวันนี้ U1 total 3 |

### 4.8 G12 สิทธิ์ (`specs/08-access.spec.ts`) · 5 ข้อ

| รหัส | ชื่อ | FR / BR | ขั้นตอน | ผลที่คาด |
|---|---|---|---|---|
| TC-G12-1 | ผู้ส่งงานเห็นเฉพาะหน่วยงานตัวเอง | FR-10 · BR-G12 | staff1 ส่ง 3 · staff2 ส่ง 2 · อ่าน `/results` ของแต่ละคน | staff2 เห็น 2 แถว ไม่มี `U1` · staff1 เห็น 3 แถว ไม่มี `U2` |
| TC-G12-2 | ผู้ตรวจทานเห็นทุกหน่วยงาน | FR-10 · FR-12 · BR-G12 | staff1 ส่ง 2 · staff2 ส่ง 2 · reviewer1 เปิด `/results` และ `/report` | เห็นทั้ง U1 และ U2 · `override-open` 4 ปุ่ม · เปิด `/report` ได้ มี `report-row` |
| TC-G12-3 | ผู้ดูแลระบบเปิดได้เฉพาะ `/telemetry` | FR-14 · BR-G12 | staff1 ส่ง 1 (จับคำขอ) · admin1 เปิดทุกหน้า และ replay คำขอส่งงาน | `/telemetry` เปิดได้ · `/submit` `/results` `/report` → S-DENY · replay ไม่สร้างรายการ (ยัง 1 แถว) |
| TC-G12-4 | ผู้ส่งงานเปิด `/telemetry` และ `/report` ไม่ได้ | BR-G12 | staff1 ส่ง 1 · เปิด 2 หน้า | ไม่เห็น `override-open` · ทั้ง 2 หน้า S-DENY |
| TC-G12-5 | ยังไม่ล็อกอิน | FR-01 · BR-G12 | เปิด `/submit` `/results` `/report` `/telemetry` | S-DENY ทุกหน้า |

### 4.9 Load balance และ Failover (`specs/09-infra.spec.ts`) · 3 ข้อ

| รหัส | ชื่อ | FR / BR | ขั้นตอน | ข้อมูล | ผลที่คาด |
|---|---|---|---|---|---|
| TC-LB-1 | กระจายไป 2 upstream (V15) | FR-06 · FR-14 · FR-16 · NFR-07 | P0 · staff1 ส่ง 30 → S-WAIT · admin1 เปิด `/telemetry` · อ่าน `hw/app/logs/nginx_access.log` | `_lb01`–`_lb30` | 30 แถว `OK` · `data-upstream` ทุกแถวเป็น 1 ที่อยู่ `host:port` และมี 2 ค่า · `upstream-row` **2 แถวพอดี** ที่อยู่ไม่ซ้ำ `data-count` > 0 และ `up` ทั้งคู่ · ผลรวม count = 30 · ล็อกมี upstream ≥ 2 ที่อยู่ · `data-request-id` ทั้ง 30 อยู่ในล็อกและตรง upstream · บรรทัดล็อกลงท้าย `hw-56b-y7d6wx` |
| TC-FO-1 | Failover เมื่อหยุด `mock-ai-1` (V16) | FR-07 · FR-14 · FR-16 · NFR-06 | `ALLOW_DOCKER=1` · P0 · `docker compose stop mock-ai-1` → รอ 10 วินาที → ส่ง 20 → S-WAIT → admin1 `/telemetry` · `finally`: start คืนและรอ 32 วินาที | `_fo01`–`_fo20` | 20 แถวสถานะสุดท้ายไม่ใช่ `ERROR` (`OK`) · `data-upstream` ทุกแถวเป็น **1 ที่อยู่** (ตัวที่ตอบจริง) ค่าเดียวกันหมด · `upstream-row` 2 แถว: `down` 1 · `up` 1 ภายใน 35 วินาที · แถว `up` คือ upstream ที่ตอบ count ≥ 20 |
| TC-FO-2 | หยุด mock-ai ทั้ง 2 ตัว | FR-07 · FR-14 · BR-G5 | `ALLOW_DOCKER=1` · P0 · ส่ง 6 ใบให้ 2 upstream มีคำตอบ → `stop mock-ai-0 mock-ai-1` → ส่ง 1 → S-WAIT → admin1 `/telemetry` · `finally`: start ทั้งคู่ | `_w01`–`_w06` · `_down01` | `_down01` = `ERROR` `data-attempts="3"` · `upstream-row` **2 แถวพอดี** แต่ละแถว `data-upstream` เป็น 1 ที่อยู่ `host:port` (ไม่มีแถวชื่อกลุ่ม upstream ของ NGINX) · `down` ทั้งคู่ |

## 5. Test Case ขั้นต่ำของไฟล์โจทย์ (หัวข้อ 9) · ครบ 18 ข้อ

| รหัสในโจทย์ | อยู่ในแผน | ผลที่คาด |
|---|---|---|
| TC-R1-1 · TC-R1-2 · TC-R1-3 | ✓ ข้อ 4.1 | `OK` · `WARN` · `WARN` |
| TC-R2-1 · TC-R2-2 · TC-R2-3 | ✓ ข้อ 4.1 | `OK` · `OK` · `WARN` |
| TC-R2-4 · TC-R2-5 · TC-R2-6 | ✓ ข้อ 4.1 | `OK` · `OK` · `WARN` |
| TC-R3-1 · TC-R3-2 · TC-R3-3 | ✓ ข้อ 4.1 | `ALERT` · `OK` · `OK` |
| TC-R4-1 · TC-R4-2 · TC-R4-3 | ✓ ข้อ 4.1 | `INVALID` · `OK` · `OK` |
| TC-PRI-1 | ✓ ข้อ 4.1 | `ALERT` |
| TC-PRI-2 | ✓ ข้อ 4.1 | `INVALID` |
| TC-MOCK-1 | ✓ ข้อ 4.1 | `OK` |

## 6. ตาราง Traceability

### 6.1 FR → Test Case (ครบ FR-01 … FR-20)

| FR | Test Case |
|---|---|
| FR-01 ล็อกอิน | TC-V1-2 · TC-V1-3 · TC-G12-5 |
| FR-02 ส่งหลายไฟล์เป็น 1 ชุด | TC-G1-2 · TC-G1-3 · TC-G2-4 · TC-MOCK-3 |
| FR-03 ตรวจทั้งชุดก่อนบันทึก · 429 | TC-G1-1 · TC-G1-4 · TC-G2-3 · TC-G2-5 · TC-G2-6 · TC-G3-3 · TC-G6-2 · TC-G6-3 · TC-G6-5 |
| FR-04 ชุดด่วน `data-urgent` | TC-G3-1 · TC-G3-2 · TC-G1-2 · TC-G6-4 |
| FR-05 บันทึก `QUEUED` (Outbox) | TC-RES-1 · TC-G1-2 · TC-G6-1 |
| FR-06 Dispatcher · `X-Request-Id` · `X-Upstream` | TC-G4-1 · TC-G4-2 · TC-G4-3 · TC-G5-3 · TC-LB-1 |
| FR-07 ลองซ้ำ G5 | TC-G5-1 · TC-G5-2 · TC-G5-3 · TC-G5-4 · TC-G5-5 · TC-FO-1 · TC-FO-2 |
| FR-08 แปลงคำตอบเป็น `answer` (T · I · S · `null`) | TC-R1-1 · TC-R4-1 · TC-PRI-2 · TC-MOCK-1 · TC-MOCK-2 · TC-RES-2 |
| FR-09 สถานะด้วย R1–R4 + G7 | TC-R1-1 … TC-R4-3 · TC-PRI-1 … TC-PRI-4 · TC-G5-5 |
| FR-10 หน้า `/results` และ `data-*` | TC-RES-1 · TC-G5-3 · TC-G12-1 · TC-G12-2 |
| FR-11 แก้ผล | TC-G8-1 … TC-G8-7 · TC-G9-3 |
| FR-12 `/report` · `report-date` | TC-G9-1 … TC-G9-4 · TC-G10-1 … TC-G10-3 · TC-RPT-1 · TC-RPT-2 · TC-G12-2 |
| FR-13 CSV | TC-G11-1 |
| FR-14 `/telemetry` | TC-TEL-1 · TC-G6-4 · TC-LB-1 · TC-FO-1 · TC-FO-2 · TC-G12-3 |
| FR-15 `build-stamp` | TC-STAMP-1 · TC-V1-2 |
| FR-16 โหมด mock · 2 upstream | TC-MOCK-1 · TC-MOCK-2 · TC-MOCK-3 · TC-LB-1 · TC-FO-1 |
| FR-17 API ทดสอบ | TC-API-1 · TC-G4-1 (`paused`) · TC-G5-3 (`data-seq` เริ่ม 1 หลัง reset) |
| FR-18 `BUG_MODE` | `BUG_MODE=0`: ทุกข้อค่าขอบต้องผ่าน (TC-R1-1 … TC-PRI-4 · TC-G3-1 … TC-G6-5) · `BUG_MODE=1`: รันทั้งชุดซ้ำในระยะ D5 แล้วนับกติกาที่ไม่ผ่าน (`BUG-HUNT.md`) |
| FR-19 รายละเอียด `items` และ `raw.text` | TC-RES-2 |
| FR-20 ประวัติการแก้ผล | TC-G8-7 |

### 6.2 BR → Test Case (ครบ BR-G1 … BR-G12 · BR-R1 … BR-R4)

| BR | Test Case |
|---|---|
| BR-G1 | TC-G1-1 (0) · TC-G1-2 (1) · TC-G1-3 (30) · TC-G1-4 (31) |
| BR-G2 | TC-G2-1 (5,242,879) · TC-G2-2 (5,242,880) · TC-G2-3 (5,242,881) · TC-G2-4 (PNG) · TC-G2-5 (PDF) · TC-G2-6 (ไฟล์ปลอม) |
| BR-G3 | TC-G3-1 (4) · TC-G3-2 (5) · TC-G3-3 (6) · TC-G6-4 |
| BR-G4 | TC-G4-1 · TC-G4-2 (ด่วนติดกัน 3 / 4) · TC-G4-3 (ไม่มีปกติรอ) |
| BR-G5 | TC-G5-1 (ล้ม 2 สำเร็จครั้งที่ 3) · TC-G5-5 · TC-G5-2 (ล้ม 3) · TC-G5-3 (สำเร็จครั้งแรก) · TC-G5-4 (ส่งใหม่) · TC-FO-2 |
| BR-G6 | TC-G6-1 (199 · 200) · TC-G6-2 (201 → 60) · TC-G6-3 (209 → 120) · TC-G6-5 (230 → 240) · TC-G6-4 (ด่วน) · TC-TEL-1 |
| BR-G7 | TC-PRI-1 · TC-PRI-2 · TC-PRI-3 · TC-PRI-4 · TC-R3-1 |
| BR-G8 | TC-G8-1 (9) · TC-G8-2 (10) · TC-G8-3 (11) · TC-G8-4 · TC-G8-5 · TC-G8-6 · TC-G8-7 |
| BR-G9 | TC-G9-1 (NA) · TC-G9-2 · TC-G9-3 (หลังแก้) · TC-G9-4 (ปัดครึ่งขึ้น) · TC-RPT-1 |
| BR-G10 | TC-G10-1 (79.9) · TC-G10-2 (80.0) · TC-G10-3 (80.1) · TC-G9-2 · TC-G9-3 |
| BR-G11 | TC-G11-1 |
| BR-G12 | TC-G12-1 … TC-G12-5 · TC-G8-6 · TC-V1-2 · TC-TEL-1 |
| BR-R1 | TC-R1-1 · TC-R1-2 · TC-R1-3 · TC-PRI-1 · TC-PRI-3 · TC-MOCK-2 · TC-G5-5 |
| BR-R2 | TC-R2-1 … TC-R2-8 · TC-PRI-1 · TC-PRI-3 · TC-PRI-4 |
| BR-R3 | TC-R3-1 · TC-R3-2 · TC-R3-3 · TC-PRI-1 · TC-PRI-4 · TC-MOCK-3 |
| BR-R4 | TC-R4-1 · TC-R4-2 · TC-R4-3 · TC-PRI-2 |

### 6.3 NFR ที่ตรวจได้ในโหมดจำลอง

| NFR | Test Case |
|---|---|
| NFR-06 Failover (โหมดจำลอง) | TC-FO-1 |
| NFR-07 ชุด 30 รายการ ≤ 60 วินาที | TC-G1-3 · TC-LB-1 |
| NFR-10 เปิดระบบ → `/api/health` | TC-V1-1 |
| NFR-01 – 05 · 08 · 09 · 11 · 12 | วัดในระยะ M/C/E (`results/train/` · `results/quality/` · `results/serving/` · `cost.md`) ไม่อยู่ใน Test Plan นี้ |

### 6.4 V1–V17 ของผู้สอน → Test Case

| V | Test Case |
|---|---|
| V1 | TC-V1-1 · TC-V1-2 · TC-V1-3 · TC-R3-3 · TC-MOCK-1 |
| V2 · V3 · V4 · V5 | TC-R1-1 … 3 · TC-R2-1 … 8 · TC-R3-1 … 3 · TC-R4-1 … 3 |
| V6 | TC-PRI-1 … TC-PRI-4 |
| V7 | TC-G1-3 · TC-G1-4 · TC-G2-2 · TC-G2-3 |
| V8 | TC-G3-2 · TC-G3-3 |
| V9 | TC-G4-1 |
| V10 | TC-G5-1 · TC-G5-2 |
| V11 | TC-G6-1 · TC-G6-2 · TC-G6-4 |
| V12 | TC-G8-1 · TC-G8-2 · TC-G8-3 · TC-G8-6 |
| V13 | TC-G10-1 · TC-G10-2 · TC-G10-3 · TC-G9-2 · TC-G9-3 · TC-G11-1 |
| V14 | TC-G12-1 · TC-G12-3 · TC-G12-4 · TC-G8-6 |
| V15 | TC-LB-1 |
| V16 | TC-FO-1 |
| V17 | ระยะ D5: รันทั้งชุดกับ `BUG_MODE=1` |

## 7. Exit Criteria (ส่งมอบได้เมื่อครบทุกข้อ)

| # | เงื่อนไข | ค่า |
|---|---|---|
| E1 | Test Case ทั้งหมดถูกรัน (ไม่ skip) ในรอบสุดท้ายที่ `BUG_MODE=0` | 83 / 83 = **100%** (รวม TC-FO-1 · TC-FO-2 ที่รันด้วย `ALLOW_DOCKER=1`) |
| E2 | อัตราผ่านของทั้งชุดที่ `BUG_MODE=0` | **≥ 95%** (≥ 79 จาก 83 ข้อ) |
| E3 | Test Case ขั้นต่ำของไฟล์โจทย์ (18 ข้อ ข้อ 5) และทุกข้อของ G1–G12 ที่ค่าขอบ | ผ่าน **100%** |
| E4 | ข้อบกพร่องที่จัดเป็น "เว็บผิด" ระดับรุนแรงสูง (กติกา R1–R4 / G1–G12 ผิด หรือเปิดระบบไม่ได้) ที่ยังเปิดอยู่ | **0** ข้อ |
| E5 | ข้อที่ไม่ผ่านทุกข้อถูกจัดสาเหตุเป็น เว็บผิด / แผนผิด / สคริปต์ผิด ใน `TEST-REPORT.md` | **100%** |
| E6 | GIF ต่อ Test Case ใน `hw/evidence/gif/` ตามเพดาน (10 fps · กว้าง 960 · ≤ 3 MB · ≤ 20 วินาที) | **83** ไฟล์ · ไม่มีไฟล์เกิน 3 MB |
| E7 | เวลาได้สถานะสุดท้ายของชุด 30 รายการ (TC-G1-3) | **≤ 60 วินาที** |
| E8 | รอบ D5 ที่ `BUG_MODE=1`: กติกาที่ไม่ผ่าน (ในกลุ่ม R1–R4 และ G3–G6) | **≥ 3** กติกา |

**ฝั่ง GPU (ระยะ C · ตรวจจากไฟล์ดิบด้วย `hw/app/tools/check_results.py` และ `make_reports.py` หลังคัดลอกผลกลับ)**

| # | เงื่อนไข | ค่า |
|---|---|---|
| E9 | คุณภาพบนชุดวัดผลลับ (C2b): `total_exact_pct` ของ trained − baseline | **≥ +5.0** จุด (เป้าหมาย C2c: trained ≥ 85.0) · ระหว่างรอเฉลยลับใช้ validation ใน `COMPARE.md` เป็นตัวแทน |
| E10 | ไฟล์ predictions และ loadgen ผ่าน K7 · K8 · K9 · K10 ของ `check_results.py` | **0** FAIL |
| E11 | ความจุของแบบที่ 3 (`summary.json` → `c3.capacity`) | **> 0** และ ≥ ความจุของแบบที่ 2 |
| E12 | Failover: error ของช่วง [40, 90) วินาที (`summary.json` → `failover.errors_40_90`) · K11 | **= 0** · มีบรรทัด connect() failed ของ 8002 ใน `nginx_error.log` ภายใน 10 วินาทีหลังหยุด |
| E13 | ขั้น C1: 10 รายการแรกของ `ORDER` ผ่านเว็บโหมด GPU ได้สถานะสุดท้าย และทุก `request_id` พบใน `nginx_access.log` | **10 / 10** · upstream ครบทั้ง 8001 และ 8002 |

## 8. ความกำกวมของข้อกำหนดและสิ่งที่เลือก

| # | ประเด็น | ที่เลือกในแผนนี้ |
|---|---|---|
| A1 | `data-item` มีนามสกุลไฟล์หรือไม่ | ใช้ชื่อไฟล์เต็มรวมนามสกุลตาม README ("ชื่อไฟล์") |
| A2 | ค่า `data-original-status` ก่อนมีการแก้ผล | README ไม่กำหนด · ยอมรับค่าว่างหรือเท่ากับ `data-status` · หลังแก้ต้องเป็นสถานะเดิมของระบบ |
| A3 | เว็บส่งชุดผ่าน API แบบไหน | ไม่สมมุติเส้นทาง · อ่าน 429 / `Retry-After` จากคำขอ POST ที่เบราว์เซอร์ส่งตอนกด `submit-send` |
| A4 | G2 ส่วนข้อความ (1–500 ตัวอักษร) | ไม่ใช้กับโจทย์ 8 (แทร็ก B รับภาพใบเสร็จ หน้า `/submit` มี `submit-files` ไม่มี `submit-text`) |
| A5 | ชุด 0 รายการ | ยอมรับ `submit-error` หรือการที่ฟอร์มไม่ยอมส่ง (ปุ่มปิด / `required`) เพราะไม่มีรายการถูกบันทึก |
| A6 | สี `data-alert` เมื่อ `NA` | README ไม่กำหนด · ไม่ตรวจ |
| A7 | ไฟล์ข้อความที่ตั้งนามสกุล `.jpg` | README ให้รับ "ภาพ JPG หรือ PNG" · ไฟล์ที่เนื้อไม่ใช่ JPG จึงไม่ใช่ภาพ JPG → คาดปฏิเสธ (TC-G2-6) |
| A8 | ผู้แก้และเวลาแก้ผล (G8) · รายละเอียด `items`/`raw.text` (FR-19) | README ไม่มี `data-testid` ของส่วนนี้ · TC-G8-7 และ TC-RES-2 ใช้ `details` ในแถว และ testid `override-history-row` (`data-reviewer` · `data-old-status` · `data-new-status`) · `raw-text` · `parsed-items` ตาม DESIGN/หน้าเว็บของ FR-19 · FR-20 · ค่าที่คาดมาจาก G8 และโจทย์หัวข้อ 4 · ลำดับของประวัติไม่บังคับ |
| A9 | การกันสิทธิ์ที่ระดับ API | ไม่สมมุติเส้นทาง · จับคำขอจริงของผู้มีสิทธิ์แล้วส่งซ้ำด้วย cookie ของผู้ไม่มีสิทธิ์ (TC-G8-6 · TC-G12-3) และตรวจว่าข้อมูลไม่เปลี่ยน |
| A10 | `upstream-row` เมื่อ upstream ล่มทั้งกลุ่ม | README: "1 แถวต่อ 1 upstream" และ `data-upstream` = ค่าเดียวกับ `X-Upstream` ของ upstream นั้น → ต้องเป็น 2 แถวของที่อยู่จริงเสมอ ไม่มีแถวชื่อกลุ่ม (`receiptrush`) ที่ NGINX ใส่ใน `$upstream_addr` เมื่อไม่มี upstream เหลือ (TC-FO-2) |
| A11 | `data-upstream` ของ `result-row` เมื่อ NGINX ลองหลายตัว | `$upstream_addr` อาจเป็น `a:8001, b:8002` · เลือกตีความว่าเป็น upstream ที่ตอบจริง 1 ที่อยู่ (สอดคล้องกับ `upstream-row` ที่ 1 แถวต่อ 1 upstream) (TC-LB-1 · TC-FO-1) |
| A12 | `report-date` ที่ไม่มีรายการ | README ให้ `report-row` 1 แถวต่อหน่วยงาน · ยอมรับทั้งไม่มีแถว และแถว total 0 |
| A13 | ไฟล์ของสถานะในรายงาน | ใช้ไฟล์ที่ห่างจากเส้นของกติกา (WARN = `i2_s600000_t600000`) เพื่อให้รอบ D5 แยกบั๊กของกติกาออกจากบั๊กของรายงานได้ |
