import type { Db } from "@/lib/db";
import { capacityExcludedPieces } from "@/config/company";
import { getSettings, type EffectiveSettings } from "@/domain/core/settings";
import { addDays, cairoToday, dayDate, isoOf } from "@/domain/contracts/dates";
import { pendingStart, workStartDay } from "./start-day";
import { outsideDoneToday, outsideQueueItems } from "@/domain/contracts/outside";

/**
 * Owner 2026-12-18: a factory division finishes at most N sets a working day (wood = 10).
 * Open requests wait in one queue per division; the plan fills each day up to N and spills the
 * rest into the next working day, so every request gets the day the factory should finish it.
 *
 * Counting: a full set = 1. A single piece = its share of the set (a set of 5 pieces → each
 * piece 0.2; 8 chairs count as 8 of the set's pieces). Pieces bought in (بوف) count as nothing.
 * Every room type weighs the same.
 */

const EPS = 1e-6;

/** Piece types that use no factory capacity (bought from suppliers). */
export function isExcludedPiece(pieceTypeName: string): boolean {
  return (capacityExcludedPieces as readonly string[]).includes(pieceTypeName.trim());
}

/**
 * The share of one set that ONE unit of a piece takes: 1 / (pieces in the set that the factory
 * makes, counting qtyPerSet). Excluded pieces → 0. Pure; unit-tested.
 */
export function pieceShares(pieces: { id: string; qtyPerSet: number; pieceTypeName: string }[]): Map<string, number> {
  const made = pieces.filter((p) => !isExcludedPiece(p.pieceTypeName));
  const total = made.reduce((s, p) => s + Math.max(0, p.qtyPerSet), 0);
  const out = new Map<string, number>();
  for (const p of pieces) out.set(p.id, total > 0 && !isExcludedPiece(p.pieceTypeName) ? 1 / total : 0);
  return out;
}

/** Sets a list of lines takes (qty × share). Unknown pieces count like the variant's own pieces. */
export function linesSets(
  lines: { pieceSkuId: string; qty: number; pieceTypeName: string }[],
  setPieces: { id: string; qtyPerSet: number; pieceTypeName: string }[],
): number {
  const shares = pieceShares(setPieces);
  const unit = Math.max(0, ...shares.values());
  let sets = 0;
  for (const l of lines) {
    if (l.qty <= 0 || isExcludedPiece(l.pieceTypeName)) continue;
    sets += l.qty * (shares.get(l.pieceSkuId) ?? unit);
  }
  return round(sets);
}

/** Round to 3 decimals so 3 × (1/3) shows as 1. */
export const round = (n: number) => Math.round(n * 1000) / 1000;

