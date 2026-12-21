import type { Db } from "@/lib/db";
import { supplierDivisions } from "@/config/company";
import { getSettings, type EffectiveSettings } from "@/domain/core/settings";
import { addDays, cairoToday, isoOf } from "@/domain/contracts/dates";
import { cleanOffDays, planQueue, requestSets, round, type QueueItem } from "./capacity";
import { outsideAtSuppliers } from "@/domain/contracts/outside";

/**
 * Owner 2026-12-21 (DECISIONS 117): "متوسط طاقة انتاج المورد عهد الاسبوعية ٥٠ موديل". An upholstery
 * supplier finishes about N sets a week (`supplierWeeklySets`, counted like the factory's daily
 * limit: a full set = 1, a single piece = its share, بوف = 0). What he has now is every request
 * ordered from him and not sent yet (IN_PROGRESS with `supplier_ordered_at`), oldest order first.
 * The plan spreads the week over the factory's working days (`factoryOffDays`), so it says when he
 * clears what he has and when a new order would be done. Nothing is stored; computed on read.
 */

const setsInclude = {
  lines: { include: { pieceSku: { include: { pieceType: true } } } },
  variant: { include: { pieces: { where: { isActive: true }, include: { pieceType: true } } } },
} as const;

/** The supplier's sets a week (0 = no limit). */
export function weeklyOf(settings: Pick<EffectiveSettings, "supplierWeeklySets">, supplier: string | null | undefined): number {
  if (!supplier) return 0;
  const v = Number((settings.supplierWeeklySets as Record<string, unknown> | undefined)?.[supplier.trim()] ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Sets a working day: the week shared over the days the workshops work. Pure; unit-tested. */
export function dailyFromWeekly(weekly: number, offDays: readonly number[]): number {
  const working = 7 - cleanOffDays(offDays).length;
  return weekly > 0 && working > 0 ? weekly / working : 0;
}

export interface SupplierLoad {
  supplier: string;
  /** Sets a week; 0 = no limit set. */
  weekly: number;
  /** Sets ordered and not sent yet. */
  atSupplier: number;
  /** Requests ordered and not sent yet. */
  requests: number;
  /** The day he should finish what he has (null: nothing, or no limit). */
  clearDay: string | null;
  /** What he has, oldest order first (for `finishAt`). */
  items: QueueItem[];
}

/**
 * The day `sets` more would be done if ordered from this supplier today (null = no limit). The
 * lead time (`leadDaysUph`) is a floor: a supplier with nothing on hand still takes that long.
 * Pure; unit-tested.
 */
export function finishAt(input: { load: Pick<SupplierLoad, "weekly" | "items">; sets: number; offDays: readonly number[]; today: string; leadDays: number }): string | null {
  const perDay = dailyFromWeekly(input.load.weekly, input.offDays);
  if (!perDay) return null;
  const plan = planQueue({ capacity: perDay, offDays: input.offDays, today: input.today, items: [...input.load.items, { id: "__new__", sets: input.sets }] });
  const byCapacity = plan.items.get("__new__")!.endDay;
  const byLead = addDays(input.today, Math.max(0, input.leadDays));
  return byCapacity > byLead ? byCapacity : byLead;
}

/** Build one supplier's load from his open orders (pure; unit-tested). */
export function loadOf(input: { supplier: string; weekly: number; offDays: readonly number[]; today: string; items: QueueItem[] }): SupplierLoad {
  const perDay = dailyFromWeekly(input.weekly, input.offDays);
  const atSupplier = round(input.items.reduce((n, i) => n + Math.max(0, i.sets), 0));
  let clearDay: string | null = null;
  if (perDay && atSupplier > 1e-6) {
    const plan = planQueue({ capacity: perDay, offDays: input.offDays, today: input.today, items: input.items });
    clearDay = plan.days.at(-1)?.day ?? null;
  }
  return { supplier: input.supplier, weekly: input.weekly, atSupplier, requests: input.items.length, clearDay, items: input.items };
}

/**
 * Every supplier in the settings list plus any name still holding orders: what each has now and
 * his week. Upholstery only (`supplierDivisions`). `today` is injectable for tests.
 */
export async function supplierLoads(db: Db, today = cairoToday()): Promise<{ loads: SupplierLoad[]; offDays: number[]; leadDays: number; today: string }> {
  const settings = await getSettings(db);
  const offDays = cleanOffDays(settings.factoryOffDays ?? []);
  const open = await db.productionRequest.findMany({
    where: { status: "IN_PROGRESS", supplierOrderedAt: { not: null }, supplier: { not: null }, division: { code: { in: [...supplierDivisions] } } },
    include: setsInclude,
    orderBy: [{ supplierOrderedAt: "asc" }, { code: "asc" }],
  });
  // DECISIONS 119: «تصنيع» lines ordered from a supplier count in his week too, by order day.
  const outside = await outsideAtSuppliers(db);
  const ordered = [
    ...open.map((r) => ({ id: r.id, supplier: r.supplier!.trim(), sets: requestSets(r), at: r.supplierOrderedAt!.getTime() })),
    ...outside.map((o) => ({ id: o.id, supplier: o.supplier, sets: o.sets, at: o.orderedAt.getTime() })),
  ].sort((a, b) => a.at - b.at);
  const bySupplier = new Map<string, QueueItem[]>();
  for (const s of settings.suppliers ?? []) bySupplier.set(s, []);
  for (const r of ordered) {
    const list = bySupplier.get(r.supplier) ?? [];
    list.push({ id: r.id, sets: r.sets });
    bySupplier.set(r.supplier, list);
  }
  const loads = [...bySupplier].map(([supplier, items]) => loadOf({ supplier, weekly: weeklyOf(settings, supplier), offDays, today, items }));
  return { loads, offDays, leadDays: settings.leadDaysUph, today };
}

/** Sets one request still takes (what is not received yet). */
export async function requestSetsById(db: Db, id: string): Promise<number> {
  return requestSets(await db.productionRequest.findUniqueOrThrow({ where: { id }, include: setsInclude }));
}

/** For the order step: per supplier, his load and the day this request would be done there. */
export async function supplierChoices(db: Db, request: { id: string }, today = cairoToday()) {
  const [{ loads, offDays, leadDays }, r] = await Promise.all([
    supplierLoads(db, today),
    db.productionRequest.findUniqueOrThrow({
      where: { id: request.id },
      include: { ...setsInclude, contract: { select: { promisedDeliveryDate: true } } },
    }),
  ]);
  const sets = requestSets(r);
  const due = r.contract?.promisedDeliveryDate ?? r.neededBy;
  return {
    sets,
    due: due ? isoOf(due) : null,
    choices: loads.map((l) => ({
      supplier: l.supplier,
      weekly: l.weekly,
      atSupplier: l.atSupplier,
      finish: finishAt({ load: l, sets, offDays, today, leadDays }),
    })),
  };
}

/** The expected day for an order placed now with `supplier` (null = no limit set for him). */
export async function expectedFromSupplier(db: Db, supplier: string, sets: number, today = cairoToday()): Promise<string | null> {
  const { loads, offDays, leadDays } = await supplierLoads(db, today);
  const load = loads.find((l) => l.supplier === supplier.trim());
  if (!load || !load.weekly) return null;
  return finishAt({ load, sets, offDays, today, leadDays });
}
