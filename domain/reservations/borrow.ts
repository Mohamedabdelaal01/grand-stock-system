/**
 * Owner 2026-12-17: display pieces of ANOTHER showroom are never taken one by one (the showroom
 * must not be left with a broken set). A contract may take that showroom's whole displayed set,
 * only when stock (the warehouse) can't give the set, and only after the CEO approves (owner
 * 2026-12-17, later the same day: the CEO decides, not that showroom's manager, who is only told).
 * The set is HELD under its own DISPLAY_BORROW reservation; `approverLocationId` is the showroom
 * that shows it. Decided through decideReservation (task borrow.decide); expires like any hold.
 */
import type { Db, Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { codes } from "@/domain/core/codes";
import { DomainError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { notifyUsers, usersWithPermission } from "@/domain/core/notify";
import { moveUnit, type LockedUnit } from "@/domain/stock/movements";
import { completeSets } from "@/domain/contracts/requirements";
import { followUpShortages } from "@/domain/contracts/shortages";
import { freeCounts } from "./allocate";

export interface SetPieceNeed {
  pieceSkuId: string;
  qtyPerSet: number;
}

export interface BorrowOption {
  locationId: string;
  name: string;
}

/** Full sets that free stock (warehouse and storerooms, never display) can give right now. */
export async function stockFullSets(db: Db, pieces: SetPieceNeed[]): Promise<number> {
  const counts = await freeCounts(db as Tx, pieces.map((p) => p.pieceSkuId));
  return completeSets(pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: counts.get(p.pieceSkuId)?.inStock ?? 0 })));
}

/** Other showrooms that display one whole free set of these pieces. */
export async function displaySetsElsewhere(db: Db, pieces: SetPieceNeed[], exceptBranchId: string): Promise<BorrowOption[]> {
  if (!pieces.length) return [];
  const rows = await (db as Tx).$queryRaw<{ location_id: string; name_ar: string; sort: number; piece_sku_id: string; n: number }[]>`
    SELECT l.id AS location_id, l.name_ar, l.sort, u.piece_sku_id, count(*)::int AS n
    FROM stock_units u JOIN locations l ON l.id = u.location_id
    WHERE u.piece_sku_id = ANY(${pieces.map((p) => p.pieceSkuId)}::uuid[])
      AND u.status = 'ON_DISPLAY' AND u.commitment = 'FREE'
      AND l.type = 'BRANCH' AND l.is_active AND l.id <> ${exceptBranchId}::uuid
    GROUP BY l.id, l.name_ar, l.sort, u.piece_sku_id`;
  const byLoc = new Map<string, { name: string; sort: number; n: Map<string, number> }>();
  for (const r of rows) {
    const e = byLoc.get(r.location_id) ?? { name: r.name_ar, sort: r.sort, n: new Map() };
    e.n.set(r.piece_sku_id, r.n);
    byLoc.set(r.location_id, e);
  }
  return [...byLoc.entries()]
    .filter(([, e]) => pieces.every((p) => (e.n.get(p.pieceSkuId) ?? 0) >= p.qtyPerSet))
    .sort((a, b) => a[1].sort - b[1].sort)
    .map(([locationId, e]) => ({ locationId, name: e.name }));
}

/**
 * Where a SET line may borrow from: nowhere while stock can give every set of the line;
 * otherwise the showrooms that display one whole free set.
 */
export async function borrowOptions(db: Db, pieces: SetPieceNeed[], qty: number, branchId: string): Promise<BorrowOption[]> {
  if (!pieces.length || (await stockFullSets(db, pieces)) >= qty) return [];
  return displaySetsElsewhere(db, pieces, branchId);
}

/** Lock one whole displayed set at `locationId` (R1, SKIP LOCKED). Throws if it is no longer whole. */
export async function lockDisplaySet(tx: Tx, pieces: SetPieceNeed[], locationId: string, locationNameAr: string): Promise<Map<string, LockedUnit[]>> {
  const out = new Map<string, LockedUnit[]>();
  for (const p of pieces) {
    const rows = await tx.$queryRaw<
      { id: string; serial: string; piece_sku_id: string; location_id: string; status: LockedUnit["status"]; commitment: LockedUnit["commitment"]; version: number }[]
    >`
      SELECT u.id, u.serial, u.piece_sku_id, u.location_id, u.status, u.commitment, u.version
      FROM stock_units u
      WHERE u.piece_sku_id = ${p.pieceSkuId}::uuid AND u.location_id = ${locationId}::uuid
        AND u.status = 'ON_DISPLAY' AND u.commitment = 'FREE'
      ORDER BY u.created_at, u.id
      LIMIT ${p.qtyPerSet}
      FOR UPDATE OF u SKIP LOCKED`;
    if (rows.length < p.qtyPerSet) {
      throw new DomainError(`الطقم المعروض في ${locationNameAr} مبقاش كامل — ارجع للمراجعة`, "BORROW_GONE", 409);
    }
    out.set(
      p.pieceSkuId,
      rows.map((r) => ({ id: r.id, serial: r.serial, pieceSkuId: r.piece_sku_id, locationId: r.location_id, status: r.status, commitment: r.commitment, version: r.version })),
    );
  }
  return out;
}

