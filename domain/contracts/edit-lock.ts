import type { Db } from "@/lib/db";
import { supplierDivisions } from "@/config/company";
import { getSettings } from "@/domain/core/settings";
import { workStartDay } from "@/domain/factory/start-day";
import { cairoToday, isoOf } from "./dates";

/**
 * Owner 2026-12-22: "العقد مينفعش يتعدل بعد ما بيخش تصنيع". Once anything of the contract is being
 * made, its pieces can't be taken off or added (the customer's name and phone still can):
 * - a production request the factory started, or that was ordered from the supplier (IN_PROGRESS
 *   and after);
 * - a «تصنيع» line (DECISIONS 119) ordered from its supplier, finished, or — wood, which has no
 *   start button — whose start day has come while it counts in the factory's queue.
 * Returns what started (Arabic, shown as-is) or null while the contract can still be edited.
 */
export async function manufacturingStarted(db: Db, contractId: string, today = cairoToday()): Promise<string | null> {
  const [started, outside, contract] = await Promise.all([
    db.productionRequest.findMany({
      where: { contractId, status: { in: ["IN_PROGRESS", "READY", "RECEIVED"] } },
      select: { code: true, variant: { select: { model: { select: { nameAr: true } } } } },
      orderBy: { createdAt: "asc" },
    }),
    db.contractOutsideItem.findMany({
      where: { contractId, kind: "MADE", status: { not: "CANCELLED" } },
      select: { status: true, supplierOrderedAt: true, doneAt: true, arrivedAt: true, division: { select: { code: true } }, category: { select: { nameAr: true } } },
    }),
    db.contract.findUnique({
      where: { id: contractId },
      select: { promisedDeliveryDate: true, reserveFrom: true, farApprovedAt: true, farReservedAt: true, farRejectedAt: true },
    }),
  ]);
  const what: string[] = [...new Set(started.map((r) => r.variant.model.nameAr))];
  if (outside.length && contract) {
    const settings = await getSettings(db);
    const counts = !contract.farRejectedAt && (!contract.reserveFrom || !!contract.farApprovedAt || !!contract.farReservedAt);
    const promised = contract.promisedDeliveryDate ? isoOf(contract.promisedDeliveryDate) : null;
    for (const o of outside) {
      const begun = !!o.supplierOrderedAt || !!o.doneAt || !!o.arrivedAt || o.status === "DONE";
      const start = workStartDay({ promised, divisionCode: o.division?.code ?? "WOOD", custom: true }, settings);
      const fromSupplier = (supplierDivisions as readonly string[]).includes(o.division?.code ?? "");
      const woodDue = counts && !fromSupplier && (!start || start <= today);
      if (begun || woodDue) what.push(`${o.category.nameAr} تصنيع`);
    }
  }
  if (!what.length) return null;
  return [...new Set(what)].join("، ");
}

/** The message every screen and the service show for a locked contract. */
export const editLockedMessage = (what: string) => `العقد دخل تصنيع (${what}) — القطع مينفعش تتعدّل. تقدر تصلّح اسم العميل أو الموبايل بس.`;
