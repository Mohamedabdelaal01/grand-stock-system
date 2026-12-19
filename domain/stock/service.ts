import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, ceoAndAdmins, notifyUsers } from "@/domain/core/notify";
import { qtySchema, requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { actsAs, assertCan } from "@/lib/permissions";
import { createUnit, lockUnit, moveUnit } from "./movements";
import { releaseAllocation } from "@/domain/reservations/allocate";
import { afterRelease } from "@/domain/production/offers";
import { linkPhotosToEach, PHOTO_MAX_PER_ITEM } from "@/domain/production/attachments";
import { assertBin, BIN_MESSAGES, binSchema, recordMissingParts } from "./places";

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
        /** DECISIONS 106: the warehouse bay these pieces are put in. */
        bin: binSchema,
        /** DECISIONS 106: a part missing from each of these pieces (e.g. "برواز"). */
        missingPart: z.string().trim().max(200).nullish().transform((x) => (x ? x : null)),
      }),
    )
    .min(1, { message: "ضيف سطر واحد على الأقل" })
    .max(200),
});

/**
 * Owner 2026-12-19: a showroom has no stock, everything there is on display; the warehouse has
 * no display. A sound piece entered for a showroom is therefore ON_DISPLAY, and ON_DISPLAY is
 * refused for the warehouse.
 */
export function openingStatus(locationType: string, status: "IN_STOCK" | "ON_DISPLAY" | "DAMAGED") {
  if (locationType === "BRANCH") return status === "DAMAGED" ? "DAMAGED" : "ON_DISPLAY";
  if (status === "ON_DISPLAY") throw new DomainError("المخزن مفيهوش معروض: القطعة يا سليمة يا تالفة");
  return status;
}

/**
 * Where this account records an opening balance (owner 2026-12-19): a branch manager his own
 * showroom, the warehouse manager the warehouse only (the showrooms are not his), ADMIN any.
 */
export function openingPlaces(actor: Actor): Prisma.LocationWhereInput {
  if (actsAs(actor, "units.opening", "BRANCH_MANAGER")) return { type: "BRANCH", id: actor.locationId ?? "00000000-0000-0000-0000-000000000000" };
  if (actsAs(actor, "units.opening", "WAREHOUSE_MANAGER")) return { type: "WAREHOUSE" };
  return { type: { in: ["WAREHOUSE", "BRANCH"] } };
}

/** Opening balance / add units (WAREHOUSE_MANAGER, ADMIN; a branch manager for his showroom). */
export async function addOpeningBalance(actor: Actor, raw: z.input<typeof openingBalanceSchema>) {
  assertCan(actor, "units.opening", "مش مسموحلك تضيف رصيد افتتاحي");
  const input = openingBalanceSchema.parse(raw);
  if (actsAs(actor, "units.opening", "BRANCH_MANAGER") && input.locationId !== actor.locationId) throw new ForbiddenError("تقدر تسجّل رصيد معرض فرعك بس");
  const total = input.rows.reduce((s, r) => s + r.qty, 0);
  if (total > 2000) throw new DomainError("أقصى حاجة 2000 قطعة في المرة");
  return idempotent(input.requestId, actor.id, "units.opening", async (tx) => {
    const loc = await tx.location.findUnique({ where: { id: input.locationId } });
    if (!loc || !loc.isActive || !["WAREHOUSE", "BRANCH"].includes(loc.type)) throw new DomainError("اختار مكان صحيح");
    if (actsAs(actor, "units.opening", "WAREHOUSE_MANAGER") && loc.type !== "WAREHOUSE") {
      throw new ForbiddenError("مدير المخزن بيسجّل رصيد المخزن بس، ورصيد كل معرض بيسجّله مدير الفرع");
    }
    const serials: string[] = [];
    const ids: string[] = [];
    const photoGroups = new Map<string, { photoIds: string[]; unitIds: string[] }>();
    for (const r of input.rows) {
      const sku = await tx.pieceSku.findUnique({ where: { id: r.pieceSkuId } });
      if (!sku || !sku.isActive) throw new DomainError("فيه قطعة مش موجودة في الكتالوج");
      const status = openingStatus(loc.type, r.status);
      if (r.bin && loc.type !== "WAREHOUSE") throw new DomainError(BIN_MESSAGES.notWarehouse);
      const bin = await assertBin(tx, r.bin);
      const rowIds: string[] = [];
      for (let i = 0; i < r.qty; i++) {
        const serial = await codes.unitSerial(tx);
        const u = await createUnit(tx, actor, {
          serial,
          qrToken: crypto.randomUUID(),
          pieceSkuId: sku.id,
          locationId: loc.id,
          status,
          type: "OPENING_BALANCE",
          bin,
          refType: "opening_balance",
          refId: input.requestId,
        });
        serials.push(serial);
        ids.push(u.id);
        rowIds.push(u.id);
        if (r.photoIds?.length) {
          const key = [...new Set(r.photoIds)].sort().join(",");
          const g = photoGroups.get(key) ?? { photoIds: [...new Set(r.photoIds)], unitIds: [] };
          g.unitIds.push(u.id);
          photoGroups.set(key, g);
        }
      }
      if (r.missingPart) await recordMissingParts(tx, actor, rowIds, r.missingPart);
    }
    for (const g of photoGroups.values()) await linkPhotosToEach(tx, actor, g.photoIds, "UNIT_PHOTO", "stock_unit", g.unitIds);
    const rows = input.rows.map((r) => ({ ...r, status: openingStatus(loc.type, r.status) }));
    await audit(tx, actor, "units.opening", "location", loc.id, null, { rows, serials });
    await emit(tx, { type: "stock" });
    return { count: serials.length, first: serials[0], last: serials.at(-1), unitIds: ids };
  });
}

