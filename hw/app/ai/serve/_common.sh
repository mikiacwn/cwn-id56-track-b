#!/usr/bin/env bash
# ฟังก์ชันร่วมของ start_c*.sh · เปิด vLLM 1 replica ต่อ GPU (bind 127.0.0.1 เท่านั้น)
HW_DIR="${HW_DIR:-/root/hw}"
ADAPTER="${ADAPTER:-$HW_DIR/adapter}"
LORA_RANK="${LORA_RANK:-16}"          # ต้อง >= lora_rank ใน train-config.json
SEED=2029947805
LOG_DIR="${LOG_DIR:-$HW_DIR/results/serving}"
MODEL="Qwen/Qwen3-VL-2B-Instruct"

# start_replica <gpu> <port> <max_num_seqs>
start_replica() {
  local gpu="$1" port="$2" seqs="$3"
  mkdir -p "$LOG_DIR"
  CUDA_VISIBLE_DEVICES="$gpu" nohup vllm serve "$MODEL" \
    --host 127.0.0.1 --port "$port" \
    --enable-lora --lora-modules "receiptrush=$ADAPTER" --max-lora-rank "$LORA_RANK" \
    --max-num-seqs "$seqs" --gpu-memory-utilization 0.90 \
    --max-model-len 4096 --limit-mm-per-prompt '{"image": 1}' --seed "$SEED" \
    > "$LOG_DIR/vllm_$port.log" 2>&1 &
  echo $! > "$LOG_DIR/vllm_$port.pid"
  echo "vLLM GPU$gpu port $port max-num-seqs $seqs pid $(cat "$LOG_DIR/vllm_$port.pid")"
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