/** "7" or "7.5" — sets for the screens (one decimal at most). */
export function formatSets(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Valid off days: whole numbers 0–6, at most 6 of them (the factory works at least one day). */
export function cleanOffDays(days: readonly number[]): number[] {
  const out = [...new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  return out.length >= 7 ? [] : out;
}

export function isWorkingDay(iso: string, offDays: readonly number[]): boolean {
  return !offDays.includes(dayDate(iso).getUTCDay());
}

/** The first working day on or after `iso`. */
export function workingDayFrom(iso: string, offDays: readonly number[]): string {
  const off = cleanOffDays(offDays);
  let d = iso;
  while (!isWorkingDay(d, off)) d = addDays(d, 1);
  return d;
}

export interface QueueItem {
  id: string;
  sets: number;
  /** Owner 2026-12-21: far work waits for its start day (`workStartDay`) and takes no room before it. */
  notBefore?: string | null;
}
export interface PlannedItem {
  id: string;
  sets: number;
  /** First working day the factory spends on it. */
  startDay: string;
  /** The day it should be finished (its last part is made that day). */
  endDay: string;
}
export interface PlannedDay {
  day: string;
  sets: number;
  ids: string[];
}

/**
 * Fill working days in queue order, `capacity` sets each, starting today (whatever was already
 * finished today, `usedToday`, is taken off today's room). A request bigger than what is left of
 * a day continues the next working day. An item with `notBefore` starts on that day at the
 * earliest, so far work no longer takes today's room and near work fills the days before it.
 * Pure; unit-tested.
 */
export function planQueue(input: {
  capacity: number;
  offDays: readonly number[];
  today: string;
  usedToday?: number;
  items: QueueItem[];
}): { items: Map<string, PlannedItem>; days: PlannedDay[] } {
  const items = new Map<string, PlannedItem>();
  const days = new Map<string, PlannedDay>();
  if (!(input.capacity > 0)) return { items, days: [] };
  const off = cleanOffDays(input.offDays);
  const cap = input.capacity;
  const next = (d: string) => workingDayFrom(addDays(d, 1), off);
  const first = workingDayFrom(input.today, off);
  const used = new Map<string, number>();
  const roomOf = (d: string) => cap - (d === input.today ? Math.max(0, input.usedToday ?? 0) : 0) - (used.get(d) ?? 0);
  const load = (d: string, sets: number, id: string) => {
    used.set(d, (used.get(d) ?? 0) + sets);
    const x = days.get(d) ?? { day: d, sets: 0, ids: [] };
    x.sets = round(x.sets + sets);
    if (!x.ids.includes(id)) x.ids.push(id);
    days.set(d, x);
  };
  const prev = (d: string) => {
    let x = addDays(d, -1);
    while (!isWorkingDay(x, off)) x = addDays(x, -1);
    return x;
  };
  for (const it of input.items) {
    let day = it.notBefore && it.notBefore > first ? workingDayFrom(it.notBefore, off) : first;
    if (roomOf(day) <= EPS && day > first) {
      // Owner 2026-12-22: a full start day pulls the work to the nearest earlier day with room
      // (it waits a little longer in the warehouse) instead of pushing it past the customer's day.
      let back = prev(day);
      while (back >= first && roomOf(back) <= EPS) back = prev(back);
      if (back >= first) day = back;
    }
    while (roomOf(day) <= EPS) day = next(day);
    let left = Math.max(0, it.sets);
    if (left <= EPS) {
      // Only bought-in pieces: nothing to make, ready with the current day.
      items.set(it.id, { id: it.id, sets: 0, startDay: day, endDay: day });
      continue;
    }
    const startDay = day;
    while (left > roomOf(day) + EPS) {
      const r = roomOf(day);
      if (r > EPS) {
        load(day, r, it.id);
        left -= r;
      }
      day = next(day);
    }
    load(day, left, it.id);
    items.set(it.id, { id: it.id, sets: round(it.sets), startDay, endDay: day });
  }
  return { items, days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)) };
}

