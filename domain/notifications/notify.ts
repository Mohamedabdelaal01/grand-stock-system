import type { Prisma, Tx } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";
import { emit } from "@/domain/core/events";
import { sanitizeParam } from "@/lib/notifications/whatsapp/lint";
import { defaultOn, eventDef, type EventKey } from "./catalog";
import { waConfig } from "./whatsapp/config";
import { enqueuePush } from "./push/enqueue";

export interface NotificationInput {
  type: string;
  titleAr: string;
  bodyAr: string;
  link?: string;
  action?: Record<string, unknown> | null;
  /** Catalog event for the WhatsApp copy; without it the notification stays in-app only. */
  event?: EventKey;
  wa?: {
    /** Template parameters {{1}}…{{n}}, in order. */
    params: unknown[];
    /** Button path (defaults to `link`). */
    path?: string;
    urgent?: boolean;
    /** Values (e.g. the customer name) that must never reach the factory manager. */
    hideFromFactory?: (string | null | undefined)[];
  };
}

interface Recipient {
  id: string;
  role: Role;
  isActive: boolean;
  whatsappAllowed: boolean;
  whatsappOptIn: boolean;
  whatsappOptOutAt: Date | null;
  ceoWhatsappMode: "SUMMARY" | "EVERYTHING" | null;
}

/**
 * The one place notifications are created (follow-up 02, Section 1). The in-app row is the source
 * of truth; in the same transaction one WhatsApp outbox row is added per recipient who opted in
 * and has the event switched on, and one phone-notification row per recipient with a device
 * (DECISIONS 94). If the transaction rolls back, nothing is sent.
 */
export async function notify(tx: Tx, userIds: Iterable<string>, n: NotificationInput): Promise<void> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  const created = await tx.notification.createManyAndReturn({
    data: ids.map((userId) => ({
      userId,
      type: n.type,
      titleAr: n.titleAr,
      bodyAr: n.bodyAr,
      link: n.link ?? null,
      action: (n.action ?? undefined) as Prisma.InputJsonValue | undefined,
    })),
    select: { id: true, userId: true },
  });
  await emit(tx, { type: "notification", userIds: ids });
  if (n.event && n.wa) await enqueueWhatsapp(tx, created, n.event, n.wa);
  // DECISIONS 94: a copy on the person's phone, if they turned phone notifications on.
  await enqueuePush(tx, created, { titleAr: n.titleAr, bodyAr: n.bodyAr, link: n.link, event: n.event, urgent: n.wa?.urgent });
}

/** Back-compat name used across the domain services. */
export const notifyUsers = notify;

async function enqueueWhatsapp(tx: Tx, created: { id: string; userId: string }[], event: EventKey, wa: NonNullable<NotificationInput["wa"]>) {
  const cfg = waConfig();
  if (!cfg.enabled) return;
  const def = eventDef(event);
  const ceoEverythingDefault = cfg.ceoMode === "everything";
  const inApp = new Map(created.map((c) => [c.userId, c.id]));

  const ceos = await tx.user.findMany({ where: { role: "CEO", isActive: true }, select: { id: true } });
  const candidateIds = [...new Set([...inApp.keys(), ...ceos.map((c) => c.id)])];
  const users = (await tx.user.findMany({
    where: { id: { in: candidateIds } },
    select: { id: true, role: true, isActive: true, whatsappAllowed: true, whatsappOptIn: true, whatsappOptOutAt: true, ceoWhatsappMode: true },
  })) as Recipient[];
  const prefs = new Map(
    (await tx.notificationPref.findMany({ where: { userId: { in: candidateIds }, eventType: event }, select: { userId: true, whatsapp: true } })).map((p) => [p.userId, p.whatsapp]),
  );
  const firstId = created[0]!.id;
  const rows: Prisma.WhatsappDeliveryCreateManyInput[] = [];
  for (const u of users) {
    // Owner 2026-12-17: only accounts ADMIN turned on, and only while the person hasn't said «وقف».
    if (!u.isActive || !u.whatsappAllowed || !u.whatsappOptIn || u.whatsappOptOutAt) continue;
    const listed = (def.roles as readonly Role[]).includes(u.role) || ((def.offRoles ?? []) as readonly Role[]).includes(u.role);
    const notificationId = inApp.get(u.id) ?? null;
    let on: boolean;
    if (u.role === "CEO" && !(def.roles as readonly Role[]).includes("CEO")) {
      // CEO "everything" mode: an extra WhatsApp copy of every event.
      const everything = u.ceoWhatsappMode ? u.ceoWhatsappMode === "EVERYTHING" : ceoEverythingDefault;
      on = everything && (prefs.get(u.id) ?? true);
    } else {
      if (!listed || !notificationId) continue;
      on = prefs.get(u.id) ?? defaultOn(u.role, event);
    }
    if (!on) continue;
    const hide = u.role === "FACTORY_MANAGER" ? (wa.hideFromFactory ?? []).filter((h): h is string => !!h && h.trim().length > 1) : [];
    const params = wa.params.map((p) => {
      let s = sanitizeParam(p);
      for (const h of hide) if (s.includes(h)) s = "-";
      return s;
    });
    rows.push({
      notificationId,
      userId: u.id,
      eventType: event,
      templateName: def.template,
      params,
      buttonPath: (wa.path ?? def.listPath).replace(/^\/+/, ""),
      urgent: !!(def.urgent || wa.urgent),
      clientKey: notificationId ? `${notificationId}:${u.id}:whatsapp` : `${firstId}:ceo:${u.id}:whatsapp`,
    });
  }
  if (rows.length) await tx.whatsappDelivery.createMany({ data: rows, skipDuplicates: true });
}
