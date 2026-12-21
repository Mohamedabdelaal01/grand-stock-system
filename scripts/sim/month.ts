/* Month simulation (scratch). Run: DATABASE_URL=…grand_sim TIME_MACHINE=on APP_URL=http://127.0.0.1:3999 tsx scripts/sim/month.ts */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { installClock, applyClockOffset, applyClockOffsetMs, offsetForDay } from "@/domain/core/clock";

installClock();

const rid = () => randomUUID();
const chance = (p: number) => Math.random() < p;
const int = (a: number, b: number) => a + Math.floor(Math.random() * (b - a + 1));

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
  const settings = await getSettings(prisma);
  const weekly = Object.keys(settings.supplierWeeklySets ?? {});
  const suppliers = weekly.length ? weekly : settings.suppliers.filter((s) => s !== "المصنع");
  const realToday = cairoToday();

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
  const delays = { wood: 0, uph: 0, outsideWood: 0, outsideUph: 0 };
  let created = 0;

  for (let d = 0; d < DAYS; d++) {
    applyClockOffsetMs(d ? offsetForDay(addDays(realToday, d)) : 0);
    const today = cairoToday();
    let n = 0;
    if (d < NEW_UNTIL) {
      n = int(Number(process.env.SIM_MIN ?? 3), Number(process.env.SIM_MAX ?? 6));
      try {
        const r = await loadDemoContracts(admin, { requestId: rid(), count: n, spreadDays: 25 });
        created += r.created;
        for (const e of r.errors) err("contract", new Error(e));
      } catch (e) { err("load", e); }
    }

    // Wood factory: start what the plan puts on today, finish on the planned day (+ delays).
    const woodDiv = await prisma.factoryDivision.findUniqueOrThrow({ where: { code: "WOOD" } });
    const sched = await divisionSchedule(prisma, woodDiv.id, today);
    for (const q of sched?.queue ?? []) {
      if (finishOn.has(q.id) || q.startDay > today) continue;
      const delayed = chance(0.2) ? int(2, 6) : 0;
      if (delayed && q.outside) delays.outsideWood++;
      else if (delayed) delays.wood++;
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
      try {
        if (!r.supplier) await setProductionSupplier(uph, { requestId: rid(), productionRequestId: r.id, supplier: suppliers[int(0, suppliers.length - 1)]! });
        await orderFromSupplier(uph, { requestId: rid(), productionRequestId: r.id });
        const delayed = chance(0.2) ? int(3, 7) : 0;
        if (delayed) delays.uph++;
        finishOn.set(r.id, { day: addDays(today, settings.leadDaysUph + delayed), delayed });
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
  for (const c of all) {
    const promised = isoOf(c.promisedDeliveryDate!);
    if (c.status === "DELIVERED" && c.deliveredAt) {
      res.delivered++;
      const dd = cairoToday(c.deliveredAt);
      if (dd <= promised) res.onTime++;
      else res.late.push({ n: c.contractNumber, daysLate: daysBetween(promised, dd), waits: lateWaits.get(c.id) ?? [] });
      const fr = firstReady.get(c.id);
      if (fr) res.waitInWh.push(daysBetween(fr, dd));
    } else if (c.status === "OPEN" && promised < lastDay) {
      res.openPastDue.push({ n: c.contractNumber, promised, waits: lateWaits.get(c.id) ?? [] });
    }
  }
  const since = new Date(`${realToday}T00:00:00Z`);
  const notes = await prisma.notification.groupBy({ by: ["type"], _count: { _all: true }, where: { createdAt: { gte: since } } });
  const out = {
    realToday, simulatedUntil: lastDay, created, contracts: all.length, delays,
    delivered: res.delivered, onTime: res.onTime, lateDelivered: res.late.length, late: res.late,
    openPastDue: res.openPastDue,
    waitInWh: { n: res.waitInWh.length, avg: res.waitInWh.reduce((a, b) => a + b, 0) / Math.max(1, res.waitInWh.length), max: Math.max(0, ...res.waitInWh), over3: res.waitInWh.filter((x) => x > 3).length, hist: res.waitInWh.reduce<Record<number, number>>((h, x) => ((h[x] = (h[x] ?? 0) + 1), h), {}) },
    notifications: Object.fromEntries(notes.map((x) => [x.type, x._count._all])),
    errors, daily,
  };
  writeFileSync("/tmp/sim-result.json", JSON.stringify(out, null, 2));
  console.log(JSON.stringify({ ...out, daily: undefined, late: out.late.slice(0, 10), openPastDue: out.openPastDue.slice(0, 10) }, null, 2));
  applyClockOffset(0);
  await prisma.$disconnect();
}
main().catch((e) => { console.error(e); process.exit(1); });
