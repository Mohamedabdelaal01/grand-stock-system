import type { Tx } from "@/lib/db";
import type { MovementType, UnitStatus } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { DomainError } from "@/domain/core/errors";
import { planCustomerReturn, planTransition, type TransitionType, type UnitState } from "./state";

export interface LockedUnit extends UnitState {
  id: string;
  serial: string;
  pieceSkuId: string;
  version: number;
}

export interface MoveOpts {
  toLocationId?: string;
  toStatus?: UnitStatus;
  refType?: string;
  refId?: string;
  note?: string;
}

/** Lock units by id (FOR UPDATE) in a stable order to avoid deadlocks. */
export async function lockUnits(tx: Tx, ids: string[]): Promise<LockedUnit[]> {
  if (!ids.length) return [];
  const rows = await tx.$queryRaw<
    { id: string; serial: string; piece_sku_id: string; location_id: string; status: UnitStatus; commitment: LockedUnit["commitment"]; version: number }[]
  >`SELECT id, serial, piece_sku_id, location_id, status, commitment, version
      FROM stock_units WHERE id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE`;
  return rows.map((r) => ({
    id: r.id,
    serial: r.serial,
    pieceSkuId: r.piece_sku_id,
    locationId: r.location_id,
    status: r.status,
    commitment: r.commitment,
    version: r.version,
  }));
}

export async function lockUnit(tx: Tx, id: string): Promise<LockedUnit> {
  const [u] = await lockUnits(tx, [id]);
  if (!u) throw new DomainError("القطعة مش موجودة", "NOT_FOUND", 404);
  return u;
}

/**
 * Apply one state-machine transition to a locked unit and append its movement.
 * Returns the unit's new state.
 */
export async function moveUnit(
  tx: Tx,
  actor: Actor,
  unit: LockedUnit,
  type: TransitionType,
  opts: MoveOpts = {},
): Promise<LockedUnit> {
  const next = planTransition(type, unit, opts);
  const updated = await tx.stockUnit.updateMany({
    where: { id: unit.id, version: unit.version },
    // DECISIONS 106: a bay belongs to a shelf; leaving it (place or status) forgets it.
    data: { status: next.status, commitment: next.commitment, locationId: next.locationId, ...(leavesBin(unit, next) ? { bin: null } : {}), version: { increment: 1 } },
  });
  if (updated.count !== 1) {
    throw new DomainError("القطعة اتغيرت من حد تاني دلوقتي — جرّب تاني", "CONCURRENT_UPDATE", 409);
  }
  await tx.stockMovement.create({
    data: {
      unitId: unit.id,
      type: type as MovementType,
      fromLocationId: unit.locationId,
      toLocationId: next.locationId,
      fromStatus: unit.status,
      toStatus: next.status,
      fromCommitment: unit.commitment,
      toCommitment: next.commitment,
      refType: opts.refType ?? null,
      refId: opts.refId ?? null,
      userId: actor.id === SYSTEM_ACTOR.id ? null : actor.id,
      note: opts.note ?? null,
    },
  });
  const result = { ...unit, ...next, version: unit.version + 1 };
  Object.assign(unit, result);
  return result;
}

/**
 * Follow-up C: the CUSTOMER_RETURN movement. Called only by `domain/returns/service.ts`, which
 * has already checked the unit's last delivery belongs to the contract.
 */
export async function applyCustomerReturn(
  tx: Tx,
  actor: Actor,
  unit: LockedUnit,
  opts: { toStatus: "IN_STOCK" | "DAMAGED"; toLocationId: string; refId: string; note?: string },
): Promise<LockedUnit> {
  const next = planCustomerReturn(unit, opts.toStatus, opts.toLocationId);
  const updated = await tx.stockUnit.updateMany({
    where: { id: unit.id, version: unit.version },
    data: { status: next.status, commitment: next.commitment, locationId: next.locationId, ...(leavesBin(unit, next) ? { bin: null } : {}), version: { increment: 1 } },
  });
  if (updated.count !== 1) throw new DomainError("القطعة اتغيرت من حد تاني دلوقتي — جرّب تاني", "CONCURRENT_UPDATE", 409);
  await tx.stockMovement.create({
    data: {
      unitId: unit.id,
      type: "CUSTOMER_RETURN",
      fromLocationId: unit.locationId,
      toLocationId: next.locationId,
      fromStatus: unit.status,
      toStatus: next.status,
      fromCommitment: unit.commitment,
      toCommitment: next.commitment,
      refType: "customer_return",
      refId: opts.refId,
      userId: actor.id === SYSTEM_ACTOR.id ? null : actor.id,
      note: opts.note ?? null,
    },
  });
  const result = { ...unit, ...next, version: unit.version + 1 };
  Object.assign(unit, result);
  return result;
}

