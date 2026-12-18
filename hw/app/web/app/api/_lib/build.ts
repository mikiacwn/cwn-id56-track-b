// web/app/api/_lib/build.ts — ค่าของ build-stamp (FR-15) ให้หน้าเว็บ (B09) และ GET /api/build ใช้ร่วมกัน
export interface BuildStamp {
  student_tag: string;
  ai_mode: string;
  commit: string;
  utc: string;
  instance_id: string | null; // โหมด GPU: instance id ของ Vast.ai
}

export function buildStamp(): BuildStamp {
  const commit = (process.env.GIT_COMMIT || process.env.COMMIT_SHA || process.env.NEXT_PUBLIC_GIT_COMMIT || 'unknown').slice(0, 7);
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
