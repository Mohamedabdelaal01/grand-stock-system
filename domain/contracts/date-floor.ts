import { prisma, type Db, type Tx } from "@/lib/db";
import { supplierDivisions } from "@/config/company";
import type { Actor } from "@/domain/core/actor";
import { NotFoundError } from "@/domain/core/errors";
import { getSettings } from "@/domain/core/settings";
import { uuidSchema } from "@/domain/core/validation";
import { assertCan, assertOwnBranch } from "@/lib/permissions";
import { isCustomFinishCode } from "@/domain/catalog/color-spec";
import { divisionSchedule, finishIfAdded, linesSets, requestSets, type DivisionSchedule } from "@/domain/factory/capacity";
import { divisionForVariant } from "@/domain/factory/divisions";
import { supplierFinishIfAdded, supplierPlan, type SupplierPlan } from "@/domain/factory/supplier-capacity";
import { freeCounts } from "@/domain/reservations/allocate";
import { addDays, cairoToday, dayLabel, isoOf } from "./dates";
import { leadDays } from "./earliest";
import { requirementStatus } from "./requirements";

/**
 * DECISIONS 125: the earliest day a contract's date may be moved to. The contract form never
 * promises before the day the work allows (DECISIONS 101); this is the same rule for a contract
 * that already exists, from what is still not in the warehouse:
 * - started work: its expected day (a day that passed counts as today);
 * - work not started / not ordered, and pieces still short: today + its factory days, and never
 *   before the day after the factory queue or the supplier would finish it if it started now;
 * - a «تصنيع» line still being made: its own day + `outsideMadeDays` (a displayed piece made
 *   again: `displayRemakeDays`), as on the day it was written.
 * A far contract not reserved yet takes free stock by itself before its day (`farReserveSweep`),
 * so a piece the warehouse has free does not hold its date, whatever its request says.
 * Anything earlier and the system would call the contract late the moment it is saved. Read-only.
 */
export interface DateFloor {
  /** YYYY-MM-DD; today when nothing holds the contract back. */
  day: string;
  /** What decides the day, for the message (null = nothing). */
  why: string | null;
}

/** The words `resolveOutside` adds to the note of a displayed piece that is made again. */
const REMADE_NOTE = " — زي المعروض في ";

