/*
 * Month simulation (scratch). Run: DATABASE_URL=…grand_sim TIME_MACHINE=on APP_URL=http://127.0.0.1:3999 tsx scripts/sim/month.ts
 * SIM_MIN / SIM_MAX: new contracts a day. SIM_SEED: same contracts on every run (and on two
 * versions of the code). SIM_LATE_ORDER: share of upholstery orders the manager places 1–3 days
 * late (default 0.15). SIM_MODEL_SUPPLIERS=owner: the upholstery models get the suppliers the owner
 * named (DECISIONS 118; a database seeded from scratch starts without them). SIM_WEEKLY: the
 * suppliers' weekly sets as JSON, to try suppliers that are full. SIM_OUT: result file.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { installClock, applyClockOffset, applyClockOffsetMs, offsetForDay } from "@/domain/core/clock";

installClock();

const rid = () => randomUUID();
const chance = (p: number) => Math.random() < p;
const int = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

/** Seeded Math.random (mulberry32), re-seeded per day and step so two runs draw the same contracts. */
const SEED = process.env.SIM_SEED ? Number(process.env.SIM_SEED) : null;
function reseed(day: number, step: number) {
  if (SEED === null) return;
  let a = (SEED * 1_000_003 + day * 101 + step) >>> 0;
  Math.random = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function main() {
  const { prisma } = await import("@/lib/db");
  const { supplierDivisions } = await import("@/config/company");
  const { loadDemoContracts } = await import("@/domain/admin/demo-load");
  const { addOpeningBalance } = await import("@/domain/stock/service");
  const { divisionSchedule } = await import("@/domain/factory/capacity");
  const { advanceProduction, orderFromSupplier, setProductionSupplier, receiveProduction } = await import("@/domain/production/service");
  const { finishOutside, orderOutsideFromSupplier, markOutsideArrived, handOverOutside } = await import("@/domain/contracts/outside");
  const { contractStates } = await import("@/domain/contracts/readiness");
  const { deliveryPlan, deliverContract } = await import("@/domain/contracts/delivery");
  const { housekeeping } = await import("@/domain/jobs/housekeeping");
  const { addDays, cairoToday, isoOf, daysBetween } = await import("@/domain/contracts/dates");
  const { getSettings } = await import("@/domain/core/settings");
  const { workStartDay, pendingStart } = await import("@/domain/factory/start-day");

  const user = async (username: string) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { username } });
    return { id: u.id, role: u.role, locationId: u.locationId, nameAr: u.nameAr, factoryDivisionId: u.factoryDivisionId, grants: u.permGrants, denies: u.permDenies };
  };
  const admin = await user("demo.admin");
  const wm = await user("warehouse");
  const wood = await user("factory.wood");
  const uph = await user("factory.uph");
  const wh1 = await prisma.location.findFirstOrThrow({ where: { type: "WAREHOUSE" } });
  reseed(-1, 0);
  if (process.env.SIM_WEEKLY) {
    const value = JSON.parse(process.env.SIM_WEEKLY) as Record<string, number>;
    await prisma.appSetting.upsert({ where: { key: "supplierWeeklySets" }, create: { key: "supplierWeeklySets", value }, update: { value } });
  }
  const settings = await getSettings(prisma);
  const weekly = Object.keys(settings.supplierWeeklySets ?? {});
  const suppliers = weekly.length ? weekly : settings.suppliers.filter((s) => s !== "المصنع");
  const realToday = cairoToday();
  const LATE_ORDER = Number(process.env.SIM_LATE_ORDER ?? 0.15);
  if (process.env.SIM_MODEL_SUPPLIERS === "owner") {
    const owner: Record<string, string[]> = {
      "عهد": ["LIVING-PARIS", "LIVING-NIGHT", "LIVING-WARDA", "CORNER-ZARA", "CORNER-KARMA", "CORNER-LAYERS"],
      "ايوب": ["LIVING-CHAMPION", "LIVING-CALIVAR", "LIVING-NERO"],
      "محمد علي": ["LIVING-NINJA", "LIVING-NEW-WARDA"],
    };
    let named = 0;
    for (const [supplier, codes] of Object.entries(owner)) named += (await prisma.productModel.updateMany({ where: { code: { in: codes } }, data: { defaultSupplier: supplier } })).count;
    console.log("model suppliers", named);
  }
  const { supplierChoices } = await import("@/domain/factory/supplier-capacity");

  // Opening stock: one set of ~60% of the models in the main warehouse.
  const variants = await prisma.variant.findMany({ where: { isActive: true }, include: { pieces: { where: { isActive: true } } } });
  const rows = variants.filter(() => chance(0.6)).flatMap((v) => v.pieces.map((p) => ({ pieceSkuId: p.id, qty: p.qtyPerSet, status: "IN_STOCK" as const })));
  for (let i = 0; i < rows.length; i += 150) await addOpeningBalance(wm, { requestId: rid(), locationId: wh1.id, rows: rows.slice(i, i + 150) });
  console.log("opening pieces", rows.reduce((s, r) => s + r.qty, 0));

  const DAYS = 45, NEW_UNTIL = 30;
  const finishOn = new Map<string, { day: string; delayed: number }>(); // request/outside id → day it is really finished
  const errors: Record<string, number> = {};
  const err = (where: string, e: unknown) => {
    const k = `${where}: ${(e as Error).message.slice(0, 120)}`;
    errors[k] = (errors[k] ?? 0) + 1;
  };
  const firstReady = new Map<string, string>();
  const lateWaits = new Map<string, string[]>();
  const daily: { fullDays: number; lateInQueue: number; day: string; newContracts: number; woodQueue: number; woodLastDay: string | null; open: number; lateOpen: number; readyInWh: number }[] = [];
  const delays = { wood: 0, uph: 0, outsideWood: 0, outsideUph: 0, lateOrders: 0 };
  let created = 0;
  // Upholstery orders the manager places late: request id → the day he gets to it.
  const orderOn = new Map<string, string>();
  // What went wrong on each contract, to read the warnings against it.
  const lateOrderDay = new Map<string, string>(); // contract → the day an order of it should have been placed
  const delayedWork = new Set<string>(); // contracts with work the factory or a supplier finished late
  // First day each contract was warned («ممكن يتأخر») and alerted («هيتأخر»), read from the notifications.
  const seenNotes = new Set<string>();
  const firstEarly = new Map<string, string>();
  const firstLate = new Map<string, string>();

  for (let d = 0; d < DAYS; d++) {
    applyClockOffsetMs(d ? offsetForDay(addDays(realToday, d)) : 0);
    const today = cairoToday();
    let n = 0;
    reseed(d, 0);
    if (d < NEW_UNTIL) {
      n = int(Number(process.env.SIM_MIN ?? 3), Number(process.env.SIM_MAX ?? 6));
      try {
        const r = await loadDemoContracts(admin, { requestId: rid(), count: n, spreadDays: 25 });
        created += r.created;
        for (const e of r.errors) err("contract", new Error(e));
      } catch (e) { err("load", e); }
    }

    reseed(d, 1);
    // Wood factory: start what the plan puts on today, finish on the planned day (+ delays).
    const woodDiv = await prisma.factoryDivision.findUniqueOrThrow({ where: { code: "WOOD" } });
    const sched = await divisionSchedule(prisma, woodDiv.id, today);
    for (const q of sched?.queue ?? []) {
      if (finishOn.has(q.id) || q.startDay > today) continue;
      const delayed = chance(0.2) ? int(2, 6) : 0;
      if (delayed && q.outside) delays.outsideWood++;
      else if (delayed) delays.wood++;
      if (delayed && q.contractId) delayedWork.add(q.contractId);
      finishOn.set(q.id, { day: addDays(q.endDay, delayed), delayed });
      if (!q.outside && q.status === "NEW") {
        try { await advanceProduction(wood, { requestId: rid(), productionRequestId: q.id, to: "IN_PROGRESS", expectedReadyDate: q.endDay }); } catch (e) { err("wood start", e); }
      }
    }
    // Upholstery: order from a supplier on the start day; the supplier sends after leadDaysUph (+ delays).
    const uphReqs = await prisma.productionRequest.findMany({ where: { status: "NEW", division: { code: { in: [...supplierDivisions] } } }, include: { contract: true, division: true } });
    for (const r of uphReqs) {
      const start = r.purpose === "CONTRACT" && r.contract?.reserveFrom && r.contract.promisedDeliveryDate
        ? pendingStart(workStartDay({ promised: isoOf(r.contract.promisedDeliveryDate), divisionCode: r.division.code, custom: false }, settings), today) : null;
      if (start) continue;
      // Its order day came. Some orders the manager only places a day or three later.
      if (!orderOn.has(r.id)) {
        const lateBy = chance(LATE_ORDER) ? int(1, 3) : 0;
        if (lateBy) {
          delays.lateOrders++;
          if (r.contractId && !lateOrderDay.has(r.contractId)) lateOrderDay.set(r.contractId, today);
        }
        orderOn.set(r.id, addDays(today, lateBy));
      }
      if (orderOn.get(r.id)! > today) continue;
      try {
        if (!r.supplier) {
          // Picked by hand: the supplier who would finish it first (the request page shows that day).
          const { choices } = await supplierChoices(prisma, r);
          const limited = choices.filter((c) => c.finish && suppliers.includes(c.supplier)).sort((a, b) => a.finish!.localeCompare(b.finish!));
          const pick = limited.length ? limited[0]!.supplier : suppliers[int(0, suppliers.length - 1)]!;
          await setProductionSupplier(uph, { requestId: rid(), productionRequestId: r.id, supplier: pick });
        }
        const ordered = await orderFromSupplier(uph, { requestId: rid(), productionRequestId: r.id });
        const delayed = chance(0.2) ? int(3, 7) : 0;
        if (delayed) delays.uph++;
        if (delayed && r.contractId) delayedWork.add(r.contractId);
        // He finishes on the day the system expects (the lead days, or later behind his other work), plus the delay.
        const due = ordered.expectedReadyDate > addDays(today, settings.leadDaysUph) ? ordered.expectedReadyDate : addDays(today, settings.leadDaysUph);
        finishOn.set(r.id, { day: addDays(due, delayed), delayed });
      } catch (e) { err("uph order", e); }
    }
    const uphOutside = await prisma.contractOutsideItem.findMany({
      where: { kind: "MADE", status: "OPEN", supplierOrderedAt: null, division: { code: { in: [...supplierDivisions] } }, contract: { status: "OPEN", OR: [{ reserveFrom: null }, { farApprovedAt: { not: null } }] } },
      include: { contract: true, division: true },
    });
    for (const o of uphOutside) {
      const start = o.contract.promisedDeliveryDate ? pendingStart(workStartDay({ promised: isoOf(o.contract.promisedDeliveryDate), divisionCode: o.division!.code, custom: true }, settings), today) : null;
      if (start) continue;
      try {
        await orderOutsideFromSupplier(uph, { requestId: rid(), itemId: o.id, supplier: suppliers[int(0, suppliers.length - 1)]! });
        const delayed = chance(0.2) ? int(3, 7) : 0;
        if (delayed) delays.outsideUph++;
        finishOn.set(o.id, { day: addDays(today, settings.leadDaysUph + delayed), delayed });
      } catch (e) { err("uph outside order", e); }
    }
    // Finish what is due today.
    for (const [id, f] of finishOn) {
      if (f.day > today) continue;
      const pr = await prisma.productionRequest.findUnique({ where: { id } });
      try {
        if (pr) {
          if (pr.status === "IN_PROGRESS") await advanceProduction(pr.supplierOrderedAt ? uph : wood, { requestId: rid(), productionRequestId: id, to: "READY" });
        } else {
          const o = await prisma.contractOutsideItem.findUnique({ where: { id }, include: { division: true } });
          if (o?.status === "OPEN") await finishOutside((supplierDivisions as readonly string[]).includes(o.division!.code) ? uph : wood, { requestId: rid(), itemId: id });
        }
      } catch (e) { err("finish", e); }
      finishOn.delete(id);
    }
    // Warehouse: receive what is ready, record special work that arrived.
    for (const pr of await prisma.productionRequest.findMany({ where: { status: "READY" }, include: { lines: true } })) {
      try {
        await receiveProduction(wm, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: pr.lines.filter((l) => l.qty - l.qtyReceived > 0).map((l) => ({ lineId: l.id, qty: l.qty - l.qtyReceived })) });
      } catch (e) { err("receive", e); }
    }
    for (const o of await prisma.contractOutsideItem.findMany({ where: { kind: "MADE", status: "DONE", arrivedAt: null, handedOverAt: null, contract: { status: "OPEN" } } })) {
      try { await markOutsideArrived(wm, { requestId: rid(), itemId: o.id }); } catch (e) { err("arrived", e); }
    }

    try { await housekeeping(); } catch (e) { err("housekeeping", e); }

    // Who was warned today (the branch manager's copy links to the contract).
    for (const nt of await prisma.notification.findMany({ where: { type: "contract.promise_at_risk", link: { startsWith: "/contracts/" } }, select: { id: true, titleAr: true, link: true } })) {
      if (seenNotes.has(nt.id)) continue;
      seenNotes.add(nt.id);
      const id = nt.link!.slice("/contracts/".length);
      const into = nt.titleAr.includes("ممكن يتأخر") ? firstEarly : firstLate;
      if (!into.has(id)) into.set(id, today);
    }

    // Deliver contracts whose day has come and that are ready.
    const open = await prisma.contract.findMany({ where: { status: "OPEN" }, include: { outsideItems: true, requirements: true } });
    const states = await contractStates(prisma, open.map((c) => c.id));
    let readyInWh = 0;
    for (const c of open) {
      const s = states.get(c.id)!;
      const promised = c.promisedDeliveryDate ? isoOf(c.promisedDeliveryDate) : null;
      const outsideOnly = s.owed === 0 && c.outsideItems.length > 0;
      const readyNow = s.ready || (outsideOnly && s.outsideWaiting === 0);
      if (readyNow && !firstReady.has(c.id)) firstReady.set(c.id, today);
      if (readyNow) readyInWh++;
      if (!promised || promised > today) continue;
      if (promised === today && !readyNow) lateWaits.set(c.id, s.waits);
      if (!readyNow) continue;
      try {
        if (outsideOnly) await handOverOutside(wm, { requestId: rid(), contractId: c.id });
        else {
          const plan = await deliveryPlan(prisma, wm, c.id);
          await deliverContract(wm, { requestId: rid(), contractId: c.id, unitIds: plan.units.map((u) => u.unitId), outsideIds: plan.outside.map((o) => o.id) });
        }
      } catch (e) { err("deliver", e); }
    }
    const openAfter = await prisma.contract.count({ where: { status: "OPEN" } });
    const lateOpen = await prisma.contract.count({ where: { status: "OPEN", promisedDeliveryDate: { lt: new Date(`${today}T00:00:00Z`) } } });
    const full = sched ? sched.days.filter((x) => x.sets >= sched.capacity - 1e-6).length : 0;
    const lateQ = sched ? sched.queue.filter((q) => q.neededBy && q.endDay > isoOf(q.neededBy)).length : 0;
    daily.push({ fullDays: full, lateInQueue: lateQ, day: today, newContracts: n, woodQueue: sched?.queue.length ?? 0, woodLastDay: sched?.queue.reduce<string | null>((m, q) => (!m || q.endDay > m ? q.endDay : m), null) ?? null, open: openAfter, lateOpen, readyInWh });
    console.log(today, "new", n, "open", openAfter, "lateOpen", lateOpen, "woodQ", sched?.queue.length, "readyInWh", readyInWh);
  }

  // Results
  const all = await prisma.contract.findMany({ where: { contractNumber: { startsWith: "TST-" } }, include: { outsideItems: true } });
  const lastDay = cairoToday();
  const res = { delivered: 0, onTime: 0, late: [] as { n: string; daysLate: number; waits: string[] }[], openPastDue: [] as { n: string; promised: string; waits: string[] }[], waitInWh: [] as number[] };
  // Warnings against what really happened. `before`: days between the first word about a late
  // contract and the customer's day (0 = on the day, negative = after it, null = never told).
  const warn = {
    lateContracts: 0, before: [] as (number | null)[], toldBeforeDay: 0, toldOnDay: 0, toldAfter: 0, neverTold: 0,
    onTimeButWarnedEarly: 0, onTimeButAlertedLate: 0, warnedContracts: 0, farLate: 0,
    /** Late contracts by what went wrong, with the days before the customer's day each was first told. */
    lateByCause: { lateOrder: [] as (number | null)[], delayedWork: [] as (number | null)[], other: [] as (number | null)[] },
    /** Every contract with an order placed late: days from the day it should have been placed to the first word (null = never). */
    lateOrderLag: [] as (number | null)[],
    /** Warned contracts where nothing went wrong in the run (no late order, no delayed work). */
    warnedNothingWrong: 0,
  };
  for (const c of all) {
    const promised = isoOf(c.promisedDeliveryDate!);
    const early = firstEarly.get(c.id) ?? null;
    const lateDay = firstLate.get(c.id) ?? null;
    const first = early && lateDay ? (early < lateDay ? early : lateDay) : early ?? lateDay;
    if (first) warn.warnedContracts++;
    if (first && !lateOrderDay.has(c.id) && !delayedWork.has(c.id)) warn.warnedNothingWrong++;
    if (lateOrderDay.has(c.id)) warn.lateOrderLag.push(first ? daysBetween(lateOrderDay.get(c.id)!, first) : null);
    let wasLate = false;
    if (c.status === "DELIVERED" && c.deliveredAt) {
      res.delivered++;
      const dd = cairoToday(c.deliveredAt);
      if (dd <= promised) {
        res.onTime++;
        if (lateDay) warn.onTimeButAlertedLate++;
        else if (early) warn.onTimeButWarnedEarly++;
      } else {
        wasLate = true;
        res.late.push({ n: c.contractNumber, daysLate: daysBetween(promised, dd), waits: lateWaits.get(c.id) ?? [] });
      }
      const fr = firstReady.get(c.id);
      if (fr) res.waitInWh.push(daysBetween(fr, dd));
    } else if (c.status === "OPEN" && promised < lastDay) {
      wasLate = true;
      res.openPastDue.push({ n: c.contractNumber, promised, waits: lateWaits.get(c.id) ?? [] });
    }
    if (wasLate) {
      warn.lateContracts++;
      if (c.reserveFrom) warn.farLate++;
      const before = first ? daysBetween(first, promised) : null;
      warn.before.push(before);
      (lateOrderDay.has(c.id) ? warn.lateByCause.lateOrder : delayedWork.has(c.id) ? warn.lateByCause.delayedWork : warn.lateByCause.other).push(before);
      if (before === null) warn.neverTold++;
      else if (before > 0) warn.toldBeforeDay++;
      else if (before === 0) warn.toldOnDay++;
      else warn.toldAfter++;
    }
  }
  const since = new Date(`${realToday}T00:00:00Z`);
  const notes = await prisma.notification.groupBy({ by: ["type"], _count: { _all: true }, where: { createdAt: { gte: since } } });
  const out = {
    realToday, simulatedUntil: lastDay, created, contracts: all.length, delays,
    delivered: res.delivered, onTime: res.onTime, lateDelivered: res.late.length, late: res.late,
    openPastDue: res.openPastDue,
    warn,
    waitInWh: { n: res.waitInWh.length, avg: res.waitInWh.reduce((a, b) => a + b, 0) / Math.max(1, res.waitInWh.length), max: Math.max(0, ...res.waitInWh), over3: res.waitInWh.filter((x) => x > 3).length, hist: res.waitInWh.reduce<Record<number, number>>((h, x) => ((h[x] = (h[x] ?? 0) + 1), h), {}) },
    notifications: Object.fromEntries(notes.map((x) => [x.type, x._count._all])),
    errors, daily,
  };
  writeFileSync(process.env.SIM_OUT ?? "/tmp/sim-result.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ ...out, daily: undefined, late: out.late.slice(0, 10), openPastDue: out.openPastDue.slice(0, 10) }, null, 2));
  applyClockOffset(0);
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
