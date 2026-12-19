import { z } from "zod";
import { prisma, type Db } from "@/lib/db";
import type { Contract } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, divisionsOfUnits, factoryManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { locationName } from "@/domain/notifications/facts";
import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { getSettings } from "@/domain/core/settings";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { actsAs, assertCan, assertOwnBranch } from "@/lib/permissions";
import { applyCustomerReturn, lockUnit, moveUnit } from "@/domain/stock/movements";
import { parseScan } from "@/domain/contracts/delivery";
import { lockRequirements } from "@/domain/contracts/requirements";
import { assertCancelAfterReturns, assertReopenForReplacement, contractMachine } from "@/domain/contracts/state";
import { CUSTOM_MADE_MESSAGE, isCustomPiece, pickFreeUnits, type ReleasedUnit } from "@/domain/reservations/allocate";
import { afterRelease } from "@/domain/production/offers";
import { linkPhotos, PHOTO_MAX_PER_ITEM } from "@/domain/production/attachments";
import { RETURN_REASON_AR, RETURN_REASONS } from "./labels";

export const RETURN_MESSAGES = {
  unknown: "الملصق ده مش متسجّل",
  notDelivered: "القطعة دي ما اتسلّمتش لسه",
  otherContract: "القطعة دي اتسلّمت على عقد تاني",
} as const;

/** Where a return is received: the warehouse manager's warehouse, or the branch manager's own branch (C1). */
async function receivingLocation(db: Db, actor: Actor, contract: Contract) {
  assertCan(actor, "return.record", "تسجيل المرتجع لمدير المخزن أو مدير الفرع بس");
  if (actsAs(actor, "return.record", "BRANCH_MANAGER")) {
    assertOwnBranch(actor, contract.branchId, "العقد ده مش في فرعك");
    return contract.branchId;
  }
  const own = actor.locationId ? await db.location.findUnique({ where: { id: actor.locationId } }) : null;
  if (own?.type === "WAREHOUSE" && own.isActive) return own.id;
  const wh = await db.location.findFirst({ where: { type: "WAREHOUSE", isActive: true }, orderBy: { sort: "asc" } });
  if (!wh) throw new DomainError("مفيش مخزن متسجل");
  return wh.id;
}

/**
 * C2: a unit may be returned on a contract only if it is DELIVERED and its last DELIVER movement
 * belongs to that contract. Returns the unit and the requirement it was delivered against.
 */
async function resolveReturnUnit(db: Db, contractId: string, scan: string) {
  const q = parseScan(scan);
  const unit = await db.stockUnit.findFirst({
    where: q.token ? { qrToken: q.token } : { serial: q.serial },
    include: { pieceSku: { include: { pieceType: true, variant: { include: { model: true, finish: true } } } } },
  });
  if (!unit) throw new DomainError(RETURN_MESSAGES.unknown, "UNKNOWN_UNIT", 404);
  if (unit.status !== "DELIVERED") throw new DomainError(RETURN_MESSAGES.notDelivered, "NOT_DELIVERED");
  const lastDeliver = await db.stockMovement.findFirst({ where: { unitId: unit.id, type: "DELIVER" }, orderBy: { id: "desc" } });
  if (!lastDeliver) throw new DomainError(RETURN_MESSAGES.notDelivered, "NOT_DELIVERED");
  if (lastDeliver.refType !== "contract" || lastDeliver.refId !== contractId) {
    throw new DomainError(RETURN_MESSAGES.otherContract, "OTHER_CONTRACT");
  }
  const alloc = await db.allocation.findFirst({
    where: { unitId: unit.id, reservation: { contractId } },
    orderBy: { createdAt: "desc" },
  });
  if (!alloc) throw new DomainError(RETURN_MESSAGES.otherContract, "OTHER_CONTRACT");
  return {
    unit,
    requirementId: alloc.requirementId,
    label: `${unit.pieceSku.pieceType.nameAr} ${unit.pieceSku.variant.model.nameAr} ${unit.pieceSku.variant.finish.nameAr}`,
  };
}

/** Read-only check while scanning, so the screen can show the piece before anything is saved. */
export async function checkReturnScan(actor: Actor, input: { contractId: string; scan: string }) {
  const contract = await prisma.contract.findUnique({ where: { id: input.contractId } });
  if (!contract) throw new NotFoundError("العقد مش موجود");
  await receivingLocation(prisma, actor, contract);
  const r = await resolveReturnUnit(prisma, contract.id, input.scan);
  return { unitId: r.unit.id, serial: r.unit.serial, piece: r.label };
}