/** Create a brand-new unit (opening balance or production receipt) with its first movement. */
export async function createUnit(
  tx: Tx,
  actor: Actor,
  input: {
    serial: string;
    qrToken: string;
    pieceSkuId: string;
    locationId: string;
    status?: UnitStatus;
    type: Extract<MovementType, "OPENING_BALANCE" | "PRODUCTION_RECEIPT" | "COUNT_ADJUST_FOUND">;
    productionRequestId?: string | null;
    /** DECISIONS 106: the warehouse bay it was put in, if any. */
    bin?: string | null;
    refType?: string;
    refId?: string;
    note?: string;
  },
) {
  const status = input.status ?? "IN_STOCK";
  if (!["IN_STOCK", "ON_DISPLAY", "DAMAGED"].includes(status)) {
    throw new DomainError("حالة القطعة الجديدة لازم تكون في المخزن أو معروضة أو تالفة", "INVALID_UNIT_TRANSITION");
  }
  const unit = await tx.stockUnit.create({
    data: {
      serial: input.serial,
      qrToken: input.qrToken,
      pieceSkuId: input.pieceSkuId,
      locationId: input.locationId,
      status,
      commitment: "FREE",
      productionRequestId: input.productionRequestId ?? null,
      bin: input.bin ?? null,
    },
  });
  await tx.stockMovement.create({
    data: {
      unitId: unit.id,
      type: input.type,
      fromLocationId: null,
      toLocationId: input.locationId,
      fromStatus: null,
      toStatus: status,
      fromCommitment: null,
      toCommitment: "FREE",
      refType: input.refType ?? null,
      refId: input.refId ?? null,
      userId: actor.id === SYSTEM_ACTOR.id ? null : actor.id,
      note: input.note ?? null,
    },
  });
  await tx.labelQueue.create({ data: { unitId: unit.id, queuedBy: actor.id === SYSTEM_ACTOR.id ? null : actor.id } });
  return unit;
}

/**
 * DECISIONS 106: put a locked unit in another bay of the place it is in (or take it out of any
 * bay). Location, status and commitment stay; the BIN_CHANGE movement records from → to.
 */
/**
 * DECISIONS 106: a piece keeps its bay only while it stays on a shelf in the same place. Moving it,
 * delivering, losing, voiding or sending it on a transfer clears the bay.
 */
function leavesBin(unit: { locationId: string }, next: { locationId: string; status: string }) {
  return next.locationId !== unit.locationId || !["IN_STOCK", "DAMAGED"].includes(next.status);
}

export async function setUnitBin(tx: Tx, actor: Actor, unit: LockedUnit, bin: string | null, opts: { refType?: string; refId?: string } = {}) {
  const row = await tx.stockUnit.findUnique({ where: { id: unit.id }, select: { bin: true } });
  const from = row?.bin ?? null;
  if (from === bin) return false;
  const updated = await tx.stockUnit.updateMany({ where: { id: unit.id, version: unit.version }, data: { bin, version: { increment: 1 } } });
  if (updated.count !== 1) throw new DomainError("القطعة اتغيرت من حد تاني دلوقتي — جرّب تاني", "CONCURRENT_UPDATE", 409);
  await tx.stockMovement.create({
    data: {
      unitId: unit.id,
      type: "BIN_CHANGE",
      fromLocationId: unit.locationId,
      toLocationId: unit.locationId,
      fromStatus: unit.status,
      toStatus: unit.status,
      fromCommitment: unit.commitment,
      toCommitment: unit.commitment,
      refType: opts.refType ?? null,
      refId: opts.refId ?? null,
      userId: actor.id === SYSTEM_ACTOR.id ? null : actor.id,
      note: `${from ?? "من غير مكان"} ← ${bin ?? "من غير مكان"}`,
    },
  });
  unit.version += 1;
  return true;
}
