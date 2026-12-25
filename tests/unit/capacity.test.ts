import { describe, expect, it } from "vitest";
import { pendingStart, workStartDay } from "@/domain/factory/start-day";
import { cleanOffDays, formatSets, isExcludedPiece, linesSets, pieceShares, planQueue, queueOrder, workingDayFrom } from "@/domain/factory/capacity";
import { moveInList } from "@/domain/production/queue";

// 2026-12-17 is a Thursday, 2026-12-18 a Friday (the default day off).
const THU = "2026-12-17";
const FRI = "2026-12-18";
const SAT = "2026-12-19";
const SUN = "2026-12-20";

const bedroom = [
  { id: "bed", qtyPerSet: 1, pieceTypeName: "سرير" },
  { id: "wardrobe", qtyPerSet: 1, pieceTypeName: "دولاب" },
  { id: "dresser", qtyPerSet: 1, pieceTypeName: "تسريحة" },
  { id: "nightstand", qtyPerSet: 2, pieceTypeName: "كومود" },
  { id: "pouf", qtyPerSet: 1, pieceTypeName: "بوف" },
];

describe("set shares (owner 2026-12-18)", () => {
  it("a piece is its share of the set; the pouf counts as nothing", () => {
    const s = pieceShares(bedroom);
    expect(s.get("bed")).toBeCloseTo(0.2);
    expect(s.get("nightstand")).toBeCloseTo(0.2);
    expect(s.get("pouf")).toBe(0);
    expect(isExcludedPiece(" بوف ")).toBe(true);
    expect(isExcludedPiece("بوفيه")).toBe(false);
  });

  it("a full set weighs exactly 1, with or without its pouf", () => {
    const full = bedroom.map((p) => ({ pieceSkuId: p.id, qty: p.qtyPerSet, pieceTypeName: p.pieceTypeName }));
    expect(linesSets(full, bedroom)).toBe(1);
    expect(linesSets([{ pieceSkuId: "pouf", qty: 3, pieceTypeName: "بوف" }], bedroom)).toBe(0);
    expect(linesSets([{ pieceSkuId: "wardrobe", qty: 1, pieceTypeName: "دولاب" }], bedroom)).toBe(0.2);
    // A dining room of a table, 6 chairs and a buffet: each chair is 1/8.
    const dining = [
      { id: "t", qtyPerSet: 1, pieceTypeName: "ترابيزة سفرة" },
      { id: "c", qtyPerSet: 6, pieceTypeName: "كرسي" },
      { id: "b", qtyPerSet: 1, pieceTypeName: "بوفيه" },
    ];
    expect(linesSets([{ pieceSkuId: "c", qty: 6, pieceTypeName: "كرسي" }], dining)).toBe(0.75);
  });

  it("formats sets with one decimal at most", () => {
    expect(formatSets(7)).toBe("7");
    expect(formatSets(7.25)).toBe("7.3");
    expect(formatSets(0.333)).toBe("0.3");
  });
});

