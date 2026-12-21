import { z } from "zod";
import { DELIVERED_RELEASE_REASON } from "./state";
import { handOverOutsideItems, outsideToHandOver, type OutsideHandOver } from "./outside";
import type { Db } from "@/lib/db";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, ceoAndAdmins, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { getSettings } from "@/domain/core/settings";
import { contractState, type ContractState, type ReservedUnit } from "./readiness";
import { normalizeDigits } from "@/domain/core/validation";
import { actsAs, assertCan } from "@/lib/permissions";
import { lockUnit, moveUnit } from "@/domain/stock/movements";

/** Accepts a scanned QR payload, a serial or a qr token; returns the lookup value. */
export function parseScan(raw: string): { serial?: string; token?: string } {
  const s = normalizeDigits(raw).trim();
  // Current labels: GRAND:U-000123:<token> (no domain inside, so labels outlive any address change).
  const g = s.match(/^GRAND:U-?\d+:([0-9a-f-]{36})$/i);
  if (g) return { token: g[1]!.toLowerCase() };
  // Older labels encoded a URL (…/u/<token>); they keep working whatever the domain.
  const m = s.match(/(?:\/u\/|token=)([0-9a-f-]{36})/i);
  if (m) return { token: m[1]!.toLowerCase() };
  if (/^[0-9a-f-]{36}$/i.test(s)) return { token: s.toLowerCase() };
  const serial = s.toUpperCase().replace(/\s/g, "");
  if (/^\d+$/.test(serial)) return { serial: `U-${serial.padStart(6, "0")}` };
  if (/^U-?\d+$/.test(serial)) return { serial: `U-${serial.replace(/^U-?/, "").padStart(6, "0")}` };
  return { serial };
}

export const PARTIAL_APPROVAL_HOURS = 48;

export interface DeliveryPlan {
  state: ContractState;
  /** Units this actor must scan, all of them, before "سلّم" (the ones at his place). */
  units: ReservedUnit[];
  locationId: string;
  locationName: string;
  /** DECISIONS 93: the contract's other places and how many pieces each still hands over. */
  others: { locationName: string; count: number }[];
  /** Set when the delivery runs under the branch manager's partial-delivery exception. */
  approvalId: string | null;
  /** DECISIONS 119: on the delivery that completes the contract, its outside lines to tick «اتسلّم». */
  outside: OutsideHandOver[];
}

/** The branch manager's partial-delivery approval that can still be used, if the flag is on. */
export async function activeApproval(db: Db, contractId: string, now = new Date()) {
  const settings = await getSettings(db);
  if (!settings.partialDeliveryException) return null;
  return db.partialDeliveryApproval.findFirst({
    where: { contractId, usedAt: null, expiresAt: { gt: now } },
    orderBy: { createdAt: "desc" },
    include: { approver: { select: { nameAr: true } } },
  });
}

/**
 * D3: what this actor may deliver on this contract right now. Without an exception the contract
 * must be ready as a whole (D1). DECISIONS 93: its pieces may sit in more than one place (the
 * warehouse, another showroom's display); each place hands over every piece it holds at once —
 * the warehouse its own, a branch manager those in his showroom. Throws with the exact missing
 * parts otherwise.
 */
