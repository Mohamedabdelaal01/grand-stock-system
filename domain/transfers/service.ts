import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers, warehouseManagers } from "@/domain/core/notify";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan } from "@/lib/permissions";
import { lockUnit, lockUnits, moveUnit } from "@/domain/stock/movements";
import { parseScan } from "@/domain/contracts/delivery";
import { transferMachine } from "./state";

export const createTransferSchema = z.object({
  requestId: requestIdSchema,
  fromLocationId: uuidSchema,
  toLocationId: uuidSchema,
  reason: z.enum(["DISPLAY", "DELIVERY", "REBALANCE", "RETURN"]),
  note: z.string().trim().max(500).nullish(),
  scans: z.array(z.string().min(1)).max(500).default([]),
});

async function resolveScan(tx: Tx, scan: string) {
  const q = parseScan(scan);
  const u = await tx.stockUnit.findFirst({ where: q.token ? { qrToken: q.token } : { serial: q.serial } });
  if (!u) throw new DomainError(`الكود "${scan}" مش متسجل`, "UNKNOWN_UNIT", 404);
  return u;
}

async function transitLocation(tx: Tx) {
  const t = await tx.location.findFirst({ where: { type: "TRANSIT" } });
  if (!t) throw new DomainError("مكان (في الطريق) مش متسجل — شغّل الـ seed");
  return t;
}

/** R11: WAREHOUSE_MANAGER creates a transfer (optionally with scanned units). */
export async function createTransfer(actor: Actor, raw: z.input<typeof createTransferSchema>) {
  assertCan(actor, "transfer.manage", "التحويلات لمدير المخزن");
  const input = createTransferSchema.parse(raw);
  if (input.fromLocationId === input.toLocationId) throw new DomainError("المكان اللي رايح له لازم يكون غير اللي جاي منه");
  return idempotent(input.requestId, actor.id, "transfer.create", async (tx) => {
    const [from, to] = await Promise.all([
      tx.location.findUnique({ where: { id: input.fromLocationId } }),
      tx.location.findUnique({ where: { id: input.toLocationId } }),
    ]);
    if (!from || !to || !from.isActive || !to.isActive) throw new DomainError("اختار أماكن صحيحة");
    if (!["WAREHOUSE", "BRANCH"].includes(from.type) || !["WAREHOUSE", "BRANCH"].includes(to.type)) {
      throw new DomainError("التحويل بين المخازن والفروع بس");
    }
    const t = await tx.transfer.create({
      data: {
        code: await codes.transfer(tx),
        fromLocationId: from.id,
        toLocationId: to.id,
        reason: input.reason,
        note: input.note ?? null,
        createdBy: actor.id,
      },
    });
    for (const s of input.scans) await addUnit(tx, t.id, from.id, s);
    await audit(tx, actor, "transfer.create", "transfer", t.id, null, { ...t, scans: input.scans });
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { id: t.id, code: t.code };
  });
}

async function addUnit(tx: Tx, transferId: string, fromLocationId: string, scan: string) {
  const u = await resolveScan(tx, scan);
  if (u.locationId !== fromLocationId) throw new DomainError(`القطعة ${u.serial} مش في المكان اللي التحويل طالع منه`);
  if (u.status !== "IN_STOCK" && u.status !== "ON_DISPLAY") throw new DomainError(`القطعة ${u.serial} مش جاهزة للتحويل`);
  const other = await tx.transferItem.findFirst({
    where: { unitId: u.id, removed: false, transferId: { not: transferId }, transfer: { status: { in: ["DRAFT", "DISPATCHED"] } } },
    include: { transfer: true },
  });
  if (other) throw new DomainError(`القطعة ${u.serial} في تحويل تاني (${other.transfer.code})`);
  await tx.transferItem.upsert({
    where: { transferId_unitId: { transferId, unitId: u.id } },
    create: { transferId, unitId: u.id },
    update: { removed: false },
  });
  return u;
}

