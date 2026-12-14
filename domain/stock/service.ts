import { z } from "zod";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers } from "@/domain/core/notify";
import { qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { createUnit, lockUnit, moveUnit } from "./movements";
import { releaseAllocation } from "@/domain/reservations/allocate";
import { afterRelease } from "@/domain/production/offers";
import { linkPhotosToEach, PHOTO_MAX_PER_ITEM } from "@/domain/production/attachments";

export const openingBalanceSchema = z.object({
  requestId: requestIdSchema,
  locationId: uuidSchema,
  rows: z
    .array(
      z.object({
        pieceSkuId: uuidSchema,
        qty: qtySchema,
        status: z.enum(["IN_STOCK", "ON_DISPLAY", "DAMAGED"]).default("IN_STOCK"),
        /** Photos of these pieces (e.g. a display set in another colour); rows with the same photos share them. */
        photoIds: z.array(uuidSchema).max(PHOTO_MAX_PER_ITEM).optional(),
      }),
    )
    .min(1, { message: "ضيف سطر واحد على الأقل" })
    .max(200),
});

/** Opening balance / add units (WAREHOUSE_MANAGER, ADMIN). Labels are queued for printing. */
export async function addOpeningBalance(actor: Actor, raw: z.input<typeof openingBalanceSchema>) {
  assertCan(actor, "units.opening", "مش مسموحلك تضيف رصيد افتتاحي");
  const input = openingBalanceSchema.parse(raw);
  if (actor.role === "BRANCH_MANAGER" && input.locationId !== actor.locationId) throw new ForbiddenError("تقدر تسجّل رصيد معرض فرعك بس");
  const total = input.rows.reduce((s, r) => s + r.qty, 0);
  if (total > 2000) throw new DomainError("أقصى حاجة 2000 قطعة في المرة");
  return idempotent(input.requestId, actor.id, "units.opening", async (tx) => {
    const loc = await tx.location.findUnique({ where: { id: input.locationId } });
    if (!loc || !loc.isActive || !["WAREHOUSE", "BRANCH"].includes(loc.type)) throw new DomainError("اختار مكان صحيح");
    const serials: string[] = [];
    const ids: string[] = [];
    const photoGroups = new Map<string, { photoIds: string[]; unitIds: string[] }>();
    for (const r of input.rows) {
      const sku = await tx.pieceSku.findUnique({ where: { id: r.pieceSkuId } });
      if (!sku || !sku.isActive) throw new DomainError("فيه قطعة مش موجودة في الكتالوج");
      if (r.status === "ON_DISPLAY" && loc.type !== "BRANCH") throw new DomainError("القطع المعروضة بتكون في الفروع بس");
      for (let i = 0; i < r.qty; i++) {
        const serial = await codes.unitSerial(tx);
        const u = await createUnit(tx, actor, {
          serial,
          qrToken: crypto.randomUUID(),
          pieceSkuId: sku.id,
          locationId: loc.id,
          status: r.status,
          type: "OPENING_BALANCE",
          refType: "opening_balance",
          refId: input.requestId,
        });
        serials.push(serial);
        ids.push(u.id);
        if (r.photoIds?.length) {
          const key = [...new Set(r.photoIds)].sort().join(",");
          const g = photoGroups.get(key) ?? { photoIds: [...new Set(r.photoIds)], unitIds: [] };
          g.unitIds.push(u.id);
          photoGroups.set(key, g);
        }
      }
    }
    for (const g of photoGroups.values()) await linkPhotosToEach(tx, actor, g.photoIds, "UNIT_PHOTO", "stock_unit", g.unitIds);
    await audit(tx, actor, "units.opening", "location", loc.id, null, { rows: input.rows, serials });
    await emit(tx, { type: "stock" });
    return { count: serials.length, first: serials[0], last: serials.at(-1), unitIds: ids };
  });
}

export type ConditionAction = "MARK_DAMAGED" | "REPAIRED" | "DISPLAY_ON" | "DISPLAY_OFF";

/**
 * Physical-condition changes by the warehouse manager. Marking a held/reserved unit damaged
 * releases it from its contract first (the contract goes back to short and its branch manager
 * is told).
 */
export async function changeCondition(
  actor: Actor,
  input: { requestId: string; unitId: string; action: ConditionAction; note?: string | null },
) {
  assertCan(actor, "units.condition", "تغيير حالة القطعة لمدير المخزن");
  return idempotent(input.requestId, actor.id, `unit.${input.action}`, async (tx) => {
    let unit = await lockUnit(tx, input.unitId);
    const released = [];
    if (input.action === "MARK_DAMAGED" && unit.commitment !== "FREE") {
      const alloc = await tx.allocation.findFirst({
        where: { unitId: unit.id, isActive: true },
        include: { reservation: { include: { contract: true } } },
      });
      if (alloc) {
        await releaseAllocation(tx, actor, alloc, "القطعة اتعلمت تالفة");
        await notifyUsers(tx, await branchManagers(tx, alloc.reservation.branchId), {
          type: "unit.damaged",
          titleAr: `قطعة على عقد ${alloc.reservation.contract.contractNumber} طلعت تالفة`,
          bodyAr: `${unit.serial} اتشالت من العقد — العقد رجع فيه نقص`,
          link: `/contracts/${alloc.reservation.contractId}`,
        });
      }
      unit = await lockUnit(tx, unit.id);
    }
    const before = { status: unit.status, commitment: unit.commitment };
    const after = await moveUnit(tx, actor, unit, input.action, { note: input.note ?? undefined, refType: "unit", refId: unit.id });
    if (input.action === "REPAIRED") released.push({ unitId: unit.id, pieceSkuId: unit.pieceSkuId });
    await audit(tx, actor, `unit.${input.action.toLowerCase()}`, "stock_unit", unit.id, before, {
      status: after.status,
      commitment: after.commitment,
    });
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "stock" });
    return { status: after.status };
  });
}

