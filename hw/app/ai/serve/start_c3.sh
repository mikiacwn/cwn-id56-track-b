#!/usr/bin/env bash
# c3: 2 replica (GPU 0 → 8001 · GPU 1 → 8002) · --max-num-seqs 256 (ใช้ nginx.conf)
set -euo pipefail
. "$(dirname "$0")/_common.sh"
start_replica 0 8001 256
start_replica 1 8002 256
wait_ready 8001 8002
