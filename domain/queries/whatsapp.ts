import { prisma } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";
import type { Prisma } from "@/lib/generated/prisma/client";
import { maskPhone, normalizeWaPhone } from "@/lib/notifications/whatsapp/phone";
import { TEMPLATE_LIST } from "@/lib/notifications/whatsapp/templates";
import { defaultOn, eventDef, eventsForRole, type EventKey } from "@/domain/notifications/catalog";
import { waConfig } from "@/domain/notifications/whatsapp/config";
import { monthUsage, WORKER_NAME } from "@/domain/notifications/whatsapp/worker";
import { cairoDate, cairoParts, cairoWallToUtc } from "@/domain/notifications/whatsapp/quiet";

/** Read models for the WhatsApp screens (follow-up 02, Section 8). */
export const HEARTBEAT_STALE_MS = 2 * 60_000;
export const FAILURES_ALERT = 10;

export const DELIVERY_STATUS_AR: Record<string, string> = {
  PENDING: "مستنية",
  DEFERRED: "مأجلة (ساعات الهدوء)",
  GROUPED: "اتجمعت في رسالة واحدة",
  SENDING: "بتتبعت",
  SENT: "اتبعتت",
  DELIVERED: "وصلت",
  READ: "اتقرت",
  FAILED: "فشلت",
  SKIPPED: "اتخطت",
};
export const SKIP_REASON_AR: Record<string, string> = {
  opted_out: "الشخص وقف الإشعارات",
  not_allowed: "الأدمن مش مشغّل واتساب للحساب ده",
  user_inactive: "المستخدم متوقف",
  invalid_phone: "الرقم مش صحيح",
  monthly_limit: "الحد الشهري خلص",
  template_not_approved: "القالب لسه مش متوافق عليه",
};
export const TEMPLATE_STATUS_AR: Record<string, string> = {
  DRAFT: "لسه ما اتبعتش لميتا",
  PENDING: "مستني موافقة ميتا",
  APPROVED: "متوافق عليه",
  REJECTED: "مرفوض",
  PAUSED: "موقوف من ميتا",
  DISABLED: "متعطل",
};

export async function myNotificationSettings(userId: string, role: Role) {
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: userId },
    select: { phone: true, whatsappPhone: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptInAt: true, whatsappOptOutAt: true, ceoWhatsappMode: true },
  });
  const prefs = new Map((await prisma.notificationPref.findMany({ where: { userId } })).map((p) => [p.eventType, p.whatsapp]));
  const cfg = waConfig();
  const events = eventsForRole(role).map((k) => {
    const d = eventDef(k);
    const listed = (d.roles as readonly Role[]).includes(role) || ((d.offRoles ?? []) as readonly Role[]).includes(role);
    return { key: k, labelAr: d.labelAr, group: d.group, on: prefs.get(k) ?? (listed ? defaultOn(role, k) : true), ceoCopyOnly: role === "CEO" && !listed };
  });
  const effectivePhone = u.whatsappPhone ?? u.phone;
  return {
    enabled: cfg.enabled,
    /** Owner 2026-12-17: ADMIN decides who gets WhatsApp; the person can only stop/restart it. */
    allowed: u.whatsappAllowed,
    optIn: u.whatsappAllowed && u.whatsappOptIn && !u.whatsappOptOutAt,
    phone: u.phone,
    whatsappPhone: u.whatsappPhone,
    phoneValid: !!normalizeWaPhone(effectivePhone),
    ceoMode: role === "CEO" ? (u.ceoWhatsappMode ?? (cfg.ceoMode === "everything" ? "EVERYTHING" : "SUMMARY")) : null,
    events,
    quietHours: cfg.quietHours,
    summaryTime: cfg.dailySummaryTime,
  };
}

async function workerStatus(now: Date) {
  const hb = await prisma.workerHeartbeat.findUnique({ where: { name: WORKER_NAME } });
  const age = hb ? now.getTime() - hb.lastBeatAt.getTime() : null;
  return { lastBeatAt: hb?.lastBeatAt ?? null, stale: age === null || age > HEARTBEAT_STALE_MS, info: (hb?.info ?? {}) as Record<string, unknown> };
}

/** Banner lines for ADMIN/CEO: stale worker, REJECTED/PAUSED template, > 10 failures in an hour. */
export async function whatsappProblems(now = new Date()): Promise<string[]> {
  const cfg = waConfig();
  if (!cfg.enabled) return [];
  const out: string[] = [];
  const w = await workerStatus(now);
  if (w.stale) out.push(w.lastBeatAt ? "عامل إشعارات واتساب واقف من أكتر من دقيقتين" : "عامل إشعارات واتساب ما اشتغلش لسه");
  const bad = await prisma.whatsappTemplate.findMany({ where: { status: { in: ["REJECTED", "PAUSED"] } }, select: { name: true, status: true } });
  if (bad.length) out.push(`قوالب واتساب ${bad.some((b) => b.status === "PAUSED") ? "موقوفة أو " : ""}مرفوضة: ${bad.length}`);
  const failed = await prisma.whatsappDelivery.count({ where: { status: "FAILED", createdAt: { gte: new Date(now.getTime() - 3600_000) } } });
  if (failed > FAILURES_ALERT) out.push(`${failed} رسالة واتساب فشلت في آخر ساعة`);
  return out;
}