export async function deliveryPlan(db: Db, actor: Actor, contractId: string, now = new Date()): Promise<DeliveryPlan> {
  const contract = await db.contract.findUnique({ where: { id: contractId }, select: { id: true, status: true } });
  if (!contract) throw new NotFoundError("العقد مش موجود");
  if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
  const state = (await contractState(db, contractId))!;
  const approval = state.ready ? null : await activeApproval(db, contractId, now);
  let all: ReservedUnit[];
  if (state.ready) {
    all = state.units;
  } else if (approval) {
    const allowed = new Set(approval.unitIds);
    all = state.units.filter((u) => allowed.has(u.unitId));
    if (!all.length) throw new DomainError("قطع الموافقة على التسليم الجزئي مبقتش متسكّنة على العقد", "APPROVAL_EMPTY");
    if (all.some((u) => u.status === "IN_TRANSIT")) throw new DomainError("في قطعة من الموافقة لسه في الطريق — استلمها الأول", "IN_TRANSIT");
    if (new Set(all.map((u) => u.locationId)).size > 1) throw new DomainError("قطع الموافقة في أكتر من مكان — حوّلها لمكان واحد الأول", "MULTI_LOCATION");
  } else {
    throw new DomainError(`العقد لسه مش جاهز للتسليم — العميل بيستلم العقد كامل مرة واحدة: ${state.waits.join("، ")}`, "CONTRACT_NOT_READY");
  }
  const isWarehouse = actsAs(actor, "delivery.deliver", "WAREHOUSE_MANAGER");
  const isBranch = !isWarehouse && actsAs(actor, "delivery.deliver", "BRANCH_MANAGER");
  const atMyPlace = (u: ReservedUnit) =>
    isWarehouse ? u.locationType === "WAREHOUSE" : isBranch ? u.locationId === actor.locationId : u.locationId === all[0]!.locationId;
  const units = all.filter(atMyPlace);
  if (!units.length) {
    const where = [...new Set(all.map((u) => u.locationName))].join(" و");
    if (isWarehouse) throw new ForbiddenError(`مفيش قطع للعقد ده في المخزن — القطع في ${where} ومدير الفرع هناك هو اللي يسلّمها`);
    throw new ForbiddenError(`مفيش قطع للعقد ده في فرعك — القطع في ${where}`);
  }
  const first = units[0]!;
  const others = new Map<string, number>();
  for (const u of all) if (!atMyPlace(u)) others.set(u.locationName, (others.get(u.locationName) ?? 0) + 1);
  return {
    state,
    units,
    locationId: first.locationId,
    locationName: first.locationName,
    others: [...others].map(([locationName, count]) => ({ locationName, count })),
    approvalId: approval?.id ?? null,
    outside: !approval && others.size === 0 ? await outsideToHandOver(db, contractId) : [],
  };
}

/** Resolves a scan to a unit row (serial, QR token or old URL label). */
async function findScanned(db: Db, raw: string) {
  const q = parseScan(raw);
  const unit = await db.stockUnit.findFirst({ where: q.token ? { qrToken: q.token } : { serial: q.serial }, select: { id: true, serial: true } });
  if (!unit) throw new DomainError("الكود ده مش متسجل عندنا — اكتب السيريال يدوي", "UNKNOWN_UNIT", 404);
  return unit;
}

/**
 * Read-only check of one scan during delivery: is this unit one of the units of this delivery?
 * Nothing changes until deliverContract runs with every unit.
 */
export async function checkDeliveryScan(actor: Actor, input: { contractId: string; scan: string }) {
  assertCan(actor, "delivery.deliver", "التسليم لمدير المخزن أو مدير الفرع بس");
  const plan = await deliveryPlan(prisma, actor, input.contractId);
  const unit = await findScanned(prisma, input.scan);
  const hit = plan.units.find((u) => u.unitId === unit.id);
  if (!hit) {
    const alloc = await prisma.allocation.findFirst({ where: { unitId: unit.id, isActive: true }, include: { reservation: true } });
    if (alloc?.reservation.contractId === input.contractId && alloc.reservation.status !== "APPROVED") {
      throw new DomainError(`القطعة ${unit.serial} لسه مستنية موافقة مدير الفرع`, "NOT_APPROVED");
    }
    if (alloc?.reservation.contractId === input.contractId) throw new DomainError(`القطعة ${unit.serial} مش من القطع اللي هتتسلّم دلوقتي`, "NOT_IN_PLAN");
    throw new DomainError(`القطعة ${unit.serial} مش متسكّنة على العقد ده`, "WRONG_UNIT");
  }
  return { unitId: hit.unitId, serial: hit.serial, piece: hit.piece, total: plan.units.length };
}

const deliverSchema = z.object({
  requestId: z.string().uuid(),
  contractId: z.string().uuid(),
  unitIds: z.array(z.string().uuid()).min(1, { message: "امسح القطع الأول" }),
  /** Units ticked with the "اتمسح" button instead of a scan (owner 2026-12-18); audited. */
  byHand: z.array(z.string().uuid()).default([]),
  /** DECISIONS 106: who handed it over and who carried it (the old sheet's إذن صرف). */
  handedBy: z.string().trim().max(30).nullish().transform((x) => (x ? x : null)),
  shippedBy: z.string().trim().max(30).nullish().transform((x) => (x ? x : null)),
  /** DECISIONS 119: the outside lines ticked «اتسلّم» (handed over by the old system). */
  outsideIds: z.array(z.string().uuid()).default([]),
});

