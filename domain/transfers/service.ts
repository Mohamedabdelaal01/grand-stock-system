import { notifyIfReadyForDelivery } from "@/domain/notifications/contract-ready";
import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { codes } from "@/domain/core/codes";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { branchManagers, notifyUsers, usersWithPermission, warehouseManagers } from "@/domain/core/notify";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { assertCan, can } from "@/lib/permissions";
import { lockUnit, lockUnits, moveUnit } from "@/domain/stock/movements";
import { parseScan } from "@/domain/contracts/delivery";
import { transferMachine } from "./state";

export const createTransferSchema = z.object({
  requestId: requestIdSchema,
  fromLocationId: uuidSchema,
  toLocationId: uuidSchema,
  /** Left out by the form: a showroom gets the pieces on display, the warehouse in stock. */
  reason: z.enum(["DISPLAY", "DELIVERY", "REBALANCE", "RETURN"]).nullish(),
  note: z.string().trim().max(500).nullish(),
  scans: z.array(z.string().min(1)).max(500).default([]),
  /** Pieces picked by model: the free units are chosen here, at the sending place. */
  pieces: z.array(z.object({ pieceSkuId: uuidSchema, qty: z.number().int().min(1).max(200) })).max(200).default([]),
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

type Place = { id: string; type: string; nameAr: string };

/**
 * The receiving side: whoever receives transfers at that place (the showroom's manager), or the
 * warehouse manager for the warehouse.
 */
export function isReceiverOf(actor: Actor, to: { id: string; type: string }) {
  if (!can(actor, "transfer.receive")) return false;
  return actor.locationId === to.id || (to.type !== "BRANCH" && actor.role === "WAREHOUSE_MANAGER");
}

/** The sending side: the warehouse manager (any place), or whoever sends from the place it leaves. */
export function isSenderOf(actor: Actor, from: { id: string }) {
  if (!can(actor, "transfer.manage")) return false;
  return actor.role === "WAREHOUSE_MANAGER" || actor.locationId === from.id;
}

function assertSender(actor: Actor, from: Place) {
  if (!isSenderOf(actor, from)) throw new ForbiddenError(`النقل ده بيبعته ${from.nameAr} أو مدير المخزن`);
}

const receiversOf = async (tx: Tx, to: Place) => (to.type === "BRANCH" ? branchManagers(tx, to.id) : warehouseManagers(tx));
async function sendersOf(tx: Tx, t: { createdBy: string; fromLocation: Place }) {
  return [t.createdBy, ...(t.fromLocation.type === "BRANCH" ? await branchManagers(tx, t.fromLocation.id) : await warehouseManagers(tx))];
}
const others = (ids: string[], actor: Actor) => [...new Set(ids)].filter((id) => id !== actor.id);
const approvers = (tx: Tx) => usersWithPermission(tx, "transfer.approve");

/** "نيش لاتيه × 2، سرير آية" — what a transfer carries, for notifications. */
async function summary(tx: Tx, transferId: string) {
  const items = await tx.transferItem.findMany({
    where: { transferId, removed: false },
    select: { unit: { select: { pieceSku: { select: { pieceType: { select: { nameAr: true } }, variant: { select: { model: { select: { nameAr: true } } } } } } } } },
  });
  const counts = new Map<string, number>();
  for (const i of items) {
    const k = `${i.unit.pieceSku.pieceType.nameAr} ${i.unit.pieceSku.variant.model.nameAr}`;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const parts = [...counts].map(([k, n]) => (n > 1 ? `${k} × ${n}` : k));
  return { count: items.length, text: parts.length > 6 ? `${parts.slice(0, 6).join("، ")} و${parts.length - 6} غيرهم` : parts.join("، ") };
}

/** Free units of a piece at a place (in stock or on display, not in another open transfer), locked. */
async function pickFree(tx: Tx, fromLocationId: string, pieceSkuId: string, qty: number) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM stock_units u
    WHERE u.piece_sku_id = ${pieceSkuId}::uuid AND u.location_id = ${fromLocationId}::uuid
      AND u.status IN ('IN_STOCK', 'ON_DISPLAY') AND u.commitment = 'FREE'
      AND NOT EXISTS (SELECT 1 FROM transfer_items ti JOIN transfers t ON t.id = ti.transfer_id
                      WHERE ti.unit_id = u.id AND NOT ti.removed AND t.status IN ('DRAFT', 'DISPATCHED'))
    ORDER BY u.status, u.serial
    LIMIT ${qty}
    FOR UPDATE OF u SKIP LOCKED`;
  return rows.map((r) => r.id);
}

/**
 * R11 + owner 2026-12-15/16: the warehouse manager, or a branch manager from his own showroom, moves
 * pieces or full sets between showrooms and the warehouse. Nothing leaves before the CEO
 * (transfer.approve) accepts; the receiving side is told and confirms arrival.
 */
export async function createTransfer(actor: Actor, raw: z.input<typeof createTransferSchema>) {
  assertCan(actor, "transfer.manage", "النقل لمدير المخزن ومديرين الفروع");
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
    assertSender(actor, from);
    const reason = input.reason ?? (to.type === "BRANCH" ? "DISPLAY" : "REBALANCE");
    // DECISIONS 126: nothing leaves a showroom without the CEO, whatever the reason.
    const needsAcceptance = reason !== "DELIVERY" || from.type === "BRANCH";
    if (needsAcceptance && !input.pieces.length && !input.scans.length) throw new DomainError("اختار القطع اللي هتتنقل");
    const t = await tx.transfer.create({
      data: {
        code: await codes.transfer(tx),
        fromLocationId: from.id,
        toLocationId: to.id,
        reason,
        note: input.note ?? null,
        createdBy: actor.id,
        needsAcceptance,
      },
    });
    for (const s of input.scans) await addUnit(tx, t.id, from.id, s);
    for (const p of input.pieces) {
      const ids = await pickFree(tx, from.id, p.pieceSkuId, p.qty);
      if (ids.length < p.qty) {
        const sku = await tx.pieceSku.findUnique({ where: { id: p.pieceSkuId }, include: { pieceType: true, variant: { include: { model: true } } } });
        const name = sku ? `${sku.pieceType.nameAr} ${sku.variant.model.nameAr}` : "القطعة دي";
        throw new DomainError(ids.length ? `${name}: فيه ${ids.length} بس فاضيين في ${from.nameAr}` : `${name}: مفيش فاضي في ${from.nameAr}`);
      }
      for (const unitId of ids) {
        await tx.transferItem.upsert({
          where: { transferId_unitId: { transferId: t.id, unitId } },
          create: { transferId: t.id, unitId },
          update: { removed: false },
        });
      }
    }
    await audit(tx, actor, "transfer.create", "transfer", t.id, null, { ...t, scans: input.scans, pieces: input.pieces });
    if (needsAcceptance) {
      const sum = await summary(tx, t.id);
      await notifyUsers(tx, others(await approvers(tx), actor), {
        type: "transfer.approval",
        titleAr: `نقل ${t.code}: ${sum.count} قطعة من ${from.nameAr} لـ ${to.nameAr}`,
        bodyAr: `${sum.text} — وافق أو ارفض`,
        link: `/transfers/${t.id}`,
      });
      await notifyUsers(tx, others(await receiversOf(tx, to), actor), {
        type: "transfer.incoming",
        titleAr: `نقل ${t.code}: ${sum.count} قطعة جاية لك من ${from.nameAr}`,
        bodyAr: `${sum.text} — مستني موافقة مدير الشركة`,
        link: `/transfers/${t.id}`,
      });
    }
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { id: t.id, code: t.code, needsAcceptance };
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
    assertSender(actor, t.fromLocation);
    if (t.status !== "DRAFT") throw new DomainError("التحويل ده اتبعت خلاص");
    if (t.needsAcceptance) throw new DomainError("القطع دي اتبعتت لمدير الشركة يوافق عليها — لو عايز تغيّر، الغي النقل واعمل واحد جديد");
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
    assertSender(actor, t.fromLocation);
    transferMachine.assert(t.status, "DISPATCHED");
    if (t.needsAcceptance && !t.acceptedAt) throw new DomainError("مستني موافقة مدير الشركة الأول");
    if (!t.items.length) throw new DomainError("التحويل فاضي — امسح القطع الأول");
    const transit = await transitLocation(tx);
    const units = await lockUnits(tx, t.items.map((i) => i.unitId));
    for (const u of units) {
      if (u.locationId !== t.fromLocationId) throw new DomainError(`القطعة ${u.serial} مبقتش في ${t.fromLocation.nameAr}`);
      if (t.needsAcceptance && t.reason !== "DELIVERY" && u.commitment !== "FREE") {
        throw new DomainError(`القطعة ${u.serial} اتحجزت على عقد بعد ما اتعمل النقل — الغي النقل واعمل واحد جديد`);
      }
      await moveUnit(tx, actor, u, "TRANSFER_DISPATCH", { toLocationId: transit.id, refType: "transfer", refId: t.id, note: t.code });
    }
    await tx.transfer.update({ where: { id: t.id }, data: { status: "DISPATCHED", dispatchedAt: new Date() } });
    await audit(tx, actor, "transfer.dispatch", "transfer", t.id, { status: "DRAFT" }, { status: "DISPATCHED" });
    await notifyUsers(tx, others(await receiversOf(tx, t.toLocation), actor), {
      type: "transfer.dispatched",
      titleAr: `تحويل ${t.code} في الطريق ليك`,
      bodyAr: `${units.length} قطعة من ${t.fromLocation.nameAr} — استلمها لما توصل`,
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
  if (isReceiverOf(actor, to)) return;
  throw new ForbiddenError(to.type === "BRANCH" ? "الاستلام لمدير الفرع اللي رايح له التحويل" : "الاستلام لمدير المخزن");
}

/** A showroom gets the pieces on display; the warehouse (and delivery/return moves) in stock. */
const arrivalStatus = (t: { reason: string }) => (t.reason === "DISPLAY" ? "ON_DISPLAY" : "IN_STOCK") as "ON_DISPLAY" | "IN_STOCK";

/** Owner 2026-12-16: the CEO (transfer.approve) accepts a transfer before anything leaves. */
export async function acceptTransfer(actor: Actor, input: { requestId: string; transferId: string }) {
  assertCan(actor, "transfer.approve", "الموافقة على النقل لمدير الشركة");
  return idempotent(input.requestId, actor.id, "transfer.accept", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    if (t.status !== "DRAFT" || !t.needsAcceptance || t.acceptedAt) throw new DomainError("النقل ده مش مستني موافقة");
    const now = new Date();
    await tx.transfer.update({ where: { id: t.id }, data: { acceptedAt: now, acceptedBy: actor.id } });
    await audit(tx, actor, "transfer.accept", "transfer", t.id, { acceptedAt: null }, { acceptedAt: now });
    await notifyUsers(tx, others(await sendersOf(tx, t), actor), {
      type: "transfer.accepted",
      titleAr: `مدير الشركة وافق على النقل ${t.code}`,
      bodyAr: `${t.items.length} قطعة لـ ${t.toLocation.nameAr} — ابعتها ودوس "ابعت"`,
      link: `/transfers/${t.id}`,
    });
    await notifyUsers(tx, others(await receiversOf(tx, t.toLocation), actor), {
      type: "transfer.accepted",
      titleAr: `النقل ${t.code} من ${t.fromLocation.nameAr} اتوافق عليه`,
      bodyAr: `${t.items.length} قطعة جاية لك — استلمها لما توصل`,
      link: `/transfers/${t.id}`,
    });
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { ok: true };
  });
}

/** The CEO refuses: the transfer is cancelled with the reason and nothing moves. */
export async function rejectTransfer(actor: Actor, input: { requestId: string; transferId: string; reason: string }) {
  assertCan(actor, "transfer.approve", "الموافقة على النقل لمدير الشركة");
  const reason = z.string({ error: "اكتب سبب الرفض" }).trim().min(3, "اكتب سبب الرفض").max(300).parse(input.reason);
  return idempotent(input.requestId, actor.id, "transfer.reject", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    if (t.status !== "DRAFT" || !t.needsAcceptance || t.acceptedAt) throw new DomainError("النقل ده مش مستني موافقة");
    transferMachine.assert(t.status, "CANCELLED");
    const now = new Date();
    await tx.transfer.update({ where: { id: t.id }, data: { status: "CANCELLED", rejectedAt: now, rejectedBy: actor.id, rejectReason: reason } });
    await audit(tx, actor, "transfer.reject", "transfer", t.id, { status: "DRAFT" }, { status: "CANCELLED", reason });
    await notifyUsers(tx, others([...(await sendersOf(tx, t)), ...(await receiversOf(tx, t.toLocation))], actor), {
      type: "transfer.rejected",
      titleAr: `مدير الشركة رفض النقل ${t.code}`,
      bodyAr: `السبب: ${reason} — القطع فاضلة في ${t.fromLocation.nameAr}`,
      link: `/transfers/${t.id}`,
    });
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { ok: true };
  });
}

/** Receive every piece still on the way with one button (no labels needed). */
export async function receiveTransferAll(actor: Actor, input: { requestId: string; transferId: string }) {
  assertCan(actor, "transfer.receive");
  return idempotent(input.requestId, actor.id, "transfer.receive_all", async (tx) => {
    const t = await lockTransfer(tx, input.transferId);
    assertReceiver(actor, t.toLocation);
    if (t.status !== "DISPATCHED") throw new DomainError("التحويل ده مش في الطريق");
    const pending = t.items.filter((i) => !i.received);
    const units = await lockUnits(tx, pending.map((i) => i.unitId));
    const contracts = new Set<string>();
    for (const u of units) {
      await moveUnit(tx, actor, u, "TRANSFER_RECEIVE", { toLocationId: t.toLocationId, toStatus: arrivalStatus(t), refType: "transfer", refId: t.id, note: t.code });
      const alloc = await tx.allocation.findFirst({ where: { unitId: u.id, isActive: true, reservation: { status: "APPROVED" } }, select: { reservation: { select: { contractId: true } } } });
      if (alloc) contracts.add(alloc.reservation.contractId);
    }
    await tx.transferItem.updateMany({ where: { id: { in: pending.map((i) => i.id) } }, data: { received: true, missing: false } });
    await tx.transfer.update({ where: { id: t.id }, data: { status: "RECEIVED", receivedAt: new Date(), receivedBy: actor.id } });
    await audit(tx, actor, "transfer.receive_all", "transfer", t.id, { status: "DISPATCHED" }, { status: "RECEIVED", units: units.map((u) => u.serial) });
    for (const c of contracts) await notifyIfReadyForDelivery(tx, c);
    await emit(tx, { type: "transfer", ids: [t.id] });
    await emit(tx, { type: "stock" });
    return { received: units.length };
  });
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
      toStatus: arrivalStatus(t),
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
    assertSender(actor, t.fromLocation);
    transferMachine.assert(t.status, "CANCELLED");
    await tx.transfer.update({ where: { id: t.id }, data: { status: "CANCELLED" } });
    await audit(tx, actor, "transfer.cancel", "transfer", t.id, { status: t.status }, { status: "CANCELLED" });
    if (t.needsAcceptance) {
      const waiting = !t.acceptedAt ? await approvers(tx) : [];
      await notifyUsers(tx, others([...(await receiversOf(tx, t.toLocation)), ...waiting], actor), {
        type: "transfer.cancelled",
        titleAr: `النقل ${t.code} من ${t.fromLocation.nameAr} اتلغى`,
        bodyAr: "القطع مش جاية",
        link: `/transfers/${t.id}`,
      });
    }
    await emit(tx, { type: "transfer", ids: [t.id] });
    return { ok: true };
  });
}
