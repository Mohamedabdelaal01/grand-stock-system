import "server-only";
import { prisma } from "@/lib/db";
import { pushConfig } from "@/domain/notifications/push/config";

/** DECISIONS 94: what the phone-notification card needs (the public VAPID key and my devices). */
export async function myPush(userId: string) {
  const cfg = pushConfig();
  if (!cfg.ready) return { publicKey: null, endpoints: [] as string[], devices: [] as { id: string; label: string | null; lastSuccessAt: Date | null; createdAt: Date }[] };
  const rows = await prisma.pushSubscription.findMany({ where: { userId, disabledAt: null }, orderBy: { createdAt: "desc" } });
  return {
    publicKey: cfg.publicKey,
    endpoints: rows.map((r) => r.endpoint),
    devices: rows.map((r) => ({ id: r.id, label: r.deviceLabel, lastSuccessAt: r.lastSuccessAt, createdAt: r.createdAt })),
  };
}

/** ADMIN → المستخدمين / واتساب: who has phone notifications on, and on how many devices. */
export async function pushDevicesByUser() {
  const rows = await prisma.pushSubscription.groupBy({ by: ["userId"], where: { disabledAt: null }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.userId, r._count._all]));
}
