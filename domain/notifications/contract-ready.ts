import type { Tx } from "@/lib/db";
import { requirementStatus } from "@/domain/contracts/requirements";
import { branchManagers, warehouseManagers } from "@/domain/core/notify";
import { locationName } from "./facts";
import { notify } from "./notify";

/**
 * "contract.ready_for_delivery": every piece still owed on the contract is reserved (nothing held,
 * in production or short). Called after anything that can complete a contract's reservations.
 */
export async function notifyIfReadyForDelivery(tx: Tx, contractId: string): Promise<boolean> {
  const rows = await requirementStatus(tx, [contractId]);
  const owed = rows.reduce((s, r) => s + (r.qtyRequired - r.qtyDelivered), 0);
  const ready = owed > 0 && rows.every((r) => r.qtyRequired - r.qtyDelivered === r.qtyReserved);
  if (!ready) return false;
  const contract = await tx.contract.findUnique({ where: { id: contractId }, select: { id: true, contractNumber: true, branchId: true, salesUserId: true, status: true } });
  if (!contract || contract.status === "CANCELLED") return false;
  const branch = await locationName(tx, contract.branchId);
  await notify(tx, [contract.salesUserId, ...(await branchManagers(tx, contract.branchId)), ...(await warehouseManagers(tx))], {
    type: "contract.ready",
    titleAr: `عقد رقم ${contract.contractNumber} جاهز للتسليم`,
    bodyAr: `كل القطع اتسكّنت — ${branch}`,
    link: `/contracts/${contract.id}`,
    event: "contract.ready_for_delivery",
    wa: { params: [contract.contractNumber, branch], path: `/contracts/${contract.id}` },
  });
  return true;
}