export async function promisedDateFloor(db: Db, contractId: string, today = cairoToday()): Promise<DateFloor> {
  const settings = await getSettings(db);
  let floor: DateFloor = { day: today, why: null };
  const hold = (day: string, why: string) => {
    if (day > floor.day) floor = { day, why };
  };

  const requests = await db.productionRequest.findMany({
    where: { contractId, status: { in: ["NEW", "IN_PROGRESS"] } },
    include: {
      division: { select: { id: true, code: true } },
      lines: { include: { pieceSku: { include: { pieceType: true } } } },
      variant: { include: { model: true, finish: true, pieces: { where: { isActive: true }, include: { pieceType: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  const rows = await requirementStatus(db, [contractId]);
  const short = rows.filter((r) => r.qtyShort > 0);
  const needs = new Map<string, number>();
  for (const r of rows) {
    const need = r.qtyRequired - r.qtyDelivered - r.qtyHeld - r.qtyReserved;
    if (need > 0) needs.set(r.pieceSkuId, (needs.get(r.pieceSkuId) ?? 0) + need);
  }
  const skus = needs.size
    ? await db.pieceSku.findMany({
        where: { id: { in: [...needs.keys()] } },
        include: { pieceType: true, variant: { include: { model: true, finish: true, pieces: { where: { isActive: true }, include: { pieceType: true } } } } },
      })
    : [];

  // Pieces a far contract will take from free stock by itself (never a custom colour).
  const fromStock = new Set<string>();
  const contract = await db.contract.findUnique({ where: { id: contractId }, select: { branchId: true, reserveFrom: true, farReservedAt: true, farRejectedAt: true } });
  if (contract?.reserveFrom && !contract.farReservedAt && !contract.farRejectedAt && needs.size) {
    const free = await freeCounts(db as Tx, [...needs.keys()], contract.branchId);
    for (const sku of skus) {
      if (isCustomFinishCode(sku.variant.finish.code)) continue;
      if ((free.get(sku.id)?.inStock ?? 0) >= needs.get(sku.id)!) fromStock.add(sku.id);
    }
  }

  // Plans are read once, and only when something has not started yet.
  const schedules = new Map<string, DivisionSchedule | null>();
  const scheduleOf = async (divisionId: string) => {
    if (!schedules.has(divisionId)) schedules.set(divisionId, await divisionSchedule(db, divisionId, today, { asapContractId: contractId }));
    return schedules.get(divisionId)!;
  };
  let suppliers: SupplierPlan | null = null;
  const suppliersNow = async () => (suppliers ??= await supplierPlan(db, today));
  const isUph = (code: string) => (supplierDivisions as readonly string[]).includes(code);

  for (const r of requests) {
    if (r.lines.filter((l) => l.qty - l.qtyReceived > 0).every((l) => fromStock.has(l.pieceSkuId))) continue;
    const label = `${r.variant.model.nameAr} ${r.variant.finish.nameAr}`;
    const uph = isUph(r.division.code);
    if (r.status === "IN_PROGRESS") {
      const expected = r.expectedReadyDate ? isoOf(r.expectedReadyDate) : today;
      hold(expected, `${label} متوقع ${uph ? `من ${r.supplier ?? "المورد"}` : "يخلص في المصنع"} يوم ${dayLabel(expected)}`);
      continue;
    }
    const days = leadDays(settings, r.division.code, isCustomFinishCode(r.variant.finish.code));
    hold(addDays(today, days), `${label} لسه ${uph ? "ما اتطلبش من المورد" : "ما بدأش في المصنع"} وبياخد ${days} يوم`);
    if (uph) {
      const done = supplierFinishIfAdded(await suppliersNow(), r.supplier, requestSets(r), new Set([r.id]));
      if (done) hold(addDays(done, 1), `${r.supplier} هيخلّص ${label} يوم ${dayLabel(done)} على حسب الشغل اللي عنده`);
    } else {
      const end = (await scheduleOf(r.division.id))?.queue.find((q) => q.id === r.id)?.endDay;
      if (end) hold(addDays(end, 1), `المصنع هيخلّص ${label} يوم ${dayLabel(end)} على حسب الشغل اللي عنده`);
    }
  }

  for (const row of short) {
    const sku = skus.find((x) => x.id === row.pieceSkuId);
    if (!sku || fromStock.has(sku.id)) continue;
    const v = sku.variant;
    const division = await divisionForVariant(db, v.id);
    const label = `${sku.pieceType.nameAr} ${v.model.nameAr}`;
    const uph = isUph(division.code);
    const days = leadDays(settings, division.code, isCustomFinishCode(v.finish.code));
    hold(addDays(today, days), `${label} ناقص وبياخد ${days} يوم ${uph ? "من المورد" : "في المصنع"}`);
    const sets = linesSets(
      [{ pieceSkuId: sku.id, qty: row.qtyShort, pieceTypeName: sku.pieceType.nameAr }],
      v.pieces.map((x) => ({ id: x.id, qtyPerSet: x.qtyPerSet, pieceTypeName: x.pieceType.nameAr })),
    );
    if (uph) {
      const supplier = v.model.defaultSupplier?.trim() || null;
      const done = supplierFinishIfAdded(await suppliersNow(), supplier, sets);
      if (done) hold(addDays(done, 1), `${supplier} هيخلّص ${label} يوم ${dayLabel(done)} على حسب الشغل اللي عنده`);
    } else {
      const sched = await scheduleOf(division.id);
      if (sched && sets > 0) {
        const end = finishIfAdded(sched, sets);
        hold(addDays(end, 1), `المصنع هيخلّص ${label} يوم ${dayLabel(end)} على حسب الشغل اللي عنده`);
      }
    }
  }

  const made = await db.contractOutsideItem.findMany({
    where: { contractId, kind: "MADE", status: "OPEN" },
    select: { note: true, createdAt: true },
  });
  for (const o of made) {
    const remade = o.note.includes(REMADE_NOTE);
    const days = remade ? settings.displayRemakeDays : settings.outsideMadeDays;
    hold(addDays(cairoToday(o.createdAt), Math.max(0, days)), remade ? `المعروض اللي بيتعمل جديد لسه ما خلصش (${days} يوم من يوم ما اتكتب)` : `التصنيع الخاص لسه ما خلصش (${days} يوم من يوم ما اتكتب)`);
  }
  return floor;
}

/** For the date dialog: whoever may move this contract's date sees how far forward it can come. */
export async function promisedDateFloorFor(actor: Actor, contractId: string): Promise<DateFloor> {
  assertCan(actor, "contract.promisedDate", "تغيير ميعاد التسليم لمدير الفرع بس");
  const c = await prisma.contract.findUnique({ where: { id: uuidSchema.parse(contractId) }, select: { id: true, branchId: true } });
  if (!c) throw new NotFoundError("العقد مش موجود");
  assertOwnBranch(actor, c.branchId, "العقد ده مش في فرعك");
  return promisedDateFloor(prisma, c.id);
}
