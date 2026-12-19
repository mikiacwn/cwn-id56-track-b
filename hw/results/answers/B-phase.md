# คำตอบของ AI · ระยะ B

ผลลัพธ์ของระยะ B คือแผนใน [`plan/`](../../plan/) · บันทึกทีมใน [`agent-team/`](../../agent-team/) · และโค้ดใน [`app/`](../../app/) · ไฟล์นี้สรุปสิ่งที่ AI ตัดสินใจและตัวเลขที่ตรวจซ้ำแล้ว

| ขั้น | ไฟล์ | สรุป |
|---|---|---|
| B1 | `plan/blocks.json` · `plan/PLAN.md` | 13 บล็อก B01–B13 (S/M/L) · depends_on เป็น DAG ไม่มีวง · ทุกบล็อกมี `skill` และ `output` เป็นไฟล์จริงที่ตรวจได้ |
| B2 | `plan/dag.png` · `plan/gantt-plan.png` · `plan/whatif/` | เส้นทางวิกฤต · บล็อกเสี่ยงที่สุด B04 แปลงคำตอบโมเดล (`answer.ts` + `answer.py` ต้องตรงกัน · ให้ Codex ตรวจไขว้) · อันดับรอง B07 Dispatcher (fan-in 4 · G3–G6) · What-if เมื่อ `yolo1` โควตาเหลือ 3% |
| B3–B4 | `agent-team/board.md` · `state.json` · `ledger.jsonl` | run `receiptrush-20261218-162617` · `yolo1` (Claude) 10 บล็อก · `cyolo1` (Codex) 3 บล็อก + ตรวจไขว้ B04 · B05 · เสร็จ 13/13 |
| B5 | `plan/REPORT.md` · `plan/gantt-actual.png` | แผน 106.2 นาที → จริง 35.7 นาที · tokens รวมของบล็อก 1,397,287 ตรงกับผลรวมใน ledger (15 การเรียก) |

## สิ่งที่ตรวจซ้ำ

- ทุกบล็อกปิดได้เมื่อไฟล์ใน `output` มีอยู่จริงและผ่านเกณฑ์ของบล็อก (เช่น B02 ต้องเป็น PNG ที่เปิดได้ · B04/B05 ผ่าน unit test และผ่านการตรวจของ Codex)
- เว็บโหมดจำลองเปิดด้วย `docker compose up -d --build` ที่พอร์ต 3430 · build-stamp แสดงป้ายเครื่อง · `AI_MODE` · รหัส commit (หลังแก้ใน f98314f) · เวลา UTC
- โค้ด AI (B10–B12) ผ่าน `--dry-run` / `--self-test` บนเครื่องที่ไม่มี GPU ก่อนเช่าเครื่อง

## จุดที่ต้องตัดสินใจ (บันทึกไว้)

- B02 โลโก้: เครื่องมือสร้างภาพไม่พร้อมในบาง session จึงเพิ่มทางสำรองวาดด้วย Python ให้บล็อกไม่ค้าง
- build-stamp ในโหมดจำลองเดิมแสดง `unknown` เพราะ container ไม่มี `.git` → mount `../../.git` แบบอ่านอย่างเดียวแล้วอ่าน HEAD เอง
