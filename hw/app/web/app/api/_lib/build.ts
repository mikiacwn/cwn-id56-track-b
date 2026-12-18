// web/app/api/_lib/build.ts — ค่าของ build-stamp (FR-15) ให้หน้าเว็บ (B09) และ GET /api/build ใช้ร่วมกัน
import { readFileSync } from 'node:fs';

/** รหัส commit แบบสั้น: ค่าจาก env ก่อน ถ้าไม่มีอ่านจาก .git ที่ mount ไว้ที่ GIT_DIR (ค่าเริ่มต้น /repo-git) */
export function gitCommit(): string {
  const env = process.env;
  const fromEnv = env.GIT_COMMIT || env.COMMIT_SHA || env.NEXT_PUBLIC_GIT_COMMIT;
  if (fromEnv && fromEnv !== 'unknown') return fromEnv.slice(0, 7);
  const dir = env.GIT_DIR || '/repo-git';
  try {
    const head = readFileSync(`${dir}/HEAD`, 'utf8').trim();
    if (!head.startsWith('ref: ')) return head.slice(0, 7);
    const ref = head.slice(5);
    try {
      return readFileSync(`${dir}/${ref}`, 'utf8').trim().slice(0, 7);
    } catch {
      const line = readFileSync(`${dir}/packed-refs`, 'utf8').split('\n').find((l) => l.endsWith(` ${ref}`));
      if (line) return line.slice(0, 7);
    }
  } catch {
    /* ไม่มี .git ให้อ่าน */
  }
  return 'unknown';
}

export interface BuildStamp {
  student_tag: string;
  ai_mode: string;
  commit: string;
  utc: string;
  instance_id: string | null; // โหมด GPU: instance id ของ Vast.ai
}

export function buildStamp(): BuildStamp {
  const commit = gitCommit();
  const ai_mode = process.env.AI_MODE || 'mock';
  return {
    student_tag: process.env.STUDENT_TAG || 'hw-56b-y7d6wx',
    ai_mode,
    commit,
    utc: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
    instance_id: ai_mode === 'gpu' ? process.env.VAST_INSTANCE_ID || process.env.VAST_CONTAINERLABEL || null : null,
  };
}

/** ข้อความเดียวสำหรับ data-testid="build-stamp" */
export function buildStampText(b = buildStamp()): string {
  return [b.student_tag, b.ai_mode, b.commit, b.utc, b.instance_id].filter(Boolean).join(' · ');
}
