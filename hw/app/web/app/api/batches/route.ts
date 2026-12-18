// web/app/api/batches/route.ts — ส่งชุดใบเสร็จ (B08)
// DESIGN 6.1 · 6.2 · FR-02 – FR-05 · BR-G1 G2 G3 G6 G12
//
// POST multipart/form-data
//   files  : ไฟล์ภาพ 1–30 ไฟล์ (ทุก field ที่เป็นไฟล์นับเป็นรายการตามลำดับ · input submit-files)
//   urgent : "true" | "on" | "1" (checkbox submit-urgent) · ไม่ส่ง = ชุดปกติ
// ลำดับการตรวจ: สิทธิ์ (G12 · 401/403) → G1 → G2 → G3 (400) → [transaction: advisory lock → G6 (429)] → INSERT → 201
// ทุกการปฏิเสธเกิดก่อน COMMIT จึงไม่มีรายการใดของชุดนั้นถูกบันทึก · ข้อความอยู่ใน { error } สำหรับ submit-error
//
// GET  ชุดล่าสุดของแผนกตัวเอง (ผู้ส่งงาน) พร้อมจำนวนรายการตามสถานะ
import { randomUUID } from 'node:crypto';
import { HttpError, query, tx } from '../_lib/db';
import { error, fromError, json, requireRole, truthy } from '../_lib/http';
import { pendingNormal } from '../_lib/queries';
import { wakeDispatcher } from '../_lib/testapi';
import { MAX_BATCH, MAX_FILE_BYTES, MIN_BATCH, removeBatchUploads, saveUpload, sniffImage, type ImageKind } from '../_lib/uploads';
import {
  URGENT_REJECT_MESSAGE,
  normalQueueAccepts,
  queueFullMessage,
  retryAfterSeconds,
  urgentBatchAllowed,
} from '../../../lib/rules';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** advisory lock key ของ G6 (DESIGN 6.2 ข้อ 1) */
const G6_LOCK_KEY = 56;

interface Incoming {
  name: string;
  size: number;
  file: File;
}

function isFile(v: FormDataEntryValue): v is File {
  return typeof v !== 'string';
}

