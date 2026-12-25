import { describe, expect, it } from "vitest";
import { OUTSIDE_MADE_LABEL, earliestDelivery, leadDays } from "@/domain/contracts/earliest";
import { mergePieces, outsideLabel, outsideSets } from "@/domain/contracts/outside";

const settings = { leadDaysWoodStandard: 7, leadDaysWoodCustom: 15, leadDaysUph: 10 };

describe("earliest delivery (owner 2026-12-19, DECISIONS 101)", () => {
  it("picks the factory days by division and colour", () => {
    expect(leadDays(settings, "WOOD", false)).toBe(7);
    expect(leadDays(settings, "WOOD", true)).toBe(15);
    expect(leadDays(settings, "UPH", false)).toBe(10);
    expect(leadDays(settings, "UPH", true)).toBe(10);
  });

  it("is tomorrow when everything is in stock, else the longest wait, else the day after the queue", () => {
    expect(earliestDelivery({ today: "2030-01-01", settings, short: [] })).toEqual({ day: "2030-01-02", longest: null, queueDay: null, supplier: null });
    const mixed = earliestDelivery({
      today: "2030-01-01",
      settings,
      short: [
        { label: "سرير كوين", divisionCode: "WOOD", custom: false },
        { label: "انتريه نايت", divisionCode: "UPH", custom: false },
      ],
    });
    expect(mixed).toMatchObject({ day: "2030-01-11", longest: { label: "انتريه نايت", days: 10 }, queueDay: null });
    const custom = earliestDelivery({ today: "2030-01-01", settings, short: [{ label: "دولاب لون خاص", divisionCode: "WOOD", custom: true }] });
    expect(custom.day).toBe("2030-01-16");
    // A full queue pushes it past the factory days.
    const queued = earliestDelivery({ today: "2030-01-01", settings, short: [{ label: "سرير", divisionCode: "WOOD", custom: false }], queueReadyDays: ["2030-01-12"] });
    expect(queued).toMatchObject({ day: "2030-01-13", queueDay: "2030-01-13" });
    // Zero days still means tomorrow at the earliest.
    expect(earliestDelivery({ today: "2030-01-01", settings: { leadDaysWoodStandard: 0, leadDaysWoodCustom: 0, leadDaysUph: 0 }, short: [{ label: "x", divisionCode: "WOOD", custom: false }] }).day).toBe("2030-01-02");
  });
});

describe("upholstery supplier's load (DECISIONS 125)", () => {
  const short = [{ label: "انتريه نايت", divisionCode: "UPH", custom: false }];
  it("changes nothing while he finishes inside the factory days", () => {
    const r = earliestDelivery({ today: "2030-01-01", settings, short, supplierReadyDays: [{ supplier: "عهد", day: "2030-01-08" }] });
    expect(r).toMatchObject({ day: "2030-01-11", supplier: null });
  });
  it("moves the day to the day after the busiest supplier is done, and names him", () => {
    const r = earliestDelivery({
      today: "2030-01-01",
      settings,
      short,
      supplierReadyDays: [{ supplier: "حمزه", day: "2030-01-20" }, { supplier: "عهد", day: "2030-01-08" }],
    });
    expect(r).toMatchObject({ day: "2030-01-21", longest: { days: 10 }, supplier: { name: "حمزه", readyDay: "2030-01-20" } });
    // A «تصنيع» line that waits longer still decides the day.
    const made = earliestDelivery({ today: "2030-01-01", settings, short, outsideMadeDays: 30, supplierReadyDays: [{ supplier: "حمزه", day: "2030-01-20" }] });
    expect(made).toMatchObject({ day: "2030-01-31", supplier: null });
  });
});

describe("«تصنيع» lines (DECISIONS 119)", () => {
  it("push the earliest day to outsideMadeDays and name the wait", () => {
    const r = earliestDelivery({ today: "2030-01-01", settings, short: [{ label: "سرير", divisionCode: "UPH", custom: false }], outsideMadeDays: 30 });
    expect(r).toMatchObject({ day: "2030-01-31", longest: { label: OUTSIDE_MADE_LABEL, days: 30 } });
    expect(earliestDelivery({ today: "2030-01-01", settings, short: [], outsideMadeDays: null }).day).toBe("2030-01-02");
  });
  it("count a whole set as 1 and a piece as a fifth; «من المعرض» takes nothing", () => {
    expect(outsideSets({ kind: "MADE", isPiece: false, qty: 2 })).toBe(2);
    expect(outsideSets({ kind: "MADE", isPiece: true, qty: 3 })).toBe(0.6);
    expect(outsideSets({ kind: "DISPLAY", isPiece: false, qty: 1 })).toBe(0);
    expect(outsideLabel({ kind: "DISPLAY", isPiece: false, qty: 1 }, "انتريهات", "فرع حلوان")).toBe("انتريهات من معرض حلوان — طقم × 1");
    expect(outsideLabel({ kind: "MADE", isPiece: true, qty: 1 }, "غرف نوم")).toBe("غرف نوم تصنيع — قطعة × 1");
    expect(outsideLabel({ kind: "MADE", isPiece: true, qty: 3, pieces: [{ name: "سرير", qty: 1 }, { name: "كومود", qty: 2 }] }, "غرف نوم")).toBe("غرف نوم تصنيع — سرير × 1، كومود × 2");
    expect(mergePieces([{ name: "كومود", qty: 1 }, { name: " كومود", qty: 2 }, { name: "سرير", qty: 0 }])).toEqual([{ name: "كومود", qty: 3 }]);
  });
});
