import type { Tx } from "@/lib/db";
import { contractState } from "@/domain/contracts/readiness";
import { branchManagers, warehouseManagers } from "@/domain/core/notify";
import { locationName } from "./facts";
import { notify } from "./notify";

/**
 * "contract.ready_for_delivery" (follow-up 03 D4): fires once when the WHOLE contract becomes
 * ready (everything owed reserved, nothing in transit), never per part. The
 * flag is cleared when the contract stops being ready (a return with replacement, a transfer),
 * so it can fire again later. Called after anything that can complete a contract.
 */
export async function notifyIfReadyForDelivery(tx: Tx, contractId: string): Promise<boolean> {
  const contract = await tx.contract.findUnique({
    where: { id: contractId },
    select: { id: true, contractNumber: true, branchId: true, salesUserId: true, status: true, readyNotifiedAt: true },
  });
  if (!contract || contract.status !== "OPEN") return false;
  const s = await contractState(tx, contractId);
  if (!s?.ready) {
    if (contract.readyNotifiedAt) await tx.contract.update({ where: { id: contract.id }, data: { readyNotifiedAt: null } });
    return false;
  }
  if (contract.readyNotifiedAt) return false;
  await tx.contract.update({ where: { id: contract.id }, data: { readyNotifiedAt: new Date() } });
  const branch = await locationName(tx, contract.branchId);
  // DECISIONS 93: a showroom that lent pieces hands them over too, so its manager is told.
  const lenders = [...new Set(s.units.filter((u) => u.locationType === "BRANCH" && u.locationId !== contract.branchId).map((u) => u.locationId))];
  const lenderManagers = (await Promise.all(lenders.map((id) => branchManagers(tx, id)))).flat();
  const places = [...s.units.reduce((m, u) => m.set(u.locationName, (m.get(u.locationName) ?? 0) + 1), new Map<string, number>())]
    .map(([name, n]) => `${n} قطعة في ${name}`)
    .join(" و");
  await notify(tx, [contract.salesUserId, ...(await branchManagers(tx, contract.branchId)), ...(await warehouseManagers(tx)), ...lenderManagers], {
    type: "contract.ready",
    titleAr: `عقد رقم ${contract.contractNumber} جاهز للتسليم`,
    bodyAr: `العقد كله جاهز (${places || branch}) — ${branch}`,
    link: `/contracts/${contract.id}`,
    event: "contract.ready_for_delivery",
    wa: { params: [contract.contractNumber, branch], path: `/contracts/${contract.id}` },
  });
  return true;
}
