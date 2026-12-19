#!/usr/bin/env bash
# ai/serve/run_load.sh [--from c1|c2|c3] [--dry-run]
#
# ช่วง load ทั้งหมดตามลำดับ c1 → c2 → c3 ด้วย loadgen.py (ผ่าน NGINX :8080 เสมอ)
#
# เงื่อนไขก่อนรัน: replica 8001 และ 8002 เปิดอยู่ (start_c3.sh ตั้งแต่ช่วง serve/eval) · NGINX ติดตั้งแล้ว
#                 · source ai/serve/rental_env.sh · AI_API_KEY ตั้งแล้ว
#
# K4 (ช่วง eval และ load: GPU ทั้ง 2 ใบใช้หน่วยความจำ ≥ 500 MB และมี util > 0% อย่างน้อย 1 บรรทัดต่อใบ)
#   * replica 8002 (GPU 1) เปิดค้างไว้ตลอด c1/c2 · nginx_c1.conf/nginx_c2.conf ส่งงานไป 8001 อย่างเดียว
#     ค่าที่วัดของ c1/c2 จึงไม่ถูกกระทบ · GPU 1 มี util > 0% ในช่วง c3 ที่อยู่ในช่วง load เดียวกัน
#   * ตอน restart 8001 (GPU 0 ว่างชั่วคราว 1–3 นาที) เปลี่ยน phase เป็น serve ก่อน แล้วกลับเป็น load เมื่อพร้อม
#     → ไม่มีบรรทัด heartbeat ของช่วง load ที่ GPU 0 ว่าง
#
# env: LOADGEN_ARGS = อาร์กิวเมนต์เพิ่มให้ loadgen.py (ใช้ตอนซ้อมเท่านั้น เช่น "--levels 1,2 --warmup 1 --measure 3")
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
. "$HERE/_common.sh"
LOADGEN="$HERE/../loadgen/loadgen.py"
FROM=c1 DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --from) FROM="$2"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    *) echo "usage: $0 [--from c1|c2|c3] [--dry-run]" >&2; exit 2 ;;
  esac
done
case "$FROM" in c1|c2|c3) ;; *) echo "--from ต้องเป็น c1|c2|c3" >&2; exit 2 ;; esac

run() { echo "+ $*"; [ "$DRY" = 1 ] || "$@"; }
need_up() {
  [ "$DRY" = 1 ] && return 0
  curl -sf "http://127.0.0.1:$1/v1/models" >/dev/null || { echo "replica $1 ไม่ตอบ · เปิดก่อน (start_c3.sh)" >&2; exit 1; }
}
seqs_of() { cat "$LOG_DIR/vllm_$1.seqs" 2>/dev/null || echo "?"; }
# restart_8001 <max_num_seqs>: ทำภายใต้ phase serve (GPU 0 ว่างช่วงนี้)
restart_8001() {
  run set_phase serve
  run "$HERE/stop_replica.sh" 8001
  run start_replica 0 8001 "$1"
  run wait_ready 8001
}
loadgen() {
  # shellcheck disable=SC2086
  run python3 "$LOADGEN" --config "$1" ${LOADGEN_ARGS:-}
}

: "${AI_API_KEY:?ต้องตั้ง AI_API_KEY}"
: "${NONCE:?ต้องตั้ง NONCE (source ai/serve/rental_env.sh)}"
need_up 8002          # GPU 1 ต้องถือหน่วยความจำไว้ตลอดช่วง load

order="c1 c2 c3"
started=0
for c in $order; do
  [ "$c" = "$FROM" ] && started=1
  [ "$started" = 1 ] || continue
  echo "================ $c ================"
  case "$c" in
    c1)
      restart_8001 1
      run "$HERE/install_nginx.sh" c1
      run set_phase load
      loadgen c1 ;;
    c2)
      restart_8001 256
      run "$HERE/install_nginx.sh" c2
      run set_phase load
      loadgen c2 ;;
    c3)
      if [ "$DRY" = 0 ] && [ "$(seqs_of 8001)" != 256 ]; then restart_8001 256; fi
      need_up 8001; need_up 8002
      run "$HERE/install_nginx.sh" c3
      run set_phase load
      loadgen c3 ;;
  esac
done
echo "[run_load] เสร็จ · phase ยังเป็น load · ต่อด้วยฉาก gpu-load (ถ้ายังไม่อัด) แล้ว set_phase failover"
echo "[run_load] replica: 8001 seqs $(seqs_of 8001) · 8002 seqs $(seqs_of 8002)"
