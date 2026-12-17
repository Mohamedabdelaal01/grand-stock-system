import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { normalizeWaPhone } from "@/lib/notifications/whatsapp/phone";
import type { WhatsAppDriver } from "./driver";
import { applyTemplateStatus } from "./sync";

/**
 * Follow-up 02, Section 7: /api/webhooks/whatsapp. Signature first (HMAC-SHA256 of the raw body
 * with the app secret, compared in constant time), then delivery statuses by wamid, inbound
 * messages (stop / start / anything else) and template status changes. Inbound text is never
 * treated as a command beyond the opt-out / opt-in words.
 */
export const REPLY_STOPPED = "اتوقفت إشعارات واتساب. تقدر ترجّعها من إعدادات الإشعارات في السيستم.";
export const REPLY_STARTED = "إشعارات واتساب اشتغلت تاني. تقدر توقفها في أي وقت بكلمة وقف.";
export const REPLY_NOT_ALLOWED = "اتسجّل. الإشعارات هتوصلك على واتساب لما الإدارة تشغّلها لحسابك.";
export const REPLY_AUTO = "ده رقم إشعارات سيستم جراند، الرسايل هنا مش بتوصل لحد. افتح السيستم من الزرار في آخر إشعار.";
const AUTO_REPLY_EVERY_MS = 24 * 3600_000;