async function lockTransfer(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM transfers WHERE id = ${id}::uuid FOR UPDATE`;
  const t = await tx.transfer.findUnique({
    where: { id },
    include: { items: { where: { removed: false } }, fromLocation: true, toLocation: true },
  });
  if (!t) throw new NotFoundError("التحويل مش موجود");
  return t;
}

/** Add or remove a unit on a DRAFT transfer. */
export async function editTransferItems(
  actor: Actor,
  input: { requestId: string; transferId: string; scan?: string; removeUnitId?: string },
) {
  assertCan(actor, "transfer.manage");
  return idempotent(input.requestId, actor.id, "transfer.edit", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    if (t.status !== "DRAFT") throw new DomainError("التحويل ده اتبعت خلاص");
    let serial: string | null = null;
    if (input.scan) serial = (await addUnit(tx, t.id, t.fromLocationId, input.scan)).serial;
    if (input.removeUnitId) {
      const n = await tx.transferItem.updateMany({
        where: { transferId: t.id, unitId: input.removeUnitId, removed: false },
        data: { removed: true },
      });
      if (!n.count) throw new DomainError("القطعة دي مش في التحويل");
    }
    await audit(tx, actor, "transfer.edit", "transfer", t.id, null, { added: serial, removed: input.removeUnitId ?? null });
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { serial };
  });
}

/** R11: dispatch — units go IN_TRANSIT at the TRANSIT location; allocations are kept. */
export async function dispatchTransfer(actor: Actor, input: { requestId: string; transferId: string }) {
  assertCan(actor, "transfer.manage");
  return idempotent(input.requestId, actor.id, "transfer.dispatch", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    transferMachine.assert(t.status, "DISPATCHED");
    if (!t.items.length) throw new DomainError("التحويل فاضي — امسح القطع الأول");
    const transit = await transitLocation(tx);
    const units = await lockUnits(tx, t.items.map((i) => i.unitId));
    for (const u of units) {
      if (u.locationId !== t.fromLocationId) throw new DomainError(`القطعة ${u.serial} مبقتش في ${t.fromLocation.nameAr}`);
      await moveUnit(tx, actor, u, "TRANSFER_DISPATCH", { toLocationId: transit.id, refType: "transfer", refId: t.id, note: t.code });
    }
    await tx.transfer.update({ where: { id: t.id }, data: { status: "DISPATCHED", dispatchedAt: new Date() } });
    await audit(tx, actor, "transfer.dispatch", "transfer", t.id, { status: "DRAFT" }, { status: "DISPATCHED" });
    const receivers =
      t.toLocation.type === "BRANCH" ? await branchManagers(tx, t.toLocationId) : await warehouseManagers(tx);
    await notifyUsers(tx, receivers, {
      type: "transfer.dispatched",
      titleAr: `تحويل ${t.code} في الطريق ليك`,
      bodyAr: `${units.length} قطعة من ${t.fromLocation.nameAr} — امسحها وانت بتستلم`,
      link: `/transfers/${t.id}`,
      event: "transfer.dispatched",
      wa: { params: [t.code, t.fromLocation.nameAr, units.length], path: `/transfers/${t.id}` },
    });
    await emit(tx, { type: "transfer", ids: [t.id] });
    await emit(tx, { type: "stock" });
    return { count: units.length };
  });
}

function assertReceiver(actor: Actor, to: { id: string; type: string }) {
  if (to.type === "BRANCH") {
    if (actor.role !== "BRANCH_MANAGER" || actor.locationId !== to.id) throw new ForbiddenError("الاستلام لمدير الفرع اللي رايح له التحويل");
  } else if (actor.role !== "WAREHOUSE_MANAGER") {
    throw new ForbiddenError("الاستلام لمدير المخزن");
  }
}

/** R11: destination receives each unit by scan. DISPLAY transfers land as ON_DISPLAY. */
export async function receiveTransferScan(actor: Actor, input: { requestId: string; transferId: string; scan: string }) {
  assertCan(actor, "transfer.receive");
  return idempotent(input.requestId, actor.id, "transfer.receive", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    assertReceiver(actor, t.toLocation);
    if (t.status !== "DISPATCHED") throw new DomainError("التحويل ده مش في الطريق");
    const u0 = await resolveScan(tx, input.scan);
    const item = t.items.find((i) => i.unitId === u0.id);
    if (!item) throw new DomainError(`القطعة ${u0.serial} مش في التحويل ده`, "WRONG_UNIT");
    if (item.received) return { serial: u0.serial, already: true, received: t.items.filter((i) => i.received).length, total: t.items.length };
    const u = await lockUnit(tx, u0.id);
    await moveUnit(tx, actor, u, "TRANSFER_RECEIVE", {
      toLocationId: t.toLocationId,
      toStatus: t.reason === "DISPLAY" ? "ON_DISPLAY" : "IN_STOCK",
      refType: "transfer",
      refId: t.id,
      note: t.code,
    });
    await tx.transferItem.update({ where: { id: item.id }, data: { received: true, missing: false } });
    const received = t.items.filter((i) => i.received).length + 1;
    let finished = false;
    if (received === t.items.length) {
      await tx.transfer.update({ where: { id: t.id }, data: { status: "RECEIVED", receivedAt: new Date(), receivedBy: actor.id } });
      finished = true;
    }
    await audit(tx, actor, "transfer.receive_unit", "transfer", t.id, null, { unit: u.serial, finished });
    // D3: a reserved unit arriving may complete its contract in one place.
    const alloc = await tx.allocation.findFirst({ where: { unitId: u.id, isActive: true, reservation: { status: "APPROVED" } }, select: { reservation: { select: { contractId: true } } } });
    if (alloc) await notifyIfReadyForDelivery(tx, alloc.reservation.contractId);
    await emit(tx, { type: "transfer", ids: [t.id] });
    await emit(tx, { type: "stock" });
    return { serial: u.serial, already: false, received, total: t.items.length, finished };
  });
}

/** Close receiving: unscanned items are flagged missing and the warehouse is told. */
export async function finishTransferReceive(actor: Actor, input: { requestId: string; transferId: string }) {
  assertCan(actor, "transfer.receive");
  return idempotent(input.requestId, actor.id, "transfer.finish", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    assertReceiver(actor, t.toLocation);
    if (t.status !== "DISPATCHED") throw new DomainError("التحويل ده مش في الطريق");
    const missing = t.items.filter((i) => !i.received);
    if (missing.length) {
      await tx.transferItem.updateMany({ where: { id: { in: missing.map((m) => m.id) } }, data: { missing: true } });
    }
    await tx.transfer.update({ where: { id: t.id }, data: { status: "RECEIVED", receivedAt: new Date(), receivedBy: actor.id } });
    await audit(tx, actor, "transfer.finish", "transfer", t.id, { status: "DISPATCHED" }, { status: "RECEIVED", missing: missing.length });
    if (missing.length) {
      await notifyUsers(tx, await warehouseManagers(tx), {
        type: "transfer.missing",
        titleAr: `تحويل ${t.code}: ${missing.length} قطعة ما وصلتش`,
        bodyAr: `${t.toLocation.nameAr} قفل الاستلام والقطع دي لسه في الطريق — راجعها`,
        link: `/transfers/${t.id}`,
      });
    }
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { missing: missing.length };
  });
}

export async function cancelTransfer(actor: Actor, input: { requestId: string; transferId: string }) {
  assertCan(actor, "transfer.manage");
  return idempotent(input.requestId, actor.id, "transfer.cancel", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    transferMachine.assert(t.status, "CANCELLED");
    await tx.transfer.update({ where: { id: t.id }, data: { status: "CANCELLED" } });
    await audit(tx, actor, "transfer.cancel", "transfer", t.id, { status: t.status }, { status: "CANCELLED" });
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { ok: true };
  });
}
