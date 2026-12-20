# คำตอบของ AI · ระยะ E (ปิดงาน 2026-12-20)

ผลลัพธ์ของระยะ E คือไฟล์ปิดงานใน branch `evidence-live` · [`results/cost.md`](../cost.md) และ [`DELIVERY.md`](../../DELIVERY.md) · เวลาทั้งหมดเป็น UTC

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| E1 | `evidence/live/vast_instance_end.json` · `instances_empty.txt` · `vast_backcheck.mp4` · `vast_billing.csv` · `results/cost.md` | recorder ปิดที่ heartbeat สุดท้าย 06:11:36 (584 บรรทัด · hash ต่อเนื่องทุกบรรทัด) · ลบเครื่อง 06:12:16 · `instances_empty.txt` 06:12:53 · บิล export 07:14:09 · ยอดของ instance 66892954 = 1.390 USD |
| E2 | — | ตรวจตามรายการตรวจตัวเองก่อนส่ง · ไฟล์ผล 24 ไฟล์ใน `hw/results/` ที่ heartbeat บันทึก sha256 ไว้ ตรงกับค่าล่าสุดใน heartbeat ทุกไฟล์ · sha256 ของ `adapter.tar.gz` (เก็บนอก repository) ตรงกับ `model-card.json` และ heartbeat · `check_results.py`: K7 · K9 · K10 ผ่าน · K8 และ K11 ไม่ผ่านตามตัวอักษร (รายงานไว้ใน `SERVING.md` หัวข้อ 4.1) |
| E3 | `DELIVERY.md` | สรุปผู้บริหาร · ตาราง User Story (Must 21 เรื่อง) → Requirement → Test Case → ผล · ผล Serving · Exit Criteria E1–E13 · สิ่งที่ยังไม่ผ่าน · ข้อสรุป |

## ข้อสรุปที่ AI ให้

- เว็บโหมดจำลอง: **ส่งมอบได้** (Exit Criteria E1–E8 ผ่านครบ · 83/83 · Bug Hunt 3/3)
- Serving บน GPU: **ยังส่งมอบไม่ได้**ตาม Exit Criteria ที่ตั้งไว้ · E10 (K8) และ E12 ส่วนข้อความในล็อกไม่ผ่าน · ต้องแก้การตั้ง NGINX แล้ววัด c3 และ Failover ซ้ำ ซึ่งยังไม่ได้ทำเพราะเครื่องถูกลบแล้ว

## สิ่งที่ AI บอกว่ายังไม่ดี

- ผลบนชุดวัดผลลับยังไม่ทราบ และ C2b มีโอกาสไม่ถึง +5.0 (`DELIVERY.md` หัวข้อ 5)
- ความจุ c3 ที่รายงาน (128) ถูกจำกัดด้วยการตั้ง failover ของ NGINX ไม่ใช่ขีดของ GPU 2 ใบ จึงยังไม่รู้ความจุจริงของแบบที่ 3
