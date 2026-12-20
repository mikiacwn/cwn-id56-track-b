# คำตอบของ AI · ระยะ C (วันเช่า 2026-12-20 · instance 66892954)

ผลลัพธ์ของระยะ C อยู่ใน [`results/deploy/`](../deploy/) · [`results/quality/`](../quality/) · [`results/serving/`](../serving/) และ GIF 3 ไฟล์ใน [`evidence/gif/`](../../evidence/gif/) · ไฟล์นี้สรุปสิ่งที่ AI ทำและตัวเลขที่คำนวณซ้ำจากไฟล์ดิบแล้ว · เวลาทั้งหมดเป็น UTC

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| C1 | `deploy/E2E.md` · `gpu-e2e.gif` | 10 รายการแรกของ `ORDER` ผ่านเว็บโหมด GPU ได้สถานะสุดท้าย 10/10 · ทุก `request_id` พบใน `nginx_access.log` (สถานะ 200) · 8001 × 6 · 8002 × 4 |
| C2 | `quality/baseline_predictions.jsonl` · `quality/predictions.jsonl` | ไฟล์ละ 100 บรรทัด ลำดับตรงกับ `ORDER` · สถานะ 200 ทั้งหมด · baseline 05:22:25–05:22:44 (8001 50 · 8002 50) · trained 05:22:44–05:23:03 (8001 46 · 8002 54) |
| C3 | `serving/loadgen_raw.jsonl` · `nginx_access.log` · `nginx_error.log` · `nginx*.conf` · `summary.json` · `gpu-load.gif` | 61,796 แถว (c1 563 · c2 20,558 · c3 36,799 · failover 3,876) ทุกแถวจับคู่กับ `nginx_access.log` ได้ 1 ต่อ 1 · ความจุ c1 / c2 / c3 = 2 / 128 / 128 |
| C4 | `serving/failover_timeline.json` · `gpu-failover.gif` | N_f 64 · เริ่ม 05:59:23.057 · หยุด 8002 05:59:53.058 · เปิดกลับ 06:00:55.583 · error ช่วง [0, 30) / [30, 40) / [40, 90) = 0 / 33 / 0 |
| C5 | `serving/SERVING.md` | ความจุ 3 แบบ · อัตราส่วน · ค่าที่ตั้งจริง · คอขวด · หมายเหตุ K8 · K11 |

## ตัวเลขที่คำนวณซ้ำจากไฟล์ดิบ

- `nginx_access.log` 62,898 บรรทัด · `request_id` ไม่ซ้ำ · สถานะ 200 62,435 บรรทัด · 502 463 บรรทัด
- ความจุคำนวณซ้ำจาก `loadgen_raw.jsonl` ได้ 2 / 128 / 128 ตรงกับ `summary.json` · c2 ÷ c1 = 64.00 · c3 ÷ c2 = 1.00
- c3 ที่ N = 128: 89.9 rps · 8052 tok/s · p95 TTFT 562 ms · c2 ที่ N = 128: 59.2 rps · 5215 tok/s · p95 TTFT 1188 ms
- c3 ที่ N = 256: 7028 คำขอในช่วงวัด · error 463 (6.588%) เป็น HTTP 502 ทั้งหมด · p95 TTFT 1683 ms
- Failover: คำขอ 1582 / 431 / 1863 ใน 3 ช่วง · error 33 ทั้งหมดเป็น stream ที่ขาดกลางคำตอบบน 8002 ตอนถูกหยุด · หน่วยความจำ GPU 1 ใน heartbeat เหลือ 1 MB หลังหยุด 5.5 วินาที

## สิ่งที่ AI บอกว่ายังไม่ดี

- **ความจุ c3 เท่ากับ c2:** ที่ N = 256 worker process ตัวเดียวของ NGINX พักทั้ง 2 replica (`max_fails=1 fail_timeout=30s` · upstream ไม่มี `zone`) แล้วตอบ 502 `no live upstreams` 463 คำขอ ทั้งที่ replica ไม่ได้ล่ม · ยังไม่ได้แก้และวัดซ้ำ (`SERVING.md` หัวข้อ 4)
- **K8 ตามตัวอักษรไม่ผ่าน:** 463 บรรทัดนั้นมี `$upstream_addr` เป็นชื่อกลุ่ม `receiptrush` ไม่ใช่ 8001 / 8002
- **K11 ข้อความไม่ตรง:** ภายใน 10 วินาทีหลังหยุดมี 43 บรรทัดของ 8002 ใน `nginx_error.log` แต่เป็น `prematurely closed` / `recv() failed` / `temporarily disabled` · `connect() failed` แรกมาหลังหยุด 31 วินาที
- **C2b มีโอกาสไม่ผ่าน:** `total` ของ trained ต่างจาก baseline 7 จาก 100 id และเป็น null 3 id (`COMPARE.md` หัวข้อ 4)
