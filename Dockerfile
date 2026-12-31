# Multi-stage build for Thai Song Race (single-port Node + React + ffmpeg)
FROM node:24-bookworm-slim AS builder

WORKDIR /app

COPY package.json package-lock.json* ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm install

COPY shared/ shared/
COPY server/ server/
COPY client/ client/

RUN npm run build

FROM node:24-bookworm-slim AS runner

RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg curl \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=3000
ENV LIBRARY_DIR=/app/library
ENV DATA_DIR=/app/data

COPY package.json package-lock.json* ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/

RUN npm install --omit=dev

COPY --from=builder /app/shared/dist shared/dist
COPY --from=builder /app/server/dist server/dist
COPY --from=builder /app/server/catalog-seed.json server/catalog-seed.json
COPY --from=builder /app/client/dist client/dist

RUN mkdir -p /app/library /app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

CMD ["node", "server/dist/index.js"]
