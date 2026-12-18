#!/usr/bin/env bash
# c2: 1 replica บน GPU 0 · --max-num-seqs 256 (ใช้ nginx_c2.conf)
set -euo pipefail
. "$(dirname "$0")/_common.sh"
start_replica 0 8001 256
wait_ready 8001
