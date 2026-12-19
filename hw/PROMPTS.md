# PROMPTS · แทร็ก B ข้อ 8 ReceiptRush

พรอมต์ทุกขั้นที่ใช้จริง เรียงตามรหัสขั้น (A1 … E3) · คำตอบของ AI เก็บใน `results/answers/`

## ระยะ A · Requirement และ Design (A1–A4)

- **วันที่:** 2026-12-18 · **เครื่องมือ:** Claude Code (Claude Opus 5.5) บัญชีหลัก ใน session เดียว · ยังไม่ใช้ทีม `agent-team` (ใช้ในระยะ B)
- **ข้อมูลที่ให้ AI อ่าน:** `05_Final_Homework/README.md` (โจทย์กลาง) · `problems/08_receiptrush.md` (รวมบทสัมภาษณ์หัวข้อ 1.1) · ตัวอย่าง `example/B_beandoctor/docs/` เพื่อดูรูปแบบ API ของแทร็ก B · เอกสารระยะ A ของแทร็ก A (ข้อ 9) ของตัวเองเพื่อใช้โครงเดียวกัน

### พรอมต์ที่ใช้

```text
เริ่มระยะ A เลย
```

(ต่อจากบทสนทนาก่อนหน้าที่ให้ AI อ่านโจทย์ทั้งหมดและสรุปว่าต้องส่งอะไร · AI วางขั้นงานเองดังนี้)

1. A1 · อ่านบทสัมภาษณ์ L32–L168 แล้วเขียน User Story ≥ 15 เรื่อง ผู้ใช้เป็น 1 ใน 3 บทบาท (เลขาแผนกขาย `U1` / แผนกที่ปรึกษา `U2` · หัวหน้าฝ่ายบุคคล · เจ้าหน้าที่ไอที) ทุกเรื่องมี Must/Should/Could และอ้างบรรทัดบทพูดพร้อมลิงก์ · ใส่สิ่งที่อยู่นอกขอบเขต → `docs/USER-STORIES.md`
2. A2 · FR · BR G1–G12 + R1–R4 พร้อมค่าขอบ 3 จุดของทุกกติกาที่มีตัวเลขตรงกับตารางค่าขอบของโจทย์ · NFR ≥ 6 ข้อที่มี SLO (p95 `ttft_ms` ≤ 2,000 ms · p5 `speed_tps` ≥ 15.0 · error < 1%) และเกณฑ์คุณภาพ (`total_exact_pct` ≥ 85.0 · ดีกว่า Baseline ≥ 5.0) · ตาราง User Story → Requirement → `docs/REQUIREMENTS.md`
3. A3 · Mermaid 4 ภาพ (Architecture · ER · Sequence · State) · API contract Dispatcher ↔ NGINX แบบ OpenAI chat completions ของ vLLM พร้อม logprobs และวิธีคิด `conf_pct` จากช่อง `total` · Outbox/Dispatcher ของ G3–G6 · ข้อกำหนดเว็บเพื่อการตรวจ 5 ส่วน → `docs/DESIGN.md`
4. A4 · ข้อมูลทดสอบทุกค่าขอบ (รวม Test Case ขั้นต่ำ 18 ข้อของหัวข้อ 9) · `BUG_MODE=1` ผิด 3 กติกาที่ค่าขอบ → `docs/TEST-DATA.md` · `docs/BUGS-SECRET.md`
5. ตรวจซ้ำด้วยสคริปต์: สถานะของทุกชื่อไฟล์ค่าขอบ · ผลของบั๊ก · ค่าขอบ G9/G10 · ความยาวเหตุผล G8 · `Retry-After` · บทพูดที่ยกมาอยู่ในบรรทัดที่อ้างจริง · Mermaid parse ผ่าน

คำตอบของ AI: [`results/answers/A-phase.md`](results/answers/A-phase.md)

## ระยะ B · วางแผนและสร้างด้วยทีม agent (B1–B5)

- **วันที่:** 2026-12-18 (14:03–17:03 น. เวลาไทย) · **เครื่องมือ:** Claude Code (Claude Opus 5.5) บัญชีหลักเป็นผู้ประสานงาน · ทีม `agent-team` 2 บัญชี: `yolo1` (Claude) ทำบล็อกงานหลัก · `cyolo1` (Codex) ทำบล็อกตั้งค่า/รูปภาพ และตรวจไขว้บล็อก B04 · B05
- **ข้อมูลที่ให้ AI อ่าน:** เอกสารระยะ A ใน `docs/` (USER-STORIES · REQUIREMENTS · DESIGN · TEST-DATA) · README หัวข้อระยะ B และโครง repository · โค้ดอ้างอิง LAB 2 (Qwen3-VL LoRA) และ LAB 3 (vLLM + NGINX) · run ก่อนหน้าของแทร็ก A เพื่อใช้รูปแบบแผนเดียวกัน
- **พรอมต์ของแต่ละบล็อกที่ส่งให้ทีม** เก็บครบใน `agent-team/` (`graph.json` · `ledger.jsonl` · `msgs/`) ของ run `receiptrush-20261218-162617`

