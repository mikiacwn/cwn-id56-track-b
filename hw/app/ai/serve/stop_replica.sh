#!/usr/bin/env bash
# stop_replica.sh <8001|8002> [--dry-run] [--force]
#
# หยุด vLLM replica ของพอร์ตนั้น "ทั้งต้นไม้" (api server · VLLM::EngineCore · worker ทุกตัว) แล้วรอจน nvidia-smi
# เห็นว่า GPU ของพอร์ตนั้นว่าง (README ข้อควรระวัง: process VLLM::EngineCore ค้างได้หลังปิด vLLM)
# ใช้ระหว่าง c1 → c2 → c3 (ai/serve/run_load.sh) และก่อนเทรนถ้าเคยเปิด vLLM
#
#   1. หา process: pid ใน $LOG_DIR/vllm_<port>.pid · process ที่ cmdline มี "vllm" และ "--port <port>"
#      · ทุก process ใน process group เดียวกัน (start_replica ใช้ setsid) · ลูกหลานทุกชั้น
#   2. SIGTERM ทั้งหมด → รอ ≤ 20 วินาที → SIGKILL ที่เหลือ
#   3. รอ ≤ STOP_TIMEOUT วินาที (ค่าเริ่มต้น 180) จนพอร์ตไม่ตอบ และหน่วยความจำของ GPU นั้น < GPU_FREE_MB (1000 MiB)
#   4. ถ้า GPU ยังไม่ว่าง: แสดง process ที่ชื่อมี VLLM/vllm ซึ่งไม่ใช่ของอีก replica · --force = SIGKILL พวกนั้นแล้วรอใหม่
# --dry-run: แสดง pid ที่จะหยุด ไม่ฆ่า · exit 0 = GPU ว่างแล้ว · 1 = ยังไม่ว่าง
set -euo pipefail
. "$(dirname "$0")/_common.sh"

PORT="" DRY=0 FORCE=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY=1 ;;
    --force) FORCE=1 ;;
    8001|8002) PORT="$a" ;;
    *) echo "usage: $0 <8001|8002> [--dry-run] [--force]" >&2; exit 2 ;;
  esac
done
[ -n "$PORT" ] || { echo "usage: $0 <8001|8002> [--dry-run] [--force]" >&2; exit 2; }
GPU=$(gpu_of_port "$PORT")
OTHER=$([ "$PORT" = 8001 ] && echo 8002 || echo 8001)
TIMEOUT="${STOP_TIMEOUT:-180}"
FREE_MB="${GPU_FREE_MB:-1000}"
PIDF="$LOG_DIR/vllm_$PORT.pid"

# process ทั้งหมดของ replica ที่พอร์ต $1 (pid ต่อบรรทัด) · ไม่รวม shell นี้และบรรพบุรุษ
replica_pids() {
  local port="$1" pidf="$LOG_DIR/vllm_$1.pid" root=""
  [ -f "$pidf" ] && root=$(tr -dc '0-9' < "$pidf")
  ps -eo pid=,ppid=,pgid=,args= | awk -v port="$port" -v root="$root" -v me="$$" -v parent="$PPID" '
    { pid=$1; ppid[pid]=$2; pgid[pid]=$3; $1=$2=$3=""; args[pid]=$0; all[pid]=1 }
    END {
      for (p in all) {
        a = args[p]
        if (p == root || (a ~ /vllm/ && (a ~ ("--port " port "( |$)") || a ~ ("--port=" port "( |$)")))) roots[p]=1
      }
      for (p in roots) if (pgid[p] > 1) grp[pgid[p]]=1
      for (p in all) if (pgid[p] in grp) keep[p]=1
      for (p in roots) keep[p]=1
      changed=1
      while (changed) { changed=0; for (p in all) if (!(p in keep) && (ppid[p] in keep)) { keep[p]=1; changed=1 } }
      # ไม่ฆ่าตัวเองและ shell ที่เรียก
      x = me; while (x in all && x > 1) { delete keep[x]; x = ppid[x] }
      delete keep[parent]
      for (p in keep) if (p in all) print p
    }' | sort -n
}