export type ConditionAction = "MARK_DAMAGED" | "REPAIRED";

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
  // Owner 2026-12-19: showrooms are all display and the warehouse never is, so nothing is put
  // on or taken off display by hand any more.
  if (input.action !== "MARK_DAMAGED" && input.action !== "REPAIRED") throw new DomainError("الحركة دي مش موجودة");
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
    // A repaired showroom piece goes back on display, a warehouse piece back to stock.
    const place = await tx.location.findUniqueOrThrow({ where: { id: unit.locationId }, select: { type: true } });
    const after = await moveUnit(tx, actor, unit, input.action, {
      note: input.note ?? undefined,
      refType: "unit",
      refId: unit.id,
      ...(input.action === "REPAIRED" ? { toStatus: place.type === "BRANCH" ? ("ON_DISPLAY" as const) : ("IN_STOCK" as const) } : {}),
    });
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
  assertCan(actor, "labels.print");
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
    if (actsAs(actor, "units.photos", "BRANCH_MANAGER") && unit.locationId !== actor.locationId) throw new ForbiddenError("تقدر تضيف صور لقطع فرعك بس");
    const existing = await tx.entityAttachment.count({ where: { entityType: "stock_unit", entityId: unit.id } });
    if (existing + new Set(photoIds).size > PHOTO_MAX_PER_ITEM) throw new DomainError(`أقصى عدد ${PHOTO_MAX_PER_ITEM} صور للقطعة`);
    await linkPhotosToEach(tx, actor, photoIds, "UNIT_PHOTO", "stock_unit", [unit.id]);
    await audit(tx, actor, "unit.photos", "stock_unit", unit.id, null, { photoIds });
    await emit(tx, { type: "stock" });
    return { ok: true };
  });
}

export const VOID_MESSAGES = {
  notFree: "القطعة دي ممسوكة أو متسكّنة على عقد — فكّها من العقد الأول وبعدين الغيها",
  bmBranch: "تقدر تلغي قطع فرعك بس",
  bmOpening: "مدير الفرع يلغي بس القطع اللي اتسجلت رصيد معرض في فرعه — كلّم مدير المخزن",
} as const;

const voidSchema = z.object({
  requestId: requestIdSchema,
  unitId: uuidSchema,
  reason: z.string().trim().min(3, { message: "اكتب سبب الإلغاء" }).max(500),
});

/**
 * A unit registered by mistake (wrong piece, entered twice) is cancelled: ENTRY_VOID → status VOID.
 * Nothing is deleted; the unit and its history stay, it just stops being stock. Only FREE units
 * in IN_STOCK / ON_DISPLAY / DAMAGED. WAREHOUSE_MANAGER and ADMIN anywhere; a BRANCH_MANAGER only
 * units at his branch that entered as an opening balance there. CEO and ADMIN are told.
 */
export async function voidUnit(actor: Actor, raw: z.input<typeof voidSchema>) {
  assertCan(actor, "units.void", "مش مسموحلك تلغي قطع");
  const input = voidSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "unit.void", async (tx) => {
    const unit = await lockUnit(tx, input.unitId);
    if (actsAs(actor, "units.void", "BRANCH_MANAGER")) {
      if (unit.locationId !== actor.locationId) throw new ForbiddenError(VOID_MESSAGES.bmBranch);
      const first = await tx.stockMovement.findFirst({ where: { unitId: unit.id }, orderBy: { id: "asc" } });
      if (first?.type !== "OPENING_BALANCE" || first.toLocationId !== actor.locationId) throw new ForbiddenError(VOID_MESSAGES.bmOpening);
    }
    if (unit.commitment !== "FREE") throw new DomainError(VOID_MESSAGES.notFree, "UNIT_COMMITTED");
    const before = { status: unit.status, commitment: unit.commitment };
    const after = await moveUnit(tx, actor, unit, "ENTRY_VOID", { note: input.reason, refType: "unit", refId: unit.id });
    // An unprinted label of a cancelled unit leaves the print queue.
    await tx.labelQueue.updateMany({ where: { unitId: unit.id, printedAt: null }, data: { printedAt: new Date() } });
    await audit(tx, actor, "unit.void", "stock_unit", unit.id, before, { status: after.status, reason: input.reason });
    const sku = await tx.pieceSku.findUnique({ where: { id: unit.pieceSkuId }, select: { sku: true } });
    await notifyUsers(tx, (await ceoAndAdmins(tx)).filter((id) => id !== actor.id), {
      type: "unit.void",
      titleAr: `قطعة اتلغت (اتسجلت غلط): ${unit.serial}`,
      bodyAr: `${sku?.sku ?? ""} — ${actor.nameAr}: ${input.reason}`,
      link: `/units/${unit.id}`,
    });
    await emit(tx, { type: "stock" });
    return { status: after.status };
  });
}