/** The division's limit from the settings (0 = no limit). */
export function capacityOf(settings: Pick<EffectiveSettings, "factoryDailySets">, divisionCode: string): number {
  const v = Number((settings.factoryDailySets as Record<string, unknown> | undefined)?.[divisionCode] ?? 0);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Sort key of an open request in its division's queue (pure; unit-tested). */
export function queueOrder<T extends { status: string; priority: string; queuePos: number | null; createdAt: Date; startedAt: Date | null; code: string }>(rows: T[]): T[] {
  const pos = (r: T) => r.queuePos ?? r.createdAt.getTime();
  return [...rows].sort((a, b) => {
    // Started work first (it is on the machines), oldest start first.
    const sa = a.status === "IN_PROGRESS" ? 0 : 1;
    const sb = b.status === "IN_PROGRESS" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (sa === 0) return (a.startedAt?.getTime() ?? 0) - (b.startedAt?.getTime() ?? 0) || a.code.localeCompare(b.code);
    const ua = a.priority === "URGENT" ? 0 : 1;
    const ub = b.priority === "URGENT" ? 0 : 1;
    return ua - ub || pos(a) - pos(b) || a.createdAt.getTime() - b.createdAt.getTime() || a.code.localeCompare(b.code);
  });
}

const requestInclude = {
  lines: { include: { pieceSku: { include: { pieceType: true } } } },
  variant: { include: { model: true, finish: true, pieces: { where: { isActive: true }, include: { pieceType: true } } } },
  contract: { select: { contractNumber: true, reserveFrom: true, promisedDeliveryDate: true } },
  branch: { select: { nameAr: true } },
} as const;

async function loadOpen(db: Db, divisionId: string) {
  return db.productionRequest.findMany({
    where: { divisionId, status: { in: ["NEW", "IN_PROGRESS"] } },
    include: requestInclude,
  });
}

/** Sets a request still takes (what is not received yet). */
export function requestSets(
  r: {
    lines: { pieceSkuId: string; qty: number; qtyReceived: number; pieceSku: { pieceType: { nameAr: string } } }[];
    variant: { pieces: { id: string; qtyPerSet: number; pieceType: { nameAr: string } }[] };
  },
  remainingOnly = true,
): number {
  return linesSets(
    r.lines.map((l) => ({ pieceSkuId: l.pieceSkuId, qty: remainingOnly ? l.qty - l.qtyReceived : l.qty, pieceTypeName: l.pieceSku.pieceType.nameAr })),
    r.variant.pieces.map((p) => ({ id: p.id, qtyPerSet: p.qtyPerSet, pieceTypeName: p.pieceType.nameAr })),
  );
}

/** Sets the division finished today (requests that turned READY today, Cairo). */
async function finishedToday(db: Db, divisionId: string, today: string): Promise<number> {
  const rows = await db.productionRequest.findMany({
    where: { divisionId, readyAt: { gte: new Date(Date.now() - 36 * 3600_000) }, status: { in: ["READY", "RECEIVED"] } },
    include: requestInclude,
  });
  const requests = rows.filter((r) => r.readyAt && cairoToday(r.readyAt) === today).reduce((s, r) => s + requestSets(r, false), 0);
  return round(requests + (await outsideDoneToday(db, divisionId, today)));
}

export interface DivisionSchedule {
  division: { id: string; code: string; nameAr: string };
  capacity: number;
  offDays: number[];
  today: string;
  /** Finished today already (READY today). */
  doneToday: number;
  queue: {
    id: string;
    code: string;
    status: "NEW" | "IN_PROGRESS";
    urgent: boolean;
    purpose: string;
    contractId: string | null;
    contractNumber: string | null;
    branch: string;
    model: string;
    finish: string;
    sets: number;
    startDay: string;
    endDay: string;
    expectedReadyDate: Date | null;
    neededBy: Date | null;
    /** DECISIONS 119: a «تصنيع» line of a contract (made by the old system; no request page). */
    outside: boolean;
    /** Far work: the day it may start (`workStartDay`), when that is still ahead. */
    notBefore: string | null;
  }[];
  days: PlannedDay[];
}

/**
 * The division's queue and day plan, or null when the division has no daily limit.
 * `today` is injectable for tests. `opts.asapContractId`: plan that contract's work without its
 * start days, as soon as the queue allows (the floor when its date moves earlier, DECISIONS 125).
 */
export async function divisionSchedule(db: Db, divisionId: string, today = cairoToday(), opts: { asapContractId?: string } = {}): Promise<DivisionSchedule | null> {
  const [division, settings] = await Promise.all([db.factoryDivision.findUnique({ where: { id: divisionId } }), getSettings(db)]);
  if (!division) return null;
  const capacity = capacityOf(settings, division.code);
  if (!capacity) return null;
  const offDays = cleanOffDays(settings.factoryOffDays ?? []);
  const [open, doneToday, outside] = await Promise.all([loadOpen(db, divisionId), finishedToday(db, divisionId, today), outsideQueueItems(db, divisionId)]);
  // DECISIONS 119: «تصنيع» lines wait in the same queue as normal requests, from the day they count.
  type Row = { status: string; priority: string; queuePos: number | null; createdAt: Date; startedAt: Date | null; code: string } & (
    | { kind: "request"; r: (typeof open)[number] }
    | { kind: "outside"; o: (typeof outside)[number] }
  );
  const rows: Row[] = [
    ...open.map((r) => ({ kind: "request" as const, r, status: r.status, priority: r.priority, queuePos: r.queuePos, createdAt: r.createdAt, startedAt: r.startedAt, code: r.code })),
    ...outside.map((o) => ({ kind: "outside" as const, o, status: "NEW", priority: "NORMAL", queuePos: null, createdAt: o.since, startedAt: null, code: `~${o.contractNumber}` })),
  ];
  const ordered = queueOrder(rows);
  const idOf = (x: Row) => (x.kind === "request" ? x.r.id : x.o.id);
  const sets = new Map(ordered.map((x) => [idOf(x), x.kind === "request" ? requestSets(x.r) : x.o.sets]));
  // Owner 2026-12-21: far work starts so it reaches the warehouse 3 days before the customer's day.
  const startOf = (x: Row): string | null => {
    if (opts.asapContractId && (x.kind === "outside" ? x.o.contractId : x.r.contractId) === opts.asapContractId) return null;
    if (x.kind === "outside") return pendingStart(workStartDay({ promised: x.o.promised, divisionCode: division.code, custom: true }, settings), today);
    const c = x.r.contract;
    if (x.r.status !== "NEW" || x.r.purpose !== "CONTRACT" || !c?.reserveFrom || !c.promisedDeliveryDate) return null;
    return pendingStart(workStartDay({ promised: isoOf(c.promisedDeliveryDate), divisionCode: division.code, custom: false }, settings), today);
  };
  const notBefore = new Map(ordered.map((x) => [idOf(x), startOf(x)]));
  const plan = planQueue({
    capacity,
    offDays,
    today,
    usedToday: doneToday,
    items: ordered.map((x) => ({ id: idOf(x), sets: sets.get(idOf(x))!, notBefore: notBefore.get(idOf(x)) })),
  });
  // Shown in the order the factory works on them (started work first, then by start day).
  const shown = ordered
    .map((x, i) => ({ x, i }))
    .sort((a, b) => {
      const sa = a.x.status === "IN_PROGRESS" ? 0 : 1;
      const sb = b.x.status === "IN_PROGRESS" ? 0 : 1;
      return sa - sb || plan.items.get(idOf(a.x))!.startDay.localeCompare(plan.items.get(idOf(b.x))!.startDay) || a.i - b.i;
    })
    .map(({ x }) => x);
  return {
    division: { id: division.id, code: division.code, nameAr: division.nameAr },
    capacity,
    offDays,
    today,
    doneToday,
    queue: shown.map((x) => {
      const p = plan.items.get(idOf(x))!;
      const nb = notBefore.get(idOf(x)) ?? null;
      if (x.kind === "outside") {
        const o = x.o;
        return {
          id: o.id,
          code: "تصنيع خاص",
          status: "NEW" as const,
          urgent: false,
          purpose: "OUTSIDE",
          contractId: o.contractId,
          contractNumber: o.contractNumber,
          branch: o.branch,
          model: `${o.category} تصنيع (${o.what})`,
          finish: `— ${o.note}`,
          sets: p.sets,
          startDay: p.startDay,
          endDay: p.endDay,
          expectedReadyDate: null,
          neededBy: o.promised ? dayDate(o.promised) : null,
          outside: true,
          notBefore: nb,
        };
      }
      const r = x.r;
      return {
        id: r.id,
        code: r.code,
        status: r.status as "NEW" | "IN_PROGRESS",
        urgent: r.priority === "URGENT",
        purpose: r.purpose,
        contractId: r.contractId,
        contractNumber: r.contract?.contractNumber ?? null,
        branch: r.branch.nameAr,
        model: r.variant.model.nameAr,
        finish: r.variant.finish.nameAr,
        sets: p.sets,
        startDay: p.startDay,
        endDay: p.endDay,
        expectedReadyDate: r.expectedReadyDate,
        neededBy: r.neededBy,
        outside: false,
        notBefore: nb,
      };
    }),
    days: plan.days,
  };
}

/** The day the factory would finish `sets` more if they joined the end of the queue now. */
export function finishIfAdded(s: DivisionSchedule, sets: number): string {
  const plan = planQueue({
    capacity: s.capacity,
    offDays: s.offDays,
    today: s.today,
    usedToday: s.doneToday,
    items: [...s.queue.map((q) => ({ id: q.id, sets: q.sets, notBefore: q.notBefore })), { id: "__new__", sets }],
  });
  return plan.items.get("__new__")!.endDay;
}

/**
 * For the contract form: per division with a limit, the earliest day the factory can finish
 * `sets` new sets and the earliest customer delivery (+ productionBufferDays for the warehouse).
 */
export async function factoryEarliest(
  db: Db,
  needs: { divisionId: string; sets: number }[],
  today = cairoToday(),
): Promise<{ divisionId: string; code: string; name: string; sets: number; readyDay: string; deliveryDay: string }[]> {
  const settings = await getSettings(db);
  const byDiv = new Map<string, number>();
  for (const n of needs) byDiv.set(n.divisionId, round((byDiv.get(n.divisionId) ?? 0) + n.sets));
  const out = [];
  for (const [divisionId, sets] of byDiv) {
    const s = await divisionSchedule(db, divisionId, today);
    if (!s || sets <= EPS) continue;
    const readyDay = finishIfAdded(s, sets);
    out.push({ divisionId, code: s.division.code, name: s.division.nameAr, sets, readyDay, deliveryDay: addDays(readyDay, settings.productionBufferDays) });
  }
  return out;
}

/** Where one request stands: its place in the queue and planned day (null = no limit / not open). */
export async function requestPlan(db: Db, r: { id: string; divisionId: string; status: string }) {
  if (r.status !== "NEW" && r.status !== "IN_PROGRESS") return null;
  const s = await divisionSchedule(db, r.divisionId);
  if (!s) return null;
  const i = s.queue.findIndex((q) => q.id === r.id);
  if (i < 0) return null;
  return { position: i + 1, total: s.queue.length, ...s.queue[i]!, capacity: s.capacity, divisionName: s.division.nameAr };
}
