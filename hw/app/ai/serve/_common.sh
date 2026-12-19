#!/usr/bin/env bash
# ฟังก์ชันร่วมของ start_c*.sh · stop_replica.sh · run_load.sh · เปิด vLLM 1 replica ต่อ GPU (bind 127.0.0.1 เท่านั้น)
HW_DIR="${HW_DIR:-/root/hw}"
ADAPTER="${ADAPTER:-$HW_DIR/adapter}"
LORA_RANK="${LORA_RANK:-16}"          # ต้อง >= lora_rank ใน train-config.json
SEED=2029947805
# ล็อกและ pid ของ vLLM อยู่นอก results/ (ไม่ต้องให้ recorder hash · ไม่ส่ง) · failover.py อ่าน pid จากที่เดียวกัน
LOG_DIR="${LOG_DIR:-$HW_DIR/logs}"
MODEL="Qwen/Qwen3-VL-2B-Instruct"
VLLM_EXTRA_ARGS="${VLLM_EXTRA_ARGS:-}"  # เช่น "--enforce-eager" ถ้า cuda graph มีปัญหา (ต้องรายงานใน SERVING.md)

# port → GPU (ตาราง 2 แทร็ก: 8001 = กลุ่ม GPU 0 · 8002 = กลุ่ม GPU 1)
gpu_of_port() {
  case "$1" in 8001) echo 0 ;; 8002) echo 1 ;; *) echo "port $1 ไม่อยู่ในตาราง (8001|8002)" >&2; return 2 ;; esac
}

# start_replica <gpu> <port> <max_num_seqs>
# setsid → replica อยู่ใน process group ของตัวเอง (pgid = pid) · stop_replica.sh ฆ่าทั้งกลุ่มรวม VLLM::EngineCore
start_replica() {
  local gpu="$1" port="$2" seqs="$3"
  mkdir -p "$LOG_DIR"
  if curl -sf "http://127.0.0.1:$port/v1/models" >/dev/null 2>&1; then
    echo "port $port มี server ตอบอยู่แล้ว · หยุดก่อนด้วย ai/serve/stop_replica.sh $port" >&2; return 1
  fi
  # shellcheck disable=SC2086
  CUDA_VISIBLE_DEVICES="$gpu" setsid nohup vllm serve "$MODEL" \
    --host 127.0.0.1 --port "$port" \
    --enable-lora --lora-modules "receiptrush=$ADAPTER" --max-lora-rank "$LORA_RANK" \
    --max-num-seqs "$seqs" --gpu-memory-utilization 0.90 \
    --max-model-len 4096 --limit-mm-per-prompt '{"image": 1}' --seed "$SEED" $VLLM_EXTRA_ARGS \
    >> "$LOG_DIR/vllm_$port.log" 2>&1 < /dev/null &
  echo $! > "$LOG_DIR/vllm_$port.pid"
  echo "$seqs" > "$LOG_DIR/vllm_$port.seqs"
  echo "vLLM GPU$gpu port $port max-num-seqs $seqs pid $(cat "$LOG_DIR/vllm_$port.pid") · log $LOG_DIR/vllm_$port.log"
}

# wait_ready <port...>
wait_ready() {
  local p t
  for p in "$@"; do
    for t in $(seq 1 180); do
      curl -sf "http://127.0.0.1:$p/v1/models" >/dev/null && { echo "port $p ready"; continue 2; }
      sleep 5
    done
    echo "port $p ไม่พร้อมใน 15 นาที ดู $LOG_DIR/vllm_$p.log" >&2; return 1
  done
}

# gpu_mem_mb <gpu> → หน่วยความจำที่ใช้ (MiB) ของ GPU นั้น
gpu_mem_mb() {
  nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits -i "$1" | head -1 | tr -dc '0-9'
}

# set_phase <phase> → ~/hw/PHASE (recorder อ่าน) + บันทึกเวลาไว้ที่ $LOG_DIR/phases.log (นอก results/)
set_phase() {
  case "$1" in setup|train|eval|serve|load|failover|teardown) ;; *) echo "phase ไม่ถูก: $1" >&2; return 2 ;; esac
  mkdir -p "$HW_DIR" "$LOG_DIR"
  echo "$1" > "$HW_DIR/PHASE"
  echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $1" >> "$LOG_DIR/phases.log"
  echo "[phase] $(date -u +%H:%M:%SZ) → $1"
}
