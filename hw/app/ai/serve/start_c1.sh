#!/usr/bin/env bash
# c1: 1 replica บน GPU 0 · --max-num-seqs 1 (ใช้ nginx_c1.conf)
set -euo pipefail
. "$(dirname "$0")/_common.sh"
start_replica 0 8001 1
wait_ready 8001
