import { prisma } from "@/lib/db";
import { DELIVERED_RELEASE_REASON } from "@/domain/contracts/state";
import { RETURN_CONDITION_AR, RETURN_REASON_AR } from "@/domain/returns/labels";

/**
 * Owner 2026-12-15: every piece that was ever on a contract stays traceable, on the contract page
 * and on the unit page: held/reserved now (ACTIVE), went to the customer (DELIVERED), came back as
 * a customer return (RETURNED), or was let go before delivery (RELEASED).
 */
export type TrailState = "ACTIVE" | "DELIVERED" | "RETURNED" | "RELEASED";

export const TRAIL_LABEL: Record<Exclude<TrailState, "ACTIVE">, string> = {
  DELIVERED: "اتسلّمت للعميل",
  RETURNED: "رجعت مرتجع",
  RELEASED: "اتفكّت من العقد",
};

type Alloc = { unitId: string; isActive: boolean; createdAt: Date; releasedAt: Date | null; releaseReason: string | null };
type Ret = { unitId: string; createdAt: Date; condition: keyof typeof RETURN_CONDITION_AR; reason: keyof typeof RETURN_REASON_AR };

function classify(a: Alloc, returns: Ret[]): { state: TrailState; at: Date | null; note: string | null } {
  if (a.isActive) return { state: "ACTIVE", at: a.createdAt, note: null };
  const ret = returns.filter((r) => r.unitId === a.unitId && (!a.releasedAt || r.createdAt >= a.releasedAt)).at(-1);
  if (ret) return { state: "RETURNED", at: ret.createdAt, note: `${RETURN_CONDITION_AR[ret.condition]} — ${RETURN_REASON_AR[ret.reason]}` };
  if (a.releaseReason === DELIVERED_RELEASE_REASON) return { state: "DELIVERED", at: a.releasedAt, note: null };
  return { state: "RELEASED", at: a.releasedAt, note: a.releaseReason };
}

const latestPerUnit = <T extends { unitId: string; createdAt: Date }>(rows: T[]) => {
  const m = new Map<string, T>();
  for (const r of rows) {
    const cur = m.get(r.unitId);
    if (!cur || r.createdAt > cur.createdAt) m.set(r.unitId, r);
  }
  return [...m.values()];
};

export interface ContractUnitRow {
  unitId: string;
  serial: string;
  pieceName: string;
  state: TrailState;
  status: string;
  commitment: string;
  location: string;
  at: Date | null;
  note: string | null;
}

/** Every unit that was ever allocated to the contract, with what happened to it. */
export async function contractUnits(contractId: string): Promise<ContractUnitRow[]> {
  const [allocs, returns] = await Promise.all([
    prisma.allocation.findMany({
      where: { reservation: { contractId } },
      include: { unit: { include: { location: true, pieceSku: { include: { pieceType: true, variant: { include: { model: true } } } } } } },
    }),
    prisma.customerReturnItem.findMany({
      where: { customerReturn: { contractId } },
      select: { unitId: true, createdAt: true, condition: true, reason: true },
      orderBy: { createdAt: "asc" },
    }),
  ]);
  const order: Record<TrailState, number> = { ACTIVE: 0, DELIVERED: 1, RETURNED: 2, RELEASED: 3 };
  return latestPerUnit(allocs)
    .map((a) => {
      const c = classify(a, returns);
      return {
        unitId: a.unitId,
        serial: a.unit.serial,
        pieceName: `${a.unit.pieceSku.pieceType.nameAr} ${a.unit.pieceSku.variant.model.nameAr}`,
        state: c.state,
        status: a.unit.status,
        commitment: a.unit.commitment,
        location: a.unit.location.nameAr,
        at: c.at,
        note: c.note,
      };
    })
    .sort((x, y) => order[x.state] - order[y.state] || x.serial.localeCompare(y.serial));
}

export interface UnitContractLink {
  contractId: string;
  contractNumber: string;
  customerName: string;
  branchId: string;
  contractStatus: string;
  reservationStatus: string;
  state: TrailState;
  at: Date | null;
  note: string | null;
}

/** The contract this unit is on now, or the last one it was on. */
export async function unitContract(unitId: string): Promise<UnitContractLink | null> {
  const allocs = await prisma.allocation.findMany({
    where: { unitId },
    include: { reservation: { include: { contract: { select: { id: true, contractNumber: true, customerName: true, branchId: true, status: true } } } } },
  });
  const a = allocs.find((x) => x.isActive) ?? latestPerUnit(allocs)[0];
  if (!a) return null;
  const contract = a.reservation.contract;
  const returns = await prisma.customerReturnItem.findMany({
    where: { unitId, customerReturn: { contractId: contract.id } },
    select: { unitId: true, createdAt: true, condition: true, reason: true },
    orderBy: { createdAt: "asc" },
  });
  const c = classify(a, returns);
  return {
    contractId: contract.id,
    contractNumber: contract.contractNumber,
    customerName: contract.customerName,
    branchId: contract.branchId,
    contractStatus: contract.status,
    reservationStatus: a.reservation.status,
    ...c,
  };
}
