# syntax=docker/dockerfile:1.7
# One image for every Railway service: the web app, the two cron jobs and the pre-deploy step.
#   web:          node .next/standalone/server.js   (default CMD)
#   pre-deploy:   pnpm db:deploy
#   cron:         pnpm job:housekeeping  /  pnpm job:backup

ARG NODE_IMAGE=node:24-bookworm-slim
FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH TZ=Africa/Cairo NEXT_TELEMETRY_DISABLED=1 \
    COREPACK_HOME=/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# pnpm is fetched once here (same version as package.json "packageManager"), never at runtime.
RUN corepack enable && corepack prepare pnpm@10.34.10 --activate && chmod -R a+rX /corepack

# pg_dump/pg_restore 16–18 side by side (the backup picks the server's major version) and age.
FROM base AS os
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl gnupg age tzdata \
 && install -d /usr/share/postgresql-common/pgdg \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc \
 && echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends postgresql-client-16 postgresql-client-17 postgresql-client-18 \
 && apt-get purge -y gnupg && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

FROM os AS deps
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml prisma.config.ts ./
COPY prisma ./prisma
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY . .
# `prisma version` downloads the schema engine that `prisma migrate deploy` needs at pre-deploy
# time; the runtime user cannot write into node_modules.
RUN pnpm build \
 && pnpm exec prisma version \
 && cp -r public .next/standalone/public \
 && cp -r .next/static .next/standalone/.next/static

FROM os AS runner
WORKDIR /app
ENV NODE_ENV=production PORT=3000 HOSTNAME=0.0.0.0
# Full node_modules + sources are kept so jobs, migrations and the restore tool run with tsx.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml /app/tsconfig.json /app/prisma.config.ts ./
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/lib ./lib
COPY --from=build /app/domain ./domain
COPY --from=build /app/config ./config
COPY --from=build /app/jobs ./jobs
COPY --from=build /app/scripts ./scripts
COPY --from=build /app/.next/standalone ./.next/standalone
# Next writes optimized images to .next/cache at runtime; the app user must own it.
RUN useradd --create-home --uid 1001 app \
 && mkdir -p /app/storage /app/.next/standalone/.next/cache \
 && chown -R app /app/storage /app/.next/standalone/.next/cache
USER app
EXPOSE 3000
CMD ["node", ".next/standalone/server.js"]
