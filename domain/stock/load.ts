import { z } from "zod";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { withTx } from "@/lib/db";
import { releaseAllocation } from "@/domain/reservations/allocate";
import { createUnit, lockUnit, moveUnit } from "./movements";

/**
 * A one-time stock load ordered by the owner: optionally cancel (ENTRY_VOID) every unit that is
 * still stock anywhere, then register full sets at one location. Runs once per `marker` (an
 * idempotency key): running it again, or on the next deploy, changes nothing.
 */
export const stockLoadSchema = z.object({
  marker: z.string().uuid(),
  locationCode: z.string().min(1),
  reason: z.string().min(3),
  voidOthers: z.boolean(),
  sets: z.array(z.object({ model: z.string().min(1), sets: z.number().int().min(1).max(500) })).min(1),
});
export type StockLoad = z.infer<typeof stockLoadSchema>;

export async function applyStockLoad(raw: StockLoad) {
  const load = stockLoadSchema.parse(raw);
  const actor = SYSTEM_ACTOR;
  return withTx(
    async (tx) => {
      const done = await tx.idempotencyKey.findUnique({ where: { key: load.marker } });
      if (done) return { skipped: true as const, voided: 0, released: 0, inTransit: 0, created: 0 };
      const loc = await tx.location.findUnique({ where: { code: load.locationCode } });
      if (!loc || !loc.isActive) throw new DomainError(`المكان ${load.locationCode} مش موجود`);

      // Resolve every model first: nothing is written if one is missing.
      const plan: { pieceSkuId: string; qty: number }[] = [];
      for (const s of load.sets) {
        const variants = await tx.variant.findMany({
          where: { isActive: true, model: { code: s.model, isActive: true } },
          include: { pieces: { where: { isActive: true } } },
        });
        if (variants.length !== 1 || !variants[0]!.pieces.length) throw new DomainError(`الموديل ${s.model} مش في الكتالوج (أو له أكتر من تشطيب)`);
        for (const p of variants[0]!.pieces) plan.push({ pieceSkuId: p.id, qty: s.sets * p.qtyPerSet });
      }

      let voided = 0;
      let released = 0;
      let inTransit = 0;
      if (load.voidOthers) {
        const live = await tx.stockUnit.findMany({
          where: { status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED", "IN_TRANSIT"] } },
          select: { id: true },
          orderBy: { serial: "asc" },
        });
        for (const { id } of live) {
          let unit = await lockUnit(tx, id);
          if (unit.status === "IN_TRANSIT") { inTransit++; continue; }
          if (unit.commitment !== "FREE") {
            const alloc = await tx.allocation.findFirst({ where: { unitId: unit.id, isActive: true } });
            if (alloc && (await releaseAllocation(tx, actor, alloc, load.reason))) released++;
            unit = await lockUnit(tx, id);
          }
          await moveUnit(tx, actor, unit, "ENTRY_VOID", { note: load.reason, refType: "stock_load", refId: load.marker });
          await tx.labelQueue.updateMany({ where: { unitId: unit.id, printedAt: null }, data: { printedAt: new Date() } });
          voided++;
        }
      }

      let created = 0;
      for (const p of plan) {
        for (let i = 0; i < p.qty; i++) {
          await createUnit(tx, actor, {
            serial: await codes.unitSerial(tx),
            qrToken: crypto.randomUUID(),
            pieceSkuId: p.pieceSkuId,
            locationId: loc.id,
            type: "OPENING_BALANCE",
            refType: "stock_load",
            refId: load.marker,
          });
          created++;
        }
      }
      const result = { skipped: false as const, voided, released, inTransit, created };
      await audit(tx, actor, "stock.load", "location", loc.id, null, { ...result, reason: load.reason, sets: load.sets });
      await tx.idempotencyKey.create({ data: { key: load.marker, userId: actor.id, action: "stock.load", result } });
      await emit(tx, { type: "stock" });
      return result;
    },
    { timeoutMs: 300_000 },
  );
}
