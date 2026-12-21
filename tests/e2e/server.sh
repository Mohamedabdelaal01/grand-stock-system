#!/usr/bin/env bash
# Fresh e2e database with demo data, then the standalone production server.
set -euo pipefail
cd "$(dirname "$0")/../.."
PORT="${E2E_PORT:-3200}"
BASE="${E2E_DATABASE_BASE:-postgresql://grand:grand@localhost:5432}"
DB="${E2E_DATABASE_NAME:-grand_e2e}"
export DATABASE_URL="$BASE/$DB"
export SESSION_SECRET="${SESSION_SECRET:-e2e-secret-e2e-secret-e2e-secret-e2e}"
export STORAGE_DRIVER=local
export STORAGE_LOCAL_DIR="${E2E_STORAGE_DIR:-/tmp/grand-e2e-storage}"
export APP_URL="http://127.0.0.1:$PORT"
export TZ=Africa/Cairo
export ADMIN_NAME="أدمن" ADMIN_PHONE="01099999999" ADMIN_PASSWORD="Admin@2026" SEED_DEMO=true
# WhatsApp with the log driver: deliveries are queued and checked, nothing leaves the machine.
export WHATSAPP_ENABLED=true WHATSAPP_DRIVER=log
# Demo role switcher: the "nour" tester can act as any user (lib/auth/switch.ts).
export ROLE_SWITCH_USERS=nour
export TIME_MACHINE=on

rm -rf "$STORAGE_LOCAL_DIR"
psql "$BASE/postgres" -tAc "SELECT 1 FROM pg_database WHERE datname='$DB'" | grep -q 1 || psql "$BASE/postgres" -c "CREATE DATABASE \"$DB\"" >/dev/null
psql "$DATABASE_URL" -q -c "DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;" >/dev/null
npx prisma migrate deploy >/dev/null
# Far contracts off (the specs register contracts weeks out and expect holds); far.spec turns it on from the admin page.
psql "$DATABASE_URL" -q -c "INSERT INTO app_settings (key, value) VALUES ('farContractDays', '0'::jsonb)" >/dev/null
# The specs scan QR labels and serials; no-labels.spec turns the switch off and back on (DECISIONS 105).
psql "$DATABASE_URL" -q -c "INSERT INTO app_settings (key, value) VALUES ('labelsEnabled', 'true'::jsonb)" >/dev/null
npx tsx prisma/seed.ts

if [ ! -f .next/standalone/server.js ]; then echo "run pnpm build first" >&2; exit 1; fi
rm -rf .next/standalone/public .next/standalone/.next/static
cp -r public .next/standalone/public
cp -r .next/static .next/standalone/.next/static
cd .next/standalone
NODE_ENV=production PORT="$PORT" HOSTNAME=127.0.0.1 exec node server.js
