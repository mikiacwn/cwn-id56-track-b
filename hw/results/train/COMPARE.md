# COMPARE · hw-56b-y7d6wx · Qwen3-VL-2B + LoRA (โจทย์ 8 ReceiptRush)

## 1. ตัวชี้วัดบน validation (M4a · คำนวณซ้ำจาก `results/train/val_predictions.jsonl`)

| โมเดล | M | json_valid_pct | **total_exact_pct** | items_exact_pct |
|---|---|---|---|---|
| baseline | 100 | 100.0 | **93.0** | 67.0 |
| trained | 100 | 100.0 | **98.0** | 93.0 |

- ส่วนต่าง total_exact_pct (trained − baseline) บน validation = **+5.0** จุด (เกณฑ์บนชุดวัดผลลับ: ≥ +5.0 และ trained ≥ 85.0)
- checkpoint ที่เลือก: `epoch-2` (เลือกจาก val_metric บน validation เท่านั้น) · epochs 3 · batch 8 · lr 0.0002 · image_size 1024 · LoRA rank 16 · GPU 2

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
  3. ใบที่ trained ตอบ `"total": null` (3 ใบในชุดวัดผลลับ · baseline ตอบเป็นตัวเลขทั้ง 3 ใบ) บอกว่า LoRA เรียนรูปแบบ null จาก CORD มากไป · เพิ่มตัวอย่างที่มียอดรวมพิมพ์ชัดแต่ตำแหน่งแปลก หรือลด lr เป็น 1e-4

![curves](curves.png)

## 3. รายการของชุดวัดผลลับที่โมเดลที่เทรนตอบผิด (M4b)

คัดจากตัวเลขในไฟล์ผลเท่านั้น (`predictions.jsonl` เทียบ `baseline_predictions.jsonl` · `conf_pct` · ความสอดคล้องของ `total` กับรายการ) ไม่ได้ใช้เฉลยลับ

| กลุ่มสาเหตุ | id | ค่าที่ตอบ → หลักฐานในไฟล์ผล |
|---|---|---|
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` ทั้งที่ใบมีรายการและราคา | `1c725c41` | trained `total` null · conf_pct 59 · รายการ 1 รายการ 156,000 · baseline อ่านยอดรวมได้ 156,000 (conf 99) |
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` และอ่านรายการขาด | `c7260d41` | trained `total` null · conf_pct 65 · 2 รายการ รวม 42,000 · baseline อ่านได้ 3 รายการ ยอดรวม 42,000 (conf 99) |
| อ่านยอดรวมไม่ได้ ตอบ `"total": null` | `44454bdc` | trained `total` null · conf_pct 70 · รายการ 198,000 · baseline ตอบยอดรวม 200,200 |

> **[ต้องตรวจด้วยตา · ผู้สอบ]** ก่อนติด tag `hw-final` ให้เปิดภาพ 3 id ข้างบนใน `hidden_eval/` แล้วยืนยันว่ามียอดรวมพิมพ์อยู่จริง (ถ้าใบใดไม่มียอดรวมจริงให้ลบแถวนั้น) · จากนั้นดู 4 id ด้านล่าง ถ้าผิดจริงให้ย้ายขึ้นตารางบนพร้อมค่าที่เห็นบนภาพ (รวมไม่เกิน 10 id · ต้องผิดจริง ≥ 80%) แล้วลบกล่องนี้ออก

| id ที่ต้องดูภาพ | สัญญาณจากไฟล์ผล |
|---|---|
| `288da034` | trained total 40,500 น้อยกว่าราคารายการเดียวในใบ (55,000) · baseline ตอบ 100,000 |
| `47a205bb` | trained total 21,000 · baseline 60,000 · conf_pct 86 |
| `de7d9ce6` | trained total 51,300 ≠ ผลรวมรายการ 49,636 · baseline 51,636 |
| `5b3f687d` | conf_pct 53 (ต่ำสุดของชุด) · ผลรวมรายการ 3,891,000 ≠ total 3,112,800 |

- ภาพรวมบนชุดวัดผลลับจากไฟล์ผล (ไม่มีเฉลย): json_valid 100/100 ทั้ง 2 โมเดล · trained ตอบ total ได้ 97/100 (null 3) · baseline 100/100 · ตอบ total ตรงกัน 93/100 ใบ · ต่างกัน 7 ใบ: 3 ใบ null ข้างบน · `288da034` · `47a205bb` · `de7d9ce6` · `3bbe2fae` (baseline 50,000 → trained 31,500 · conf 99 · ใบที่ trained น่าจะแก้ถูก เช่นยอดเงินสดที่จ่าย vs ยอดรวม ต้องดูภาพ)
