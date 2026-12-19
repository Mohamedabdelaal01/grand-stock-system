import { describe, expect, it } from "vitest";
import { earliestDelivery, leadDays } from "@/domain/contracts/earliest";

const settings = { leadDaysWoodStandard: 7, leadDaysWoodCustom: 15, leadDaysUph: 10 };

describe("earliest delivery (owner 2026-12-19, DECISIONS 101)", () => {
  it("picks the factory days by division and colour", () => {
    expect(leadDays(settings, "WOOD", false)).toBe(7);
    expect(leadDays(settings, "WOOD", true)).toBe(15);
    expect(leadDays(settings, "UPH", false)).toBe(10);
    expect(leadDays(settings, "UPH", true)).toBe(10);
  });

  it("is tomorrow when everything is in stock, else the longest wait, else the day after the queue", () => {
    expect(earliestDelivery({ today: "2030-01-01", settings, short: [] })).toEqual({ day: "2030-01-02", longest: null, queueDay: null });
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