/**
 * W9 / R9 + follow-up 03 D3: deliver the whole contract in one step. Every remaining unit (or,
 * under the branch manager's exception, every unit of that approval) must be in the scanned list,
 * enforced here and not only in the UI.
 */
export async function deliverContract(actor: Actor, raw: z.input<typeof deliverSchema>) {
  assertCan(actor, "delivery.deliver", "التسليم لمدير المخزن أو مدير الفرع بس");
  const input = deliverSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "delivery.contract", async (tx) => {
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const plan = await deliveryPlan(tx, actor, input.contractId);
    const contract = (await tx.contract.findUnique({ where: { id: input.contractId } }))!;
    const scanned = new Set(input.unitIds);
    const missing = plan.units.filter((u) => !scanned.has(u.unitId));
    if (missing.length) {
      throw new DomainError(`لازم تمسح كل القطع قبل التسليم — ناقص ${missing.length}: ${missing.map((u) => u.serial).join("، ")}`, "SCAN_INCOMPLETE");
    }
    const extra = input.unitIds.filter((id) => !plan.units.some((u) => u.unitId === id));
    if (extra.length) throw new DomainError("في قطعة اتمسحت مش من القطع اللي هتتسلّم", "NOT_IN_PLAN");

    for (const p of plan.units) {
      const unit = await lockUnit(tx, p.unitId);
      if (unit.status === "IN_TRANSIT") throw new DomainError(`القطعة ${unit.serial} لسه في الطريق — استلمها الأول`);
      const alloc = await tx.allocation.findFirst({ where: { unitId: unit.id, isActive: true }, include: { reservation: true } });
      if (!alloc || alloc.reservation.contractId !== contract.id || alloc.reservation.status !== "APPROVED") {
        throw new DomainError(`القطعة ${unit.serial} مش متسكّنة على العقد ده`, "WRONG_UNIT");
      }
      await moveUnit(tx, actor, unit, "DELIVER", { refType: "contract", refId: contract.id, note: `تسليم عقد ${contract.contractNumber}` });
      await tx.allocation.update({ where: { id: alloc.id }, data: { isActive: false, releasedAt: new Date(), releaseReason: DELIVERED_RELEASE_REASON } });
      await tx.contractRequirement.update({ where: { id: alloc.requirementId }, data: { qtyDelivered: { increment: 1 } } });
    }
    await tx.contractDelivery.create({
      data: { contractId: contract.id, locationId: plan.locationId, userId: actor.id, unitCount: plan.units.length, handedBy: input.handedBy, shippedBy: input.shippedBy },
    });
    if (plan.approvalId) {
      await tx.partialDeliveryApproval.update({ where: { id: plan.approvalId }, data: { usedAt: new Date(), usedBy: actor.id } });
    }
    const reqs = await tx.contractRequirement.findMany({ where: { contractId: contract.id } });
    const done = reqs.every((r) => r.qtyDelivered >= r.qtyRequired);
    const delivered = reqs.reduce((s, r) => s + r.qtyDelivered, 0);
    const required = reqs.reduce((s, r) => s + r.qtyRequired, 0);
    // DECISIONS 93: one place handed over its part of a ready contract; the others still owe theirs.
    const placePart = !done && !plan.approvalId && plan.others.length > 0;
    await tx.contract.update({
      where: { id: contract.id },
      data: done ? { status: "DELIVERED", deliveredAt: new Date(), readyNotifiedAt: null } : placePart ? {} : { readyNotifiedAt: null },
    });
    // DECISIONS 119: the outside lines go with it (handed over by the old system), ticked one by one.
    const outside = done ? await handOverOutsideItems(tx, actor, contract.id, input.outsideIds) : [];
    await notifyUsers(tx, [contract.salesUserId, ...(await branchManagers(tx, contract.branchId))], {
      type: "contract.delivered",
      titleAr: done
        ? `عقد ${contract.contractNumber} اتسلّم بالكامل`
        : placePart
          ? `${plan.locationName} سلّم القطع اللي عنده من عقد ${contract.contractNumber} — الباقي من ${plan.others.map((o) => o.locationName).join(" و")}`
          : `اتسلّم جزء من عقد ${contract.contractNumber} (موافقة تسليم جزئي)`,
      bodyAr: `${plan.units.length} قطعة — ${contract.customerName}`,
      link: `/contracts/${contract.id}`,
      event: "contract.delivered",
      wa: { params: [plan.units.length, contract.contractNumber, required - delivered], path: `/contracts/${contract.id}`, hideFromFactory: [contract.customerName] },
    });
    await audit(tx, actor, "delivery.contract", "contract", contract.id, { status: contract.status }, {
      status: done ? "DELIVERED" : "OPEN",
      units: plan.units.map((u) => u.serial),
      byHand: plan.units.filter((u) => input.byHand.includes(u.unitId)).map((u) => u.serial),
      outside: outside.map((o) => o.label),
      locationId: plan.locationId,
      partialApprovalId: plan.approvalId,
      handedBy: input.handedBy,
      shippedBy: input.shippedBy,
    });
    await emit(tx, { type: "contract", ids: [contract.id], branchId: contract.branchId });
    await emit(tx, { type: "stock" });
    return { delivered, required, units: plan.units.length, contractDelivered: done, partial: !!plan.approvalId };
  });
}

