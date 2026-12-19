#!/usr/bin/env bash
# c2: 1 replica บน GPU 0 · --max-num-seqs 256 (ใช้ nginx_c2.conf)
# ใช้ตอนเปิดเองเท่านั้น · ลำดับจริงบนเครื่องที่เช่าใช้ run_load.sh (หยุด 8001 ด้วย stop_replica.sh ก่อน และเปิด 8002 ค้างไว้ให้ GPU 1 ≥ 500 MB ช่วง load · K4)
set -euo pipefail
. "$(dirname "$0")/_common.sh"
start_replica 0 8001 256
wait_ready 8001
