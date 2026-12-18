import { prisma, withTx } from "@/lib/db";
import { logger } from "@/lib/logger";
import { inQuietHours, quietEnd } from "../whatsapp/quiet";
import { pushConfig, type PushConfig } from "./config";

/**
 * DECISIONS 94: the notifications worker sends phone notifications. A row is sent to every active
 * device of its person; quiet hours hold the non-urgent ones until they end (like WhatsApp). A
 * device the push service says is gone (404 / 410) is disabled, never deleted. Other failures
 * retry with backoff; a person with no device left gets SKIPPED.
 */
export interface PushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}
export interface PushTarget {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export type PushSendResult = { ok: true } | { ok: false; gone: boolean; status?: number; message: string };
export interface PushSender {
  send(target: PushTarget, payload: PushPayload, opts: { urgent: boolean }): Promise<PushSendResult>;
}

export const PUSH_CLAIM_LIMIT = 50;
export const PUSH_MAX_ATTEMPTS = 5;
const BACKOFF_S = [30, 120, 600, 1800];
const STALE_CLAIM_MS = 5 * 60_000;
/** A device that failed this many times in a row (not "gone") is disabled. */
export const DEVICE_MAX_FAILURES = 20;

export function payloadOf(d: { id: string; title: string; body: string; link: string }): PushPayload {
  return { title: d.title, body: d.body, url: d.link, tag: d.id };
}

/** Web Push through the `web-push` library with the VAPID keys. */
export class WebPushSender implements PushSender {
  constructor(private cfg: PushConfig) {}
  async send(target: PushTarget, payload: PushPayload, opts: { urgent: boolean }): Promise<PushSendResult> {
    const m = await import("web-push");
    const webpush = (m as unknown as { default?: typeof m }).default ?? m;
    try {
      await webpush.sendNotification(target, JSON.stringify(payload), {
        vapidDetails: { subject: this.cfg.subject!, publicKey: this.cfg.publicKey!, privateKey: this.cfg.privateKey! },
        TTL: 24 * 3600,
        urgency: opts.urgent ? "high" : "normal",
        timeout: 15_000,
      });
      return { ok: true };
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      return { ok: false, gone: status === 404 || status === 410, status, message: String((e as Error).message ?? e).slice(0, 300) };
    }
  }
}

export async function pushTick(sender: PushSender, now = new Date(), cfg: PushConfig = pushConfig(), userIds?: string[]) {
  const total = { claimed: 0, sent: 0, retry: 0, failed: 0, skipped: 0, deferred: 0 };
  if (!cfg.ready) return total;
  for (let round = 0; round < 10; round++) {
    const due = await withTx(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM push_deliveries
         WHERE status = 'PENDING' AND next_attempt_at <= ${now.toISOString()}::timestamptz
           AND (claimed_at IS NULL OR claimed_at < ${new Date(now.getTime() - STALE_CLAIM_MS).toISOString()}::timestamptz)
           AND (${userIds ?? null}::uuid[] IS NULL OR user_id = ANY(${userIds ?? null}::uuid[]))
         ORDER BY urgent DESC, created_at, id
         LIMIT ${PUSH_CLAIM_LIMIT}
         FOR UPDATE SKIP LOCKED`;
      if (!rows.length) return [];
      await tx.pushDelivery.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { claimedAt: now } });
      return tx.pushDelivery.findMany({ where: { id: { in: rows.map((r) => r.id) } } });
    });
    total.claimed += due.length;
    const quiet = inQuietHours(now, cfg.quietHours);
    for (const d of due) {
      if (!d.urgent && quiet) {
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { nextAttemptAt: quietEnd(now, cfg.quietHours), claimedAt: null } });
        total.deferred++;
        continue;
      }
      const devices = await prisma.pushSubscription.findMany({ where: { userId: d.userId, disabledAt: null } });
      const user = await prisma.user.findUnique({ where: { id: d.userId }, select: { isActive: true } });
      if (!user?.isActive || !devices.length) {
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", skipReason: !user?.isActive ? "user_inactive" : "no_device", claimedAt: null } });
        total.skipped++;
        continue;
      }
      let ok = 0;
      let lastError: string | null = null;
      let retryable = 0;
      for (const s of devices) {
        const r = await sender.send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payloadOf(d), { urgent: d.urgent });
        if (r.ok) {
          ok++;
          await prisma.pushSubscription.update({ where: { id: s.id }, data: { lastSuccessAt: now, failures: 0 } });
        } else if (r.gone) {
          await prisma.pushSubscription.update({ where: { id: s.id }, data: { disabledAt: now, disabledReason: `gone_${r.status}` } });
          lastError = `device gone (${r.status})`;
        } else {
          retryable++;
          lastError = r.message;
          const failures = s.failures + 1;
          await prisma.pushSubscription.update({
            where: { id: s.id },
            data: { failures, ...(failures >= DEVICE_MAX_FAILURES ? { disabledAt: now, disabledReason: "too_many_failures" } : {}) },
          });
        }
      }
      if (ok) {
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { status: "SENT", sentAt: now, devices: ok, attempts: d.attempts + 1, error: lastError, claimedAt: null } });
        total.sent++;
      } else if (retryable && d.attempts + 1 < PUSH_MAX_ATTEMPTS) {
        const wait = BACKOFF_S[Math.min(d.attempts, BACKOFF_S.length - 1)]!;
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { attempts: d.attempts + 1, nextAttemptAt: new Date(now.getTime() + wait * 1000), error: lastError, claimedAt: null } });
        total.retry++;
      } else if (retryable) {
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { status: "FAILED", attempts: d.attempts + 1, error: lastError, claimedAt: null } });
        total.failed++;
      } else {
        await prisma.pushDelivery.update({ where: { id: d.id }, data: { status: "SKIPPED", skipReason: "no_device", attempts: d.attempts + 1, error: lastError, claimedAt: null } });
        total.skipped++;
      }
    }
    if (due.length < PUSH_CLAIM_LIMIT) break;
  }
  if (total.failed) logger.warn({ ...total }, "push: some notifications failed");
  return total;
}
