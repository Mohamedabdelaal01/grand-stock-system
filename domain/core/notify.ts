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
/**
 * Follow-up 03: factory managers of the given division(s) plus the division-less ones (who cover
 * both). Never the other division's managers.
 */
export async function factoryManagers(tx: Tx, divisionIds: string | string[]): Promise<string[]> {
  const ids = [...new Set(Array.isArray(divisionIds) ? divisionIds : [divisionIds])];
  const rows = await tx.user.findMany({
    where: { role: "FACTORY_MANAGER", isActive: true, OR: [{ factoryDivisionId: null }, { factoryDivisionId: { in: ids } }] },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/** Division ids of the categories of the given stock units (for defects found after delivery). */
export async function divisionsOfUnits(tx: Tx, unitIds: string[]): Promise<string[]> {
  if (!unitIds.length) return [];
  const rows = await tx.stockUnit.findMany({
    where: { id: { in: unitIds } },
    select: { pieceSku: { select: { variant: { select: { model: { select: { category: { select: { divisionId: true } } } } } } } } },
  });
  return [...new Set(rows.map((r) => r.pieceSku.variant.model.category.divisionId).filter((x): x is string => !!x))];
}
export async function ceoAndAdmins(tx: Tx) {
  return [...(await usersByRole(tx, "CEO")), ...(await usersByRole(tx, "ADMIN"))];
}