export async function POST(req: Request): Promise<Response> {
  // G12: ผู้ส่งงานเท่านั้น
  const s = await requireRole(req, ['staff']);
  if (s instanceof Response) return s;

  const ct = req.headers.get('content-type') ?? '';
  if (!ct.includes('multipart/form-data')) return error(400, 'ต้องส่งไฟล์แบบ multipart/form-data');

  let fd: FormData;
  try {
    fd = await req.formData();
  } catch {
    return error(400, 'อ่านไฟล์ที่ส่งมาไม่ได้');
  }

  // ทุก field ที่เป็นไฟล์ ตามลำดับที่เลือก · input file ที่ไม่ได้เลือกไฟล์ส่ง File ว่างชื่อ "" มา → ไม่นับ
  const files: Incoming[] = [];
  fd.forEach((v) => {
    if (isFile(v) && !(v.name === '' && v.size === 0)) files.push({ name: v.name || 'unnamed', size: v.size, file: v });
  });
  const urgent = truthy(fd.get('urgent'));
  const n = files.length;

  // G1: 1–30 รายการ · นอกช่วงปฏิเสธทั้งชุด (ไม่ตัดเหลือ 30)
  if (n < MIN_BATCH || n > MAX_BATCH) {
    return error(400, `ชุดหนึ่งต้องมี ${MIN_BATCH}–${MAX_BATCH} ไฟล์ (ส่งมา ${n} ไฟล์) ไม่ได้บันทึกรายการใด`);
  }

  // G2: JPG/PNG ตาม magic bytes และไม่เกิน 5,242,880 ไบต์ · ผิดไฟล์เดียวปฏิเสธทั้งชุด
  const accepted: Array<Incoming & { kind: ImageKind; bytes: Uint8Array }> = [];
  for (const f of files) {
    if (f.size > MAX_FILE_BYTES) {
      return error(400, `ไฟล์ ${f.name} ใหญ่เกิน 5 MB (${f.size.toLocaleString('en-US')} ไบต์) ไม่ได้บันทึกรายการใด`);
    }
    const bytes = new Uint8Array(await f.file.arrayBuffer());
    if (bytes.byteLength > MAX_FILE_BYTES) {
      return error(400, `ไฟล์ ${f.name} ใหญ่เกิน 5 MB ไม่ได้บันทึกรายการใด`);
    }
    const kind = sniffImage(bytes.subarray(0, 8));
    if (!kind) return error(400, `ไฟล์ ${f.name} ไม่ใช่ภาพ JPG หรือ PNG ไม่ได้บันทึกรายการใด`);
    accepted.push({ ...f, kind, bytes });
  }

  // G3: ชุดด่วนไม่เกิน urgentMax() (อ่านค่าเส้นจาก rules.ts เท่านั้น)
  if (urgent && !urgentBatchAllowed(n)) return error(400, URGENT_REJECT_MESSAGE);

  const batchId = randomUUID();
  try {
    const items = await tx(async (c) => {
      // G6 ข้อ 1: กันสองแผนกส่งพร้อมกันแล้วนับ P ซ้อนกัน
      await c.query('SELECT pg_advisory_xact_lock($1)', [G6_LOCK_KEY]);
      // เวลารับ = หลังได้ lock (ลำดับ created_at ตรงกับลำดับที่ผ่าน G6 จริง · ทั้งชุดเวลาเดียวกัน)
      const at = (await c.query<{ at: Date }>('SELECT clock_timestamp() AS at')).rows[0].at;

      // G6 ข้อ 2–3: ชุดด่วนไม่นับและไม่ถูกปฏิเสธ
      if (!urgent) {
        const p = await pendingNormal(c);
        if (!normalQueueAccepts(p, n)) {
          const ra = retryAfterSeconds(p, n);
          throw new HttpError(429, queueFullMessage(ra), { 'Retry-After': String(ra) });
        }
      }

      // G6 ข้อ 4: INSERT batches + items (QUEUED · attempts 0 · seq null · enqueue_order = ลำดับไฟล์)
      await c.query(
        `INSERT INTO batches (id, user_id, unit, urgent, size, created_at) VALUES ($1, $2, $3, $4, $5, $6)`,
        [batchId, s.uid, s.unit, urgent, n, at],
      );
      const ids: string[] = [];
      const orders: number[] = [];
      const names: string[] = [];
      const paths: string[] = [];
      const sizes: number[] = [];
      for (let i = 0; i < accepted.length; i++) {
        const f = accepted[i];
        const id = randomUUID();
        ids.push(id);
        orders.push(i + 1);
        names.push(f.name);
        paths.push(await saveUpload(batchId, id, f.kind, f.bytes));
        sizes.push(f.bytes.byteLength);
      }
      await c.query(
        `INSERT INTO items (id, batch_id, unit, urgent, enqueue_order, filename, file_path, size_bytes,
                            status, attempts, seq, created_at)
         SELECT u.id, $1, $2, $3, u.ord, u.fn, u.fp, u.sz, 'QUEUED', 0, NULL, $4
           FROM unnest($5::uuid[], $6::int[], $7::text[], $8::text[], $9::int[]) AS u(id, ord, fn, fp, sz)`,
        [batchId, s.unit, urgent, at, ids, orders, names, paths, sizes],
      );
      return ids.map((id, i) => ({ id, filename: names[i], enqueue_order: orders[i], status: 'QUEUED' }));
    });

    wakeDispatcher();
    return json({ message: 'รับแล้ว', batch_id: batchId, unit: s.unit, urgent, size: n, items }, 201);
  } catch (e) {
    await removeBatchUploads(batchId);
    return fromError(e, 'POST /api/batches');
  }
}

export async function GET(req: Request): Promise<Response> {
  const s = await requireRole(req, ['staff']);
  if (s instanceof Response) return s;
  try {
    const rows = await query(
      `SELECT b.id, b.unit, b.urgent, b.size, b.created_at,
              count(*) FILTER (WHERE i.status IN ('QUEUED','PROCESSING'))::int AS pending,
              count(*) FILTER (WHERE i.status NOT IN ('QUEUED','PROCESSING'))::int AS done
         FROM batches b JOIN items i ON i.batch_id = b.id
        WHERE b.unit IS NOT DISTINCT FROM $1
        GROUP BY b.id
        ORDER BY b.created_at DESC
        LIMIT 50`,
      [s.unit],
    );
    return json({ batches: rows });
  } catch (e) {
    return fromError(e, 'GET /api/batches');
  }
}
