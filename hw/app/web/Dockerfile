FROM node:22-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm install
COPY . .
ENV DISPATCHER_ENABLED=0 NEXT_TELEMETRY_DISABLED=1
RUN npm run build
# sharp (ย่อภาพก่อนส่งให้โมเดลในโหมด GPU): output standalone ของ Next ไม่ trace dynamic import ของ dispatcher
# จึงไม่มี sharp ใน .next/standalone · ติดตั้ง sharp รุ่นเดียวกับ lockfile แยกไว้ แล้ววางเป็น node_modules/sharp
# (dependency ของ sharp อยู่ใน node_modules/sharp/node_modules · ไม่ทับแพ็กเกจของ Next)
# ถ้าติดตั้งไม่ได้ build ยังผ่าน (โหมดจำลองไม่ใช้ sharp) และ dispatcher เตือนใน log ว่าส่งภาพต้นฉบับ
RUN mkdir -p /opt/sharp-out/sharp && \
    ( set -e; V=$(node -p "require('/app/node_modules/sharp/package.json').version"); \
      mkdir -p /opt/sharp-build && cd /opt/sharp-build && npm init -y >/dev/null && \
      npm install --omit=dev --no-audit --no-fund --prefer-offline "sharp@$V" >/dev/null && \
      rm -rf /opt/sharp-out/sharp && mv node_modules/sharp /opt/sharp-out/sharp && \
      mv node_modules /opt/sharp-out/sharp/node_modules && \
      node -e "require('/opt/sharp-out/sharp')({create:{width:4,height:4,channels:3,background:'#fff'}}).jpeg({quality:90}).toBuffer().then(b=>console.log('sharp ok', b.length))" \
    ) || echo "WARNING: sharp could not be installed; GPU mode will send original images"

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY --from=build /opt/sharp-out/sharp ./node_modules/sharp
EXPOSE 3000
CMD ["node", "server.js"]
