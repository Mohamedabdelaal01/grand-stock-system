import { z } from "zod";
import { withTx, type Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { idempotent } from "@/domain/core/idempotency";
import { phoneSchema, requestIdSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { EVENT_KEYS, eventsForRole, type EventKey } from "./catalog";
import { waConfig } from "./whatsapp/config";
import { syncGate, syncTemplates, type SyncReport } from "./whatsapp/sync";

/**
 * Follow-up 02, Section 8: a person's own WhatsApp choices. Owner 2026-12-17: ADMIN decides who
 * gets WhatsApp at all (`setWhatsappAllowed`); the person can always stop it and, while ADMIN
 * keeps it on, start it again. Every change is audited.
 */
const TEST_EVERY_MS = 5 * 60_000;

async function queueTest(tx: Tx, userId: string, now = new Date()) {
  if (!waConfig().enabled) return false;
  await tx.whatsappDelivery.create({
    data: { userId, eventType: "test", templateName: "grand_test_v1", params: [], buttonPath: "me/notifications", urgent: true, clientKey: `test:${userId}:${now.getTime()}` },
  });
  return true;
}

export const optInSchema = z.object({
  requestId: requestIdSchema,
  optIn: z.boolean(),
  /** Optional: a different WhatsApp number than the login phone. Empty = use the login phone. */
  whatsappPhone: z.union([phoneSchema, z.literal("")]).optional(),
});

export async function setWhatsappOptIn(actor: Actor, raw: z.input<typeof optInSchema>) {
  const input = optInSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "whatsapp.opt", async (tx) => {
    const u = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { whatsappOptIn: true, whatsappPhone: true, whatsappAllowed: true } });
    if (input.optIn && !u.whatsappAllowed) throw new DomainError("الإدارة هي اللي بتشغّل واتساب للحسابات — كلّم الأدمن", "WA_NOT_ALLOWED");
    const now = new Date();
    const phone = input.whatsappPhone === undefined ? u.whatsappPhone : input.whatsappPhone || null;
    await tx.user.update({
      where: { id: actor.id },
      data: input.optIn
        ? { whatsappOptIn: true, whatsappOptInAt: now, whatsappOptOutAt: null, whatsappPromptedAt: now, whatsappPhone: phone }
        : { whatsappOptIn: false, whatsappOptOutAt: now, whatsappPromptedAt: now, whatsappPhone: phone },
    });
    await audit(tx, actor, input.optIn ? "whatsapp.opt_in" : "whatsapp.opt_out", "user", actor.id, { whatsappOptIn: u.whatsappOptIn, whatsappPhone: u.whatsappPhone }, { whatsappOptIn: input.optIn, whatsappPhone: phone, via: "app" });
    const testQueued = input.optIn && !u.whatsappOptIn ? await queueTest(tx, actor.id, now) : false;
    return { optIn: input.optIn, testQueued };
  });
}

export const allowSchema = z.object({
  requestId: requestIdSchema,
  userId: z.string().uuid(),
  allowed: z.boolean(),
  /** Optional: the WhatsApp number to use. Empty = the login phone; undefined = keep. */
  whatsappPhone: z.union([phoneSchema, z.literal("")]).optional(),
});

/**
 * Owner 2026-12-17: ADMIN turns WhatsApp on or off for an account. Turning it on starts the
 * messages at once, unless the person said «وقف» (Meta's rule: that stays until they start it again).
 */
export async function setWhatsappAllowed(actor: Actor, raw: z.input<typeof allowSchema>) {
  assertCan(actor, "admin.settings");
  const input = allowSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "whatsapp.allow", async (tx) => {
    const u = await tx.user.findUnique({
      where: { id: input.userId },
      select: { id: true, isActive: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: true, whatsappPhone: true },
    });
    if (!u) throw new NotFoundError("الحساب مش موجود");
    if (input.allowed && !u.isActive) throw new DomainError("الحساب ده موقوف");
    const now = new Date();
    const phone = input.whatsappPhone === undefined ? u.whatsappPhone : input.whatsappPhone || null;
    const stoppedByThem = !!u.whatsappOptOutAt;
    await tx.user.update({
      where: { id: u.id },
      data: {
        whatsappAllowed: input.allowed,
        whatsappAllowedAt: now,
        whatsappPhone: phone,
        ...(input.allowed && !stoppedByThem ? { whatsappOptIn: true, whatsappOptInAt: now, whatsappPromptedAt: now } : {}),
      },
    });
    await audit(tx, actor, input.allowed ? "whatsapp.allow" : "whatsapp.disallow", "user", u.id, { whatsappAllowed: u.whatsappAllowed, whatsappPhone: u.whatsappPhone }, { whatsappAllowed: input.allowed, whatsappPhone: phone });
    const testQueued = input.allowed && !u.whatsappAllowed && !stoppedByThem ? await queueTest(tx, u.id, now) : false;
    return { allowed: input.allowed, stoppedByThem, testQueued };
  });
}

export const prefSchema = z.object({ requestId: requestIdSchema, event: z.enum(EVENT_KEYS as [EventKey, ...EventKey[]]), on: z.boolean() });

