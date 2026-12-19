import { z } from "zod";
import type { Tx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { SYSTEM_ACTOR } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, ForbiddenError, NotFoundError } from "@/domain/core/errors";
import { emit } from "@/domain/core/events";
import { idempotent } from "@/domain/core/idempotency";
import { getSettings } from "@/domain/core/settings";
import { requestIdSchema, uuidSchema } from "@/domain/core/validation";
import { actsAs, assertCan } from "@/lib/permissions";
import { lockUnits, setUnitBin } from "./movements";

/**
 * Owner 2026-12-19 (DECISIONS 106): two things the old warehouse sheet tracked that the system did
 * not. (1) The bay a piece sits in inside the warehouse (ب1، ح2، مكتب…), from the admin list
 * `warehouseBins`. (2) Small parts missing from a piece that is there (برواز، رف، قرصة…): a whole
 * missing piece is simply not entered, but a bed without its frame is a bed with an open note
 * until the warehouse marks it completed.
 */

export const BIN_MESSAGES = {
  unknown: "المكان ده مش في قايمة أماكن التسكين — ضيفه من الإعدادات الأول",
  notWarehouse: "مكان التسكين للقطع اللي في المخزن بس",
  gone: "القطعة دي مبقتش في المخزن",
} as const;

export const binSchema = z.string().trim().max(30).nullish().transform((b) => (b ? b : null));
export const partNoteSchema = z.string().trim().min(2, { message: "اكتب الجزء الناقص (مثلاً برواز)" }).max(200, { message: "اكتبها أقصر" });

/** A bay picked for new or moved units must be in the admin list (null = no bay). */
export async function assertBin(tx: Tx, bin: string | null) {
  if (bin === null) return null;
  const { warehouseBins } = await getSettings(tx);
  if (!warehouseBins.includes(bin)) throw new DomainError(BIN_MESSAGES.unknown, "UNKNOWN_BIN");
  return bin;
}

const binsSchema = z.object({
  requestId: requestIdSchema,
  unitIds: z.array(uuidSchema).min(1, { message: "اختار قطعة واحدة على الأقل" }).max(500),
  bin: binSchema,
});

/** Put pieces that are in a warehouse into a bay (or take them out of any). WAREHOUSE_MANAGER, ADMIN. */
export async function setUnitsBin(actor: Actor, raw: z.input<typeof binsSchema>) {
  assertCan(actor, "units.bin", "تحديد مكان القطعة لمدير المخزن بس");
  const input = binsSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "units.bin", async (tx) => {
    const bin = await assertBin(tx, input.bin);
    const units = await lockUnits(tx, [...new Set(input.unitIds)]);
    if (units.length !== new Set(input.unitIds).size) throw new NotFoundError("في قطعة مش موجودة");
    const places = await tx.location.findMany({ where: { id: { in: [...new Set(units.map((u) => u.locationId))] } }, select: { id: true, type: true } });
    let changed = 0;
    for (const u of units) {
      if (places.find((p) => p.id === u.locationId)?.type !== "WAREHOUSE") throw new DomainError(BIN_MESSAGES.notWarehouse, "NOT_WAREHOUSE");
      if (!["IN_STOCK", "DAMAGED"].includes(u.status)) throw new DomainError(BIN_MESSAGES.gone, "NOT_IN_STOCK");
      if (await setUnitBin(tx, actor, u, bin, { refType: "bin" })) changed++;
    }
    await audit(tx, actor, "units.bin", "stock_unit", units.length === 1 ? units[0]!.id : null, null, { bin, units: units.map((u) => u.serial), changed });
    await emit(tx, { type: "stock" });
    return { changed, bin };
  });
}

/** Open a missing-part note on each unit (same tx as the caller: opening balance, unit page). */
export async function recordMissingParts(tx: Tx, actor: Actor, unitIds: string[], note: string) {
  const text = partNoteSchema.parse(note);
  if (!unitIds.length) return [];
  await tx.unitMissingPart.createMany({
    data: unitIds.map((unitId) => ({ unitId, note: text, createdBy: actor.id === SYSTEM_ACTOR.id ? null : actor.id })),
  });
  return unitIds;
}

async function assertPartRights(tx: Tx, actor: Actor, unitId: string) {
  const unit = await tx.stockUnit.findUnique({ where: { id: unitId }, select: { id: true, serial: true, locationId: true, status: true } });
  if (!unit) throw new NotFoundError("القطعة مش موجودة");
  if (actsAs(actor, "units.parts", "BRANCH_MANAGER") && unit.locationId !== actor.locationId) throw new ForbiddenError("تقدر تسجّل نواقص قطع فرعك بس");
  return unit;
}

const addPartSchema = z.object({ requestId: requestIdSchema, unitId: uuidSchema, note: partNoteSchema });

/** "ناقصها جزء": the piece is here but a part of it is missing. WAREHOUSE_MANAGER, ADMIN, BM (own showroom). */
export async function addMissingPart(actor: Actor, raw: z.input<typeof addPartSchema>) {
  assertCan(actor, "units.parts", "تسجيل الأجزاء الناقصة لمدير المخزن أو مدير الفرع بس");
  const input = addPartSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "unit.part_missing", async (tx) => {
    const unit = await assertPartRights(tx, actor, input.unitId);
    if (["DELIVERED", "LOST", "VOID"].includes(unit.status)) throw new DomainError("القطعة دي مبقتش عندنا");
    const part = await tx.unitMissingPart.create({ data: { unitId: unit.id, note: input.note, createdBy: actor.id } });
    await audit(tx, actor, "unit.part_missing", "stock_unit", unit.id, null, { partId: part.id, note: input.note });
    await emit(tx, { type: "stock" });
    return { id: part.id };
  });
}

const resolvePartSchema = z.object({ requestId: requestIdSchema, partId: uuidSchema, note: z.string().trim().max(200).nullish() });

/** "اتستكمل": the missing part arrived and is on the piece. */
export async function resolveMissingPart(actor: Actor, raw: z.input<typeof resolvePartSchema>) {
  assertCan(actor, "units.parts", "قفل الأجزاء الناقصة لمدير المخزن أو مدير الفرع بس");
  const input = resolvePartSchema.parse(raw);
  return idempotent(input.requestId, actor.id, "unit.part_completed", async (tx) => {
    const part = await tx.unitMissingPart.findUnique({ where: { id: input.partId } });
    if (!part) throw new NotFoundError("الجزء الناقص ده مش موجود");
    await assertPartRights(tx, actor, part.unitId);
    if (part.resolvedAt) throw new DomainError("الجزء ده اتسجل إنه اتستكمل قبل كده");
    const done = await tx.unitMissingPart.update({
      where: { id: part.id },
      data: { resolvedAt: new Date(), resolvedBy: actor.id, resolveNote: input.note || null },
    });
    await audit(tx, actor, "unit.part_completed", "stock_unit", part.unitId, { note: part.note, resolvedAt: null }, { resolvedAt: done.resolvedAt, note: input.note ?? null });
    await emit(tx, { type: "stock" });
    return { ok: true };
  });
}
