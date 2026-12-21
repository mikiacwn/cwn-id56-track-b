```text
แบบทดสอบจบการศึกษา Teaching CWN

ชื่อ-นามสกุล: มิกิ อาษาวงค์
รหัสพนักงาน: 33680
เลขผู้สอบ: 56
repository นี้: แทร็ก B ข้อ 8 ReceiptRush

แทร็ก A: ข้อ 9 BloodCount
github.com/mikiacwn/cwn-id56-track-a

แทร็ก B: ข้อ 8 ReceiptRush
github.com/mikiacwn/cwn-id56-track-b
```

## เปิดโหมดจำลอง

```bash
cd hw/app
cp .env.example .env
docker compose up -d --build
```

เอกสารทั้งหมดอยู่ใน [`hw/`](hw/) · ป้ายเครื่อง `hw-56b-y7d6wx`

## ผลวันเช่า GPU (20 ธ.ค. 2026 · instance 66892954 · 2× RTX 4090 · 1 ครั้ง)

| เรื่อง | ผล | ไฟล์ |
|---|---|---|
| เทรน LoRA (M2) | 3 epoch · 300 step · 9.9 นาทีบน 2 GPU (ช่วง `train` 13 นาที) · เลือก `epoch-2` จาก validation | [`train-log.csv`](hw/results/train/train-log.csv) · [`val-log.csv`](hw/results/train/val-log.csv) · [`curves.png`](hw/results/train/curves.png) |
| คุณภาพบน validation (M4) | total_exact_pct baseline **93.0** → trained **98.0** · items_exact 67.0 → 93.0 | [`COMPARE.md`](hw/results/train/COMPARE.md) |
| ชุดวัดผลลับ (C2) | baseline 100/100 · trained 100/100 บรรทัด · logprobs ครบ · ผ่าน NGINX ทั้ง 2 GPU (48% / 52%) | [`quality/`](hw/results/quality/) |
| ขั้น C1 เว็บ → GPU | 10/10 รายการได้สถานะ · request_id พบใน `nginx_access.log` ครบ · 8001 และ 8002 | [`E2E.md`](hw/results/deploy/E2E.md) · [`gpu-e2e.gif`](hw/evidence/gif/gpu-e2e.gif) |
| ความจุ c1 / c2 / c3 | **2 / 128 / 128** ผู้ใช้พร้อมกัน (SLO: TTFT p95 ≤ 2 s · ≥ 15 tok/s · error < 1%) · c3 ที่ N = 128 ได้ 8052 tok/s | [`SERVING.md`](hw/results/serving/SERVING.md) · [`summary.json`](hw/results/serving/summary.json) · [`gpu-load.gif`](hw/evidence/gif/gpu-load.gif) |
| Failover | หยุด GPU 1 ที่วินาที 30 ภายใต้ 64 ผู้ใช้ · error [40, 90) = **0** | [`failover_timeline.json`](hw/results/serving/failover_timeline.json) · [`gpu-failover.gif`](hw/evidence/gif/gpu-failover.gif) |
| ส่งมอบ | เว็บและโหมดจำลอง: ส่งมอบได้ (83/83 · Bug Hunt 3/3) · Serving บน GPU: ยังไม่ส่งมอบตาม Exit Criteria จนกว่าจะแก้ค่า NGINX และวัด c3 ใหม่ (502 จำนวน 463 คำขอที่ c3 N = 256) | [`DELIVERY.md`](hw/DELIVERY.md) |
| หลักฐานสด | heartbeat 584 บรรทัด · timelapse train/eval · vast_instance_start/end | branch [`evidence-live`](../../tree/evidence-live/evidence/live) |
| ค่าใช้จ่าย | **1.390 USD** (2× RTX 4090 · 1.66 ชั่วโมง · ตาม `vast_billing.csv`) | [`cost.md`](hw/results/cost.md) |
| ขั้นตอนเช่า | คำสั่งทั้งหมด + สิ่งที่แก้ในวันจริง | [`RUNBOOK.md`](hw/RUNBOOK.md) |

> **ถึงผู้ตรวจ · จุดที่รายงานเอง:** K8 (502 จำนวน 463 คำขอที่ c3 N = 256 · `$upstream_addr` เป็นชื่อกลุ่ม ไม่ใช่เครื่องภายนอก) และ K11 (บรรทัด `connect() failed` มาช้า 31 วินาที แต่มีบรรทัด error ของพอร์ต 8002 ตรงวินาทีที่หยุด) อธิบายพร้อมหลักฐานจากล็อกดิบใน [`SERVING.md`](hw/results/serving/SERVING.md) ข้อ 4 และ 4.1 · การคาดการณ์ C2b อยู่ใน [`COMPARE.md`](hw/results/train/COMPARE.md) ข้อ 4 · ขั้นตอนสาธิตสดอยู่ท้าย [`RUNBOOK.md`](hw/RUNBOOK.md)

> `submission.json` → `hw_final_commit` คือ commit สุดท้ายที่มีเนื้อหางาน (`4504152`) · commit ที่ติด tag `hw-final` อยู่ถัดจากนั้น 1 commit และเพิ่มเฉพาะค่านี้ เพราะ commit บันทึกรหัสของตัวเองไม่ได้ · รหัส commit ของ tag `hw-final` ส่งทาง Google Form