describe("day plan", () => {
  it("fills each working day up to the limit and spills into the next working day", () => {
    const plan = planQueue({
      capacity: 10,
      offDays: [5],
      today: THU,
      items: [
        { id: "a", sets: 6 },
        { id: "b", sets: 3 },
        { id: "c", sets: 4 }, // 1 left on Thursday, 3 on Saturday (Friday is off)
        { id: "d", sets: 7 }, // fills Saturday exactly
        { id: "e", sets: 0.5 },
      ],
    });
    expect(plan.items.get("a")).toMatchObject({ startDay: THU, endDay: THU });
    expect(plan.items.get("b")).toMatchObject({ startDay: THU, endDay: THU });
    expect(plan.items.get("c")).toMatchObject({ startDay: THU, endDay: SAT });
    expect(plan.items.get("d")).toMatchObject({ startDay: SAT, endDay: SAT });
    expect(plan.items.get("e")).toMatchObject({ startDay: SUN, endDay: SUN });
    expect(plan.days.map((d) => [d.day, d.sets])).toEqual([[THU, 10], [SAT, 10], [SUN, 0.5]]);
    expect(plan.days.find((d) => d.day === FRI)).toBeUndefined();
  });

  it("takes what was finished today off today's room, and starts after a day off", () => {
    const a = planQueue({ capacity: 10, offDays: [5], today: THU, usedToday: 8, items: [{ id: "x", sets: 3 }] });
    expect(a.items.get("x")).toMatchObject({ startDay: THU, endDay: SAT });
    const b = planQueue({ capacity: 10, offDays: [5], today: FRI, usedToday: 4, items: [{ id: "x", sets: 10 }] });
    expect(b.items.get("x")).toMatchObject({ startDay: SAT, endDay: SAT });
  });

  it("a big request spans several days; only-pouf requests take no room", () => {
    const p = planQueue({ capacity: 10, offDays: [], today: SAT, items: [{ id: "big", sets: 25 }, { id: "pouf", sets: 0 }, { id: "n", sets: 5 }] });
    expect(p.items.get("big")).toMatchObject({ startDay: SAT, endDay: "2026-12-21" });
    expect(p.items.get("pouf")!.sets).toBe(0);
    expect(p.items.get("n")).toMatchObject({ startDay: "2026-12-21", endDay: "2026-12-21" });
    expect(planQueue({ capacity: 0, offDays: [], today: SAT, items: [{ id: "x", sets: 1 }] }).items.size).toBe(0);
  });

  it("far work waits for its start day; near work fills the days before it (owner 2026-12-21)", () => {
    const p = planQueue({
      capacity: 10,
      offDays: [5],
      today: THU,
      items: [
        { id: "far", sets: 8, notBefore: SAT },
        { id: "near", sets: 12 }, // Thursday 10, Saturday 2 (the far one took 8 there)
        { id: "past", sets: 1, notBefore: "2026-12-01" }, // start day already passed: from today
      ],
    });
    expect(p.items.get("far")).toMatchObject({ startDay: SAT, endDay: SAT });
    expect(p.items.get("near")).toMatchObject({ startDay: THU, endDay: SAT });
    expect(p.items.get("past")).toMatchObject({ startDay: SUN, endDay: SUN });
    expect(p.days.map((d) => [d.day, d.sets])).toEqual([[THU, 10], [SAT, 10], [SUN, 1]]);
  });

  it("a full start day pulls the work to the nearest earlier day with room (owner 2026-12-22)", () => {
    const p = planQueue({
      capacity: 10,
      offDays: [5],
      today: THU,
      items: [
        { id: "a", sets: 10, notBefore: SUN },
        { id: "b", sets: 4, notBefore: SUN }, // Sunday full → Saturday (Friday is off)
        { id: "c", sets: 10, notBefore: SUN }, // Saturday 6 left → starts Saturday, ends Monday
        { id: "d", sets: 4, notBefore: SAT }, // Saturday full → Thursday (today)
      ],
    });
    expect(p.items.get("a")).toMatchObject({ startDay: SUN, endDay: SUN });
    expect(p.items.get("b")).toMatchObject({ startDay: SAT, endDay: SAT });
    expect(p.items.get("c")).toMatchObject({ startDay: SAT, endDay: "2026-12-21" });
    expect(p.items.get("d")).toMatchObject({ startDay: THU, endDay: THU });
  });

  it("start day = customer's day − warehouse days − lead days of the division", () => {
    const s = { farReserveDays: 3, leadDaysWoodStandard: 7, leadDaysWoodCustom: 15, leadDaysUph: 10 };
    expect(workStartDay({ promised: "2027-01-30", divisionCode: "WOOD", custom: false }, s)).toBe("2027-01-20");
    expect(workStartDay({ promised: "2027-01-30", divisionCode: "WOOD", custom: true }, s)).toBe("2027-01-12");
    expect(workStartDay({ promised: "2027-01-30", divisionCode: "UPH", custom: true }, s)).toBe("2027-01-17");
    expect(workStartDay({ promised: null, divisionCode: "UPH", custom: false }, s)).toBeNull();
    expect(pendingStart("2027-01-17", "2027-01-17")).toBeNull();
    expect(pendingStart("2027-01-18", "2027-01-17")).toBe("2027-01-18");
  });

  it("off days: invalid values are ignored and a week of days off means none", () => {
    expect(cleanOffDays([5, 5, 9, -1, 1.5])).toEqual([5]);
    expect(cleanOffDays([0, 1, 2, 3, 4, 5, 6])).toEqual([]);
    expect(workingDayFrom(FRI, [5])).toBe(SAT);
    expect(workingDayFrom(FRI, [5, 6])).toBe(SUN);
  });
});

describe("queue order", () => {
  const at = (m: number) => new Date(Date.UTC(2026, 11, 18, 10, m));
  const row = (code: string, o: Partial<{ status: string; priority: string; queuePos: number | null; createdAt: Date; startedAt: Date | null }>) => ({
    code, status: "NEW", priority: "NORMAL", queuePos: null, createdAt: at(0), startedAt: null, ...o,
  });

  it("started work first, then urgent, then the queue position (or age)", () => {
    const rows = [
      row("P-1", { createdAt: at(1) }),
      row("P-2", { createdAt: at(2), priority: "URGENT" }),
      row("P-3", { createdAt: at(3), status: "IN_PROGRESS", startedAt: at(9) }),
      row("P-4", { createdAt: at(4), queuePos: 1000 }),
      row("P-5", { createdAt: at(0) }),
    ];
    expect(queueOrder(rows).map((r) => r.code)).toEqual(["P-3", "P-2", "P-4", "P-5", "P-1"]);
  });

  it("moves one place up or to the top", () => {
    expect(moveInList(["a", "b", "c", "d"], "c", "UP")).toEqual(["a", "c", "b", "d"]);
    expect(moveInList(["a", "b", "c", "d"], "d", "TOP")).toEqual(["d", "a", "b", "c"]);
    expect(moveInList(["a", "b"], "a", "UP")).toEqual(["a", "b"]);
  });
});
