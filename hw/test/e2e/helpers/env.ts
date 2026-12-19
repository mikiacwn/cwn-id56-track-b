/**
 * ค่าคงที่ของชุดทดสอบ · มาจาก "ข้อกำหนดของเว็บเพื่อการตรวจ" ใน README กลางเท่านั้น
 * (รหัสผ่านและ test key เป็นค่าสาธารณะของโหมดจำลอง ไม่ใช่ความลับ)
 */
export const BASE_URL = process.env.BASE_URL ?? 'http://127.0.0.1:3430';
export const TEST_KEY = process.env.TEST_KEY ?? 'hw-test-key';
export const PASSWORD = process.env.HW_PASSWORD ?? 'Hw-test-pass';
export const STUDENT_TAG = process.env.STUDENT_TAG ?? 'hw-56b-y7d6wx';
export const ALLOW_DOCKER = process.env.ALLOW_DOCKER === '1';

export type UserName = 'staff1' | 'staff2' | 'reviewer1' | 'admin1';

export const USERS: Record<UserName, { role: 'staff' | 'reviewer' | 'admin'; unit: 'U1' | 'U2' | null }> = {
  staff1: { role: 'staff', unit: 'U1' },
  staff2: { role: 'staff', unit: 'U2' },
  reviewer1: { role: 'reviewer', unit: null },
  admin1: { role: 'admin', unit: null },
};

/** สถานะสุดท้ายตาม README (QUEUED / PROCESSING ยังไม่สุดท้าย) */
export const FINAL_STATUSES = ['OK', 'WARN', 'ALERT', 'INVALID', 'ERROR'] as const;
export type FinalStatus = (typeof FINAL_STATUSES)[number];

/** เกณฑ์สีแดงของโจทย์ 8 (G10): อัตราปกติ < 80.0 */
export const RED_THRESHOLD = 80.0;

/** CSV header ตาม G11 */
export const CSV_HEADER = 'date,unit,total,ok,warn,alert,invalid,error,ok_rate';
