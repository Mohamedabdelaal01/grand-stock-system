import { afterAll, describe, expect, it } from "vitest";
import { applyClockOffset, clockOffsetDays, installClock, realNow, timeMachineAllowed } from "@/domain/core/clock";

/** Owner 2026-12-21: the demo's «آلة الزمن». */
const DEMO = { TIME_MACHINE: "on", APP_URL: "https://web-demo-ab28cbb5.up.railway.app" };

describe("time machine clock", () => {
  afterAll(() => applyClockOffset(0));

  it("is allowed only with TIME_MACHINE=on and never on the production domain", () => {
    expect(timeMachineAllowed({})).toBe(false);
    expect(timeMachineAllowed({ APP_URL: DEMO.APP_URL })).toBe(false);
    expect(timeMachineAllowed(DEMO)).toBe(true);
    expect(timeMachineAllowed({ TIME_MACHINE: "on", APP_URL: "https://stock.grandfurnitureeg.com" })).toBe(false);
    expect(installClock({ TIME_MACHINE: "on", APP_URL: "https://stock.grandfurnitureeg.com" })).toBe(false);
  });

  it("moves now by whole days; dates built from a value stay as they are", () => {
    expect(installClock(DEMO)).toBe(true);
    expect(installClock(DEMO)).toBe(true);
    const before = realNow().getTime();
    applyClockOffset(8);
    expect(clockOffsetDays()).toBe(8);
    const shift = Date.now() - realNow().getTime();
    expect(Math.round(shift / 86_400_000)).toBe(8);
    expect(Math.round((new Date().getTime() - before) / 86_400_000)).toBe(8);
    expect(new Date(0).getTime()).toBe(0);
    expect(new Date("2027-01-01T00:00:00Z").toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(realNow() instanceof Date).toBe(true);
    expect(new Date() instanceof Date).toBe(true);
    applyClockOffset(-3);
    expect(clockOffsetDays()).toBe(0);
  });
});
