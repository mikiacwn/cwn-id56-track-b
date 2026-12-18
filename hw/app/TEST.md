# TEST.md — ผลรวมระบบและทดสอบ (B13)

วันที่รัน 2026-12-18 · Node 22.23 · Python 3.12 · Docker 29 (arm64)

## คำสั่งที่รันและผลจริง
| คำสั่ง | ผล |
|---|---|
| `cd web && npm install` | สำเร็จ (sharp/esbuild install-script ถูก npm บล็อก ไม่กระทบ build) |
| `npx tsc --noEmit` | ผ่าน ไม่มี error |
| `npx vitest run` | ผ่าน 76/76 (answer 48 · dispatcher 28) |
| `node --test lib/rules.test.ts` | ผ่าน 58/58 (BUG_MODE=1 ตก 7 ข้อตามที่ออกแบบ คือค่าขอบ BUG-01..03) |
| `npm run build` | ผ่าน (Next 15 · 21 routes) |
| `python -m py_compile` ทุก .py ใต้ `ai/` `mock-ai/` `dashboard/` `web/public` | ผ่าน |
| `pytest ai/eval/test_answer.py` | ผ่าน 47/47 |
| `bash -n ai/serve/*.sh` | ผ่านทุกไฟล์ |

## Smoke test ด้วย docker compose (ทำได้ในเครื่องนี้)
`cp .env.example .env && docker compose up -d --build` → `/api/health` = `200 {"status":"ok"}`
- login 4 บัญชี (staff1 ทดสอบแล้ว · admin1 ใช้ดู telemetry) ด้วยรหัส `Hw-test-pass` · login แบบ form redirect เป็น path สัมพัทธ์
- `/api/test/reset` ทำงาน · ส่ง 6 ไฟล์: `lunch.jpg`→OK · `i0_s0_t600000`→ALERT · `i0_s0_t0`→INVALID · `i3_s100_t0`→INVALID · `poison`→ERROR (3 ครั้ง) · `fail2`→สำเร็จครั้งที่ 3 · conf_pct 90
- G3: ชุดด่วน 6 ใบ → 400 "ชุดด่วนไม่เกิน 5 ใบ" · ชุดด่วน 1 ใบ → 201
- `/api/telemetry` เห็น 2 upstream · NGINX ล็อกรูปแบบ `hw` ที่ `logs/nginx_access.log` ช่องสุดท้าย `hw-56b-y7d6wx`
- Failover: หยุด mock-ai-0 แล้วส่ง 3 ใบ → OK ทั้งหมด attempts=1 (NGINX ลอง upstream ถัดไป)
- หน้า login/submit/results มี data-testid ตามออกแบบ · staff เข้า /report → redirect `/login?denied=`

## รายการที่แก้/เพิ่ม
- เพิ่มไฟล์โครงที่ขาด: `web/package.json` · `tsconfig.json` (ES2020 · exclude `*.test.ts`) · `next.config.mjs` (standalone · external pg/sharp) · `instrumentation.ts` (เริ่ม dispatcher) · `vitest.config.ts` (ไม่เก็บ rules.test.ts ซึ่งใช้ node:test) · `Dockerfile` · `.dockerignore`
- เพิ่ม `mock-ai/` (FastAPI · Dockerfile · requirements) ตาม DESIGN §7 ส่วน 3
- `/api/login` · `/api/logout`: Location เป็น path สัมพัทธ์ (แก้บั๊ก B08 ที่ cookie หายเมื่อ host ต่างกัน)
- `docker-compose.yml`: ตั้ง `name: receiptrush` (ชื่อ `app` ชนกับ volume `app_postgres_data` ของโปรเจกต์อื่นในเครื่อง → รหัสผ่าน DB ไม่ตรง; ไม่ได้แตะ volume นั้น) · nginx สร้าง `api_key.map` จาก `AI_API_KEY` ตอนเริ่ม · mount `./logs` ที่ `/var/log/nginx/hw` · เพิ่ม volume uploads
- เพิ่ม `.env.example` · `.gitignore` · ไม่แก้ค่าใน `web/lib/rules.ts`

## ยังไม่ได้ทดสอบ
- ฝั่ง GPU จริง: train/vLLM/nginx c1-c3 · loadgen · failover · eval_hidden (ต้องมี GPU, NONCE, hidden_eval) — ตรวจแค่ py_compile / `bash -n`
- Live Dashboard (capture.py/Playwright) ยังไม่ได้รันและไม่ได้ดูภาพจริง
- V11 (G6 เพดาน 200 · Retry-After 60), override G8–G10, รายงาน/CSV ผ่าน HTTP, 300+ แถว, restart-recovery ยังไม่ได้ลองผ่านระบบจริง (unit test ครอบคลุมในส่วน logic)
- ไม่มี middleware: สิทธิ์ตรวจในแต่ละ page/API (V14 ตรวจแค่บางหน้า)
- ยังไม่ได้ทดสอบ BUG_MODE=1 กับระบบ compose
