# Svaad realtime service (REST + WebSocket). Build from the repo root:
#   docker build -f services/realtime/Dockerfile -t svaad-realtime .
FROM oven/bun:1-debian
RUN apt-get update \
 && apt-get install -y --no-install-recommends chromium ca-certificates \
 && rm -rf /var/lib/apt/lists/*
ENV CHROME_PATH=/usr/bin/chromium NODE_ENV=production PORT=8787 HOST=0.0.0.0
WORKDIR /app
COPY packages/contracts packages/contracts
COPY services/realtime/package.json services/realtime/bun.lock services/realtime/
RUN cd services/realtime && bun install --production --frozen-lockfile
COPY services/realtime services/realtime
WORKDIR /app/services/realtime
EXPOSE 8787
USER bun
CMD ["bun", "src/server.ts"]