### พรอมต์ที่ใช้

```text
ระหว่างรอ เริ่มแผนระยะ B ของแทร็ก B เลย
```

```text
ระหว่างรอ แก้ B02 ของแทร็ก B ด้วยเลย
```

```text
ระหว่างรอ เริ่มรันทีมแทร็ก B เลย
```

1. B1–B2 · แตกงานเป็น 13 บล็อก (`plan/blocks.json`: id · title · size · depends_on · skill · output · done) · วาด DAG และ Gantt แผน · ระบุบล็อกเสี่ยงที่สุด (B04 แปลงคำตอบโมเดล · อันดับรอง B07 Dispatcher) และ What-if (`yolo1` โควตาเหลือ 3%) → `plan/PLAN.md` (commit a1ac7f3)
2. แก้ B02 (โลโก้): เพิ่มทางสำรองวาดด้วย Python เมื่อไม่มีเครื่องมือสร้างภาพ และเกณฑ์ตรวจไฟล์ PNG (commit 891d03a)
3. B3–B4 · รันทีม: บล็อกขนานตาม DAG · B04 (`answer.ts`) และ B05 (`rules.ts`) ให้ `cyolo1` ตรวจไขว้ก่อนปิดบล็อก · ทุกบล็อกต้องมีไฟล์ผลตาม `output` จึงนับว่าเสร็จ → เสร็จ 13/13
4. B5 · `plan/REPORT.md`: ตารางแผนเทียบจริง (นาที · tokens จาก ledger ตรงกับผลรวม) · Gantt จริง · บันทึกทีม `agent-team/board.md` · `state.json` · `ledger.jsonl` (commit 91c6561) · ต่อด้วยแก้ build-stamp ให้อ่านรหัส commit จาก `.git` ที่ mount เข้า container (commit f98314f)

คำตอบของ AI: [`results/answers/B-phase.md`](results/answers/B-phase.md)

## ระยะ D · ทดสอบเว็บโหมดจำลอง (D1–D5)

- **วันที่:** 2026-12-18 18:17 น. – 2026-12-19 13:26 น. (เวลาไทย) · **เครื่องมือ:** Claude Code (Claude Opus 5.5) บัญชีหลัก + subagent 2 ตัว (เขียนและรันชุดทดสอบ D2/D4 · สำรวจเว็บตาม Charter D1) · Codex บัญชี `cyolo1` ตรวจแผนทดสอบไขว้ (D3 ผ่าน `agent-team/d3-review/`)
- **ข้อมูลที่ให้ AI อ่าน:** `docs/` ทั้งหมด · README หัวข้อระยะ D · V1–V17 ของผู้สอน · Test Case ขั้นต่ำ 18 ข้อของไฟล์โจทย์หัวข้อ 9 · เว็บโหมดจำลองที่ `http://127.0.0.1:3430`

### พรอมต์ที่ใช้

```text
ทำระยะ D แทร็ก B
```

```text
แก้ 3 จุดเลย
```

1. D2 · `test/TEST-PLAN.md` 83 Test Case (ครบ 18 ข้อขั้นต่ำ · G1–G12 ที่ค่าขอบ · V1–V17) พร้อม Traceability FR/BR → TC และ Exit Criteria E1–E8 · D4 · Playwright 1 test ต่อ 1 TC (`test/e2e/`) + GIF ทุกข้อ (`e2e/scripts/to-gif.sh`)
2. D3 · ให้ Codex `cyolo1` ตรวจแผนไขว้ → `test/PLAN-REVIEW.md` ข้อค้นพบ F-1 … F-n พร้อมผลการแก้ (commit 90e1b68)
3. D5 · Bug Hunt `BUG_MODE=1`: ชุดทดสอบจับบั๊กที่ฝังได้ 3 จาก 3 (TC-R1-2 · TC-R2-2/5 · TC-G3-2) → `test/BUG-HUNT.md` (commit c3162b7)
4. D1 · สำรวจเว็บตาม Charter 5 ใบ (`test/CHARTERS.md` → `test/EXPLORATION.md`): 18 ข้อค้นพบ · ยืนยัน F-2/F-3/F-4 ของ Codex ว่าเว็บทำถูก แล้วเสนอ TC-EXP-1 … 6 (commit 20ed42a)
5. "แก้ 3 จุดเลย" = แก้ข้อค้นพบของ D1 ที่เลือก: กันกดส่งซ้ำ (EXP-01) · mock รับข้อความต่อท้ายชื่อไฟล์แบบใดก็ได้ (EXP-06) · ข้อความผิดพลาดภาษาไทยแทนข้อความดิบ (EXP-10/16) → รันรอบ 5 ผ่าน 83/83 (commit 7fa4832) · `test/TEST-REPORT.md`

คำตอบของ AI: [`results/answers/D-phase.md`](results/answers/D-phase.md)
