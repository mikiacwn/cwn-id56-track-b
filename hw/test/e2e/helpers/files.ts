import * as fs from 'fs';
import * as path from 'path';

/**
 * สร้างไฟล์อัปโหลดในหน่วยความจำ ชื่อไฟล์เข้ารหัสผลของ mock ตาม "รูปแบบจำลอง" ของโจทย์ 8 หัวข้อ 4:
 *   i<I>_s<S>_t<T>[ _<ข้อความต่อท้าย> ].jpg   (I = n_items · S = sum_items · T = total)
 *   t0 = total เป็น null · ชื่อแบบอื่น = i2_s21000_t21000
 * และคำพิเศษของ README: `poison` (500 ทุกครั้ง) · `fail2` (500 สองครั้งแรก)
 * เนื้อภาพไม่มีผลในโหมดจำลอง แต่เป็น JPG / PNG จริง (magic bytes ถูก)
 */
export type UploadFile = { name: string; mimeType: string; buffer: Buffer };
export type ImgType = 'jpg' | 'png' | 'gif' | 'pdf' | 'txt';

const FIX = path.join(__dirname, '..', 'fixtures');

/** PDF จริงขนาดเล็ก (ขึ้นต้น %PDF) สำหรับ TC-G2-5 */
const PDF = Buffer.from(
  '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
  'latin1',
);

const BASE: Record<ImgType, Buffer> = {
  jpg: fs.readFileSync(path.join(FIX, 'base.jpg')),
  png: fs.readFileSync(path.join(FIX, 'base.png')),
  gif: fs.readFileSync(path.join(FIX, 'base.gif')),
  pdf: PDF,
  txt: Buffer.from('not an image\n', 'utf8'),
};
const MIME: Record<ImgType, string> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  pdf: 'application/pdf',
  txt: 'text/plain',
};

/** 5 MB ตาม G2 = 5 × 1024 × 1024 ไบต์ */
export const MAX_BYTES = 5 * 1024 * 1024;

/** ชื่อไฟล์รูปแบบจำลอง เช่น mockName(2, 21000, 21000, 'a') → i2_s21000_t21000_a.jpg */
export function mockName(i: number, s: number, t: number, suffix?: string, ext: 'jpg' | 'png' = 'jpg'): string {
  return `i${i}_s${s}_t${t}${suffix ? `_${suffix}` : ''}.${ext}`;
}

/**
 * สร้างไฟล์ 1 ไฟล์ · sizeBytes = ขนาดพอดี (เติม 0x00 หลัง marker จบภาพ)
 * type กำหนดเนื้อไฟล์ (ค่าเริ่มต้นตามนามสกุล) · ใช้ type 'txt' กับชื่อ .jpg เพื่อทำไฟล์ปลอม
 */
export function makeFile(name: string, opts: { type?: ImgType; sizeBytes?: number; mimeType?: string } = {}): UploadFile {
  const ext = path.extname(name).slice(1).toLowerCase().replace('jpeg', 'jpg') as ImgType;
  const type = opts.type ?? ext;
  const base = BASE[type] ?? BASE.jpg;
  let buffer = base;
  if (opts.sizeBytes !== undefined) {
    if (opts.sizeBytes < base.length) throw new Error(`sizeBytes ${opts.sizeBytes} < ขนาดไฟล์ฐาน ${base.length}`);
    buffer = Buffer.concat([base, Buffer.alloc(opts.sizeBytes - base.length, 0)]);
  }
  return { name, mimeType: opts.mimeType ?? MIME[ext] ?? MIME[type] ?? 'application/octet-stream', buffer };
}

/** ไฟล์รูปแบบจำลองจากค่า I · S · T */
export function mockFile(i: number, s: number, t: number, suffix?: string, ext: 'jpg' | 'png' = 'jpg'): UploadFile {
  return makeFile(mockName(i, s, t, suffix, ext));
}

/** n ไฟล์ชื่อไม่ซ้ำ เช่น many(30, 'n') → i2_s21000_t21000_n01.jpg … _n30.jpg (OK) */
export function many(n: number, prefix: string, i = 2, s = 21000, t = 21000, startAt = 1): UploadFile[] {
  return Array.from({ length: n }, (_, k) => mockFile(i, s, t, `${prefix}${String(k + startAt).padStart(2, '0')}`));
}

/**
 * ไฟล์ของแต่ละสถานะ (คิดจาก R1–R4 + G7 ของโจทย์ 8) สำหรับสร้างตัวเลขรายงาน
 *   OK      i2_s21000_t21000   ไม่เข้ากติกาใด
 *   WARN    i2_s600000_t600000 R1 (T ≥ 500,000)
 *   ALERT   i0_s0_t21000       R3 (I = 0)
 *   INVALID i2_s21000_t0       R4 (T = null)
 *   ERROR   ..._poison         G5 (500 ทุกครั้ง)
 */
export const fileOf = {
  OK: (tag: string) => mockFile(2, 21000, 21000, tag),
  WARN: (tag: string) => mockFile(2, 600000, 600000, tag),
  ALERT: (tag: string) => mockFile(0, 0, 21000, tag),
  INVALID: (tag: string) => mockFile(2, 21000, 0, tag),
  ERROR: (tag: string) => mockFile(2, 21000, 21000, `poison_${tag}`),
};

/** แบ่งรายการเป็นชุดละไม่เกิน size (G1: ≤ 30) */
export function chunk<T>(arr: T[], size = 30): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
