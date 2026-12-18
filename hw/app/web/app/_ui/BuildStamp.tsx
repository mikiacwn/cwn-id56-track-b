// web/app/_ui/BuildStamp.tsx — build-stamp ท้ายทุกหน้า (FR-15)
// STUDENT_TAG · AI_MODE · commit สั้น · เวลา UTC ของเซิร์ฟเวอร์ (โหมด GPU เพิ่ม instance id ของ Vast.ai)
import { buildStamp, buildStampText } from '../api/_lib/build';

export default function BuildStamp() {
  const b = buildStamp();
  return (
    <footer
      className="build-stamp"
      data-testid="build-stamp"
      data-student-tag={b.student_tag}
      data-ai-mode={b.ai_mode}
      data-commit={b.commit}
      data-utc={b.utc}
      data-instance-id={b.instance_id ?? ''}
    >
      {buildStampText(b)}
    </footer>
  );
}
