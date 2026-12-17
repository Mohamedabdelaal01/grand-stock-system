import { randomUUID } from "node:crypto";
import { prisma, withTx, type Tx } from "@/lib/db";
import { logger } from "@/lib/logger";
import { normalizeWaPhone } from "@/lib/notifications/whatsapp/phone";
import { sanitizeParam } from "@/lib/notifications/whatsapp/lint";
import { TEMPLATES, type TemplateName } from "@/lib/notifications/whatsapp/templates";
import { ceoAndAdmins } from "@/domain/core/notify";
import { defaultOn, eventDef, type EventKey } from "../catalog";
import { notify } from "../notify";
import { cairoDay } from "../facts";
import { waConfig, type WaConfig } from "./config";
import { backoffAfter, classifyError, errorLabelAr } from "./errors";
import { cairoDate, cairoMonthStart, cairoParts, cairoWallToUtc, inQuietHours, quietEnd, summaryDue } from "./quiet";
import type { WhatsAppDriver } from "./driver";

/**
 * Follow-up 02, Section 6: the outbox worker. Each tick claims due rows with
 * FOR UPDATE SKIP LOCKED (so two workers never take the same row), decides in the same
 * transaction what happens to each (skip / defer / group / send), then sends outside it.
 *
 * Order per row: user still opted in → valid phone → monthly budget → quiet hours →
 * template approved (cloud driver) → coalescing → send.
 */
export const CLAIM_LIMIT = 20;
export const STALE_SENDING_MS = 5 * 60_000;
export const TEMPLATE_WAIT_MS = 24 * 3600_000;
export const TEMPLATE_RETRY_MS = 10 * 60_000;
export const WORKER_NAME = "notifications";
const SENT_STATUSES = ["SENDING", "SENT", "DELIVERED", "READ"] as const;
const NO_COALESCE = new Set<string>(["grand_batch_v1", "grand_daily_summary_v1", "grand_test_v1"]);

export interface ToSend {
  id: string;
  toPhone: string;
  templateName: string;
  templateLang: string;
  params: string[];
  buttonPath: string;
  attempts: number;
}

interface DueRow {
  id: string;
  user_id: string;
  event_type: string;
  template_name: string;
  template_lang: string;
  params: unknown;
  button_path: string;
  urgent: boolean;
  status: string;
  attempts: number;
  created_at: Date;
}

/** Messages counted against WHATSAPP_MONTHLY_LIMIT this Cairo month. */
export async function monthUsage(db: Tx | typeof prisma, now: Date): Promise<number> {
  return db.whatsappDelivery.count({ where: { status: { in: [...SENT_STATUSES] }, sentAt: { gte: cairoMonthStart(now) } } });
}

export interface Claim {
  /** Rows to send now. */
  toSend: ToSend[];
  /** Rows taken from the queue (sent, skipped, deferred or grouped). */
  fetched: number;
}

