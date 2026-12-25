/**
 * Display pieces of ANOTHER showroom (owner 2026-12-17, widened the same evening, DECISIONS 93):
 * a contract may take single pieces or a whole displayed set from any other showroom, even when
 * the warehouse has them (the warehouse is listed first). The CEO decides; that showroom's
 * manager is only told. The pieces are HELD under their own DISPLAY_BORROW reservation
 * (`approverLocationId` = the showroom) and expire like any hold. On approval they stay where
 * they are and the customer gets them from that showroom (no transfer); its manager delivers
 * them when the whole contract is ready. Refilling the showroom is left to its manager.
 * DECISIONS 126: this is the ONLY way a contract takes a system piece from another branch, so a
 * piece recorded there as stock (a customer return, a piece found in a count) is offered here too.
 */
import type { Db, Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { codes } from "@/domain/core/codes";
import { DomainError } from "@/domain/core/errors";
import { notifyUsers, usersWithPermission } from "@/domain/core/notify";
import { moveUnit, type LockedUnit } from "@/domain/stock/movements";
import { followUpShortages } from "@/domain/contracts/shortages";

export interface SetPieceNeed {
  pieceSkuId: string;
  qtyPerSet: number;
}

export interface BorrowOption {
  locationId: string;
  name: string;
}

/** Other showrooms that display one whole free set of these pieces. */
export async function displaySetsElsewhere(db: Db, pieces: SetPieceNeed[], exceptBranchId: string): Promise<BorrowOption[]> {
  if (!pieces.length) return [];
  const rows = await (db as Tx).$queryRaw<{ location_id: string; name_ar: string; sort: number; piece_sku_id: string; n: number }[]>`
    SELECT l.id AS location_id, l.name_ar, l.sort, u.piece_sku_id, count(*)::int AS n
    FROM stock_units u JOIN locations l ON l.id = u.location_id
    WHERE u.piece_sku_id = ANY(${pieces.map((p) => p.pieceSkuId)}::uuid[])
      AND u.status IN ('ON_DISPLAY', 'IN_STOCK') AND u.commitment = 'FREE'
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

/** Where a SET line may borrow from: the other showrooms that display one whole free set. */
export async function borrowOptions(db: Db, pieces: SetPieceNeed[], branchId: string): Promise<BorrowOption[]> {
  if (!pieces.length) return [];
  return displaySetsElsewhere(db, pieces, branchId);
}

export interface PieceBorrowOption extends BorrowOption {
  /** Free display units of the piece in that showroom. */
  n: number;
}

/** Per piece: the other showrooms that display free units of it (most first, then branch order). */
export async function displayPiecesElsewhere(db: Db, pieceSkuIds: string[], exceptBranchId: string): Promise<Map<string, PieceBorrowOption[]>> {
  const out = new Map<string, PieceBorrowOption[]>();
  if (!pieceSkuIds.length) return out;
  const rows = await (db as Tx).$queryRaw<{ location_id: string; name_ar: string; piece_sku_id: string; n: number }[]>`
    SELECT l.id AS location_id, l.name_ar, u.piece_sku_id, count(*)::int AS n
    FROM stock_units u JOIN locations l ON l.id = u.location_id
    JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN finishes f ON f.id = v.finish_id
    WHERE u.piece_sku_id = ANY(${[...new Set(pieceSkuIds)]}::uuid[])
      AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER' -- custom colours are made, never borrowed (DECISIONS 101)
      AND u.status IN ('ON_DISPLAY', 'IN_STOCK') AND u.commitment = 'FREE'
      AND l.type = 'BRANCH' AND l.is_active AND l.id <> ${exceptBranchId}::uuid
    GROUP BY l.id, l.name_ar, l.sort, u.piece_sku_id
    ORDER BY l.sort`;
  for (const r of rows) {
    const list = out.get(r.piece_sku_id) ?? [];
    list.push({ locationId: r.location_id, name: r.name_ar, n: r.n });
    out.set(r.piece_sku_id, list);
  }
  return out;
}

/** Lock up to `n` free display units of one piece at `locationId` (R1, SKIP LOCKED). */
export async function lockDisplayPieces(tx: Tx, pieceSkuId: string, n: number, locationId: string): Promise<LockedUnit[]> {
  if (n <= 0) return [];
  const rows = await tx.$queryRaw<
    { id: string; serial: string; piece_sku_id: string; location_id: string; status: LockedUnit["status"]; commitment: LockedUnit["commitment"]; version: number }[]
  >`
    SELECT u.id, u.serial, u.piece_sku_id, u.location_id, u.status, u.commitment, u.version
    FROM stock_units u
    JOIN piece_skus ps ON ps.id = u.piece_sku_id JOIN variants v ON v.id = ps.variant_id JOIN finishes f ON f.id = v.finish_id
    WHERE u.piece_sku_id = ${pieceSkuId}::uuid AND u.location_id = ${locationId}::uuid
      AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER' -- custom colours are made, never borrowed (DECISIONS 101)
      AND u.status IN ('ON_DISPLAY', 'IN_STOCK') AND u.commitment = 'FREE'
    ORDER BY u.created_at, u.id
    LIMIT ${n}
    FOR UPDATE OF u SKIP LOCKED`;
  return rows.map((r) => ({ id: r.id, serial: r.serial, pieceSkuId: r.piece_sku_id, locationId: r.location_id, status: r.status, commitment: r.commitment, version: r.version }));
}

/** Lock one whole displayed set at `locationId` (R1, SKIP LOCKED). Throws if it is no longer whole. */
export async function lockDisplaySet(tx: Tx, pieces: SetPieceNeed[], locationId: string, locationNameAr: string): Promise<Map<string, LockedUnit[]>> {
  const out = new Map<string, LockedUnit[]>();
  for (const p of pieces) {
    const units = await lockDisplayPieces(tx, p.pieceSkuId, p.qtyPerSet, locationId);
    if (units.length < p.qtyPerSet) {
      throw new DomainError(`الطقم المعروض في ${locationNameAr} مبقاش كامل — ارجع للمراجعة`, "BORROW_GONE", 409);
    }
    out.set(p.pieceSkuId, units);
  }
  return out;
}

/** Open the DISPLAY_BORROW hold that the CEO decides. */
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
    await moveUnit(tx, actor, u, "HOLD", { refType: "reservation", refId: reservationId, note: `معروض في ${fromName} — عقد ${contractNumber}` });
    await tx.allocation.create({ data: { reservationId, requirementId, unitId: u.id } });
  }
}

/** Ask the CEO; tell the showroom's manager that pieces of his display may leave. */
export async function notifyBorrowRequested(tx: Tx, a: { fromLocationId: string; fromName: string; branchName: string; contractNumber: string; models: string; holdHours: number }) {
  await notifyUsers(tx, await usersWithPermission(tx, "borrow.decide"), {
    type: "borrow.pending",
    titleAr: `${a.branchName} عايز قطع من المعروض في ${a.fromName}`,
    bodyAr: `${a.models} — عقد ${a.contractNumber}. وافق أو ارفض قبل ${a.holdHours} ساعة`,
    link: "/dashboard",
  });
  await notifyUsers(tx, await showroomManagers(tx, a.fromLocationId), {
    type: "borrow.asked",
    titleAr: `${a.branchName} طالب قطع من المعروض عندك`,
    bodyAr: `${a.models} — عقد ${a.contractNumber}. مستني موافقة مدير الشركة`,
    link: "/notifications",
  });
}

/** The managers of the showroom that displays the set. */
export function showroomManagers(tx: Tx, locationId: string) {
  return usersWithPermission(tx, "reservation.decide", locationId);
}

/**
 * After the CEO approved: the pieces are the contract's and stay in the showroom. The customer
 * gets them there, from its manager, when the whole contract is ready (no transfer).
 */
export async function afterBorrowApproved(
  tx: Tx,
  _actor: Actor,
  r: { id: string; contractId: string; branchId: string; requestedBy: string; approverLocationId: string; contract: { contractNumber: string }; allocations: { unitId: string }[] },
) {
  const from = await tx.location.findUniqueOrThrow({ where: { id: r.approverLocationId } });
  const link = `/contracts/${r.contractId}`;
  await notifyUsers(tx, [r.requestedBy, ...(await usersWithPermission(tx, "reservation.decide", r.branchId))], {
    type: "borrow.approved",
    titleAr: `مدير الشركة وافق — القطع المعروضة في ${from.nameAr} اتحجزت على عقد ${r.contract.contractNumber}`,
    bodyAr: `${r.allocations.length} قطعة — العميل هيستلمها من ${from.nameAr}`,
    link,
  });
  await notifyUsers(tx, await showroomManagers(tx, from.id), {
    type: "borrow.handover",
    titleAr: `مدير الشركة وافق — ${r.allocations.length} قطعة من المعروض عندك اتباعت (عقد ${r.contract.contractNumber})`,
    bodyAr: "سيبها في المعرض. لما العقد يجهز كله، العميل هيستلمها منك: افتح العقد ودوس سلّم للعميل.",
    link,
  });
}

/** The pieces stay on display (refused, expired or cancelled): tell the branch, refill from the factory. */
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
    titleAr: `القطع المعروضة في ${from?.nameAr ?? "الفرع التاني"} مش هتيجي لعقد ${r.contract.contractNumber}`,
    bodyAr: `${why}${sent.length ? " — القطع اتبعتت للمصنع" : ""}`,
    link: `/contracts/${r.contractId}`,
  });
  if (from) {
    await notifyUsers(tx, await showroomManagers(tx, from.id), {
      type: "borrow.stays",
      titleAr: `القطع المعروضة عندك فاضلة معروضة (عقد ${r.contract.contractNumber})`,
      bodyAr: why,
      link: "/notifications",
    });
  }
}