const returnItemSchema = z
  .object({
    scan: z.string().trim().min(1, { message: "امسح القطعة" }).max(200),
    condition: z.enum(["GOOD", "DAMAGED"], { message: "اختار حالة القطعة" }),
    reason: z.enum(RETURN_REASONS as [string, ...string[]], { message: "اختار سبب المرتجع" }),
    note: z.string().trim().max(500).nullish(),
    photoIds: z.array(uuidSchema).max(PHOTO_MAX_PER_ITEM, { message: `أقصى عدد ${PHOTO_MAX_PER_ITEM} صور` }).default([]),
  })
  .superRefine((v, ctx) => {
    if (v.reason === "OTHER" && (v.note ?? "").length < 3) ctx.addIssue({ code: "custom", path: ["note"], message: "اكتب السبب" });
  });

export const recordReturnSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  items: z.array(returnItemSchema).min(1, { message: "امسح قطعة واحدة على الأقل" }).max(100),
});
export type RecordReturnInput = z.input<typeof recordReturnSchema>;

/**
 * C3: record a customer return in ONE transaction: the return + its items, a CUSTOMER_RETURN
 * movement per unit (DELIVERED → IN_STOCK/DAMAGED, FREE, at the receiving location), photos,
 * R8 offers for good units, notifications. Contract requirements are not touched here.
 */
export async function recordReturn(actor: Actor, raw: RecordReturnInput) {
  assertCan(actor, "return.record", "تسجيل المرتجع لمدير المخزن أو مدير الفرع بس");
  const input = recordReturnSchema.parse(raw);
  const released: ReleasedUnit[] = [];
  const result = await idempotent(input.requestId, actor.id, "return.record", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract) throw new NotFoundError("العقد مش موجود");
    const locationId = await receivingLocation(tx, actor, contract);
    const location = await tx.location.findUniqueOrThrow({ where: { id: locationId } });

    const resolved: (Awaited<ReturnType<typeof resolveReturnUnit>> & { item: (typeof input.items)[number] })[] = [];
    for (const item of input.items) {
      let r;
      try {
        r = await resolveReturnUnit(tx, contract.id, item.scan);
      } catch (e) {
        if (e instanceof DomainError) throw new DomainError(`${item.scan}: ${e.message}`, e.code, e.status);
        throw e;
      }
      if (resolved.some((x) => x.unit.id === r.unit.id)) throw new DomainError(`القطعة ${r.unit.serial} متكررة`, "DUPLICATE_UNIT");
      resolved.push({ ...r, item });
    }

    const ret = await tx.customerReturn.create({
      data: {
        code: await codes.customerReturn(tx),
        contractId: contract.id,
        branchId: contract.branchId,
        receivedLocationId: locationId,
        recordedBy: actor.id,
        clientRequestId: input.requestId,
      },
    });
    const items: { id: string; serial: string; label: string; condition: string; reason: string }[] = [];
    for (const r of resolved) {
      const unit = await lockUnit(tx, r.unit.id);
      const row = await tx.customerReturnItem.create({
        data: {
          returnId: ret.id,
          unitId: unit.id,
          requirementId: r.requirementId,
          condition: r.item.condition,
          reason: r.item.reason as (typeof RETURN_REASONS)[number],
          note: r.item.note || null,
        },
      });
      await applyCustomerReturn(tx, actor, unit, {
        toStatus: r.item.condition === "GOOD" ? "IN_STOCK" : "DAMAGED",
        toLocationId: locationId,
        refId: ret.id,
        note: `مرتجع ${ret.code} — عقد ${contract.contractNumber}`,
      });
      await linkPhotos(tx, actor, r.item.photoIds, "RETURN_PHOTO", "customer_return_item", row.id);
      if (r.item.condition === "GOOD") released.push({ unitId: unit.id, pieceSkuId: unit.pieceSkuId });
      items.push({ id: row.id, serial: unit.serial, label: r.label, condition: r.item.condition, reason: r.item.reason });
    }

    await audit(tx, actor, "return.record", "customer_return", ret.id, null, {
      code: ret.code,
      contractId: contract.id,
      receivedAt: location.nameAr,
      items: items.map((i) => ({ serial: i.serial, condition: i.condition, reason: i.reason })),
    });

    const summary = items.map((i) => `${i.label} (${i.condition === "GOOD" ? "سليمة" : "تالفة"})`).join("، ");
    await notifyUsers(tx, await branchManagers(tx, contract.branchId), {
      type: "return.pending",
      titleAr: `مرتجع على عقد ${contract.contractNumber} محتاج قرارك`,
      bodyAr: `${summary} — اتستلم في ${location.nameAr}`,
      link: `/returns/${ret.id}`,
      event: "return.recorded",
      wa: { params: [ret.code, contract.contractNumber, items.length], path: `/returns/${ret.id}` },
    });
    await notifyUsers(tx, [contract.salesUserId], {
      type: "return.recorded",
      titleAr: `العميل رجّع ${items.length} قطعة من عقد ${contract.contractNumber}`,
      bodyAr: `${summary} — مدير الفرع هياخد قرار`,
      link: `/contracts/${contract.id}`,
      event: "return.recorded",
      wa: { params: [ret.code, contract.contractNumber, items.length], path: `/returns/${ret.id}` },
    });
    const defects = items.filter((i) => i.reason === "MANUFACTURING_DEFECT");
    if (defects.length) {
      // The factory never sees the customer or the contract (C7).
      const defectUnits = resolved.filter((r) => r.item.reason === "MANUFACTURING_DEFECT").map((r) => r.unit.id);
      await notifyUsers(tx, await factoryManagers(tx, await divisionsOfUnits(tx, defectUnits)), {
        type: "return.defect",
        titleAr: `مرتجع عيب تصنيع: ${defects.map((d) => d.label).join("، ")}`,
        bodyAr: `${ret.code} — ${RETURN_REASON_AR.MANUFACTURING_DEFECT}`,
        link: "/quality",
        event: "return.manufacturing_defect",
        wa: { params: [defects.length, [...new Set(defects.map((d) => d.label))].join("، ")], path: "quality", hideFromFactory: [contract.customerName] },
      });
    }
    await afterRelease(tx, actor, released);
    await emit(tx, { type: "contract", ids: [contract.id], branchId: contract.branchId });
    await emit(tx, { type: "stock", ids: [...new Set(resolved.map((r) => r.unit.pieceSkuId))] });
    return { returnId: ret.id, code: ret.code, items: items.length };
  });
  return result;
}

