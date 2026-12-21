/**
 * Always-on Railway service "notifications-worker": pnpm worker:notifications
 * LISTENs on "whatsapp_outbox" (NOTIFY fires after the creating transaction commits) and also
 * polls every 5 s, so a missed NOTIFY only delays a message by a few seconds. It also sends the
 * phone notifications (Web Push, DECISIONS 94) whenever the VAPID keys are set, WhatsApp or not.
 */
import "dotenv/config";
import { Client } from "pg";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { assertWaBootConfig, waConfig } from "@/domain/notifications/whatsapp/config";
import { makeDriver } from "@/domain/notifications/whatsapp/driver";
import { checkHealth, heartbeat, queueDailySummary, tick } from "@/domain/notifications/whatsapp/worker";
import { pushConfig } from "@/domain/notifications/push/config";
import { pushTick, WebPushSender } from "@/domain/notifications/push/worker";
import { installClock, syncClock } from "@/domain/core/clock";

// The demo's «آلة الزمن» (TIME_MACHINE=on, never on the production domain).
if (installClock()) void syncClock(prisma);

const POLL_MS = 5_000;
const BEAT_MS = 30_000;
const MINUTE_MS = 60_000;
const DEBOUNCE_MS = 1_500;

assertWaBootConfig(process.env);
const cfg = waConfig();
const driver = makeDriver(cfg);
const push = pushConfig();
const pushSender = new WebPushSender(push);
const startedAt = new Date().toISOString();
let stopping = false;
let running = false;
let again = false;
let processed = 0;
let lastError: string | null = null;
let listener: Client | null = null;
const timers: NodeJS.Timeout[] = [];

async function runTick() {
  if (stopping) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      if (push.ready) {
        const p = await pushTick(pushSender, new Date(), push);
        processed += p.claimed;
        if (p.claimed) logger.info({ ...p }, "push tick");
      }
      if (!cfg.enabled) continue;
      const r = await tick(driver, new Date(), cfg);
      processed += r.claimed;
      if (r.claimed) logger.info({ ...r }, "whatsapp tick");
    } while (again && !stopping);
    lastError = null;
  } catch (e) {
    lastError = (e as Error).message;
    logger.error({ err: e }, "whatsapp tick failed");
  } finally {
    running = false;
  }
}

async function beat() {
  try {
    await heartbeat({ driver: driver.name, enabled: cfg.enabled, pid: process.pid, startedAt, processed, lastError, listening: !!listener });
  } catch (e) {
    logger.error({ err: e }, "heartbeat failed");
  }
}

async function everyMinute() {
  if (!cfg.enabled || stopping) return;
  try {
    const n = await queueDailySummary(new Date(), cfg);
    if (n) {
      logger.info({ queued: n }, "daily summary queued");
      void runTick();
    }
    await checkHealth(new Date(), cfg);
  } catch (e) {
    logger.error({ err: e }, "summary/health check failed");
  }
}

async function listen(attempt = 0): Promise<void> {
  if (stopping) return;
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  try {
    await client.connect();
    await client.query("LISTEN whatsapp_outbox");
    listener = client;
    let pending: NodeJS.Timeout | null = null;
    client.on("notification", () => {
      // Debounce so a burst from one transaction is claimed together (and can be coalesced).
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        void runTick();
      }, DEBOUNCE_MS);
    });
    const retry = (err?: unknown) => {
      if (stopping) return;
      logger.warn({ err }, "whatsapp listener disconnected, reconnecting");
      listener = null;
      client.removeAllListeners();
      client.end().catch(() => undefined);
      setTimeout(() => void listen(0), 2000);
    };
    client.on("error", retry);
    client.on("end", () => retry());
  } catch (err) {
    logger.error({ err }, "whatsapp listener failed to connect");
    setTimeout(() => void listen(attempt + 1), Math.min(30_000, 1000 * 2 ** attempt));
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal }, "notifications worker stopping");
  timers.forEach(clearInterval);
  const deadline = Date.now() + 20_000;
  while (running && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  await listener?.end().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

logger.info({ driver: driver.name, enabled: cfg.enabled, push: push.ready }, cfg.enabled || push.ready ? "notifications worker started" : "notifications worker started (no WhatsApp, no push keys: heartbeat only)");
void listen();
void beat();
void runTick();
void everyMinute();
timers.push(setInterval(() => void runTick(), POLL_MS));
timers.push(setInterval(() => void beat(), BEAT_MS));
timers.push(setInterval(() => void everyMinute(), MINUTE_MS));
