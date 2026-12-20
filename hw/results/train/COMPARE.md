# COMPARE · hw-56b-y7d6wx · Qwen3-VL-2B + LoRA (โจทย์ 8 ReceiptRush)

## 1. ตัวชี้วัดบน validation (M4a · คำนวณซ้ำจาก `results/train/val_predictions.jsonl`)

| โมเดล | M | json_valid_pct | **total_exact_pct** | items_exact_pct |
|---|---|---|---|---|
| baseline | 100 | 100.0 | **93.0** | 67.0 |
| trained | 100 | 100.0 | **98.0** | 93.0 |

- ส่วนต่าง total_exact_pct (trained − baseline) บน validation = **+5.0** จุด (เกณฑ์บนชุดวัดผลลับ: ≥ +5.0 และ trained ≥ 85.0)
- checkpoint ที่เลือก: `epoch-2` (เลือกจาก val_metric บน validation เท่านั้น) · epochs 3 · batch 8 · lr 0.0002 · image_size 1024 · LoRA rank 16 · GPU 2

### 1.1 โมเดลฐานห่อคำตอบด้วย code fence · ตัวเลขทั้ง 2 วิธีแปลง

- โมเดลฐานห่อคำตอบด้วย `` ```json … ``` `` ทั้งที่ `prompt.md` สั่งว่า "no code fences" · นับจาก `raw.text` ที่ขึ้นต้นด้วย `` ``` ``: validation baseline **89 จาก 100** · trained 0 จาก 100 (`val_predictions.jsonl`) · ชุดวัดผลลับ baseline **92 จาก 100** (`baseline_predictions.jsonl`) · trained 0 จาก 100 (`predictions.jsonl`)
- กติกาการแปลงของเรา: ถ้า `raw.text` ขึ้นต้นด้วย fence ให้ตัดบรรทัดเปิดและปิดออกก่อนแปลง JSON · `strip_fence()` ใน `hw/app/ai/eval/answer.py` (ฝั่งเว็บคือ `stripFence()` ใน `hw/app/web/lib/answer.ts`) · ใช้กับทั้ง 2 โมเดลเหมือนกัน · ช่อง `answer` ในไฟล์ predictions ทุกไฟล์และตารางหัวข้อ 1 มาจากกติกานี้
- ตัวเลขทั้ง 2 วิธี บน validation 100 ใบ (คำนวณซ้ำจาก `raw.text` ใน `val_predictions.jsonl`):

| วิธีแปลง `raw.text` | baseline json_valid_pct | baseline total_exact_pct | baseline items_exact_pct | trained json_valid_pct | trained total_exact_pct | trained items_exact_pct | ส่วนต่าง total_exact |
|---|---|---|---|---|---|---|---|
| ตัด fence ก่อนแปลง (ที่รายงาน) | 100.0 | 93.0 | 67.0 | 100.0 | 98.0 | 93.0 | +5.0 |
| ไม่ตัด fence (`json.loads` ตรง ๆ) | 11.0 | 10.0 | 9.0 | 100.0 | 98.0 | 93.0 | +88.0 |

- เรารายงานแบบตัด fence เป็นตัวเลขหลัก เพราะส่วนต่าง +88.0 ของแบบไม่ตัดมาจากรูปแบบคำตอบ ไม่ใช่ความสามารถอ่านใบเสร็จ · ผลของ LoRA ที่วัดได้จริงมี 2 ส่วน: เลิกห่อ fence (89 → 0 ใบ) และอ่านถูกขึ้น (total +5.0 · items +26.0)
- บนชุดวัดผลลับ ถ้าแปลง `raw.text` ของ baseline แบบไม่ตัด fence จะแปลง JSON ได้ 8 จาก 100 ใบ (ช่อง `answer` ในไฟล์ที่ส่งเป็นแบบตัด fence: ไม่เป็น `null` 100 จาก 100) · trained ได้ 100 จาก 100 ทั้ง 2 วิธี

## 2. Overfitting (M4c · ตัวเลขจาก `train-log.csv` และ `val-log.csv`)

| epoch | step | train_loss เฉลี่ยใน epoch | val_loss | val total_exact_pct |
|---|---|---|---|---|
| 1 | 100 | 0.0619 | 0.0356 | 98.0 |
| 2 | 200 | 0.0253 | 0.0330 | 98.0 |
| 3 | 300 | 0.0133 | 0.0338 | 98.0 |

- train_loss ลดจาก 0.0619 (epoch 1) เป็น 0.0133 (epoch 3) · ลดลง 0.0486
- val_loss ต่ำสุด 0.0330 ที่ epoch 2 · epoch สุดท้าย 0.0338 → **val_loss เพิ่มขึ้นหลัง epoch ที่ดีที่สุด ขณะที่ train_loss ยังลด = เริ่ม Overfitting**
- ข้อสรุป: epoch 2 → 3 train_loss ลดอีก 0.0120 (0.0253 → 0.0133 · เกือบครึ่ง) แต่ val_loss กลับขึ้น 0.0008 (0.0330 → 0.0338) และ val total_exact_pct คงที่ 98.0 ทั้ง 3 epoch (items_exact 90.0 → 93.0 → 93.0) — epoch 3 จำข้อมูลเทรนมากขึ้นโดยไม่ได้อะไรเพิ่มบน validation จึงเลือก `epoch-2` (val_loss ต่ำสุด เมื่อ total_exact เสมอกัน)
- ขนาดของ overfitting ยังเล็ก (val_loss ขึ้น 2.4%) เพราะ LoRA rank 16 มีพารามิเตอร์ที่เทรนได้เพียง 0.81% ของโมเดล และข้อมูล 800 ใบ
- สิ่งที่ควรทำต่อ:
  1. ตั้ง early stopping ที่ epoch 2 (หรือ 2 epoch ตั้งแต่ต้น) · ประหยัดเวลาเทรน ≈ 3.2 นาทีต่อรอบโดยไม่เสียคุณภาพ
  2. validation 100 ใบแยก total_exact ได้ละเอียดแค่ 1 จุด/ใบ (98.0 ทั้ง 3 epoch) · ใช้ val_loss หรือ items_exact เป็นตัวตัดสินรอง (ทำอยู่แล้ว) และเพิ่ม augment ภาพ (หมุน · มืด · ยับ) ให้ตรงกับภาพจริงในชุดวัดผลลับ
  3. ใบที่ trained ตอบ `"total": null` (3 ใบในชุดวัดผลลับ · baseline ตอบเป็นตัวเลขทั้ง 3 ใบ) อาจบอกว่า LoRA เรียนรูปแบบ null จาก CORD มากไป (ยังยืนยันไม่ได้เพราะไม่มีเฉลยของชุดวัดผลลับ) · เพิ่มตัวอย่างที่มียอดรวมพิมพ์ชัดแต่ตำแหน่งแปลก หรือลด lr เป็น 1e-4

![curves](curves.png)

## 3. รายการของชุดวัดผลลับที่โมเดลที่เทรนตอบผิด (M4b)

คัดจากตัวเลขในไฟล์ผลเท่านั้น (`predictions.jsonl` เทียบ `baseline_predictions.jsonl` · `conf_pct` · ความสอดคล้องของ `total` กับรายการ) ไม่ได้ใช้เฉลยลับ

| กลุ่มสาเหตุ | id | ค่าที่ตอบ → หลักฐานในไฟล์ผล |
|---|---|---|
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` ทั้งที่ใบมีรายการและราคา | `1c725c41` | trained `total` null · conf_pct 59 · รายการ 1 รายการ 156,000 · baseline อ่านยอดรวมได้ 156,000 (conf 99) |
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` และอ่านรายการขาด | `c7260d41` | trained `total` null · conf_pct 65 · 2 รายการ รวม 42,000 · baseline อ่านได้ 3 รายการ ยอดรวม 42,000 (conf 99) |
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` | `44454bdc` | trained `total` null · conf_pct 70 · รายการ 198,000 · baseline ตอบยอดรวม 200,200 |

