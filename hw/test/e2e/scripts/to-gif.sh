#!/usr/bin/env bash
# แปลงวิดีโอของแต่ละ Test Case (Playwright · test-results/) เป็น hw/evidence/gif/TC-<id>.gif
# เพดานตาม README: GIF 10 fps · กว้าง 960 px · ≤ 3 MB · ยาว ≤ 20 วินาที
# จับคู่ วิดีโอ → รหัส TC จาก test-results/results.json (json reporter) · รหัส = คำแรกของชื่อ test
#
# ใช้:  bash scripts/to-gif.sh            (รันจากโฟลเดอร์ e2e หลัง npx playwright test)
# env:  RESULTS_JSON  (ค่าเริ่มต้น test-results/results.json)
#       GIF_DIR       (ค่าเริ่มต้น <hw>/evidence/gif)
#       FFMPEG FFPROBE (ค่าเริ่มต้น /opt/homebrew/bin/ffmpeg · ffprobe ถ้ามี ไม่งั้นจาก PATH)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
E2E_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
HW_DIR="$(cd "$E2E_DIR/../.." && pwd)"
RESULTS_JSON="${RESULTS_JSON:-$E2E_DIR/test-results/results.json}"
GIF_DIR="${GIF_DIR:-$HW_DIR/evidence/gif}"
FFMPEG="${FFMPEG:-$( [ -x /opt/homebrew/bin/ffmpeg ] && echo /opt/homebrew/bin/ffmpeg || command -v ffmpeg )}"
FFPROBE="${FFPROBE:-$( [ -x /opt/homebrew/bin/ffprobe ] && echo /opt/homebrew/bin/ffprobe || command -v ffprobe )}"

MAX_BYTES=$((3 * 1024 * 1024))
MAX_SEC=20
WIDTH=960

[ -f "$RESULTS_JSON" ] || { echo "ไม่พบ $RESULTS_JSON — รัน npx playwright test ก่อน" >&2; exit 1; }
[ -n "$FFMPEG" ] || { echo "ไม่พบ ffmpeg" >&2; exit 1; }
mkdir -p "$GIF_DIR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# รายการ: <TC-id>\t<status>\t<video1>|<video2>|...  (ใช้ผลรอบสุดท้ายของแต่ละ test)
node - "$RESULTS_JSON" "$E2E_DIR" > "$TMP/map.tsv" <<'NODE'
const fs = require('fs'); const path = require('path');
const [, , file, base] = process.argv;
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
const out = [];
function walk(suite) {
  for (const spec of suite.specs || []) {
    const id = (spec.title.match(/^(TC-[A-Za-z0-9-]+)/) || [])[1];
    if (!id) continue;
    for (const t of spec.tests || []) {
      const r = (t.results || [])[t.results.length - 1];
      if (!r) continue;
      const vids = (r.attachments || [])
        .filter((a) => a.name === 'video' && a.path)
        .map((a) => (path.isAbsolute(a.path) ? a.path : path.join(base, a.path)));
      out.push([id, r.status, vids.join('|')].join('\t'));
    }
  }
  for (const s of suite.suites || []) walk(s);
}
for (const s of data.suites || []) walk(s);
process.stdout.write(out.join('\n') + (out.length ? '\n' : ''));
NODE

duration() {
  "$FFPROBE" -v error -show_entries format=duration -of default=nw=1:nk=1 "$1" 2>/dev/null </dev/null | awk '{printf "%.3f", $1}'
}

# make_gif <input> <output> <fps> <colors>
make_gif() {
  local in="$1" out="$2" fps="$3" colors="$4" dur speed vf
  dur="$(duration "$in")"; dur="${dur:-0}"
  # ยาวเกิน 20 วินาที → เร่งความเร็วทั้งคลิปให้จบใน 19.5 วินาที (เห็นทั้งลำดับขั้นของ Test Case)
  speed="$(awk -v d="$dur" -v m="$MAX_SEC" 'BEGIN{ if (d > m-0.5) printf "%.6f", (m-0.5)/d; else print "1" }')"
  vf="setpts=${speed}*PTS,fps=${fps},scale=${WIDTH}:-2:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle"
  "$FFMPEG" -nostdin -v error -y -i "$in" -filter_complex "$vf" -t "$MAX_SEC" -loop 0 "$out"
}

made=0; skipped=0
while IFS=$'\t' read -r id status vids; do
  [ -n "$id" ] || continue
  if [ -z "$vids" ]; then
    echo "· $id ($status) ไม่มีวิดีโอ — ข้าม"; skipped=$((skipped + 1)); continue
  fi
  IFS='|' read -r -a arr <<< "$vids"
  src="${arr[0]}"
  if [ "${#arr[@]}" -gt 1 ]; then
    # หลาย context ใน test เดียว → ต่อวิดีโอตามลำดับ
    inputs=(); filt=""
    for i in "${!arr[@]}"; do inputs+=(-i "${arr[$i]}"); filt+="[$i:v]scale=${WIDTH}:-2,setsar=1[v$i];"; done
    for i in "${!arr[@]}"; do filt+="[v$i]"; done
    filt+="concat=n=${#arr[@]}:v=1:a=0[out]"
    src="$TMP/$id.concat.mp4"
    "$FFMPEG" -nostdin -v error -y "${inputs[@]}" -filter_complex "$filt" -map "[out]" -c:v libx264 -crf 23 -pix_fmt yuv420p "$src"
  fi
  out="$GIF_DIR/$id.gif"
  ok=0
  # ลองตามลำดับ: (fps colors) จนขนาด ≤ 3 MB · เริ่มที่ 128 สีเพื่อให้ GIF ทั้งโฟลเดอร์ ≤ 90 MB (รวมฉาก GPU 3 ไฟล์)
  for combo in "10 128" "10 64" "8 64" "6 48" "5 32" "4 16"; do
    set -- $combo
    make_gif "$src" "$out" "$1" "$2"
    size=$(stat -f%z "$out" 2>/dev/null || stat -c%s "$out")
    if [ "$size" -le "$MAX_BYTES" ]; then ok=1; break; fi
    echo "  $id: ${size} ไบต์ > 3 MB ที่ fps=$1 colors=$2 → ลดลง"
  done
  [ "$ok" = 1 ] || echo "! $id ยังเกิน 3 MB หลังลดทุกระดับ" >&2
  printf '✓ %-12s %-8s %8s ไบต์  fps=%s colors=%s\n' "$id" "$status" "$size" "$1" "$2"
  made=$((made + 1))
done < "$TMP/map.tsv"

echo "สร้าง GIF $made ไฟล์ · ข้าม $skipped · ที่ $GIF_DIR"
