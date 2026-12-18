// web/app/api/_lib/uploads.ts — ตรวจไฟล์ภาพ (G2) และที่เก็บไฟล์ของรายการ (B08)
// Dispatcher (B07) อ่านภาพจาก items.file_path (absolute path)
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** 5 × 1024 × 1024 · เท่ากับรับ · เกินปฏิเสธ (BR-G2) */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** G1 */
export const MIN_BATCH = 1;
export const MAX_BATCH = 30;

const JPG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export type ImageKind = 'jpg' | 'png';

/** ชนิดภาพจาก magic bytes · ไม่ใช่ JPG/PNG (รวม PDF) = null */
export function sniffImage(head: Uint8Array): ImageKind | null {
  const starts = (sig: number[]) => head.length >= sig.length && sig.every((b, i) => head[i] === b);
  if (starts(JPG)) return 'jpg';
  if (starts(PNG)) return 'png';
  return null;
}

export function uploadDir(): string {
  return process.env.UPLOAD_DIR || path.join(tmpdir(), 'receiptrush-uploads');
}

/** เขียนไฟล์ของรายการ คืน absolute path */
export async function saveUpload(batchId: string, itemId: string, kind: ImageKind, bytes: Uint8Array): Promise<string> {
  const dir = path.join(uploadDir(), batchId);
  await mkdir(dir, { recursive: true });
  const p = path.join(dir, `${itemId}.${kind}`);
  await writeFile(p, bytes);
  return p;
}

export async function removeBatchUploads(batchId: string): Promise<void> {
  try { await rm(path.join(uploadDir(), batchId), { recursive: true, force: true }); } catch { /* ignore */ }
}
