import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { withTx } from "@/lib/db";
import { assertCan } from "@/lib/permissions";
import { releaseAllocation } from "@/domain/reservations/allocate";
import { lockUnit, moveUnit } from "@/domain/stock/movements";

/**
 * Owner 2026-12-19 (DECISIONS 100): show only the models he sells. Every active model whose code is
 * not in `keep` is turned off (never deleted): it leaves the contract form and catalog lists.
 * With `voidReason`, the live units of those models are cancelled too (ENTRY_VOID, "registered by
 * mistake"), releasing any hold first; units on the road are left alone and counted.
 * Turning a model back on is the usual catalog edit. Running it again changes nothing.
 */
export async function keepOnlyModels(actor: Actor, keep: string[], voidReason?: string) {
  assertCan(actor, "catalog.edit");
  const codes = [...new Set(keep.map((c) => c.trim().toUpperCase()).filter(Boolean))];
  if (!codes.length) throw new DomainError("لازم موديل واحد على الأقل يفضل شغال");
  const reason = voidReason?.trim();
  if (voidReason !== undefined && (!reason || reason.length < 3)) throw new DomainError("اكتب سبب إلغاء القطع");
  return withTx(
    async (tx) => {
      const known = await tx.productModel.findMany({ where: { code: { in: codes } }, select: { code: true } });
      const missing = codes.filter((c) => !known.some((k) => k.code === c));
      if (missing.length) throw new DomainError(`الموديلات دي مش موجودة: ${missing.join("، ")}`);
      const off = await tx.productModel.findMany({ where: { isActive: true, code: { notIn: codes } }, orderBy: { code: "asc" } });
      for (const m of off) {
        const after = await tx.productModel.update({ where: { id: m.id }, data: { isActive: false } });
        await audit(tx, actor, "model.update", "product_model", m.id, m, after);
      }
      let voided = 0;
      let released = 0;
      let inTransit = 0;
      if (reason && off.length) {
        const live = await tx.stockUnit.findMany({
          where: { status: { in: ["IN_STOCK", "ON_DISPLAY", "DAMAGED", "IN_TRANSIT"] }, pieceSku: { variant: { modelId: { in: off.map((m) => m.id) } } } },
          select: { id: true },
          orderBy: { serial: "asc" },
        });
        for (const { id } of live) {
          let unit = await lockUnit(tx, id);
          if (unit.status === "IN_TRANSIT") { inTransit++; continue; }
          if (unit.commitment !== "FREE") {
            const alloc = await tx.allocation.findFirst({ where: { unitId: unit.id, isActive: true } });
            if (alloc && (await releaseAllocation(tx, actor, alloc, reason))) released++;
            unit = await lockUnit(tx, id);
          }
          await moveUnit(tx, actor, unit, "ENTRY_VOID", { note: reason, refType: "catalog_keep" });
          await tx.labelQueue.updateMany({ where: { unitId: unit.id, printedAt: null }, data: { printedAt: new Date() } });
          voided++;
        }
      }
      if (off.length) await emit(tx, { type: "catalog", ids: off.map((m) => m.id) });
      return { kept: codes.length, turnedOff: off.map((m) => m.code), voided, released, inTransit };
    },
    { timeoutMs: 120_000 },
  );
}
