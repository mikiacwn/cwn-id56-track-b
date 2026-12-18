#!/usr/bin/env bash
# ติดตั้งและเปิด NGINX โหมด GPU: install_nginx.sh [c1|c2|c3]   (ค่าเริ่มต้น c3)
# ต้องมี AI_API_KEY ใน env เพื่อสร้าง /etc/nginx/api_key.map (ไม่ commit)
set -euo pipefail
VARIANT="${1:-c3}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SRC="$HERE/../../nginx/gpu"
case "$VARIANT" in
  c1) CONF="$SRC/nginx_c1.conf" ;;
  c2) CONF="$SRC/nginx_c2.conf" ;;
  c3) CONF="$SRC/nginx.conf" ;;
  *) echo "usage: $0 [c1|c2|c3]" >&2; exit 2 ;;
esac
: "${AI_API_KEY:?ต้องตั้ง AI_API_KEY}"
command -v nginx >/dev/null || { apt-get update -y && apt-get install -y nginx; }
mkdir -p /root/hw/results/serving
umask 077
printf '"Bearer %s" 1;\n' "$AI_API_KEY" > /etc/nginx/api_key.map
umask 022
cp "$CONF" /etc/nginx/nginx.conf
nginx -t
if pgrep -x nginx >/dev/null; then nginx -s reload; else nginx; fi
echo "nginx $VARIANT พร้อมที่ :8080"