export const decideReturnSchema = z.object({
  requestId: requestIdSchema,
  returnId: uuidSchema,
  decision: z.enum(["REPLACEMENT", "NO_REPLACEMENT"], { message: "اختار القرار" }),
  note: z.string().trim().min(3, { message: "اكتب السبب" }).max(500),
});

/**
 * C4: the contract branch's manager decides a pending return. REPLACEMENT: each returned piece
 * becomes owed again (qty_delivered − 1; a DELIVERED contract reopens and the piece shows as
 * short). NO_REPLACEMENT: the piece leaves the contract (qty_delivered − 1, qty_required − 1).
 */
export async function decideReturn(actor: Actor, raw: z.input<typeof decideReturnSchema>) {
  assertCan(actor, "return.decide", "القرار لمدير الفرع بس");
  const input = decideReturnSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "return.decide", async (tx) => {
    await tx.$queryRaw`SELECT id FROM customer_returns WHERE id = ${input.returnId}::uuid FOR UPDATE`;
    const ret = await tx.customerReturn.findUnique({ where: { id: input.returnId }, include: { items: true } });
    if (!ret) throw new NotFoundError("المرتجع مش موجود");
    assertOwnBranch(actor, ret.branchId, "المرتجع ده مش على عقد من فرعك");
    if (ret.status !== "PENDING_DECISION") throw new DomainError("المرتجع ده اتاخد فيه قرار قبل كده", "ALREADY_DECIDED");
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${ret.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUniqueOrThrow({ where: { id: ret.contractId } });

    for (const item of ret.items) {
      await tx.contractRequirement.update({
        where: { id: item.requirementId },
        data:
          input.decision === "REPLACEMENT"
            ? { qtyDelivered: { decrement: 1 } }
            : { qtyDelivered: { decrement: 1 }, qtyRequired: { decrement: 1 } },
      });
    }
    let contractStatus = contract.status;
    if (input.decision === "REPLACEMENT") {
      assertReopenForReplacement(contract.status);
      if (contract.status === "DELIVERED") {
        await tx.contract.update({ where: { id: contract.id }, data: { status: "OPEN", deliveredAt: null } });
        contractStatus = "OPEN";
      }
    } else {
      const reqs = await tx.contractRequirement.findMany({ where: { contractId: contract.id } });
      if (reqs.every((r) => r.qtyRequired === 0)) {
        // Everything came back with no replacement: the contract ends cancelled after delivery.
        assertCancelAfterReturns(contract.status);
        await tx.contract.update({ where: { id: contract.id }, data: { status: "CANCELLED", cancelReason: contract.cancelReason ?? "العميل رجّع كل القطع" } });
        contractStatus = "CANCELLED";
      } else if (contract.status === "OPEN" && reqs.every((r) => r.qtyDelivered >= r.qtyRequired)) {
        contractMachine.assert("OPEN", "DELIVERED");
        await tx.contract.update({ where: { id: contract.id }, data: { status: "DELIVERED", deliveredAt: new Date() } });
        contractStatus = "DELIVERED";
      }
    }
    await tx.customerReturn.update({
      where: { id: ret.id },
      data: { status: "DECIDED", decision: input.decision, decisionNote: input.note, decidedBy: actor.id, decidedAt: new Date() },
    });
    await audit(tx, actor, "return.decide", "customer_return", ret.id, { status: ret.status, contractStatus: contract.status }, {
      status: "DECIDED",
      decision: input.decision,
      note: input.note,
      contractStatus,
    });
    await notifyUsers(tx, [contract.salesUserId], {
      type: "return.decided",
      titleAr:
        input.decision === "REPLACEMENT"
          ? `مرتجع عقد ${contract.contractNumber}: العميل هياخد بديل`
          : `مرتجع عقد ${contract.contractNumber}: من غير بديل`,
      bodyAr: `${actor.nameAr} — ${input.note}`,
      link: `/contracts/${contract.id}`,
      event: "return.decided",
      wa: {
        params: [contract.contractNumber, input.decision === "REPLACEMENT" ? "العميل هياخد بديل" : "من غير بديل"],
        path: `/contracts/${contract.id}`,
      },
    });
    await emit(tx, { type: "contract", ids: [contract.id], branchId: contract.branchId });
    return { status: "DECIDED" as const, contractStatus };
  });
}

