/**
 * Owner 2026-12-17 — "نواقص مخزون": when pieces leave a full set in the main warehouse (a piece
 * sold alone, a set split between contracts), the rest of that set is no longer a full set. The
 * factory division that makes the model sees exactly which pieces would complete it, and its
 * manager presses "صنّع" to open a STOCK request for them (never automatic). Pieces already on an
 * open STOCK request to the warehouse (made by the factory or asked for by hand) are not counted
 * again. Standard finishes only: custom colours are made to order.
 *
 * Owner 2026-12-21 (DECISIONS 108): the factory sees the warehouse stock beside its requests, and
 * each model is also short of what brings it up to its stock target: the model's own number
 * (variants.stock_target_sets, set by the CEO / ADMIN) or the shared `lowStockSets` setting.
 */
import { z } from "zod";
import { prisma, type Db } from "@/lib/db";
import { company } from "@/config/company";
import type { Actor } from "@/domain/core/actor";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { idempotent } from "@/domain/core/idempotency";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { getSettings } from "@/domain/core/settings";
import { audit } from "@/domain/core/audit";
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
  /** Missing pieces beyond the whole sets. */
  extra: number;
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
  /** Sets the warehouse should hold of this model. */
  target: number;
  /** true when the model has its own number, false when it follows the shared setting. */
  ownTarget: boolean;
  /** Whole sets missing (every piece of the set), the rest is in `pieces[].extra`. */
  wholeSets: number;
  pieces: RestockPiece[];
  missing: number;
}

/**
 * Pure rule (unit-tested): with `free` pieces of each kind in the warehouse and `open` already
 * ordered, the sets to complete are as many as the most-present piece starts, and never fewer than
 * the model's stock `target`; each piece is missing what it lacks for that many sets. `wholeSets`
 * is how many complete sets that adds up to, `extra` the pieces left over beyond them.
 */
export function restockPlan(pieces: { qtyPerSet: number; free: number; open: number }[], target = 0) {
  const per = (p: { qtyPerSet: number }) => Math.max(1, p.qtyPerSet);
  const started = pieces.length ? Math.max(0, ...pieces.map((p) => Math.ceil(p.free / per(p)))) : 0;
  const sets = pieces.length ? Math.max(started, target) : 0;
  const fullNow = pieces.length ? Math.min(...pieces.map((p) => Math.floor(p.free / per(p)))) : 0;
  const missing = pieces.map((p) => Math.max(0, sets * per(p) - p.free - p.open));
  const wholeSets = pieces.length ? Math.min(...pieces.map((p, i) => Math.floor(missing[i]! / per(p)))) : 0;
  const extra = pieces.map((p, i) => missing[i]! - wholeSets * per(p));
  return { sets, fullNow, missing, wholeSets, extra };
}

async function mainWarehouse(db: Db) {
  return db.location.findFirst({ where: { code: company.warehouses[0]!.code, isActive: true } });
}

/** Models short in the main warehouse, per factory division (null = all divisions). */
export async function restockNeeds(divisionId?: string | null, db: Db = prisma): Promise<RestockRow[]> {
  return (await stockLevels(divisionId, db)).filter((r) => r.missing > 0);
}

/**
 * Every standard model of a division (null = all) with its warehouse stock, its target and what
 * is missing: the factory page's "المخزون" panel. Short models first.
 */
export async function stockLevels(divisionId?: string | null, db: Db = prisma): Promise<RestockRow[]> {
  const wh = await mainWarehouse(db);
  if (!wh) return [];
  const sharedTarget = Number((await getSettings(db)).lowStockSets) || 0;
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
    const target = v.stockTargetSets ?? sharedTarget;
    const plan = restockPlan(base, target);
    const total = plan.missing.reduce((a, b) => a + b, 0);
    out.push({
      variantId: v.id,
      modelName: v.model.nameAr,
      finishName: v.finish.nameAr,
      category: v.model.category.nameAr,
      divisionId: divisionOf(v.model.category) ?? "",
      sets: plan.sets,
      fullNow: plan.fullNow,
      target,
      ownTarget: v.stockTargetSets !== null,
      wholeSets: plan.wholeSets,
      pieces: v.pieces.map((p, i) => ({ pieceSkuId: p.id, name: p.pieceType.nameAr, ...base[i]!, missing: plan.missing[i]!, extra: plan.extra[i]! })),
      missing: total,
    });
  }
  return out.sort(
    (a, b) => Number(b.missing > 0) - Number(a.missing > 0) || a.category.localeCompare(b.category, "ar") || a.modelName.localeCompare(b.modelName, "ar"),
  );
}

export const stockTargetSchema = z.object({
  requestId: requestIdSchema,
  variantId: uuidSchema,
  /** null = back to the shared number in the settings. */
  target: z.coerce.number({ message: "اكتب رقم" }).int("رقم صحيح من غير كسور").min(0, "مينفعش بالسالب").max(100, "الرقم كبير أوي").nullable(),
});

/** Owner 2026-12-21: how many sets of this model the warehouse should hold (CEO / ADMIN). */
export async function setStockTarget(actor: Actor, raw: z.input<typeof stockTargetSchema>) {
  assertCan(actor, "stock.target", "تحديد عدد أطقم المخزن للمدير التنفيذي والأدمن بس");
  const input = stockTargetSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "stock.target", async (tx) => {
    const v = await tx.variant.findUnique({ where: { id: input.variantId }, select: { id: true, stockTargetSets: true } });
    if (!v) throw new NotFoundError("الموديل ده مش موجود");
    if (v.stockTargetSets === input.target) return { target: input.target };
    await tx.variant.update({ where: { id: v.id }, data: { stockTargetSets: input.target } });
    await audit(tx, actor, "stock.target", "variant", v.id, { stockTargetSets: v.stockTargetSets }, { stockTargetSets: input.target });
    return { target: input.target };
  });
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
