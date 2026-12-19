#!/usr/bin/env bash
# ติดตั้งและเปิด/สลับ NGINX โหมด GPU: install_nginx.sh [c1|c2|c3]   (ค่าเริ่มต้น c3)
# ต้องมี AI_API_KEY ใน env เพื่อสร้าง /etc/nginx/api_key.map (ไม่ commit · สิทธิ์ 600)
# conf ทั้ง 3 แบบเขียนล็อกที่ /root/hw/results/serving/ (ไฟล์เดียวต่อเนื่อง · สลับแบบด้วย reload ไม่ตัดไฟล์)
# และคำขอที่ถูกปฏิเสธที่ /root/hw/logs/nginx_rejected.log (นอก results/)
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
if [ "${HW_DIR:-/root/hw}" != "/root/hw" ]; then
  echo "conf เขียนล็อกที่ /root/hw/... ตายตัว แต่ HW_DIR=$HW_DIR" >&2; exit 2
fi
command -v nginx >/dev/null || { apt-get update -y && DEBIAN_FRONTEND=noninteractive apt-get install -y nginx; }
mkdir -p /root/hw/results/serving /root/hw/logs
# C3: nginx.conf · nginx_c1.conf · nginx_c2.conf ต้องอยู่ใน results/serving/ ตั้งแต่บนเครื่องที่เช่า (ให้ sha256 อยู่ใน heartbeat)
for f in nginx.conf nginx_c1.conf nginx_c2.conf; do
  cmp -s "$SRC/$f" "/root/hw/results/serving/$f" || cp "$SRC/$f" "/root/hw/results/serving/$f"
done
umask 077
printf '"Bearer %s" 1;\n' "$AI_API_KEY" > /etc/nginx/api_key.map
umask 022
cp "$CONF" /etc/nginx/nginx.conf
nginx -t
if pgrep -x nginx >/dev/null; then nginx -s reload; else nginx; fi
sleep 1
code=$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/lb/health || true)
echo "nginx $VARIANT พร้อมที่ :8080 (/lb/health → $code)"