/** Mark queued labels as printed. */
export async function markLabelsPrinted(actor: Actor, unitIds: string[]) {
  if (!["WAREHOUSE_MANAGER", "ADMIN"].includes(actor.role)) throw new ForbiddenError();
  const { withTx } = await import("@/lib/db");
  await withTx(async (tx) => {
    await tx.labelQueue.updateMany({ where: { unitId: { in: unitIds }, printedAt: null }, data: { printedAt: new Date() } });
    await tx.stockUnit.updateMany({ where: { id: { in: unitIds } }, data: { labelPrintedAt: new Date() } });
    await audit(tx, actor, "labels.printed", "stock_unit", null, null, { count: unitIds.length });
  });
}

/** Add photos to a piece already in stock (WAREHOUSE_MANAGER, ADMIN), e.g. a display piece in another colour. */
export async function addUnitPhotos(actor: Actor, input: { requestId: string; unitId: string; photoIds: string[] }) {
  assertCan(actor, "units.photos", "مش مسموحلك تضيف صور للقطع");
  const photoIds = z.array(uuidSchema).min(1, { message: "ارفع صورة" }).max(PHOTO_MAX_PER_ITEM).parse(input.photoIds);
  return idempotent(requestIdSchema.parse(input.requestId), actor.id, "unit.photos", async (tx) => {
    const unit = await tx.stockUnit.findUnique({ where: { id: uuidSchema.parse(input.unitId) } });
    if (!unit) throw new DomainError("القطعة مش موجودة");
    if (actor.role === "BRANCH_MANAGER" && unit.locationId !== actor.locationId) throw new ForbiddenError("تقدر تضيف صور لقطع فرعك بس");
    const existing = await tx.entityAttachment.count({ where: { entityType: "stock_unit", entityId: unit.id } });
    if (existing + new Set(photoIds).size > PHOTO_MAX_PER_ITEM) throw new DomainError(`أقصى عدد ${PHOTO_MAX_PER_ITEM} صور للقطعة`);
    await linkPhotosToEach(tx, actor, photoIds, "UNIT_PHOTO", "stock_unit", [unit.id]);
    await audit(tx, actor, "unit.photos", "stock_unit", unit.id, null, { photoIds });
    await emit(tx, { type: "stock" });
    return { ok: true };
  });
}
