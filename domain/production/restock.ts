/**
 * Owner 2026-12-17 — "نواقص مخزون": when pieces leave a full set in the main warehouse (a piece
 * sold alone, a set split between contracts), the rest of that set is no longer a full set. The
 * factory division that makes the model sees exactly which pieces would complete it, and its
 * manager presses "صنّع" to open a STOCK request for them (never automatic). Pieces already on an
 * open STOCK request to the warehouse (made by the factory or asked for by hand) are not counted
 * again. Standard finishes only: custom colours are made to order.
 */
import { z } from "zod";
import { prisma, type Db } from "@/lib/db";
import { company } from "@/config/company";
import type { Actor } from "@/domain/core/actor";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { idempotent } from "@/domain/core/idempotency";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { assertDivisionAccess, divisionCodeForCategory } from "@/domain/factory/divisions";
import { insertProductionRequest } from "./service";

const isColourFinish = (code: string) => code.startsWith("C-") || code === "X-OTHER";

export interface RestockPiece {
  pieceSkuId: string;
  name: string;
  qtyPerSet: number;
  free: number;
  open: number;
  missing: number;
}

export interface RestockRow {
  variantId: string;
  modelName: string;
  finishName: string;
  category: string;
  divisionId: string;
  /** Sets the warehouse would hold once the missing pieces arrive. */
  sets: number;
  /** Full sets free in the warehouse now. */
  fullNow: number;
  pieces: RestockPiece[];
  missing: number;
}

/**
 * Pure rule (unit-tested): with `free` pieces of each kind in the warehouse and `open` already
 * ordered, the sets to complete are as many as the most-present piece starts, and each piece is
 * missing what it lacks for that many sets.
 */
export function restockPlan(pieces: { qtyPerSet: number; free: number; open: number }[]) {
  const per = (p: { qtyPerSet: number }) => Math.max(1, p.qtyPerSet);
  const sets = pieces.length ? Math.max(0, ...pieces.map((p) => Math.ceil(p.free / per(p)))) : 0;
  const fullNow = pieces.length ? Math.min(...pieces.map((p) => Math.floor(p.free / per(p)))) : 0;
  const missing = pieces.map((p) => Math.max(0, sets * per(p) - p.free - p.open));
  return { sets, fullNow, missing };
}

async function mainWarehouse(db: Db) {
  return db.location.findFirst({ where: { code: company.warehouses[0]!.code, isActive: true } });
}

/** Broken sets in the main warehouse, per factory division (null = all divisions). */
export async function restockNeeds(divisionId?: string | null, db: Db = prisma): Promise<RestockRow[]> {
  const wh = await mainWarehouse(db);
  if (!wh) return [];
  const [variants, divisions] = await Promise.all([
    db.variant.findMany({
      where: { isActive: true, model: { isActive: true }, pieces: { some: { isActive: true } } },
      include: {
        finish: true,
        model: { include: { category: true } },
        pieces: { where: { isActive: true }, include: { pieceType: true }, orderBy: { pieceType: { nameAr: "asc" } } },
      },
    }),
    db.factoryDivision.findMany(),
  ]);
  const divisionOf = (cat: { divisionId: string | null; nameAr: string }) =>
    cat.divisionId ?? divisions.find((d) => d.code === divisionCodeForCategory(cat.nameAr))?.id ?? null;
  const standard = variants.filter((v) => !isColourFinish(v.finish.code) && (!divisionId || divisionOf(v.model.category) === divisionId));
  const skuIds = standard.flatMap((v) => v.pieces.map((p) => p.id));
  if (!skuIds.length) return [];
  const [freeRows, openRows] = await Promise.all([
    db.$queryRaw<{ piece_sku_id: string; free: number }[]>`
      SELECT piece_sku_id, free FROM v_piece_availability WHERE location_id = ${wh.id}::uuid AND piece_sku_id = ANY(${skuIds}::uuid[])`,
    db.$queryRaw<{ piece_sku_id: string; open: number }[]>`
      SELECT l.piece_sku_id, sum(l.qty - l.qty_received)::int AS open
      FROM production_request_lines l JOIN production_requests r ON r.id = l.request_id
      WHERE r.purpose = 'STOCK' AND r.status IN ('NEW', 'IN_PROGRESS', 'READY') AND r.destination_location_id = ${wh.id}::uuid
        AND l.piece_sku_id = ANY(${skuIds}::uuid[])
      GROUP BY l.piece_sku_id`,
  ]);
  const free = new Map(freeRows.map((r) => [r.piece_sku_id, Number(r.free)]));
  const open = new Map(openRows.map((r) => [r.piece_sku_id, Math.max(0, Number(r.open))]));
  const out: RestockRow[] = [];
  for (const v of standard) {
    const base = v.pieces.map((p) => ({ qtyPerSet: p.qtyPerSet, free: free.get(p.id) ?? 0, open: open.get(p.id) ?? 0 }));
    const plan = restockPlan(base);
    const total = plan.missing.reduce((a, b) => a + b, 0);
    if (!total) continue;
    out.push({
      variantId: v.id,
      modelName: v.model.nameAr,
      finishName: v.finish.nameAr,
      category: v.model.category.nameAr,
      divisionId: divisionOf(v.model.category) ?? "",
      sets: plan.sets,
      fullNow: plan.fullNow,
      pieces: v.pieces.map((p, i) => ({ pieceSkuId: p.id, name: p.pieceType.nameAr, ...base[i]!, missing: plan.missing[i]! })),
      missing: total,
    });
  }
  return out.sort((a, b) => a.category.localeCompare(b.category, "ar") || a.modelName.localeCompare(b.modelName, "ar"));
}

export const restockSchema = z.object({ requestId: requestIdSchema, variantId: uuidSchema });

/** "صنّع": open one STOCK request for the pieces that complete this model's sets in the warehouse. */
export async function createRestockRequest(actor: Actor, raw: z.input<typeof restockSchema>) {
  assertCan(actor, "production.restock", "تصنيع النواقص لمدير المصنع بس");
  const input = restockSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "production.restock", async (tx) => {
    // One press at a time per model, so two managers can't order the same pieces twice.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"restock:" + input.variantId}))`;
    const variant = await tx.variant.findUnique({ where: { id: input.variantId }, include: { model: true, finish: true } });
    if (!variant) throw new NotFoundError("الموديل ده مش موجود");
    const row = (await restockNeeds(null, tx)).find((r) => r.variantId === input.variantId);
    if (!row) throw new DomainError("الأطقم دي كاملة خلاص أو القطع اتطلبت قبل كده", "NOTHING_MISSING");
    assertDivisionAccess(actor, row.divisionId, "الموديل ده تبع القسم التاني في المصنع");
    const wh = await mainWarehouse(tx);
    if (!wh) throw new DomainError("مفيش مخزن متسجل");
    const lines = row.pieces.filter((p) => p.missing > 0).map((p) => ({ pieceSkuId: p.pieceSkuId, qty: p.missing, requirementId: null }));
    const pr = await insertProductionRequest(tx, actor, {
      branchId: wh.id,
      purpose: "STOCK",
      contract: null,
      variant,
      destinationId: wh.id,
      attachmentId: null,
      notes: `نواقص مخزون — تكملة ${row.sets} طقم في ${wh.nameAr}`,
      neededBy: null,
      urgent: false,
      clientRequestId: input.requestId,
      lines,
      isAuto: false,
    });
    await tx.productionRequest.update({ where: { id: pr.id }, data: { isRestock: true } });
    return { ...pr, pieces: lines.reduce((a, l) => a + l.qty, 0) };
  });
}
