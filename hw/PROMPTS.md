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

## ระยะ M · C · E · วันเช่า GPU (M1–M4 · C1–C5 · E1–E3)

- **วันที่:** 2026-12-20 11:47–13:30 น. (เวลาไทย · 04:47–06:30 UTC) · **เครื่องมือ:** Claude Code (Claude Opus 5.5) บัญชีหลักเป็นผู้ประสานงาน + subagent 1 ตัวต่อแทร็ก (แทร็ก A และแทร็ก B เช่าพร้อมกันคนละเครื่อง · แบ่งพอร์ตบนเครื่องเราและใช้ไฟล์ล็อก `web.lock` ร่วมกันสำหรับเว็บโหมด GPU)
- **ข้อมูลที่ให้ AI อ่าน:** `hw/RUNBOOK.md` (เขียนและซ้อมไว้ก่อนวันเช่า) · README หัวข้อการเช่าเครื่อง · รูปแบบไฟล์ผล · K1–K15 · เกณฑ์คะแนน · `problems/08_receiptrush.md` · ชุด T0 (`recorder.py` ตรวจ sha256 `954d3c36…4f3a` · ชุดวัดผลลับ zip ส่งขึ้นเครื่องที่เช่าเท่านั้น)
- **ความลับ:** token / API key อยู่ในไฟล์นอก repository และส่งขึ้นเครื่องที่เช่าผ่าน stdin ของ ssh เท่านั้น (ไม่อยู่ใน prompt · ไม่อยู่ในล็อก)

### พรอมต์ที่ใช้

```text
เช่าเครื่องแล้ว 2× RTX 4090 (instance 66892954) ทำแทร็ก B ตาม RUNBOOK ให้ครบ setup → train → eval → serve → load → failover → teardown
ลบเครื่องให้เสร็จก่อน 15:30 น. · หลังลบเครื่องเติม COMPARE / SERVING / DELIVERY / cost จากไฟล์ดิบ · ยังไม่ทำ Release และ tag hw-final
```

```text
update ในgit แล้วลองเช้ค
```

1. setup: recorder เป็นงานแรก (heartbeat แรก 04:48:52Z) · push แรกได้ 403 เพราะ token ยังไม่มีสิทธิ์เขียน → แก้สิทธิ์ token บน GitHub ("update ในgit แล้วลองเช้ค") → recorder push สำเร็จเอง 04:56:55Z · ติดตั้ง vLLM 0.35.0 · ดาวน์โหลดโมเดล (แก้ `brotli`) · `prepare_data.py` (800 / 100)
2. train (05:04–05:17Z): รอบแรกล้มที่ triton หา C compiler ไม่เจอ → ติดตั้ง gcc แล้วรันซ้ำในช่วงเดิม · 3 epoch 9.9 นาที · timelapse ทุก 20 วินาทีพร้อมหน้า Vast.ai ที่กรองเฉพาะเครื่องป้ายนี้
3. serve/eval (05:17–05:23Z): แก้ `map_hash_bucket_size` ของ NGINX · eval validation + ชุดวัดผลลับ ทั้ง baseline และ trained ผ่าน NGINX บน 2 replica
4. C1 (05:23Z): เว็บบนเครื่องเรา โหมด GPU → SSH tunnel → NGINX · 10/10 · `gpu-e2e.gif` · `E2E.md`
5. load (05:25–05:58Z): `run_load.sh` c1 → c2 → c3 · ฉาก `gpu-load.gif` (c3 run 2 + web feeder) · failover (05:59Z) + `gpu-failover.gif`
6. teardown (06:02–06:12Z): `curves.png` · `check_results.py` · timelapse MP4 · คัดลอกผลกลับ (sha256 ตรงกับ heartbeat สุดท้ายทั้ง 25 ไฟล์) · recorder `final_push=ok` · ลบเครื่อง 06:12:16Z · `vast_backcheck.mp4` 06:13Z
7. หลังลบเครื่อง: `make_reports.py all` → เขียนส่วนวิเคราะห์ (คอขวด · Overfitting · id ที่ตอบผิดจากสัญญาณในไฟล์ผล) → `COMPARE.md` · `SERVING.md` · `DELIVERY.md` · `cost.md` (ช่องค่าใช้จ่ายรอ billing CSV)

คำตอบของ AI: [`results/answers/M-phase.md`](results/answers/M-phase.md) · [`C-phase.md`](results/answers/C-phase.md) · [`E-phase.md`](results/answers/E-phase.md) · บันทึกวันเช่าท้าย [`RUNBOOK.md`](RUNBOOK.md) · รายงานใน `results/`