show() { local p; for p in "$@"; do ps -o pid=,pgid=,args= -p "$p" 2>/dev/null | cut -c1-150; done; }
alive() { local p n=0; for p in "$@"; do kill -0 "$p" 2>/dev/null && n=$((n+1)); done; echo $n; }
gpu_free() {
  command -v nvidia-smi >/dev/null || { echo "(ไม่มี nvidia-smi · ข้ามการตรวจ GPU)"; return 0; }
  local m; m=$(gpu_mem_mb "$GPU"); [ -n "$m" ] && [ "$m" -lt "$FREE_MB" ]
}
port_closed() { ! curl -sf -m 2 "http://127.0.0.1:$PORT/v1/models" >/dev/null 2>&1; }

mapfile -t PIDS < <(replica_pids "$PORT")
echo "[stop_replica] port $PORT (GPU $GPU) · ${#PIDS[@]} process: ${PIDS[*]:-none}"
[ ${#PIDS[@]} -gt 0 ] && show "${PIDS[@]}"
if [ "$DRY" = 1 ]; then echo "[stop_replica] --dry-run: ไม่หยุดอะไร"; exit 0; fi

if [ ${#PIDS[@]} -gt 0 ]; then
  kill -TERM "${PIDS[@]}" 2>/dev/null || true
  for _ in $(seq 1 40); do [ "$(alive "${PIDS[@]}")" = 0 ] && break; sleep 0.5; done
  left=$(alive "${PIDS[@]}")
  if [ "$left" != 0 ]; then
    echo "[stop_replica] ยังเหลือ $left process หลัง SIGTERM 20 วินาที → SIGKILL"
    kill -KILL "${PIDS[@]}" 2>/dev/null || true
  fi
fi
# ของที่เกิดใหม่ระหว่างนั้น (เช่น worker ที่ spawn ช้า) ในกลุ่มเดียวกัน
mapfile -t MORE < <(replica_pids "$PORT")
[ ${#MORE[@]} -gt 0 ] && { echo "[stop_replica] SIGKILL ที่เหลือ: ${MORE[*]}"; kill -KILL "${MORE[@]}" 2>/dev/null || true; }

wait_free() {
  local t0=$SECONDS
  while [ $((SECONDS - t0)) -lt "$TIMEOUT" ]; do
    if port_closed && gpu_free; then return 0; fi
    sleep 2
  done
  return 1
}

if wait_free; then
  rm -f "$PIDF"
  echo "[stop_replica] port $PORT ปิดแล้ว · GPU $GPU ใช้ $(command -v nvidia-smi >/dev/null && gpu_mem_mb "$GPU" || echo '?') MiB (< $FREE_MB) · ใช้เวลา ${SECONDS}s"
  exit 0
fi

# GPU ยังไม่ว่าง: หา VLLM ที่ค้าง (ไม่ใช่ของอีก replica)
mapfile -t KEEP < <(replica_pids "$OTHER")
mapfile -t SUSPECT < <(ps -eo pid=,args= | awk '/[V]LLM::|[v]llm serve|[v]llm\.entrypoints/ {print $1}' | grep -vxF -f <(printf '%s\n' "${KEEP[@]:-0}" $$ $PPID) || true)
echo "[stop_replica] GPU $GPU ยังใช้ $(gpu_mem_mb "$GPU" 2>/dev/null || echo '?') MiB หลัง ${TIMEOUT}s · process ที่น่าสงสัย (ไม่ใช่ของพอร์ต $OTHER):" >&2
[ ${#SUSPECT[@]} -gt 0 ] && show "${SUSPECT[@]}" >&2
command -v nvidia-smi >/dev/null && nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv -i "$GPU" >&2 || true
if [ "$FORCE" = 1 ] && [ ${#SUSPECT[@]} -gt 0 ]; then
  echo "[stop_replica] --force: SIGKILL ${SUSPECT[*]}" >&2
  kill -KILL "${SUSPECT[@]}" 2>/dev/null || true
  if wait_free; then rm -f "$PIDF"; echo "[stop_replica] GPU $GPU ว่างแล้วหลัง --force"; exit 0; fi
fi
echo "[stop_replica] GPU $GPU ยังไม่ว่าง · ห้ามเปิด replica ใหม่บน GPU นี้จนกว่าจะว่าง (ลอง --force)" >&2
exit 1