**วิธีเลือกและความมั่นใจ:** อ้างเฉพาะ 3 id ข้างบน · เลือกจากตัวเลขในไฟล์ผลเท่านั้น ไม่ได้ใช้เฉลยลับ และภาพลับไม่ถูกส่งไปบริการภายนอก · เหตุที่อ้าง: บน validation (100 ใบ) โมเดลที่เทรนไม่เคยตอบ `"total": null` เลย แม้ใน 2 ใบที่เฉลยเป็น `null` (`cord-val-0029` · `cord-val-0049`) การตอบ `null` จึงเป็นพฤติกรรมที่ไม่พบตอนวัดผลและมาพร้อม `conf_pct` ต่ำ (59–70) · ส่วน baseline อ่านยอดรวมของ 3 ใบนี้ได้ และ 2 ใน 3 ใบตรงกับผลรวมรายการที่โมเดลที่เทรนอ่านเอง (156,000 และ 42,000) · ข้อจำกัด: ถ้าใบใดไม่มีบรรทัดยอดรวมจริง คำตอบ `null` จะถูก

id ที่ค่า `total` ต่างจาก baseline หรือมีสัญญาณเตือน แต่**ไม่อ้างว่าผิด** เพราะบน validation ทุกใบที่ 2 โมเดลตอบ `total` ต่างกัน (5 ใบ) โมเดลที่เทรนถูกทั้ง 5 ใบ และ baseline ผิดทั้ง 5 ใบ:

| id ที่ไม่อ้างว่าผิด | สัญญาณจากไฟล์ผล |
|---|---|
| `288da034` | trained total 40,500 น้อยกว่าราคารายการเดียวในใบ (55,000) · baseline ตอบ 100,000 |
| `47a205bb` | trained total 21,000 · baseline 60,000 · conf_pct 86 |
| `de7d9ce6` | trained total 51,300 ≠ ผลรวมรายการ 49,636 · baseline 51,636 |
| `5b3f687d` | conf_pct 53 (ต่ำสุดของชุด) · ผลรวมรายการ 3,891,000 ≠ total 3,112,800 |

- ภาพรวมบนชุดวัดผลลับจากไฟล์ผล (ไม่มีเฉลย): json_valid 100/100 ทั้ง 2 โมเดล · trained ตอบ total ได้ 97/100 (null 3) · baseline 100/100 · ตอบ total ตรงกัน 93/100 ใบ · ต่างกัน 7 ใบ: 3 ใบ null ข้างบน · `288da034` · `47a205bb` · `de7d9ce6` · `3bbe2fae` (baseline 50,000 → trained 31,500 · conf 99 · ใบที่โมเดลที่เทรนน่าจะแก้ถูก เช่น baseline อ่านยอดเงินสดที่จ่ายแทนยอดรวม · ยืนยันไม่ได้จากไฟล์ผล)

## 4. โอกาสผ่านเกณฑ์ C2b บนชุดวัดผลลับ (trained − baseline ≥ 5.0)

- ไม่มีเฉลยของชุดวัดผลลับ จึงยังไม่ทราบคะแนนจริง · สิ่งที่บอกได้จากไฟล์ผล: ค่า `total` ของ trained ต่างจาก baseline **7 จาก 100 id** · อีก 93 id ตอบเหมือนกัน จึงถูกหรือผิดพร้อมกัน ส่วนต่างของ total_exact_pct ทั้งหมดจึงมาจาก 7 id นี้
- ใน 7 id นี้ trained ตอบ `"total": null` 3 id ซึ่งนับถูกได้เฉพาะเมื่อเฉลยของใบนั้นเป็น `null` ด้วย (baseline อ่าน 3 ใบนี้ได้ 156000 · 200200 · 42000) → ถ้า 3 ใบนั้นมียอดรวมจริง trained ถูกเพิ่มได้มากสุด 4 ใบ ส่วนต่างเป็นได้ **มากสุด +4.0** ต่ำกว่าเกณฑ์ +5.0
- เหตุผล: โมเดลฐานอ่าน `total` ได้ดีอยู่แล้ว (93.0% บน validation เมื่อตัด fence) จึงเหลือที่ให้ดีขึ้นน้อย · บน validation trained แก้ได้ 5 ใบและไม่ทำใบใดเสีย จึงได้ +5.0 พอดีเกณฑ์ · ส่วนที่ LoRA ช่วยมากคือ `items` (67.0 → 93.0) ซึ่งไม่ใช่ตัวชี้วัดของ C2b
- เกณฑ์ C2c (trained ≥ 85.0) ยังเป็นไปได้: trained ตอบ `total` เป็นตัวเลข 97 จาก 100 ใบ

## 5. ช่วงเวลาที่ timelapse ครอบคลุม

- `evidence/live/timelapse/frames/` (branch `evidence-live`) มี `train_0001.jpg` … `train_0032.jpg` และ `eval_0001.jpg` … `eval_0006.jpg` รวม 38 เฟรม ทุกเฟรมมี sha256 ใน `heartbeat.jsonl`
- เฟรมแรก `train_0001.jpg` แสดงเวลา 05:06:44 UTC บนภาพ (ช่อง Training ยังเป็น "waiting for train-log.csv") = 2 วินาทีก่อน optimizer step 1 ของรอบที่ใช้จริง (`train-log.csv` step 1 เวลา 05:06:46.220Z) · เฟรมสุดท้ายของช่วงเทรน `train_0032.jpg` 05:17:01Z หลัง step 300 (05:14:30.866Z)
- phase `train` ใน heartbeat เริ่ม 05:04:06Z · ช่วง 05:04–05:06Z เป็นการรันเทรนรอบแรกที่ล้มทันที (`RuntimeError: Failed to find C compiler` ของ triton · `RUNBOOK.md` ตารางปัญหา) ก่อนติดตั้ง gcc แล้วรันซ้ำ · เฟรม 6 เฟรมที่ถ่ายช่วงนั้น (05:04:11–05:05:51Z) ส่งขึ้นเครื่องที่เช่าไม่สำเร็จ (`scp: dest open ... No such file or directory` · `RUNBOOK.md` ตารางปัญหา) จึงไม่ได้เข้า heartbeat และไม่ได้อยู่ใน timelapse · timelapse ที่ส่งจึงครอบคลุมรอบเทรนที่ใช้จริงตั้งแต่ก่อน step 1 แต่ไม่ครอบคลุม 2 นาที 38 วินาทีแรกของ phase `train`
