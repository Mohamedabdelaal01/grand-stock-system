import { prisma } from "@/lib/db";

export interface PromisedDateChange {
  at: Date;
  by: string;
  before: string | null;
  after: string;
  reason: string;
  /** Moved by the upholstery manager after following up with the supplier (DECISIONS 112). */
  fromSupplier: boolean;
  supplier: string | null;
}

/**
 * Every change of a contract's customer date, newest first, from the audit log (who, from, to,
 * why). The contract page shows it to whoever may see the contract (scoped by the caller).
 */
export async function promisedDateChanges(contractId: string): Promise<PromisedDateChange[]> {
  const rows = await prisma.auditLog.findMany({
    where: { entityType: "contract", entityId: contractId, action: "contract.promised_date" },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  const ids = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
  const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, nameAr: true } }) : [];
  return rows.map((r) => {
    const before = (r.before ?? {}) as { promisedDeliveryDate?: string | null };
    const after = (r.after ?? {}) as { promisedDeliveryDate?: string; reason?: string; by?: string; supplier?: string | null };
    const who = r.userId;
    return {
      at: r.createdAt,
      by: users.find((u) => u.id === who)?.nameAr ?? "السيستم",
      before: before.promisedDeliveryDate ? String(before.promisedDeliveryDate).slice(0, 10) : null,
      after: String(after.promisedDeliveryDate ?? "").slice(0, 10),
      reason: after.reason ?? "",
      fromSupplier: after.by === "SUPPLIER",
      supplier: after.supplier ?? null,
    };
  });
}
