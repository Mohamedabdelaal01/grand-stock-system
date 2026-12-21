/**
 * How the factory side moves a production request, as the people do it (demo seed + tests).
 * Wood: the manager starts it with an expected day, then marks it ready.
 * Upholstery (DECISIONS 103/104/110): the manager orders it from a supplier, then presses
 * "المورد بعته" (READY) when the supplier sends it straight to the warehouse.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db";
import { supplierDivisions } from "@/config/company";
import { getSettings } from "@/domain/core/settings";
import type { Actor } from "@/domain/core/actor";
import { advanceProduction, orderFromSupplier, setFactoryInfo, setProductionSupplier } from "@/domain/production/service";

async function viaSupplier(id: string) {
  const pr = await prisma.productionRequest.findUniqueOrThrow({ where: { id }, include: { division: true } });
  return { pr, supplierFlow: (supplierDivisions as readonly string[]).includes(pr.division.code) };
}

/** Starts the request with this expected day; upholstery is ordered from `supplier` instead. */
export async function startRequest(actor: Actor, id: string, expectedDay: string, supplier = "المصنع") {
  const { pr, supplierFlow } = await viaSupplier(id);
  if (!supplierFlow) {
    return advanceProduction(actor, { requestId: randomUUID(), productionRequestId: id, to: "IN_PROGRESS", expectedReadyDate: expectedDay });
  }
  if (!pr.supplier) {
    // The admin may have changed the list: fall back to its first name.
    const listed = (await getSettings(prisma)).suppliers;
    const pick = listed.includes(supplier) ? supplier : listed[0]!;
    await setProductionSupplier(actor, { requestId: randomUUID(), productionRequestId: id, supplier: pick });
  }
  const out = await orderFromSupplier(actor, { requestId: randomUUID(), productionRequestId: id });
  await setFactoryInfo(actor, { requestId: randomUUID(), productionRequestId: id, expectedReadyDate: expectedDay, factoryNote: pr.factoryNote });
  return out;
}

/** Wood is marked ready; upholstery is marked "المورد بعته". Both go READY. */
export async function markReady(actor: Actor, id: string) {
  await advanceProduction(actor, { requestId: randomUUID(), productionRequestId: id, to: "READY" });
}
