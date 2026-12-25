import type { Tx } from "@/lib/db";
import type { UnitStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { moveUnit, lockUnit, type LockedUnit } from "@/domain/stock/movements";
import { isReservable } from "@/domain/stock/state";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";

/**
 * R1: pick and lock up to `n` free units of one piece in ONE statement with
 * FOR UPDATE SKIP LOCKED, so concurrent requests never get the same unit.
 * Sources: the warehouses first, then the contract's own branch. Never another branch, whatever the
 * piece's status there: that needs the CEO (DECISIONS 126, domain/reservations/borrow.ts).
 * Display pieces are used only when explicitly asked for (fromDisplay) and allowed, and only from
 * the contract's own showroom (owner 2026-12-17: another showroom's set is borrowed whole, see
 * domain/reservations/borrow.ts). Custom colour pieces are never picked (DECISIONS 101).
 */
export async function pickFreeUnits(
  tx: Tx,
  args: { pieceSkuId: string; n: number; branchId: string; fromDisplay: boolean; displayAllowed: boolean },
): Promise<LockedUnit[]> {
  if (args.n <= 0) return [];
  const statuses: UnitStatus[] = args.fromDisplay ? (args.displayAllowed ? ["ON_DISPLAY"] : []) : ["IN_STOCK"];
  if (!statuses.length) return [];
  const rows = await tx.$queryRaw<
    { id: string; serial: string; piece_sku_id: string; location_id: string; status: UnitStatus; commitment: LockedUnit["commitment"]; version: number }[]
  >`
    SELECT u.id, u.serial, u.piece_sku_id, u.location_id, u.status, u.commitment, u.version
    FROM stock_units u
    JOIN locations l ON l.id = u.location_id
    JOIN piece_skus ps ON ps.id = u.piece_sku_id
    JOIN variants v ON v.id = ps.variant_id
    JOIN finishes f ON f.id = v.finish_id
    WHERE u.piece_sku_id = ${args.pieceSkuId}::uuid
      -- owner 2026-12-19 (DECISIONS 101): custom colours are made for the contract, never picked
      AND f.code NOT LIKE 'C-%' AND f.code <> 'X-OTHER'
      AND u.commitment = 'FREE'
      AND u.status = ANY(${statuses}::"UnitStatus"[])
      AND l.is_active
      AND (l.id = ${args.branchId}::uuid OR (${!args.fromDisplay} AND l.type = 'WAREHOUSE'))
    ORDER BY CASE WHEN l.type = 'WAREHOUSE' THEN 0 ELSE 1 END,
             l.sort, u.created_at, u.id
    LIMIT ${args.n}
    FOR UPDATE OF u SKIP LOCKED`;
  return rows.map((r) => ({
    id: r.id,
    serial: r.serial,
    pieceSkuId: r.piece_sku_id,
    locationId: r.location_id,
    status: r.status,
    commitment: r.commitment,
    version: r.version,
  }));
}

/** Owner 2026-12-19 (DECISIONS 101): a custom colour piece is made for its contract, never taken. */
export async function isCustomPiece(tx: Tx, pieceSkuId: string): Promise<boolean> {
  const sku = await tx.pieceSku.findUnique({ where: { id: pieceSkuId }, select: { variant: { select: { finish: { select: { code: true } } } } } });
  return !!sku && isCustomFinishCode(sku.variant.finish.code);
}
export const CUSTOM_MADE_MESSAGE = "القطعة دي لون خاص — بتتصنع في المصنع للعقد، مش بتتاخد من المخزن أو المعارض";

/**
 * Count free units per piece (no locks) — used by previews and stock screens. With `branchId`,
 * only what a contract of that branch may take by itself counts: the warehouses and its own showroom.
 */
export async function freeCounts(
  tx: Tx,
  pieceSkuIds: string[],
  branchId?: string | null,
): Promise<Map<string, { inStock: number; onDisplay: number }>> {
  const out = new Map<string, { inStock: number; onDisplay: number }>();
  if (!pieceSkuIds.length) return out;
  const anyBranch = !branchId;
  const rows = await tx.$queryRaw<{ piece_sku_id: string; in_stock: number; on_display: number }[]>`
    SELECT u.piece_sku_id,
           count(*) FILTER (WHERE u.status = 'IN_STOCK' AND (${anyBranch} OR l.type = 'WAREHOUSE' OR l.id = ${branchId ?? null}::uuid))::int AS in_stock,
           count(*) FILTER (WHERE u.status = 'ON_DISPLAY' AND (${anyBranch} OR l.id = ${branchId ?? null}::uuid))::int AS on_display
    FROM stock_units u JOIN locations l ON l.id = u.location_id
    WHERE u.piece_sku_id = ANY(${pieceSkuIds}::uuid[]) AND u.commitment = 'FREE'
      AND l.is_active AND l.type IN ('WAREHOUSE', 'BRANCH')
    GROUP BY u.piece_sku_id`;
  for (const r of rows) out.set(r.piece_sku_id, { inStock: r.in_stock, onDisplay: r.on_display });
  return out;
}

export interface ReleasedUnit {
  unitId: string;
  pieceSkuId: string;
}

/**
 * Close one active allocation and free its unit (RELEASE movement).
 * The caller must call `afterRelease` with the returned units to run R8 offers.
 */
export async function releaseAllocation(
  tx: Tx,
  actor: Actor,
  allocation: { id: string; unitId: string; reservationId: string },
  reason: string,
): Promise<ReleasedUnit | null> {
  await tx.allocation.update({
    where: { id: allocation.id },
    data: { isActive: false, releasedAt: new Date(), releaseReason: reason },
  });
  const unit = await lockUnit(tx, allocation.unitId);
  if (unit.commitment === "FREE" || unit.status === "DELIVERED" || unit.status === "LOST" || unit.status === "VOID") return null;
  await moveUnit(tx, actor, unit, "RELEASE", { refType: "reservation", refId: allocation.reservationId, note: reason });
  return { unitId: unit.id, pieceSkuId: unit.pieceSkuId };
}

export function reservableNow(u: Pick<LockedUnit, "status" | "commitment">, displayAllowed: boolean) {
  return isReservable(u, displayAllowed);
}
