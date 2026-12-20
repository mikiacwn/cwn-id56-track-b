# PLAN · receiptrush

**โจทย์:** สร้างระบบ ReceiptRush (โจทย์ 8 · แทร็ก B · ผู้สอบ 56 · ป้ายเครื่อง hw-56b-y7d6wx · SEED 2029947805) ครบทั้งเว็บ Next.js + PostgreSQL Outbox + Dispatcher + โหมดจำลอง (NGINX least_conn :8080 → mock-ai-0/mock-ai-1 แบบ OpenAI chat completions) ที่พอร์ต 3430 ตาม /workspace/hw56b/docs/DESIGN.md และชุด AI: เทรน Qwen3-VL-2B-Instruct + LoRA อ่านใบเสร็จ CORD-v2 เป็น JSON, vLLM 1 replica ต่อ GPU (8001 · 8002) + NGINX c1/c2/c3 (proxy_buffering off), สคริปต์วัดชุดลับ/Loadgen แบบ stream/Failover และ Live Training Dashboard

วางแผนเมื่อ 18/12/2026 14:05 · MAX_AGENTS 4 · บัญชี cyolo1, yolo1 · ตัวปรับเวลา k (ยังไม่มี calib.json → k=1)

> แผนนี้ยังไม่ได้รันจริง — KC-QUEST เลือกบัญชีจากโควตา แล้วจำลองเวลาตาม dependency

## 1) โควตาของแต่ละบัญชี

| บัญชี | แพลน | ใช้ไป 5 ชม. | ใช้ไปสัปดาห์ | headroom | รีเซ็ต/หมดอายุ (ชม.) | U | slot | ที่มา |
|---|---|---|---|---|---|---|---|---|
| cyolo1 | free | 0% | 0% | **100%** | 719.8 | 0.032 | 3 | team.py quota |
| yolo1 | default | 97% | 0% | **3%** | 168.0 | 0.125 | 1 | สมมติ (--accounts) |


## 2) DAG + สกิล + บัญชี

โครง DAG (13 บล็อกและ dependency) เหมือนแผนจริง: [`../dag.png`](../dag.png) · ภาพนั้นแสดงบัญชีของแผนจริง ส่วนบัญชีของ What-if นี้ดูตารางหัวข้อ 3 (ไฟล์ `dag.png` ของรอบ What-if ไม่ได้เก็บไว้ใน repository)

**สายวิกฤต:** B01 → B03 → B08 → B09 → B13 · ยาว 9.6M tok

## 3) ตารางแจกงาน (เหตุผล KC-QUEST ทุกบล็อก)

| บล็อก | สกิล | ชื่อ | ขนาด · c | รอ | rank | บัญชี (บทบาท) | เริ่ม–จบ (นาที) | เหตุผล KC-QUEST |
|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | โครงโปรเจกต์ Docker Compose, .env.example และ Next.js scaffold | S · 0.6 | – | 9.6 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 26.6 (U=0.032 F=0.002 S=0.984 S=0.7 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B02 | 🖼️ image | โลโก้ ReceiptRush (PNG) | S · 0.6 | – | 5.1 | cyolo1 (ทำ) | 0.0–7.5 | ทำ: cyolo1 18.1 (U=0.032 F=0.002 S=0.969 S=0.372 L=0.333) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| B06 | ⚙️ cyolo | mock-ai (OpenAI chat completions จากชื่อไฟล์) และ NGINX โหมดจำลอง | S · 0.6 | B01 | 5.1 | cyolo1 (ทำ) | 7.5–15.0 | ทำ: cyolo1 21.2 (U=0.032 F=0.002 S=0.953 S=0.372 L=0.0) · 0.60M ≈ 5ชม. 1.56% / สัปดาห์ 0.2% |
| **B03** | 🧠 yolo | PostgreSQL schema, migration และ seed บัญชีทดสอบ | M · 1.5 | B01 | 9 | ❌ | unassigned | ไม่มีบัญชีชุดไหนปิดบล็อกนี้ได้ (แบ่งให้เล็กลง / เพิ่มบัญชี / ลด n) |
| B04 | 🔍 review | แปลงคำตอบโมเดล (answer.ts + answer.py) และ conf_pct | M · 1.5 | B01 | 9 | ❌ | unassigned | ไม่มีบัญชีชุดไหนปิดบล็อกนี้ได้ (แบ่งให้เล็กลง / เพิ่มบัญชี / ลด n) |
| B05 | 🔍 review | กติกา R1–R4 · G7–G10 · BUG_MODE และ unit test | M · 1.5 | B01 | 9 | ❌ | unassigned | ไม่มีบัญชีชุดไหนปิดบล็อกนี้ได้ (แบ่งให้เล็กลง / เพิ่มบัญชี / ลด n) |
| **B08** | 🧠 yolo | API routes ทั้งหมด (login · batches · results · override · report · telemetry · test API · health) | L · 3 | B03, B04, B05 | 7.5 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |
| B10 | 🧠 yolo | เตรียมข้อมูล CORD-v2 และสคริปต์เทรน Qwen3-VL-2B + LoRA + prompt.md + วัด validation | L · 3 | B04 | 6 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |
| B07 | 🧠 yolo | Outbox Dispatcher (G3 ชุดด่วน · G4 4:1 · G5 ลองซ้ำ 3 ครั้ง · G6 เพดาน 200) และ telemetry | L · 3 | B03, B04, B05, B06 | 4.5 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |
| **B09** | 🧠 yolo | หน้าเว็บทุกหน้า พร้อม data-testid · data-* และ build-stamp | L · 3 | B02, B08 | 4.5 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |
| B11 | 🧠 yolo | GPU Serving: vLLM 1 replica ต่อ GPU (8001 · 8002) + NGINX c1/c2/c3 + สคริปต์เปิดบริการ | M · 1.5 | B01 | 4.5 | ❌ | unassigned | ไม่มีบัญชีชุดไหนปิดบล็อกนี้ได้ (แบ่งให้เล็กลง / เพิ่มบัญชี / ลด n) |
| B12 | 🧠 yolo | สคริปต์วัดชุดลับ · Loadgen แบบ stream · Failover และ Live Training Dashboard | M · 1.5 | B10, B11 | 3 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |
| **B13** | 🧠 yolo | รวมระบบ ตรวจ build และ unit test ทั้งหมด เขียน TEST.md | M · 1.5 | B07, B09, B12 | 1.5 | ❌ | blocked | รอบล็อกที่ไม่มีบัญชีรับ |

## 4) Gantt แผน

![Gantt](gantt-plan.png)

## 5) รอบแจกงาน

| นาทีที่ | บล็อกที่เริ่ม |
|---|---|
| 0 | B01→cyolo1, B02→cyolo1 |
| 7.5 | B06→cyolo1 |

## 6) สรุป

- บล็อก 13 · แจกได้ 3 · agent พร้อมกันสูงสุด 2/4
- เวลาประมาณ 15.0 นาที (แท่ง Gantt) · ไฟล์ผลของทีม: `/workspace/plans/receiptrush-whatif/app/`
- ⚠ บล็อกที่ไม่มีบัญชีรับ: B03, B04, B05, B11, B07, B08, B09, B10, B12, B13 → แบ่งให้เล็กลง / เพิ่มบัญชี / ลด n

ต่อไป: `dagplan.py export receiptrush-whatif` → `dagplan.py run receiptrush-whatif` → `dagplan.py report receiptrush-whatif`
