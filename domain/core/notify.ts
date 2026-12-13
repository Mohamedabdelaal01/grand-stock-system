import type { Prisma, Tx } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";
import { emit } from "./events";

export interface NotificationInput {
  type: string;
  titleAr: string;
  bodyAr: string;
  link?: string;
  action?: Record<string, unknown> | null;
}

export async function notifyUsers(tx: Tx, userIds: Iterable<string>, n: NotificationInput) {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  await tx.notification.createMany({
    data: ids.map((userId) => ({
      userId,
      type: n.type,
      titleAr: n.titleAr,
      bodyAr: n.bodyAr,
      link: n.link ?? null,
      action: (n.action ?? undefined) as Prisma.InputJsonValue | undefined,
    })),
  });
  await emit(tx, { type: "notification", userIds: ids });
}

export async function usersByRole(tx: Tx, role: Role, locationId?: string | null): Promise<string[]> {
  const rows = await tx.user.findMany({
    where: { role, isActive: true, ...(locationId !== undefined ? { locationId } : {}) },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

export const branchManagers = (tx: Tx, branchId: string) => usersByRole(tx, "BRANCH_MANAGER", branchId);
export const warehouseManagers = (tx: Tx) => usersByRole(tx, "WAREHOUSE_MANAGER");
export const factoryManagers = (tx: Tx) => usersByRole(tx, "FACTORY_MANAGER");
export async function ceoAndAdmins(tx: Tx) {
  return [...(await usersByRole(tx, "CEO")), ...(await usersByRole(tx, "ADMIN"))];
}
