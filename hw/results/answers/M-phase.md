# คำตอบของ AI · ระยะ M (วันเช่า 2026-12-20 · instance 66892954)

ผลลัพธ์ของระยะ M อยู่ใน [`results/train/`](../train/) · ไฟล์นี้สรุปสิ่งที่ AI ทำและตัวเลขที่คำนวณซ้ำจากไฟล์ดิบแล้ว · เวลาทั้งหมดเป็น UTC · พรอมต์อยู่ใน [`PROMPTS.md`](../../PROMPTS.md) หัวข้อระยะ M · C · E

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| M1 | `DATA-CARD.md` · `split.json` | `naver-clova-ix/cord-v2` · train 800 ใบ · validation 100 ใบ · ไม่ดาวน์โหลด split `test` · ใบที่เฉลย `total` เป็น null: train 21 · validation 2 · sha256 ของภาพ train และ validation ไม่ซ้ำกับ `manifest.csv` ของชุดวัดผลลับ (0 ใบ) |
| M2 | `train-config.json` · `train-log.csv` · `val-log.csv` · `curves.png` · `model-card.json` | `Qwen/Qwen3-VL-2B-Instruct` + LoRA rank 16 · 3 epoch · batch 8 (4 ต่อ GPU × 2 GPU) · lr 0.0002 · image_size 1024 · seed 2029947805 · 300 step · `train_seconds` 591.4 · เลือก `epoch-2` · `adapter.tar.gz` 64,550,793 bytes (sha256 `b6d15d73…2a56` อยู่ใน heartbeat ช่วง `train`) |
| M3 | `val_predictions.jsonl` | 200 บรรทัด (baseline 100 · trained 100) วัดผ่าน NGINX `:8080` · ทุก `request_id` พบใน `nginx_access.log` |
| M4 | `COMPARE.md` | ตัวชี้วัดบน validation · Overfitting · id ของชุดวัดผลลับที่คิดว่าตอบผิด · การเปิดเผยเรื่อง code fence · โอกาสผ่าน C2b |

## ตัวเลขที่คำนวณซ้ำจากไฟล์ดิบ

- phase `train` ใน heartbeat 05:04:06–05:17:07 (13.0 นาที) · `train-log.csv` 300 แถว step 1–300 เวลา 05:06:46.220–05:14:30.866 อยู่ในช่วง `train` ทั้งหมด · `val-log.csv` 3 แถว (epoch 1 · 2 · 3)
- validation 100 ใบ (จาก `val_predictions.jsonl` ด้วย `hw/app/ai/eval/answer.py`):

| โมเดล | json_valid_pct | total_exact_pct | items_exact_pct |
|---|---|---|---|
| baseline | 100.0 | 93.0 | 67.0 |
| trained | 100.0 | 98.0 | 93.0 |

- ส่วนต่าง total_exact_pct +5.0 · trained แก้ 5 ใบที่ baseline ผิด และไม่มีใบที่ baseline ถูกแล้ว trained ผิด · 2 ใบที่ผิดทั้ง 2 โมเดลคือใบที่เฉลย `total` เป็น null
- `val_loss` 0.035611 → 0.032984 → 0.033768 (epoch 1 → 3) · `total_exact_pct` บน validation 98.0 ทั้ง 3 epoch จึงเลือก epoch 2 ที่ `val_loss` ต่ำสุด
- `answer` และ `conf_pct` ของทุกบรรทัดคำนวณซ้ำจาก `raw.text` และ `raw.logprobs` ได้ตรง (ไม่ตรง 0 บรรทัด)

## สิ่งที่ AI บอกว่ายังไม่ดี

- โมเดลฐานห่อคำตอบด้วย code fence 89 จาก 100 ใบบน validation · ถ้าไม่ตัด fence ก่อนแปลง baseline จะได้ total_exact_pct 10.0 แทน 93.0 · รายงานทั้ง 2 ตัวเลขไว้ใน `COMPARE.md` หัวข้อ 1.1
- รอบเทรนแรกล้มทันที (`Failed to find C compiler` ของ triton) ต้องติดตั้ง gcc แล้วรันซ้ำใน phase `train` เดิม · timelapse เริ่มที่ 05:06:44 (2 วินาทีก่อน step 1 ของรอบที่ใช้จริง) ไม่ครอบคลุม 2 นาที 38 วินาทีแรกของ phase
- epoch 3 เริ่ม Overfitting (`train_loss` ลดต่อ แต่ `val_loss` กลับขึ้น 0.0008) · ควรหยุดที่ 2 epoch