const approvalSchema = z.object({
  requestId: z.string().uuid(),
  contractId: z.string().uuid(),
  unitIds: z.array(z.string().uuid()).min(1, { message: "اختار القطع اللي هتتسلّم" }),
  reason: z.string().trim().min(3, { message: "اكتب السبب (مثلاً العميل طلب كتابة)" }).max(500),
});

/**
 * D3 exception (PARTIAL_DELIVERY_EXCEPTION = true only): the contract's branch manager allows one
 * partial delivery of the listed reserved units, valid for 48 hours.
 */
export async function approvePartialDelivery(actor: Actor, raw: z.input<typeof approvalSchema>) {
  const input = approvalSchema.parse(raw);
  assertCan(actor, "delivery.partialApprove", "الموافقة على تسليم جزئي لمدير فرع العقد بس");
  return idempotent(input.requestId, actor.id, "delivery.partial_approval", async (tx) => {
    const settings = await getSettings(tx);
    if (!settings.partialDeliveryException) throw new ForbiddenError("التسليم الجزئي مقفول في الإعدادات");
    await tx.$queryRaw`SELECT id FROM contracts WHERE id = ${input.contractId}::uuid FOR UPDATE`;
    const contract = await tx.contract.findUnique({ where: { id: input.contractId } });
    if (!contract) throw new NotFoundError("العقد مش موجود");
    if (contract.branchId !== actor.locationId) throw new ForbiddenError("ده مش عقد فرعك");
    if (contract.status !== "OPEN") throw new DomainError("العقد ده مقفول");
    const state = (await contractState(tx, contract.id))!;
    if (state.ready) throw new DomainError("العقد جاهز كله — سلّمه كامل من غير موافقة");
    const picked = state.units.filter((u) => input.unitIds.includes(u.unitId));
    if (picked.length !== new Set(input.unitIds).size) throw new DomainError("في قطعة مختارة مش متسكّنة على العقد ده");
    if (new Set(picked.map((u) => u.locationId)).size > 1) throw new DomainError("القطع المختارة في أكتر من مكان — اختار من مكان واحد");
    const now = new Date();
    const existing = await tx.partialDeliveryApproval.findFirst({ where: { contractId: contract.id, usedAt: null, expiresAt: { gt: now } } });
    if (existing) throw new DomainError("في موافقة تسليم جزئي لسه شغالة على العقد ده");
    const a = await tx.partialDeliveryApproval.create({
      data: {
        contractId: contract.id,
        approvedBy: actor.id,
        reason: input.reason,
        unitIds: picked.map((u) => u.unitId),
        expiresAt: new Date(now.getTime() + PARTIAL_APPROVAL_HOURS * 3600_000),
        clientRequestId: input.requestId,
      },
    });
    await audit(tx, actor, "delivery.partial_approval", "contract", contract.id, null, {
      approvalId: a.id, reason: input.reason, units: picked.map((u) => u.serial), expiresAt: a.expiresAt.toISOString(),
    });
    await notifyUsers(tx, [...(await warehouseManagers(tx)), ...(await ceoAndAdmins(tx))], {
      type: "delivery.partial_approval",
      titleAr: `موافقة تسليم جزئي على عقد ${contract.contractNumber} (${picked.length} قطعة)`,
      bodyAr: `${input.reason} — صالحة 48 ساعة ولمرة واحدة`,
      link: `/contracts/${contract.id}`,
    });
    await emit(tx, { type: "contract", ids: [contract.id], branchId: contract.branchId });
    return { approvalId: a.id, units: picked.length, expiresAt: a.expiresAt };
  });
}