/** `userIds` limits a pass to some people (tests, and a future "send now" for one person). */
export async function claimDue(now: Date, cfg: WaConfig = waConfig(), limit = CLAIM_LIMIT, userIds?: string[]): Promise<Claim> {
  return withTx(async (tx) => {
    // A worker that died mid-send leaves SENDING rows behind; give them back.
    await tx.whatsappDelivery.updateMany({
      where: { status: "SENDING", claimedAt: { lt: new Date(now.getTime() - STALE_SENDING_MS) }, ...(userIds ? { userId: { in: userIds } } : {}) },
      data: { status: "PENDING", claimedAt: null },
    });
    const due = await tx.$queryRaw<DueRow[]>`
      SELECT id, user_id, event_type, template_name, template_lang, params, button_path, urgent, status::text AS status, attempts, created_at
        FROM whatsapp_deliveries
       WHERE status IN ('PENDING', 'DEFERRED') AND next_attempt_at <= ${now.toISOString()}::timestamptz
         AND (${userIds ?? null}::uuid[] IS NULL OR user_id = ANY(${userIds ?? null}::uuid[]))
       ORDER BY urgent DESC, created_at, id
       LIMIT ${limit}
       FOR UPDATE SKIP LOCKED`;
    if (!due.length) return { toSend: [], fetched: 0 };

    const users = new Map(
      (
        await tx.user.findMany({
          where: { id: { in: [...new Set(due.map((d) => d.user_id))] } },
          select: { id: true, phone: true, whatsappPhone: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: true, isActive: true },
        })
      ).map((u) => [u.id, u]),
    );
    const templates = new Map(
      (await tx.whatsappTemplate.findMany({ where: { name: { in: [...new Set(due.map((d) => d.template_name))] } }, select: { name: true, status: true } })).map((t) => [
        t.name,
        t.status,
      ]),
    );
    let used = await monthUsage(tx, now);
    const quiet = inQuietHours(now, cfg.quietHours);

    const skip = (id: string, reason: string) => tx.whatsappDelivery.update({ where: { id }, data: { status: "SKIPPED", skipReason: reason, claimedAt: null } });
    const ready: (DueRow & { toPhone: string })[] = [];

    for (const d of due) {
      const u = users.get(d.user_id);
      if (!u || !u.isActive) {
        await skip(d.id, "user_inactive");
        continue;
      }
      if (!u.whatsappAllowed) {
        await skip(d.id, "not_allowed");
        continue;
      }
      if (!u.whatsappOptIn || u.whatsappOptOutAt) {
        await skip(d.id, "opted_out");
        continue;
      }
      const toPhone = normalizeWaPhone(u.whatsappPhone ?? u.phone);
      if (!toPhone) {
        await skip(d.id, "invalid_phone");
        continue;
      }
      if (!d.urgent && used >= cfg.monthlyLimit) {
        await skip(d.id, "monthly_limit");
        continue;
      }
      if (!d.urgent && quiet) {
        await tx.whatsappDelivery.update({ where: { id: d.id }, data: { status: "DEFERRED", nextAttemptAt: quietEnd(now, cfg.quietHours), claimedAt: null } });
        continue;
      }
      if (cfg.driver === "cloud" && templates.get(d.template_name) !== "APPROVED") {
        if (now.getTime() - d.created_at.getTime() >= TEMPLATE_WAIT_MS) await skip(d.id, "template_not_approved");
        else
          await tx.whatsappDelivery.update({
            where: { id: d.id },
            data: { status: "PENDING", skipReason: "template_not_approved", nextAttemptAt: new Date(now.getTime() + TEMPLATE_RETRY_MS), claimedAt: null },
          });
        continue;
      }
      ready.push({ ...d, toPhone });
    }

    // Coalescing: a burst of the same event for the same person becomes one "batch" message.
    const groups = new Map<string, (DueRow & { toPhone: string })[]>();
    for (const r of ready) {
      if (r.urgent || NO_COALESCE.has(r.template_name)) continue;
      const k = `${r.user_id}|${r.event_type}`;
      groups.set(k, [...(groups.get(k) ?? []), r]);
    }
    const grouped = new Set<string>();
    const out: ToSend[] = [];
    for (const rows of groups.values()) {
      if (rows.length < 2) continue;
      const first = rows[0]!;
      let burst = rows.length;
      if (burst < cfg.coalesceMinEvents) {
        // Rows already sent in the window count toward the burst.
        burst += await tx.whatsappDelivery.count({
          where: {
            userId: first.user_id,
            eventType: first.event_type,
            id: { notIn: rows.map((r) => r.id) },
            createdAt: { gte: new Date(now.getTime() - cfg.coalesceWindowSeconds * 1000) },
          },
        });
      }
      if (burst < cfg.coalesceMinEvents) continue;
      if (cfg.driver === "cloud" && templates.get("grand_batch_v1") !== "APPROVED" && !(await batchApproved(tx))) continue;
      const groupId = randomUUID();
      const def = knownEvent(first.event_type) ? eventDef(first.event_type) : null;
      const batch = await tx.whatsappDelivery.create({
        data: {
          id: groupId,
          userId: first.user_id,
          eventType: first.event_type,
          templateName: "grand_batch_v1",
          params: [String(rows.length), sanitizeParam(def?.labelAr ?? first.event_type)],
          buttonPath: def?.listPath ?? "inbox",
          status: "SENDING",
          claimedAt: now,
          toPhone: first.toPhone,
          groupId,
          clientKey: `batch:${groupId}:${first.user_id}:whatsapp`,
        },
      });
      await tx.whatsappDelivery.updateMany({ where: { id: { in: rows.map((r) => r.id) } }, data: { status: "GROUPED", groupId, claimedAt: null, toPhone: first.toPhone } });
      rows.forEach((r) => grouped.add(r.id));
      out.push({ id: batch.id, toPhone: first.toPhone, templateName: "grand_batch_v1", templateLang: "ar", params: batch.params as string[], buttonPath: batch.buttonPath, attempts: 0 });
      used++;
    }

    for (const r of ready) {
      if (grouped.has(r.id)) continue;
      await tx.whatsappDelivery.update({ where: { id: r.id }, data: { status: "SENDING", claimedAt: now, toPhone: r.toPhone, skipReason: null } });
      out.push({
        id: r.id,
        toPhone: r.toPhone,
        templateName: r.template_name,
        templateLang: r.template_lang,
        params: (Array.isArray(r.params) ? r.params : []).map(String),
        buttonPath: r.button_path,
        attempts: r.attempts,
      });
      used++;
    }
    return { toSend: out, fetched: due.length };
  });
}

