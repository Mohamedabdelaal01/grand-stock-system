import type { Db } from "@/lib/db";
import type { ProductionStatus, UnitStatus } from "@/lib/generated/prisma/enums";
import { pendingFloorWhere } from "./floor";
import { requirementStatus } from "./requirements";
import { cairoToday, dayLabel, isoOf } from "./dates";

/**
 * Follow-up 03: one place that answers "where is this contract?" — what is ready, what each
 * factory division still owes and by when, whether the contract can be delivered (D1), when it
 * is expected to be complete (B) and whether it is late against the customer's date.
 */

export interface PartRequest {
  id: string;
  code: string;
  status: ProductionStatus;
  expectedReadyDate: string | null;
  model: string;
  pieces: string;
}

export interface DivisionPart {
  divisionId: string;
  code: string;
  name: string;
  /** Open requests (NEW / IN_PROGRESS / READY) of this division on the contract. */
  requests: PartRequest[];
  /** Every open request is READY (made, waiting for the warehouse). */
  ready: boolean;
  /** Latest expected date of the open requests (READY counts as today); null when one has none. */
  expected: string | null;
  missingDate: boolean;
}

export interface ReservedUnit {
  unitId: string;
  serial: string;
  piece: string;
  status: UnitStatus;
  locationId: string;
  locationName: string;
  locationType: string;
}

export interface ContractState {
  contractId: string;
  contractNumber: string;
  branchId: string;
  promised: string | null;
  owed: number;
  reserved: number;
  held: number;
  short: number;
  inProduction: number;
  /** Units on APPROVED allocations (what the warehouse delivers). */
  units: ReservedUnit[];
  inTransit: number;
  locationIds: string[];
  divisions: DivisionPart[];
  /** D1: everything owed is reserved and nothing is in transit (any number of places, DECISIONS 93). */
  ready: boolean;
  /** What the contract waits for, by part (Arabic, shown as-is). */
  waits: string[];
  /** B: latest expected date over open requests, today for what is already reserved. */
  expectedComplete: string | null;
  /** Some open request has no expected date yet, or pieces still need a production request. */
  expectedUnknown: boolean;
  late: boolean;
  /** C1: open requests in more than one division, or one division while other pieces are reserved. */
  shared: boolean;
  /**
   * Owner 2026-12-21: «تصنيع» lines (DECISIONS 119) not in the warehouse yet. The contract is not
   * ready, and can't be delivered, until each one arrived («وصل المخزن»).
   */
  outsideWaiting: number;
  /** DECISIONS 126: sets of another showroom's floor the company manager has not approved yet. */
  floorWaiting: number;
}

const OPEN: ProductionStatus[] = ["NEW", "IN_PROGRESS", "READY"];

