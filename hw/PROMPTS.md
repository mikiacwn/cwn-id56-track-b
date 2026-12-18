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
