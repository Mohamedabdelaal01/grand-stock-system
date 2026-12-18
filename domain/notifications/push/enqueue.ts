import type { Prisma, Tx } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";
import { defaultOn, eventDef, type EventKey } from "../catalog";
import { pushConfig } from "./config";

const TITLE_MAX = 120;
const BODY_MAX = 400;
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * DECISIONS 94: every in-app notification also goes to the phones of its person, if they turned
 * phone notifications on on at least one device. Same words and link as the in-app row (the person
 * already sees them). The per-event switches on "إعدادات الإشعارات" apply: an event switched off
 * is not sent; an event that is off by default for the role needs a switch on.
 */
export async function enqueuePush(
  tx: Tx,
  created: { id: string; userId: string }[],
  n: { titleAr: string; bodyAr: string; link?: string; event?: EventKey; urgent?: boolean },
) {
  if (!created.length || !pushConfig().ready) return;
  const userIds = [...new Set(created.map((c) => c.userId))];
  const withDevice = new Set(
    (await tx.pushSubscription.findMany({ where: { userId: { in: userIds }, disabledAt: null }, select: { userId: true }, distinct: ["userId"] })).map((s) => s.userId),
  );
  if (!withDevice.size) return;
  let allowed = (_u: string) => true;
  let urgent = !!n.urgent;
  if (n.event) {
    const def = eventDef(n.event);
    urgent ||= !!def.urgent;
    const ids = [...withDevice];
    const [users, prefs] = await Promise.all([
      tx.user.findMany({ where: { id: { in: ids } }, select: { id: true, role: true } }),
      tx.notificationPref.findMany({ where: { userId: { in: ids }, eventType: n.event }, select: { userId: true, whatsapp: true } }),
    ]);
    const role = new Map(users.map((u) => [u.id, u.role as Role]));
    const pref = new Map(prefs.map((p) => [p.userId, p.whatsapp]));
    const event = n.event;
    allowed = (u) => {
      const p = pref.get(u);
      if (p !== undefined) return p;
      const r = role.get(u);
      const listed = !!r && ((def.roles as readonly Role[]).includes(r) || ((def.offRoles ?? []) as readonly Role[]).includes(r));
      return listed ? defaultOn(r!, event) : true;
    };
  }
  const rows: Prisma.PushDeliveryCreateManyInput[] = created
    .filter((c) => withDevice.has(c.userId) && allowed(c.userId))
    .map((c) => ({
      notificationId: c.id,
      userId: c.userId,
      eventType: n.event ?? null,
      title: cut(n.titleAr, TITLE_MAX),
      body: cut(n.bodyAr, BODY_MAX),
      link: n.link && n.link.startsWith("/") ? n.link : "/notifications",
      urgent,
      clientKey: `${c.id}:push`,
    }));
  if (rows.length) await tx.pushDelivery.createMany({ data: rows, skipDuplicates: true });
}
