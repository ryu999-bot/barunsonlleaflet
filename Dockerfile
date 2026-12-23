FROM node:22-alpine AS deps
WORKDIR /app
COPY package*.json ./
RUN if [ -f package-lock.json ]; then npm ci; else npm install; fi

FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN mkdir -p public
RUN npx prisma generate 2>/dev/null || true
ENV NEXT_PUBLIC_BASE_PATH=/c/barunsonlleaflet
RUN npm run build
RUN mkdir -p /prisma-runtime && if [ -f prisma/schema.prisma ]; then cp -r prisma /prisma-runtime/ && cp package.json /prisma-runtime/ && cd /prisma-runtime && npm install prisma --no-save 2>/dev/null; fi

FROM node:22-alpine
WORKDIR /app
COPY --chown=node:node --from=builder /app/.next/standalone ./
COPY --chown=node:node --from=builder /app/.next/static ./.next/static
COPY --chown=node:node --from=builder /app/public ./public
COPY --from=builder /prisma-runtime /prisma-runtime
# 웹앱 주소는 공개돼도 SUBMIT_TOKEN 없이는 쓸 수 없음. 토큰(GOOGLE_APPS_SCRIPT_TOKEN)은 배포 도구 환경변수로만 주입
ENV GOOGLE_APPS_SCRIPT_URL=https://script.google.com/macros/s/AKfycbzRDL_v4ufDXOr6G5P47aIBIG3qRoqAVM3kWQH5FYtdsYJ6TsjUcB-fcikOvMuEvJer/exec
USER node
EXPOSE 3000
CMD if [ -f /prisma-runtime/prisma/schema.prisma ]; then cd /prisma-runtime; DB_URL="${DATABASE_URL:-file:/app/data/database.db}"; sed -i '/^\s*url\s*=/d' prisma/schema.prisma; npx prisma db push --url "$DB_URL" --accept-data-loss 2>/dev/null || true; if [ -f prisma/seed.sql ]; then apk add --no-cache sqlite 2>/dev/null; sqlite3 "$(echo $DB_URL | sed s/file://)" < prisma/seed.sql 2>/dev/null || true; fi; cd /app; fi && node server.js
