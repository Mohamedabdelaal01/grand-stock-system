import type { Db } from "@/lib/db";

export interface SetPiece {
  pieceSkuId: string;
  qtyPerSet: number;
}

export interface LineForExpansion {
  kind: "SET" | "PIECE";
  qty: number;
  pieceSkuId?: string | null;
  setPieces: SetPiece[];
}

/** Expand a contract line into one requirement per piece type (SET lines use the set's bill of pieces). */
export function expandLine(line: LineForExpansion): { pieceSkuId: string; qty: number }[] {
  if (line.kind === "PIECE") {
    if (!line.pieceSkuId) return [];
    return [{ pieceSkuId: line.pieceSkuId, qty: line.qty }];
  }
  return line.setPieces.map((p) => ({ pieceSkuId: p.pieceSkuId, qty: p.qtyPerSet * line.qty }));
}

export interface RequirementCounts {
  qtyRequired: number;
  qtyDelivered: number;
  qtyHeld: number;
  qtyReserved: number;
  qtyInProduction: number;
}

/** Same formula as the v_requirement_status view, for unit tests and client display. */
export function shortOf(r: RequirementCounts): number {
  return Math.max(0, r.qtyRequired - r.qtyDelivered - r.qtyHeld - r.qtyReserved - r.qtyInProduction);
}

/** Complete sets available = MIN over the set's pieces of floor(free / qty_per_set). */
export function completeSets(pieces: { qtyPerSet: number; free: number }[]): number {
  if (!pieces.length) return 0;
  return Math.min(...pieces.map((p) => Math.floor(p.free / Math.max(1, p.qtyPerSet))));
}

export interface RequirementStatusRow {
  requirementId: string;
  contractId: string;
  contractLineId: string;
  pieceSkuId: string;
  qtyRequired: number;
  qtyDelivered: number;
  qtyHeld: number;
  qtyReserved: number;
  qtyInProduction: number;
  qtyShort: number;
}

export async function requirementStatus(db: Db, contractIds: string[]): Promise<RequirementStatusRow[]> {
  if (!contractIds.length) return [];
  const rows = await db.$queryRaw<
    {
      requirement_id: string;
      contract_id: string;
      contract_line_id: string;
      piece_sku_id: string;
      qty_required: number;
      qty_delivered: number;
      qty_held: number;
      qty_reserved: number;
      qty_in_production: number;
      qty_short: number;
    }[]
  >`SELECT * FROM v_requirement_status WHERE contract_id = ANY(${contractIds}::uuid[])`;
  return rows.map((r) => ({
    requirementId: r.requirement_id,
    contractId: r.contract_id,
    contractLineId: r.contract_line_id,
    pieceSkuId: r.piece_sku_id,
    qtyRequired: r.qty_required,
    qtyDelivered: r.qty_delivered,
    qtyHeld: r.qty_held,
    qtyReserved: r.qty_reserved,
    qtyInProduction: r.qty_in_production,
    qtyShort: r.qty_short,
  }));
}

/** Lock requirement rows (FOR UPDATE) and return their current status. */
export async function lockRequirements(db: Db, requirementIds: string[]): Promise<Map<string, RequirementStatusRow>> {
  if (requirementIds.length) {
    await db.$queryRaw`SELECT id FROM contract_requirements WHERE id = ANY(${requirementIds}::uuid[]) ORDER BY id FOR UPDATE`;
  }
  const rows = await db.$queryRaw<{ contract_id: string }[]>`
    SELECT DISTINCT contract_id FROM contract_requirements WHERE id = ANY(${requirementIds}::uuid[])`;
  const all = await requirementStatus(
    db,
    rows.map((r) => r.contract_id),
  );
  return new Map(all.filter((r) => requirementIds.includes(r.requirementId)).map((r) => [r.requirementId, r]));
}
