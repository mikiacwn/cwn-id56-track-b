#!/usr/bin/env bash
# source ai/serve/rental_env.sh   (บนเครื่องที่เช่า ทุก shell ใหม่) · ค่าคงที่ของการเช่าครั้งนี้ · ไม่มีความลับในไฟล์นี้
# AI_API_KEY ต้องพิมพ์เองใน shell (read -rs AI_API_KEY; export AI_API_KEY) · ห้ามเขียนลงไฟล์ใน repository หรือ ~/hw/results
_here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
export APP_DIR="$(cd "$_here/../.." && pwd)"            # <clone>/hw/app
export HW_DIR=/root/hw                                   # ~/hw ตาม README (PHASE · results · hidden_eval)
export LOG_DIR="$HW_DIR/logs"                            # ล็อก vLLM · pid · phases.log · nginx_rejected.log (นอก results/)
export HIDDEN_EVAL_DIR="$HW_DIR/hidden_eval"
export CORD_DATA_DIR="$HW_DIR/data/cord-v2"
export STUDENT_TAG=hw-56b-y7d6wx
export NONCE="${NONCE:-y7d6wx691lnm}"                    # nonce แทร็ก B ของผู้สอบ 56 (sha256[:8] = SEED 2029947805)
export AI_BASE_URL=http://127.0.0.1:8080
export LORA_RANK="${LORA_RANK:-16}"
export PYTHONUNBUFFERED=1
mkdir -p "$HW_DIR/results/train" "$HW_DIR/results/quality" "$HW_DIR/results/serving" "$LOG_DIR"
ulimit -n 65535 2>/dev/null || ulimit -n 8192 2>/dev/null || true   # loadgen N=512 · nginx
. "$_here/_common.sh"
python3 - <<'PY' || return 1 2>/dev/null || exit 1
import hashlib, os
n = os.environ["NONCE"]
assert int(hashlib.sha256(n.encode()).hexdigest()[:8], 16) == 2029947805, "NONCE ไม่ตรง SEED"
assert os.environ["STUDENT_TAG"].endswith(n[:6]), "NONCE ไม่ตรงป้ายเครื่อง"
PY
[ -n "${AI_API_KEY:-}" ] || echo "[rental_env] ยังไม่ได้ตั้ง AI_API_KEY → read -rs AI_API_KEY; export AI_API_KEY"
echo "[rental_env] APP_DIR=$APP_DIR · HW_DIR=$HW_DIR · LOG_DIR=$LOG_DIR · PHASE=$(cat "$HW_DIR/PHASE" 2>/dev/null || echo -)"
