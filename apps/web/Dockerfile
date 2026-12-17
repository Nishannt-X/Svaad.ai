# Svaad web app (Next.js standalone server). Build from the repo root:
#   docker build -f apps/web/Dockerfile -t svaad-web .
# NEXT_PUBLIC_SVAAD_API_URL=self: the API is served from the same origin
# (CloudFront sends /v1/* to the realtime service, everything else here).
FROM oven/bun:1-debian AS build
COPY --from=node:22-slim /usr/local/bin/node /usr/local/bin/node
WORKDIR /repo
COPY packages/contracts packages/contracts
COPY apps/web/package.json apps/web/bun.lock apps/web/
RUN cd apps/web && bun install --frozen-lockfile
COPY apps/web apps/web
ARG NEXT_PUBLIC_SVAAD_API_URL=self
ENV NEXT_PUBLIC_SVAAD_API_URL=$NEXT_PUBLIC_SVAAD_API_URL NEXT_TELEMETRY_DISABLED=1
RUN cd apps/web && bun run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0 NEXT_TELEMETRY_DISABLED=1
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
EXPOSE 3000
USER node
CMD ["node", "apps/web/server.js"]
