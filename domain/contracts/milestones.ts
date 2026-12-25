import type { Db } from "@/lib/db";
import { formatDate, formatDay } from "@/lib/format";

/**
 * Owner 2026-12-19: the four dates of a contract, side by side.
 * - factory: when the factory finished the contract's production requests (READY).
 * - warehouse: when the warehouse received them from the factory.
 * - customer: when the customer received the pieces.
 * - promised: the day the customer should receive them.
 * `partial` = some of it happened, the rest has not yet (the date is the latest so far).
 * `none` on factory/warehouse = nothing on this contract goes through the factory.
 * `outside` = no standard pieces at all, only «تصنيع» / «من المعرض» lines (DECISIONS 119).
 */
export type Milestone = { at: Date | null; partial: boolean; none: boolean; outside?: boolean };
export type ContractMilestones = { factory: Milestone; warehouse: Milestone; customer: Milestone; promised: Date | null };

const latest = (ds: (Date | null | undefined)[]): Date | null =>
  ds.reduce<Date | null>((m, d) => (d && (!m || d > m) ? d : m), null);

export async function contractMilestones(db: Db, contractIds: string[]): Promise<Map<string, ContractMilestones>> {
  const out = new Map<string, ContractMilestones>();
  if (!contractIds.length) return out;
  const [contracts, requests, delivers, owed, outsideRows] = await Promise.all([
    db.contract.findMany({ where: { id: { in: contractIds } }, select: { id: true, status: true, deliveredAt: true, promisedDeliveryDate: true } }),
    db.productionRequest.findMany({
      where: { contractId: { in: contractIds }, status: { not: "CANCELLED" } },
      select: { contractId: true, status: true, readyAt: true, receivedAt: true, receipts: { select: { createdAt: true } } },
    }),
    db.stockMovement.groupBy({ by: ["refId"], where: { type: "DELIVER", refType: "contract", refId: { in: contractIds } }, _max: { createdAt: true } }),
    db.contractRequirement.groupBy({ by: ["contractId"], where: { contractId: { in: contractIds }, qtyRequired: { gt: 0 } }, _count: { _all: true } }),
    db.contractOutsideItem.groupBy({ by: ["contractId"], where: { contractId: { in: contractIds } }, _count: { _all: true } }),
  ]);
  const hasStandard = new Set(owed.map((o) => o.contractId));
  const hasOutside = new Set(outsideRows.map((o) => o.contractId));
  const lastDeliver = new Map(delivers.map((d) => [d.refId, d._max.createdAt]));
  for (const c of contracts) {
    const mine = requests.filter((r) => r.contractId === c.id);
    const none = mine.length === 0;
    const outside = none && !hasStandard.has(c.id) && hasOutside.has(c.id);
    const factoryAt = latest(mine.map((r) => r.readyAt ?? (r.status === "RECEIVED" ? r.receivedAt : null)));
    const warehouseAt = latest(mine.flatMap((r) => [r.receivedAt, ...r.receipts.map((x) => x.createdAt)]));
    const delivered = c.status === "DELIVERED";
    const customerAt = delivered ? (c.deliveredAt ?? lastDeliver.get(c.id) ?? null) : (lastDeliver.get(c.id) ?? null);
    out.set(c.id, {
      factory: { at: factoryAt, none, outside, partial: !!factoryAt && mine.some((r) => r.status !== "READY" && r.status !== "RECEIVED") },
      warehouse: { at: warehouseAt, none, outside, partial: !!warehouseAt && mine.some((r) => r.status !== "RECEIVED") },
      customer: { at: customerAt, none: false, partial: !!customerAt && !delivered },
      promised: c.promisedDeliveryDate,
    });
  }
  return out;
}

/** "2026/12/16", "2026/12/16 (جزء)", "لسه", "من المخزون" (nothing went to the factory), or "خارج السيستم". */
export function milestoneLabel(m: Milestone, cancelled = false): string {
  if (m.outside) return "خارج السيستم";
  if (m.none) return "من المخزون";
  if (!m.at) return cancelled ? "—" : "لسه";
  return m.partial ? `${formatDate(m.at)} (جزء)` : formatDate(m.at);
}

export function promisedLabel(d: Date | null): string {
  return d ? formatDay(d) : "—";
}