async function batchApproved(tx: Tx) {
  return (await tx.whatsappTemplate.findUnique({ where: { name: "grand_batch_v1" }, select: { status: true } }))?.status === "APPROVED";
}

const knownEvent = (k: string): k is EventKey => {
  try {
    return !!eventDef(k as EventKey);
  } catch {
    return false;
  }
};

/** Send claimed rows and record the outcome (retry with backoff, or fail for good). */
export async function sendClaimed(rows: ToSend[], driver: WhatsAppDriver, now = new Date()) {
  const result = { sent: 0, retry: 0, failed: 0 };
  for (const r of rows) {
    const hasButton = (TEMPLATES as Record<string, { button?: unknown }>)[r.templateName]?.button != null;
    const res = await driver.send({ to: r.toPhone, template: r.templateName, lang: r.templateLang, params: r.params, buttonPath: hasButton ? r.buttonPath : null });
    const attempts = r.attempts + 1;
    if (res.ok) {
      await prisma.whatsappDelivery.update({
        where: { id: r.id },
        data: { status: "SENT", wamid: res.wamid, sentAt: new Date(), attempts, errorCode: null, errorMessage: null, claimedAt: null },
      });
      result.sent++;
      continue;
    }
    const kind = classifyError(res.code, res.httpStatus);
    const wait = kind === "retryable" ? backoffAfter(attempts) : null;
    await prisma.whatsappDelivery.update({
      where: { id: r.id },
      data: {
        status: wait == null ? "FAILED" : "PENDING",
        attempts,
        errorCode: res.code,
        errorMessage: res.message.slice(0, 500),
        nextAttemptAt: wait == null ? undefined : new Date(now.getTime() + wait * 1000),
        claimedAt: null,
      },
    });
    if (wait == null) result.failed++;
    else result.retry++;
    logger.warn({ delivery: r.id, code: res.code, kind, attempts }, `whatsapp send failed: ${errorLabelAr(res.code)}`);
  }
  return result;
}

/** One pass: claim and send until nothing is due (bounded). */
export async function tick(driver: WhatsAppDriver, now = new Date(), cfg: WaConfig = waConfig(), userIds?: string[]) {
  const total = { claimed: 0, sent: 0, retry: 0, failed: 0 };
  for (let i = 0; i < 10; i++) {
    const { toSend, fetched } = await claimDue(now, cfg, CLAIM_LIMIT, userIds);
    total.claimed += fetched;
    const r = await sendClaimed(toSend, driver, now);
    total.sent += r.sent;
    total.retry += r.retry;
    total.failed += r.failed;
    if (fetched < CLAIM_LIMIT) break;
  }
  return total;
}

// ---------------------------------------------------------------------------------------------
// Daily summary (10:45 Cairo by default): one message per opted-in user who has it on.

export async function summaryFacts(now: Date, branchId?: string | null) {
  const p = cairoParts(now);
  const start = cairoWallToUtc(p.y, p.m, p.d - 1, 0, 0);
  const end = cairoWallToUtc(p.y, p.m, p.d, 0, 0);
  const inDay = { gte: start, lt: end };
  const branch = branchId ? { branchId } : {};
  const [contracts, deliveries, production, pending, returns] = await Promise.all([
    prisma.contract.count({ where: { ...branch, createdAt: inDay } }),
    prisma.$queryRaw<{ n: bigint }[]>`
      SELECT count(*)::bigint AS n FROM stock_movements m
        LEFT JOIN contracts c ON m.ref_type = 'contract' AND c.id::text = m.ref_id
       WHERE m.type = 'DELIVER' AND m.created_at >= ${start.toISOString()}::timestamptz AND m.created_at < ${end.toISOString()}::timestamptz
         AND (${branchId ?? null}::uuid IS NULL OR c.branch_id = ${branchId ?? null}::uuid)`.then((r) => Number(r[0]?.n ?? 0)),
    prisma.productionRequest.count({ where: { ...branch, createdAt: inDay } }),
    prisma.reservation.count({ where: { ...branch, status: "PENDING" } }),
    prisma.customerReturn.count({ where: { ...(branchId ? { contract: { branchId } } : {}), createdAt: inDay } }),
  ]);
  return { day: cairoDay(start), contracts, deliveries, production, pending, returns };
}