export const fillFromStockSchema = z.object({
  requestId: requestIdSchema,
  contractId: uuidSchema,
  requirementId: uuidSchema,
  fromDisplay: z.boolean().default(false),
});

/**
 * C5: "سكّن من المخزون" on a shortage. Runs the R1 hold as MANAGER_DIRECT (auto-approved) for as
 * many free units as the piece is short. Display pieces only when asked. Losing the race to
 * another request returns "القطعة اتمسكت لطلب تاني".
 */
export async function fillShortageFromStock(actor: Actor, raw: z.input<typeof fillFromStockSchema>) {
  assertCan(actor, "shortage.fillFromStock", "التسكين من المخزون لمدير الفرع بس");
  const input = fillFromStockSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "shortage.fill", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract) throw new NotFoundError("العقد مش موجود");
    assertOwnBranch(actor, contract.branchId, "العقد ده مش في فرعك");
    if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    const status = (await lockRequirements(tx, [input.requirementId])).get(input.requirementId);
    if (!status || status.contractId !== contract.id) throw new NotFoundError("القطعة دي مش في العقد ده");
    if (status.qtyShort <= 0) throw new DomainError("القطعة دي مش ناقصة خلاص", "NOT_SHORT");
    if (await isCustomPiece(tx, status.pieceSkuId)) throw new DomainError(CUSTOM_MADE_MESSAGE, "CUSTOM_MADE");
    const settings = await getSettings(tx);
    const units = await pickFreeUnits(tx, {
      pieceSkuId: status.pieceSkuId,
      n: status.qtyShort,
      branchId: contract.branchId,
      fromDisplay: input.fromDisplay,
      displayAllowed: settings.displayUnitsReservable,
    });
    if (!units.length) throw new DomainError("القطعة اتمسكت لطلب تاني", "TAKEN", 409);
    const reservation = await tx.reservation.create({
      data: {
        code: await codes.reservation(tx),
        contractId: contract.id,
        branchId: contract.branchId,
        requestedBy: actor.id,
        source: "MANAGER_DIRECT",
        status: "APPROVED",
        decidedBy: actor.id,
        decidedAt: new Date(),
        clientRequestId: input.requestId,
      },
    });
    for (const u of units) {
      await moveUnit(tx, actor, u, "RESERVE", { refType: "reservation", refId: reservation.id, note: `من المخزون — عقد ${contract.contractNumber}` });
      await tx.allocation.create({ data: { reservationId: reservation.id, requirementId: input.requirementId, unitId: u.id } });
    }
    await audit(tx, actor, "shortage.fill", "contract", contract.id, { short: status.qtyShort }, {
      reservationId: reservation.id,
      units: units.map((u) => u.serial),
      fromDisplay: input.fromDisplay,
      short: status.qtyShort - units.length,
    });
    await notifyUsers(tx, await warehouseManagers(tx), {
      type: "reservation.approved",
      titleAr: `اتسكّن ${units.length} قطعة على عقد ${contract.contractNumber}`,
      bodyAr: `من المخزون — ${actor.nameAr}`,
      link: `/contracts/${contract.id}`,
      event: "contract.hold_approved",
      wa: { params: [contract.contractNumber, await locationName(tx, contract.branchId), units.length], path: `/contracts/${contract.id}` },
    });
    await notifyIfReadyForDelivery(tx, contract.id);
    await emit(tx, { type: "reservation", ids: [contract.id], branchId: contract.branchId });
    await emit(tx, { type: "stock", ids: [status.pieceSkuId] });
    return { reserved: units.length, stillShort: status.qtyShort - units.length, reservationId: reservation.id };
  });
}

