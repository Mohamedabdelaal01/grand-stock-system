import type { Tx } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";

/** Notifications are created in one place: domain/notifications/notify.ts (in-app + WhatsApp outbox). */
export { notify, notifyUsers, type NotificationInput } from "@/domain/notifications/notify";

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
