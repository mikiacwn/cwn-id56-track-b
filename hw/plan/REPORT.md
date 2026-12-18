# REPORT · receiptrush

**run:** `receiptrush-20261218-162617` · `/workspace/.agent-team/receiptrush-20261218-162617` · โจทย์: สร้างระบบ ReceiptRush (โจทย์ 8 · แทร็ก B · ผู้สอบ 56 · ป้ายเครื่อง hw-56b-y7d6wx · SEED 2029947805) ครบทั้งเว็บ Next.js + PostgreSQL Outbox + Dispatcher + โหมดจำลอง (NGINX least_conn :8080 → mock-ai-0/mock-ai-1 แบบ OpenAI chat completions) ที่พอร์ต 3430 ตาม /workspace/hw56b/docs/DESIGN.md และชุด AI: เทรน Qwen3-VL-2B-Instruct + LoRA อ่านใบเสร็จ CORD-v2 เป็น JSON, vLLM 1 replica ต่อ GPU (8001 · 8002) + NGINX c1/c2/c3 (proxy_buffering off), สคริปต์วัดชุดลับ/Loadgen แบบ stream/Failover และ Live Training Dashboard

## ตารางบล็อก (แผน vs จริง)

| บล็อก | สกิล | บัญชีแผน | บัญชีจริง | นาทีแผน | นาทีจริง | tokens (ไม่รวม cache read) | ครั้ง | สถานะ | ไฟล์ผล |
|---|---|---|---|---|---|---|---|---|---|
| **B01** | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 0.60 | 12,109 | 1 | ok | ✅ docker-compose.yml |
| B02 | 🖼️ image | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 0.80 | 19,142 | 1 | ok | ✅ web/public/logo.png |
| **B03** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 0.67 | 29,248 | 1 | ok | ✅ web/db/schema.sql |
| B04 | 🔍 review | yolo1(ทำ), cyolo1(ตรวจ) | yolo1(ทำ), cyolo1(ตรวจ) | 18.12 | 8.62 | 183,764 | 2 | ok | ✅ web/lib/answer.ts |
| B05 | 🔍 review | yolo1(ทำ), cyolo1(ตรวจ) | yolo1(ทำ), cyolo1(ตรวจ) | 18.12 | 3.88 | 128,188 | 2 | ok | ✅ web/lib/rules.ts |
| B06 | ⚙️ cyolo | cyolo1(ทำ) | cyolo1(ทำ) | 7.50 | 0.83 | 26,427 | 1 | ok | ✅ nginx/nginx.conf |
| B07 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 25.00 | 5.92 | 145,623 | 1 | ok | ✅ web/lib/dispatcher.ts |
| **B08** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 25.00 | 7.63 | 181,496 | 1 | ok | ✅ web/app/api/batches/route.ts |
| **B09** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 25.00 | 7.55 | 160,323 | 1 | ok | ✅ web/app/results/page.tsx |
| B10 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 25.00 | 13.40 | 194,521 | 1 | ok | ✅ ai/train/train_lora.py |
| B11 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 0.48 | 34,549 | 1 | ok | ✅ ai/serve/start_c3.sh |
| B12 | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 10.05 | 209,289 | 1 | ok | ✅ ai/loadgen/loadgen.py |
| **B13** | 🧠 yolo | yolo1(ทำ) | yolo1(ทำ) | 12.50 | 2.98 | 72,608 | 1 | ok | ✅ TEST.md |

- tokens รวมของบล็อก **1,397,287** = ผลรวมจาก ledger ของ run (15 การเรียก) **1,397,287** ✅ ตรงกัน
- การเรียกที่ไม่ใช่บล็อก (ตรวจความพร้อม ฯลฯ): 0 ครั้ง · 0 tokens (ไม่นับในตาราง)
- เวลารวม: แผน 106.2 นาที · จริง 35.7 นาที
- บล็อกเสร็จ 13/13

## ภาพ

![Gantt จริง](gantt-actual.png)

![แผน vs จริง](compare.png)

## ความต่างระหว่างแผนกับของจริง

- บัญชีจริงตรงกับแผนทุกบล็อก
- (export ส่งเป็นฝั่ง yolo/cyolo ไม่ผูกบัญชี เพื่อให้ failover ของ agent-team ทำงาน → agent-team เลือกบัญชีในฝั่งเองตามโหลด/โควตา ดู references/run.md)

## ตัวปรับเวลา k (calib.json)

`/workspace/plans/calib.json`: {"cyolo": 0.0956, "image": 0.1067, "yolo": 0.3246, "review": 0.3448}

k = นาทีจริง ÷ นาทีแผน (ก่อนคูณ k) แยกตามสกิล · `plan` ครั้งถัดไปคูณเวลาแต่ละบล็อกด้วย k ของสกิลนั้น

## บล็อกที่คลาดจากแผนมากที่สุด: **B11 · สคริปต์เปิด vLLM serving (`ai/serve/start_c3.sh`)**

| | แผน | จริง | ต่าง |
|---|---|---|---|
| เวลา | 12.50 นาที | 0.48 นาที | −96% (เร็วกว่าแผน 26 เท่า) |
| tokens | ขนาด M ≈ 1.5M | 34,549 | −98% |

**สาเหตุ:** ให้ขนาด M เพราะคิดว่าต้องตั้งค่า vLLM 2 GPU + NGINX c1/c2/c3 หลายไฟล์ แต่ของจริงเป็นสคริปต์ shell สั้น ๆ ที่เรียก `vllm serve` ด้วยพารามิเตอร์จาก DESIGN.md (พอร์ต 8001/8002 · LoRA adapter · `max_tokens` 512) ซึ่งแทบไม่ต้องคิด · ตรวจได้แค่ `bash -n` เพราะไม่มี GPU ในเครื่องที่รันทีม จึงจบเร็ว · บล็อกนี้ยังเป็นความเสี่ยงของระยะ C (ยังไม่ได้รันกับ vLLM จริง) ต้องซ้อมบนเครื่องเช่าก่อนเริ่มช่วง `serve`

**ฝั่งตรงข้าม:** B12 (loadgen · 10.05 / 12.50 นาที) และ B10 (สคริปต์เทรน LoRA · 13.40 / 25.00 นาที) ใกล้แผนที่สุด เพราะต้องเขียนโค้ดยาวและอ่านเอกสารหลายไฟล์ (tokens 194k–209k สูงสุดของ run)

## เทียบกับแทร็ก A และสิ่งที่ปรับจากบทเรียนแทร็ก A

- B02 (`image` บน Codex แบบ free) **ผ่านครั้งแรก** เพราะเพิ่มทางสำรองใน `detail` ไว้ก่อนรัน (วาด PNG ด้วย Python มาตรฐานเมื่อไม่มี `image_gen`) · แทร็ก A บล็อกเดียวกันล้มและต้อง resume
- บล็อก `review` 2 บล็อก (B04 · B05) ผ่านในรอบเดียวทั้งคู่ (2 การเรียก = ทำ 1 + ตรวจ 1) · เกณฑ์ `done` คัดลอกจากโจทย์ตรงตัว ไม่เกิดปัญหาแบบ B04 ของแทร็ก A
- เวลารวมจริง 35.7 นาที (แผน 106.2) · ไม่มีเหตุขัดข้องระหว่างรัน · k ใหม่ใน `calib.json`: yolo 0.32 · cyolo 0.10 · review 0.34 · image 0.11
