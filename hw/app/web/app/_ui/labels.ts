// web/app/_ui/labels.ts — ข้อความภาษาไทยที่ใช้ร่วมกันหลายหน้า (B09)
import type { Role } from '../api/_lib/session';

export const STATUS_LABEL: Record<string, string> = {
  QUEUED: 'รอคิว',
  PROCESSING: 'กำลังอ่าน',
  OK: 'ปกติ',
  WARN: 'เตือน',
  ALERT: 'ต้องจัดการทันที',
  INVALID: 'ใช้ไม่ได้',
  ERROR: 'อ่านไม่สำเร็จ',
};

export const ROLE_LABEL: Record<Role, string> = {
  staff: 'ผู้ส่งงาน',
  reviewer: 'ผู้ตรวจทาน',
  admin: 'ผู้ดูแลระบบ',
};

export const UNIT_LABEL: Record<string, string> = {
  U1: 'แผนกขาย',
  U2: 'แผนกที่ปรึกษา',
};

export function unitName(unit: string | null | undefined): string {
  if (!unit) return '—';
  return UNIT_LABEL[unit] ? `${unit} · ${UNIT_LABEL[unit]}` : unit;
}

/** จำนวนเต็มเป็นข้อความ (BigInt จาก pg) → มีลูกน้ำคั่นหลักพัน · null → — */
export function fmtMoney(v: string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  try {
    return BigInt(v).toLocaleString('en-US');
  } catch {
    return v;
  }
}

/** เวลา ISO → วันเวลาตาม Asia/Bangkok */
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('th-TH', { timeZone: 'Asia/Bangkok', hour12: false });
}