export async function queueDailySummary(now = new Date(), cfg: WaConfig = waConfig()): Promise<number> {
  if (!cfg.enabled || !summaryDue(now, cfg.dailySummaryTime)) return 0;
  const date = cairoDate(now);
  const def = eventDef("summary.daily");
  const roles = [...def.roles, ...(def.offRoles ?? [])];
  const users = await prisma.user.findMany({
    where: { isActive: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: null, role: { in: roles } },
    select: { id: true, role: true, locationId: true },
  });
  if (!users.length) return 0;
  const prefs = new Map(
    (await prisma.notificationPref.findMany({ where: { userId: { in: users.map((u) => u.id) }, eventType: "summary.daily" } })).map((p) => [p.userId, p.whatsapp]),
  );
  const existing = new Set(
    (await prisma.whatsappDelivery.findMany({ where: { clientKey: { startsWith: `summary:${date}:` } }, select: { userId: true } })).map((r) => r.userId),
  );
  const factsCache = new Map<string, Awaited<ReturnType<typeof summaryFacts>>>();
  let n = 0;
  for (const u of users) {
    if (existing.has(u.id) || !(prefs.get(u.id) ?? defaultOn(u.role, "summary.daily"))) continue;
    const scope = u.role === "BRANCH_MANAGER" ? (u.locationId ?? "") : "";
    if (!factsCache.has(scope)) factsCache.set(scope, await summaryFacts(now, scope || null));
    const f = factsCache.get(scope)!;
    const r = await prisma.whatsappDelivery.createMany({
      data: [
        {
          userId: u.id,
          eventType: "summary.daily",
          templateName: def.template,
          params: [f.day, f.contracts, f.deliveries, f.production, f.pending, f.returns].map((v) => sanitizeParam(v)),
          buttonPath: def.listPath,
          clientKey: `summary:${date}:${u.id}`,
        },
      ],
      skipDuplicates: true,
    });
    n += r.count;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------
// Health: heartbeat, budget alerts, failure alerts (once per month / hour, kept in app_settings).

export async function heartbeat(info: Record<string, unknown>, now = new Date()) {
  await prisma.workerHeartbeat.upsert({
    where: { name: WORKER_NAME },
    create: { name: WORKER_NAME, lastBeatAt: now, info: info as never },
    update: { lastBeatAt: now, info: info as never },
  });
}

async function onceFor(key: string, period: string, fn: () => Promise<void>) {
  const row = await prisma.appSetting.findUnique({ where: { key } });
  if ((row?.value as { period?: string } | undefined)?.period === period) return false;
  await fn();
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: { period } }, update: { value: { period } } });
  return true;
}

export async function alertProblem(textAr: string) {
  await withTx(async (tx) => {
    await notify(tx, await ceoAndAdmins(tx), {
      type: "whatsapp.problem",
      titleAr: "مشكلة في إشعارات واتساب",
      bodyAr: textAr,
      link: "/admin/whatsapp",
      event: "system.whatsapp_problem",
      wa: { params: [textAr], path: "admin/whatsapp", urgent: true },
    });
  });
}

export async function checkHealth(now = new Date(), cfg: WaConfig = waConfig()) {
  const used = await monthUsage(prisma, now);
  const month = cairoDate(now).slice(0, 7);
  if (used >= cfg.monthlyLimit)
    await onceFor("wa_alert_budget_100", month, () => alertProblem(`الرسايل وصلت الحد الشهري (${used} من ${cfg.monthlyLimit}) — العاجل بس اللي بيتبعت`));
  else if (used >= cfg.monthlyLimit * 0.9) await onceFor("wa_alert_budget_90", month, () => alertProblem(`الرسايل وصلت 90% من الحد الشهري (${used} من ${cfg.monthlyLimit})`));
  const failed = await prisma.whatsappDelivery.count({ where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 3600_000) } } });
  if (failed > 10) await onceFor("wa_alert_failures", now.toISOString().slice(0, 13), () => alertProblem(`${failed} رسالة فشلت في آخر ساعة`));
}

export type { TemplateName };
