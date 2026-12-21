import { describe, expect, it } from "vitest";
import { dailyFromWeekly, finishAt, loadOf, weeklyOf } from "@/domain/factory/supplier-capacity";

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