export function verifySignature(rawBody: string, header: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !header?.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  let given: Buffer;
  try {
    given = Buffer.from(header.slice(7), "hex");
  } catch {
    return false;
  }
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Lower case, no Arabic diacritics/tatweel, trimmed punctuation. */
export function normalizeWord(text: string): string {
  return text
    .toLowerCase()
    .replace(/[ً-ْٰـ]/g, "")
    .replace(/[إأآ]/g, "ا")
    .replace(/[.!؟?،,\s]+/g, " ")
    .trim();
}
const STOP_WORDS = new Set(["وقف", "stop", "ايقاف", "unsubscribe"]);
const START_WORDS = new Set(["شغل", "start"]);
export const intentOf = (text: string | null | undefined): "stop" | "start" | "other" => {
  const w = normalizeWord(text ?? "");
  return STOP_WORDS.has(w) ? "stop" : START_WORDS.has(w) ? "start" : "other";
};

const RANK: Record<string, number> = { SENDING: 0, SENT: 1, DELIVERED: 2, READ: 3 };

interface StatusEvent {
  id: string;
  status: string;
  timestamp?: string;
  pricing?: { billable?: boolean; category?: string };
  errors?: { code?: number; title?: string; message?: string; error_data?: { details?: string } }[];
}
interface InboundMessage {
  id: string;
  from: string;
  type?: string;
  text?: { body?: string };
  button?: { text?: string };
}

export interface WebhookPayload {
  object?: string;
  entry?: { changes?: { field?: string; value?: { statuses?: StatusEvent[]; messages?: InboundMessage[]; event?: string; message_template_name?: string; reason?: string } }[] }[];
}

export interface Reply {
  to: string;
  text: string;
}

export async function applyStatus(s: StatusEvent) {
  const d = await prisma.whatsappDelivery.findUnique({ where: { wamid: s.id }, select: { id: true, status: true } });
  if (!d) return false;
  const at = s.timestamp ? new Date(Number(s.timestamp) * 1000) : new Date();
  const pricing = s.pricing ? { billable: s.pricing.billable ?? null, pricingCategory: s.pricing.category ?? null } : {};
  if (s.status === "failed") {
    const e = s.errors?.[0];
    await prisma.whatsappDelivery.update({
      where: { id: d.id },
      data: { status: "FAILED", errorCode: e?.code != null ? String(e.code) : "failed", errorMessage: [e?.title, e?.error_data?.details].filter(Boolean).join(" — ").slice(0, 500) || null, ...pricing },
    });
    return true;
  }
  const next = s.status.toUpperCase();
  if (!(next in RANK)) return false;
  // Statuses can arrive out of order: never go back (read → delivered).
  if ((RANK[d.status] ?? 99) >= RANK[next]! && d.status !== "SENDING") {
    if (Object.keys(pricing).length) await prisma.whatsappDelivery.update({ where: { id: d.id }, data: pricing });
    return true;
  }
  await prisma.whatsappDelivery.update({
    where: { id: d.id },
    data: {
      status: next as "SENT" | "DELIVERED" | "READ",
      ...(next === "DELIVERED" ? { deliveredAt: at } : {}),
      ...(next === "READ" ? { readAt: at } : {}),
      ...pricing,
    },
  });
  return true;
}

async function findUserByPhone(phone: string) {
  const users = await prisma.user.findMany({ select: { id: true, phone: true, whatsappPhone: true, isActive: true, whatsappAllowed: true } });
  return users.find((u) => normalizeWaPhone(u.whatsappPhone ?? u.phone) === phone || normalizeWaPhone(u.phone) === phone) ?? null;
}

/** Store one inbound message (deduped by its id) and decide the reply, if any. */
export async function handleInbound(m: InboundMessage, now = new Date()): Promise<Reply | null> {
  const from = normalizeWaPhone(m.from) ?? m.from;
  const text = m.text?.body ?? m.button?.text ?? null;
  const exists = await prisma.whatsappInbound.findUnique({ where: { waMessageId: m.id }, select: { id: true } });
  if (exists) return null;
  const user = await findUserByPhone(from);
  let handledAs: string;
  let reply: string | null = null;
  if (!user || !user.isActive) {
    handledAs = "unknown_number";
  } else {
    const intent = intentOf(text);
    if (intent === "stop") {
      await prisma.user.update({ where: { id: user.id }, data: { whatsappOptIn: false, whatsappOptOutAt: now } });
      await prisma.auditLog.create({ data: { userId: user.id, action: "whatsapp.opt_out", entityType: "user", entityId: user.id, before: { whatsappOptIn: true }, after: { whatsappOptIn: false, via: "whatsapp" } } });
      handledAs = "opt_out";
      reply = REPLY_STOPPED;
    } else if (intent === "start") {
      await prisma.user.update({ where: { id: user.id }, data: { whatsappOptIn: true, whatsappOptInAt: now, whatsappOptOutAt: null } });
      await prisma.auditLog.create({ data: { userId: user.id, action: "whatsapp.opt_in", entityType: "user", entityId: user.id, before: { whatsappOptIn: false }, after: { whatsappOptIn: true, via: "whatsapp" } } });
      handledAs = "opt_in";
      // Owner 2026-12-17: the person may undo their own «وقف»; ADMIN still decides who gets messages.
      reply = user.whatsappAllowed ? REPLY_STARTED : REPLY_NOT_ALLOWED;
    } else {
      const recent = await prisma.whatsappInbound.count({ where: { fromPhone: from, handledAs: "auto_reply", receivedAt: { gte: new Date(now.getTime() - AUTO_REPLY_EVERY_MS) } } });
      handledAs = recent ? "ignored" : "auto_reply";
      reply = recent ? null : REPLY_AUTO;
    }
  }
  const row = await prisma.whatsappInbound.createMany({
    data: [{ waMessageId: m.id, fromPhone: from, userId: user?.id ?? null, text: text?.slice(0, 1000) ?? null, handledAs, receivedAt: now }],
    skipDuplicates: true,
  });
  if (!row.count) return null; // a parallel delivery of the same webhook won the race
  return reply ? { to: from, text: reply } : null;
}

export async function handleWebhook(payload: WebhookPayload, now = new Date()): Promise<{ statuses: number; inbound: number; replies: Reply[] }> {
  const out = { statuses: 0, inbound: 0, replies: [] as Reply[] };
  for (const e of payload.entry ?? []) {
    for (const c of e.changes ?? []) {
      const v = c.value ?? {};
      if (c.field === "message_template_status_update" && v.message_template_name && v.event) {
        await applyTemplateStatus(v.message_template_name, v.event, v.reason);
        continue;
      }
      for (const s of v.statuses ?? []) if (await applyStatus(s)) out.statuses++;
      for (const m of v.messages ?? []) {
        out.inbound++;
        const r = await handleInbound(m, now);
        if (r) out.replies.push(r);
      }
    }
  }
  return out;
}

export async function sendReplies(replies: Reply[], driver: WhatsAppDriver) {
  for (const r of replies) {
    const res = await driver.sendText(r.to, r.text);
    if (!res.ok) logger.warn({ code: res.code }, "whatsapp reply failed");
  }
}
