import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { getSettings } from "@/domain/core/settings";
import { contractStates, type ContractState, type DivisionPart } from "@/domain/contracts/readiness";
import { cairoToday, daysBetween } from "@/domain/contracts/dates";

/**
 * Follow-up 03 C3: contracts split between the two factory divisions, seen from one division
 * (or from a division-less manager / CEO / ADMIN). Customer name and phone never appear here.
 */

export type SharedChip = "waiting" | "gap" | "late" | "together";

export const CHIP_AR: Record<SharedChip, string> = {
  waiting: "الطرف التاني جاهز — العقد مستنيك",
  gap: "فرق في المواعيد",
  late: "متأخر عن ميعاد العميل",
  together: "ماشيين مع بعض",
};

/** The other side is done (READY, received or already reserved in stock) and this division is not. */
export function waitingOn(s: ContractState, divisionId: string): boolean {
  const mine = s.divisions.find((d) => d.divisionId === divisionId);
  if (!mine || mine.ready) return false;
  const others = s.divisions.filter((d) => d.divisionId !== divisionId);
  return others.every((d) => d.ready) && (others.length > 0 || s.reserved > 0);
}

/** The division the contract waits on alone, if exactly one is behind and the rest is done. */
export function waitingDivision(s: ContractState): DivisionPart | null {
  const behind = s.divisions.filter((d) => !d.ready);
  if (behind.length !== 1) return null;
  return waitingOn(s, behind[0]!.divisionId) ? behind[0]! : null;
}

export function datesGap(s: ContractState): number {
  const dated = s.divisions.map((d) => d.expected).filter((x): x is string => !!x).sort();
  return dated.length > 1 ? daysBetween(dated[0]!, dated[dated.length - 1]!) : 0;
}

export function sharedChip(s: ContractState, divisionId: string | null, gapDays: number): SharedChip {
  if (divisionId ? waitingOn(s, divisionId) : waitingDivision(s)) return "waiting";
  if (s.late) return "late";
  if (datesGap(s) > gapDays) return "gap";
  return "together";
}

const RANK: Record<SharedChip, number> = { waiting: 0, late: 1, gap: 2, together: 3 };

export interface SharedRow {
  contractId: string;
  contractNumber: string;
  branch: string;
  promised: string | null;
  expectedComplete: string | null;
  expectedUnknown: boolean;
  mine: DivisionPart | null;
  others: DivisionPart[];
  inStock: number;
  chip: SharedChip;
  waitingName: string | null;
}

/** Contracts with an open request in this division (any division when null) that are shared. */
export async function sharedContracts(actor: Actor, divisionId: string | null, today = cairoToday()): Promise<SharedRow[]> {
  const own = actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId ? actor.factoryDivisionId : divisionId;
  const reqs = await prisma.productionRequest.findMany({
    where: { contractId: { not: null }, status: { in: ["NEW", "IN_PROGRESS", "READY"] }, contract: { status: "OPEN" }, ...(own ? { divisionId: own } : {}) },
    select: { contractId: true },
    distinct: ["contractId"],
  });
  const ids = reqs.map((r) => r.contractId!);
  if (!ids.length) return [];
  const [states, contracts, settings] = await Promise.all([
    contractStates(prisma, ids, today),
    prisma.contract.findMany({ where: { id: { in: ids } }, select: { id: true, branch: { select: { nameAr: true } } } }),
    getSettings(prisma),
  ]);
  const branch = new Map(contracts.map((c) => [c.id, c.branch.nameAr]));
  const rows: SharedRow[] = [];
  for (const s of states.values()) {
    if (!s.shared) continue;
    const chip = sharedChip(s, own, settings.coordinationGapDays);
    rows.push({
      contractId: s.contractId,
      contractNumber: s.contractNumber,
      branch: branch.get(s.contractId) ?? "",
      promised: s.promised,
      expectedComplete: s.expectedComplete,
      expectedUnknown: s.expectedUnknown,
      mine: own ? (s.divisions.find((d) => d.divisionId === own) ?? null) : null,
      others: s.divisions.filter((d) => d.divisionId !== own),
      inStock: s.reserved,
      chip,
      waitingName: own ? null : (waitingDivision(s)?.name ?? null),
    });
  }
  return rows.sort((a, b) => RANK[a.chip] - RANK[b.chip] || (a.promised ?? "9999").localeCompare(b.promised ?? "9999"));
}

/** Open requests whose contract waits only on the request's own division ("العقد مستنيك"). */
export async function waitingRequestIds(requests: { id: string; contractId: string | null; divisionId: string }[], today = cairoToday()) {
  const withContract = requests.filter((r) => r.contractId);
  const states = await contractStates(prisma, withContract.map((r) => r.contractId!), today);
  const out = new Set<string>();
  for (const r of withContract) {
    const s = states.get(r.contractId!);
    if (s && waitingOn(s, r.divisionId)) out.add(r.id);
  }
  return out;
}