export async function contractStates(db: Db, contractIds: string[], today = cairoToday()): Promise<Map<string, ContractState>> {
  const out = new Map<string, ContractState>();
  const ids = [...new Set(contractIds)];
  if (!ids.length) return out;
  const [contracts, reqs, allocs, requests, borrowHolds, outside, floor] = await Promise.all([
    db.contract.findMany({ where: { id: { in: ids } }, select: { id: true, contractNumber: true, branchId: true, promisedDeliveryDate: true } }),
    requirementStatus(db, ids),
    db.allocation.findMany({
      where: { isActive: true, reservation: { contractId: { in: ids }, status: "APPROVED" } },
      select: {
        reservation: { select: { contractId: true } },
        unit: {
          select: {
            id: true, serial: true, status: true, locationId: true,
            location: { select: { nameAr: true, type: true } },
            pieceSku: { select: { pieceType: { select: { nameAr: true } }, variant: { select: { model: { select: { nameAr: true } } } } } },
          },
        },
      },
    }),
    db.productionRequest.findMany({
      where: { contractId: { in: ids }, status: { in: OPEN } },
      select: {
        id: true, code: true, status: true, contractId: true, expectedReadyDate: true, createdAt: true,
        division: { select: { id: true, code: true, nameAr: true, sort: true } },
        variant: { select: { model: { select: { nameAr: true } }, finish: { select: { nameAr: true } } } },
        lines: { select: { qty: true, qtyReceived: true, pieceSku: { select: { pieceType: { select: { nameAr: true } } } } } },
      },
      orderBy: { createdAt: "asc" },
    }),
    // Owner 2026-12-17: held pieces of another showroom's displayed set wait for the CEO.
    db.allocation.findMany({
      where: { isActive: true, reservation: { contractId: { in: ids }, status: "PENDING", source: "DISPLAY_BORROW" } },
      select: { reservation: { select: { contractId: true } } },
    }),
    db.contractOutsideItem.findMany({
      where: { contractId: { in: ids }, kind: "MADE", status: { not: "CANCELLED" }, arrivedAt: null, handedOverAt: null },
      select: { contractId: true, status: true },
    }),
    db.contractOutsideItem.findMany({
      where: { ...pendingFloorWhere, contractId: { in: ids } },
      select: { contractId: true, displayLocation: { select: { nameAr: true } } },
    }),
  ]);

  for (const c of contracts) {
    const rows = reqs.filter((r) => r.contractId === c.id);
    const owed = rows.reduce((s, r) => s + Math.max(0, r.qtyRequired - r.qtyDelivered), 0);
    const reserved = rows.reduce((s, r) => s + r.qtyReserved, 0);
    const held = rows.reduce((s, r) => s + r.qtyHeld, 0);
    const short = rows.reduce((s, r) => s + r.qtyShort, 0);
    const inProduction = rows.reduce((s, r) => s + r.qtyInProduction, 0);
    const units: ReservedUnit[] = allocs
      .filter((a) => a.reservation.contractId === c.id)
      .map((a) => ({
        unitId: a.unit.id,
        serial: a.unit.serial,
        piece: `${a.unit.pieceSku.pieceType.nameAr} ${a.unit.pieceSku.variant.model.nameAr}`,
        status: a.unit.status,
        locationId: a.unit.locationId,
        locationName: a.unit.location.nameAr,
        locationType: a.unit.location.type,
      }));
    const inTransit = units.filter((u) => u.status === "IN_TRANSIT").length;
    const locationIds = [...new Set(units.filter((u) => u.status !== "IN_TRANSIT").map((u) => u.locationId))];

    const byDivision = new Map<string, DivisionPart & { sort: number }>();
    for (const pr of requests.filter((r) => r.contractId === c.id)) {
      const d = byDivision.get(pr.division.id) ?? {
        divisionId: pr.division.id, code: pr.division.code, name: pr.division.nameAr, sort: pr.division.sort,
        requests: [], ready: true, expected: null, missingDate: false,
      };
      const exp = pr.status === "READY" ? today : pr.expectedReadyDate ? maxDay(isoOf(pr.expectedReadyDate), today) : null;
      d.requests.push({
        id: pr.id, code: pr.code, status: pr.status,
        expectedReadyDate: pr.expectedReadyDate ? isoOf(pr.expectedReadyDate) : null,
        model: `${pr.variant.model.nameAr} ${pr.variant.finish.nameAr}`,
        pieces: pr.lines.filter((l) => l.qty - l.qtyReceived > 0).map((l) => `${l.pieceSku.pieceType.nameAr} ${l.qty - l.qtyReceived}`).join("، "),
      });
      if (pr.status !== "READY") d.ready = false;
      if (exp === null) d.missingDate = true;
      else d.expected = d.expected ? maxDay(d.expected, exp) : exp;
      byDivision.set(pr.division.id, d);
    }
    const divisions = [...byDivision.values()].sort((a, b) => a.sort - b.sort).map(({ sort: _s, ...d }) => ({ ...d, expected: d.missingDate ? null : d.expected }));

    const waits: string[] = [];
    for (const d of divisions) {
      if (d.ready) waits.push(`جاهز في ${d.name} — مستني استلام المخزن`);
      else if (d.missingDate) waits.push(`مستني ${d.name} — لسه مستني تاريخ من المصنع`);
      else waits.push(`مستني ${d.name} — متوقع ${dayLabel(d.expected!)}`);
    }
    const borrowHeld = borrowHolds.filter((a) => a.reservation.contractId === c.id).length;
    if (held - borrowHeld > 0) waits.push(`مستني موافقة مدير الفرع (${held - borrowHeld} قطعة)`);
    if (borrowHeld) waits.push(`مستني موافقة مدير الشركة على القطع المعروضة في فرع تاني (${borrowHeld} قطعة)`);
    if (short) waits.push(`ناقص ${short} قطعة — محتاج طلب تصنيع`);
    if (inTransit) waits.push(`${inTransit} قطعة في الطريق — لازم تتستلم الأول`);
    const mine = outside.filter((o) => o.contractId === c.id);
    const outsideWaiting = mine.length;
    if (mine.some((o) => o.status === "OPEN")) waits.push(`مستني التصنيع الخاص يخلص (${mine.filter((o) => o.status === "OPEN").length})`);
    if (mine.some((o) => o.status === "DONE")) waits.push(`التصنيع الخاص خلص — مستني يوصل المخزن (${mine.filter((o) => o.status === "DONE").length})`);
    const floorMine = floor.filter((o) => o.contractId === c.id);
    if (floorMine.length) waits.push(`مستني موافقة مدير الشركة ياخد من أرضية ${[...new Set(floorMine.map((o) => o.displayLocation!.nameAr))].join(" و")}`);
    const allReserved = owed > 0 && rows.every((r) => Math.max(0, r.qtyRequired - r.qtyDelivered) === r.qtyReserved);
    // DECISIONS 93: pieces may sit in several places; each place hands over its own part.
    const ready = allReserved && inTransit === 0 && outsideWaiting === 0 && floorMine.length === 0;

    const expectedUnknown = short > 0 || divisions.some((d) => d.missingDate);
    let expectedComplete: string | null = owed > 0 ? today : null;
    for (const d of divisions) for (const r of d.requests) {
      const exp = r.status === "READY" ? today : r.expectedReadyDate ? maxDay(r.expectedReadyDate, today) : null;
      if (exp && expectedComplete) expectedComplete = maxDay(expectedComplete, exp);
    }
    const promised = c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null;
    const late = !!promised && owed > 0 && !!expectedComplete && expectedComplete > promised;
    const shared = divisions.length > 1 || (divisions.length === 1 && reserved > 0);

    out.set(c.id, {
      contractId: c.id, contractNumber: c.contractNumber, branchId: c.branchId, promised,
      owed, reserved, held, short, inProduction, units, inTransit, locationIds, divisions,
      ready, waits: ready ? [] : waits, expectedComplete, expectedUnknown, late, shared, outsideWaiting, floorWaiting: floorMine.length,
    });
  }
  return out;
}

export async function contractState(db: Db, contractId: string, today = cairoToday()) {
  return (await contractStates(db, [contractId], today)).get(contractId) ?? null;
}

const maxDay = (a: string, b: string) => (a > b ? a : b);