/** Open the DISPLAY_BORROW hold that the showroom's manager decides. */
export async function createBorrowReservation(
  tx: Tx,
  a: { contractId: string; branchId: string; requestedBy: string; fromLocationId: string; holdHours: number },
) {
  return tx.reservation.create({
    data: {
      code: await codes.reservation(tx),
      contractId: a.contractId,
      branchId: a.branchId,
      requestedBy: a.requestedBy,
      source: "DISPLAY_BORROW",
      status: "PENDING",
      approverLocationId: a.fromLocationId,
      holdExpiresAt: new Date(Date.now() + a.holdHours * 3600_000),
      clientRequestId: crypto.randomUUID(),
    },
  });
}

/** HOLD the locked set under the borrow reservation (allocations per requirement). */
export async function holdBorrowedUnits(tx: Tx, actor: Actor, reservationId: string, units: LockedUnit[], requirementId: string, contractNumber: string, fromName: string) {
  for (const u of units) {
    await moveUnit(tx, actor, u, "HOLD", { refType: "reservation", refId: reservationId, note: `طقم معروض من ${fromName} — عقد ${contractNumber}` });
    await tx.allocation.create({ data: { reservationId, requirementId, unitId: u.id } });
  }
}

/** Ask the CEO; tell the showroom's manager that his displayed set may leave. */
export async function notifyBorrowRequested(tx: Tx, a: { fromLocationId: string; fromName: string; branchName: string; contractNumber: string; models: string; holdHours: number }) {
  await notifyUsers(tx, await usersWithPermission(tx, "borrow.decide"), {
    type: "borrow.pending",
    titleAr: `${a.branchName} عايز الطقم المعروض في ${a.fromName}`,
    bodyAr: `${a.models} — عقد ${a.contractNumber}. وافق أو ارفض قبل ${a.holdHours} ساعة`,
    link: "/dashboard",
  });
  await notifyUsers(tx, await showroomManagers(tx, a.fromLocationId), {
    type: "borrow.asked",
    titleAr: `${a.branchName} طالب الطقم المعروض عندك`,
    bodyAr: `${a.models} — عقد ${a.contractNumber}. مستني موافقة مدير الشركة`,
    link: "/notifications",
  });
}

/** The managers of the showroom that displays the set. */
export function showroomManagers(tx: Tx, locationId: string) {
  return usersWithPermission(tx, "reservation.decide", locationId);
}

/**
 * After the CEO approved: the set is the contract's; open a draft transfer from the showroom to the
 * contract's branch (a delivery move, so nobody has to approve it again). The showroom sends it.
 */
export async function afterBorrowApproved(
  tx: Tx,
  actor: Actor,
  r: { id: string; contractId: string; branchId: string; requestedBy: string; approverLocationId: string; contract: { contractNumber: string }; allocations: { unitId: string }[] },
) {
  const [from, to] = await Promise.all([
    tx.location.findUniqueOrThrow({ where: { id: r.approverLocationId } }),
    tx.location.findUniqueOrThrow({ where: { id: r.branchId } }),
  ]);
  const t = await tx.transfer.create({
    data: {
      code: await codes.transfer(tx),
      fromLocationId: from.id,
      toLocationId: to.id,
      reason: "DELIVERY",
      status: "DRAFT",
      needsAcceptance: false,
      createdBy: actor.id,
      note: `طقم معروض لعقد ${r.contract.contractNumber}`,
      items: { create: r.allocations.map((a) => ({ unitId: a.unitId })) },
    },
  });
  const link = `/contracts/${r.contractId}`;
  await notifyUsers(tx, [r.requestedBy, ...(await usersWithPermission(tx, "reservation.decide", r.branchId))], {
    type: "borrow.approved",
    titleAr: `مدير الشركة وافق — الطقم المعروض في ${from.nameAr} اتحجز على عقد ${r.contract.contractNumber}`,
    bodyAr: `${r.allocations.length} قطعة هتيجي من ${from.nameAr} (تحويل ${t.code})`,
    link,
  });
  await notifyUsers(tx, await showroomManagers(tx, from.id), {
    type: "borrow.transfer",
    titleAr: `مدير الشركة وافق — ابعت الطقم المعروض لـ${to.nameAr}`,
    bodyAr: `تحويل ${t.code} جاهز — ${r.allocations.length} قطعة لعقد ${r.contract.contractNumber}`,
    link: `/transfers/${t.id}`,
  });
  await emit(tx, { type: "transfer", ids: [t.id] });
  return t;
}

/** The set went back to its showroom (refused, expired or cancelled): tell the branch, refill from the factory. */
export async function afterBorrowReleased(
  tx: Tx,
  actor: Actor,
  r: { contractId: string; branchId: string; requestedBy: string; approverLocationId: string | null; contract: { contractNumber: string } },
  why: string,
) {
  const from = r.approverLocationId ? await tx.location.findUnique({ where: { id: r.approverLocationId } }) : null;
  const sent = await followUpShortages(tx, actor, r.contractId);
  await notifyUsers(tx, [r.requestedBy, ...(await usersWithPermission(tx, "reservation.decide", r.branchId))], {
    type: "borrow.released",
    titleAr: `الطقم المعروض في ${from?.nameAr ?? "الفرع التاني"} مش هييجي لعقد ${r.contract.contractNumber}`,
    bodyAr: `${why}${sent.length ? " — القطع اتبعتت للمصنع" : ""}`,
    link: `/contracts/${r.contractId}`,
  });
  if (from) {
    await notifyUsers(tx, await showroomManagers(tx, from.id), {
      type: "borrow.stays",
      titleAr: `الطقم المعروض عندك فاضل معروض (عقد ${r.contract.contractNumber})`,
      bodyAr: why,
      link: "/notifications",
    });
  }
}