export interface DeliveryFilter {
  status?: string;
  event?: string;
  page?: number;
}

export async function whatsappAdminView(filter: DeliveryFilter = {}, now = new Date()) {
  const cfg = waConfig();
  const PAGE = 50;
  const page = Math.max(1, filter.page ?? 1);
  const where: Prisma.WhatsappDeliveryWhereInput = {
    ...(filter.status && filter.status in DELIVERY_STATUS_AR ? { status: filter.status as never } : {}),
    ...(filter.event ? { eventType: filter.event } : {}),
  };
  const p = cairoParts(now);
  const today = cairoWallToUtc(p.y, p.m, p.d, 0, 0);
  const [worker, templates, deliveries, total, used, byStatus, users, problems] = await Promise.all([
    workerStatus(now),
    prisma.whatsappTemplate.findMany({ orderBy: { name: "asc" } }),
    prisma.whatsappDelivery.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * PAGE, take: PAGE, include: { user: { select: { nameAr: true, role: true } } } }),
    prisma.whatsappDelivery.count({ where }),
    monthUsage(prisma, now),
    prisma.whatsappDelivery.groupBy({ by: ["status"], where: { createdAt: { gte: today } }, _count: { _all: true } }),
    prisma.user.findMany({ where: { isActive: true }, select: { id: true, nameAr: true, role: true, phone: true, whatsappPhone: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: true, location: { select: { nameAr: true } } }, orderBy: [{ role: "asc" }, { nameAr: "asc" }] }),
    whatsappProblems(now),
  ]);
  const known = new Map(templates.map((t) => [t.name, t]));
  return {
    config: { enabled: cfg.enabled, driver: cfg.driver, graphVersion: cfg.graphVersion, quietHours: cfg.quietHours, summaryTime: cfg.dailySummaryTime, monthlyLimit: cfg.monthlyLimit, estCostUsd: cfg.estCostUsd, metaReady: !!(cfg.phoneNumberId && cfg.accessToken && cfg.wabaId && cfg.appSecret && cfg.verifyToken) },
    worker,
    problems,
    month: { key: cairoDate(now).slice(0, 7), used, limit: cfg.monthlyLimit, pct: cfg.monthlyLimit ? Math.round((used / cfg.monthlyLimit) * 100) : 0, estCostUsd: Math.round(used * cfg.estCostUsd * 100) / 100 },
    today: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])) as Record<string, number>,
    templates: TEMPLATE_LIST.map((t) => {
      const row = known.get(t.name);
      return { name: t.name, status: row?.status ?? "DRAFT", rejectedReason: row?.rejectedReason ?? null, lastSyncedAt: row?.lastSyncedAt ?? null };
    }),
    deliveries: deliveries.map((d) => ({
      id: d.id,
      createdAt: d.createdAt,
      user: d.user.nameAr,
      role: d.user.role,
      event: d.eventType,
      eventAr: eventLabel(d.eventType),
      template: d.templateName,
      status: d.status,
      reason: d.skipReason ? (SKIP_REASON_AR[d.skipReason] ?? d.skipReason) : null,
      errorCode: d.errorCode,
      errorMessage: d.errorMessage,
      attempts: d.attempts,
      to: maskPhone(d.toPhone),
      canResend: d.status === "FAILED" || d.status === "SKIPPED",
    })),
    page,
    pages: Math.max(1, Math.ceil(total / PAGE)),
    /** Owner 2026-12-17: every active account with ADMIN's WhatsApp switch. */
    recipients: users.map((u) => ({
      id: u.id,
      nameAr: u.nameAr,
      role: u.role,
      place: u.location?.nameAr ?? null,
      phone: u.phone,
      whatsappPhone: u.whatsappPhone,
      allowed: u.whatsappAllowed,
      stoppedByThem: !!u.whatsappOptOutAt,
      phoneValid: !!normalizeWaPhone(u.whatsappPhone ?? u.phone),
    })),
    invalidNumbers: users.filter((u) => u.whatsappAllowed && !normalizeWaPhone(u.whatsappPhone ?? u.phone)).map((u) => ({ id: u.id, nameAr: u.nameAr, role: u.role, phone: u.whatsappPhone ?? u.phone })),
  };
}

function eventLabel(k: string) {
  if (k === "test") return "رسالة تجربة";
  try {
    return eventDef(k as EventKey).labelAr;
  } catch {
    return k;
  }
}

/** CEO dashboard card. */
export async function whatsappCeoCard(now = new Date()) {
  const cfg = waConfig();
  const p = cairoParts(now);
  const today = cairoWallToUtc(p.y, p.m, p.d, 0, 0);
  const [used, sentToday, failedToday, optedIn, active] = await Promise.all([
    monthUsage(prisma, now),
    prisma.whatsappDelivery.count({ where: { sentAt: { gte: today } } }),
    prisma.whatsappDelivery.count({ where: { status: "FAILED", createdAt: { gte: today } } }),
    prisma.user.count({ where: { isActive: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: null } }),
    prisma.user.count({ where: { isActive: true } }),
  ]);
  return { enabled: cfg.enabled, used, limit: cfg.monthlyLimit, estCostUsd: Math.round(used * cfg.estCostUsd * 100) / 100, sentToday, failedToday, optedIn, active };
}