export async function setEventPref(actor: Actor, raw: z.input<typeof prefSchema>) {
  const input = prefSchema.parse(raw);
  if (!eventsForRole(actor.role).includes(input.event)) throw new ForbiddenError("الإشعار ده مش متاح لدورك");
  return idempotent(input.requestId, actor.id, "whatsapp.pref", async (tx) => {
    const before = await tx.notificationPref.findUnique({ where: { userId_eventType: { userId: actor.id, eventType: input.event } } });
    await tx.notificationPref.upsert({
      where: { userId_eventType: { userId: actor.id, eventType: input.event } },
      create: { userId: actor.id, eventType: input.event, whatsapp: input.on },
      update: { whatsapp: input.on },
    });
    await audit(tx, actor, "whatsapp.pref", "user", actor.id, before ? { [input.event]: before.whatsapp } : null, { [input.event]: input.on });
    return { event: input.event, on: input.on };
  });
}

export const ceoModeSchema = z.object({ requestId: requestIdSchema, mode: z.enum(["SUMMARY", "EVERYTHING"]) });

export async function setCeoMode(actor: Actor, raw: z.input<typeof ceoModeSchema>) {
  const input = ceoModeSchema.parse(raw);
  if (actor.role !== "CEO") throw new ForbiddenError("الاختيار ده للمدير التنفيذي بس");
  return idempotent(input.requestId, actor.id, "whatsapp.ceo_mode", async (tx) => {
    const u = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { ceoWhatsappMode: true } });
    await tx.user.update({ where: { id: actor.id }, data: { ceoWhatsappMode: input.mode } });
    await audit(tx, actor, "whatsapp.ceo_mode", "user", actor.id, { ceoWhatsappMode: u.ceoWhatsappMode }, { ceoWhatsappMode: input.mode });
    return { mode: input.mode };
  });
}

export async function sendTestMessage(actor: Actor, input: { requestId: string }) {
  return idempotent(input.requestId, actor.id, "whatsapp.test", async (tx) => {
    const u = await tx.user.findUniqueOrThrow({ where: { id: actor.id }, select: { whatsappOptIn: true, whatsappAllowed: true } });
    if (!u.whatsappAllowed) throw new DomainError("الإدارة لسه مشغّلتش واتساب لحسابك");
    if (!u.whatsappOptIn) throw new DomainError("شغّل إشعارات واتساب الأول");
    if (!waConfig().enabled) throw new DomainError("إشعارات واتساب لسه مش شغالة في السيستم");
    const recent = await tx.whatsappDelivery.count({ where: { userId: actor.id, templateName: "grand_test_v1", createdAt: { gte: new Date(Date.now() - TEST_EVERY_MS) } } });
    if (recent) throw new DomainError("لسه باعتين رسالة تجربة — استنى 5 دقايق");
    await queueTest(tx, actor.id);
    await audit(tx, actor, "whatsapp.test", "user", actor.id, null, { template: "grand_test_v1" });
    return { queued: true };
  });
}

/** ADMIN → واتساب: send a FAILED or SKIPPED message again (attempts start over). */
export async function resendDelivery(actor: Actor, input: { requestId: string; deliveryId: string }) {
  assertCan(actor, "admin.settings");
  return idempotent(input.requestId, actor.id, "whatsapp.resend", async (tx) => {
    await tx.$queryRaw`SELECT id FROM whatsapp_deliveries WHERE id = ${input.deliveryId}::uuid FOR UPDATE`;
    const d = await tx.whatsappDelivery.findUnique({ where: { id: input.deliveryId } });
    if (!d) throw new NotFoundError("الرسالة مش موجودة");
    if (!["FAILED", "SKIPPED"].includes(d.status)) throw new DomainError("الرسالة دي مش فاشلة ولا متخطية");
    await tx.whatsappDelivery.update({
      where: { id: d.id },
      data: { status: "PENDING", attempts: 0, nextAttemptAt: new Date(), skipReason: null, errorCode: null, errorMessage: null, claimedAt: null },
    });
    await audit(tx, actor, "whatsapp.resend", "whatsapp_delivery", d.id, { status: d.status, attempts: d.attempts, errorCode: d.errorCode, skipReason: d.skipReason }, { status: "PENDING", attempts: 0 });
    return { id: d.id };
  });
}

/** ADMIN → واتساب → "زامن القوالب": same gate as pnpm wa:templates:sync. */
export async function syncTemplatesNow(actor: Actor): Promise<{ ok: true; report: SyncReport } | { ok: false; reasons: string[] }> {
  assertCan(actor, "admin.settings");
  const gate = await syncGate();
  if (!gate.ok) return { ok: false, reasons: [...gate.reasons.map((r) => r.ar), ...(gate.check?.steps.filter((s) => !s.ok).map((s) => s.ar) ?? [])] };
  const report = await syncTemplates(waConfig());
  await withTx((tx) => audit(tx, actor, "whatsapp.templates_sync", "whatsapp_template", null, null, { created: report.created, errors: report.errors.length }));
  return { ok: true, report };
}

