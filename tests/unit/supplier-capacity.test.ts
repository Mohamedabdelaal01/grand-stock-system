import { describe, expect, it } from "vitest";
import { dailyFromWeekly, finishAt, loadOf, planSuppliers, supplierFinishIfAdded, weeklyOf, type WaitingOrder } from "@/domain/factory/supplier-capacity";

// 2026-12-17 is a Thursday, 2026-12-18 a Friday (the default day off).
const THU = "2026-12-17";

describe("supplier weekly capacity (owner 2026-12-21: عهد 50 a week)", () => {
  it("reads the supplier's week; missing, zero or junk = no limit", () => {
    const s = { supplierWeeklySets: { "عهد": 50, "ايوب": 0, "نوح": "x" as unknown as number } };
    expect(weeklyOf(s, "عهد")).toBe(50);
    expect(weeklyOf(s, " عهد ")).toBe(50);
    expect(weeklyOf(s, "ايوب")).toBe(0);
    expect(weeklyOf(s, "نوح")).toBe(0);
    expect(weeklyOf(s, "حسام")).toBe(0);
    expect(weeklyOf(s, null)).toBe(0);
  });

  it("spreads the week over the working days", () => {
    expect(dailyFromWeekly(48, [5])).toBe(8);
    expect(dailyFromWeekly(7, [])).toBe(1);
    expect(dailyFromWeekly(0, [5])).toBe(0);
  });

  it("what he has, the day he clears it, and when a new order is done", () => {
    // 12 a week, Friday off → 2 a day. He has 5 sets: Thu 2, Sat 2, Sun 1.
    const load = loadOf({ supplier: "عهد", weekly: 12, offDays: [5], today: THU, items: [{ id: "a", sets: 3 }, { id: "b", sets: 2 }] });
    expect(load).toMatchObject({ atSupplier: 5, requests: 2, clearDay: "2026-12-20" });
    // One more set: the rest of Sunday.
    expect(finishAt({ load, sets: 1, offDays: [5], today: THU, leadDays: 0 })).toBe("2026-12-20");
    // Two more: Sunday is full, so Monday.
    expect(finishAt({ load, sets: 2, offDays: [5], today: THU, leadDays: 0 })).toBe("2026-12-21");
    // The lead time is the floor even when he is free.
    expect(finishAt({ load, sets: 1, offDays: [5], today: THU, leadDays: 10 })).toBe("2026-12-27");
  });

  it("no limit → no day; nothing on hand → no clear day", () => {
    const free = loadOf({ supplier: "ايوب", weekly: 0, offDays: [5], today: THU, items: [{ id: "a", sets: 4 }] });
    expect(free).toMatchObject({ atSupplier: 4, clearDay: null });
    expect(finishAt({ load: free, sets: 1, offDays: [5], today: THU, leadDays: 3 })).toBeNull();
    expect(loadOf({ supplier: "عهد", weekly: 50, offDays: [5], today: THU, items: [] }).clearDay).toBeNull();
  });
});

describe("orders still to be placed with a supplier (DECISIONS 125)", () => {
  const waiting = (id: string, supplier: string | null, sets: number, notBefore: string | null = null): WaitingOrder => ({
    id, code: id, contractId: null, divisionId: "uph", supplier, sets, notBefore,
  });
  // 12 a week, Friday off → 2 a day. عهد has 4 sets: Thursday and Saturday are full.
  const plan = planSuppliers({
    today: THU,
    offDays: [5],
    leadDays: 2,
    loads: [{ supplier: "عهد", weekly: 12, items: [{ id: "a", sets: 4 }] }, { supplier: "ايوب", weekly: 0, items: [{ id: "b", sets: 9 }] }],
    waiting: [waiting("now", "عهد", 2), waiting("free", "ايوب", 5), waiting("unnamed", null, 1), waiting("far", "عهد", 1, "2026-12-21")],
  });

  it("each is done the lead days after its order day, or later behind what its supplier has", () => {
    // Ordered today: the lead days say Saturday, but his first free day is Sunday.
    expect(plan.finish.get("now")).toEqual({ orderDay: THU, finish: "2026-12-20" });
    // Its order day is Monday: he is free then, so the lead days decide.
    expect(plan.finish.get("far")).toEqual({ orderDay: "2026-12-21", finish: "2026-12-23" });
    // No weekly number, or no supplier named yet: the lead days only.
    expect(plan.finish.get("free")).toEqual({ orderDay: THU, finish: "2026-12-19" });
    expect(plan.finish.get("unnamed")).toEqual({ orderDay: THU, finish: "2026-12-19" });
    expect([...plan.queues.keys()]).toEqual(["عهد"]);
    expect(plan.queues.get("عهد")!.items.map((i) => i.id)).toEqual(["a", "now", "far"]);
  });

  it("a new order placed today waits behind both", () => {
    // Thu, Sat: a. Sun: now. Mon: far (1) + the first of the new two. Tue: the second.
    expect(supplierFinishIfAdded(plan, "عهد", 2)).toBe("2026-12-22");
    expect(supplierFinishIfAdded(plan, " عهد ", 1)).toBe("2026-12-21");
    // Re-planning «now» itself: it is left out of what it waits behind.
    expect(supplierFinishIfAdded(plan, "عهد", 2, new Set(["now"]))).toBe("2026-12-20");
    expect(supplierFinishIfAdded(plan, "ايوب", 1)).toBeNull();
    expect(supplierFinishIfAdded(plan, "حسام", 1)).toBeNull();
    expect(supplierFinishIfAdded(plan, null, 1)).toBeNull();
  });

  it("an order day that passed counts as today", () => {
    const late = planSuppliers({ today: THU, offDays: [5], leadDays: 10, loads: [], waiting: [waiting("x", "عهد", 1, "2026-12-10")] });
    expect(late.finish.get("x")).toEqual({ orderDay: THU, finish: "2026-12-27" });
  });
});
