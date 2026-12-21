import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { applyClockOffset, installClock } from "@/domain/core/clock";
import { setToday, timeMachineState } from "@/domain/admin/time-machine";
import { addDays, cairoToday } from "@/domain/contracts/dates";
import { makeUser, rid } from "../helpers/fixtures";

/** Owner 2026-12-21 ("آلة زمن"): the demo can live on a coming day; never on production. */
let admin: Actor, bm: Actor;
const saved = { TIME_MACHINE: process.env.TIME_MACHINE, APP_URL: process.env.APP_URL };

beforeAll(async () => {
  admin = await makeUser("ADMIN");
  bm = await makeUser("BRANCH_MANAGER", "NSR");
});

afterAll(async () => {
  applyClockOffset(0);
  await prisma.appSetting.updateMany({ where: { key: "clockOffsetMs" }, data: { value: 0 } });
  process.env.TIME_MACHINE = saved.TIME_MACHINE;
  process.env.APP_URL = saved.APP_URL;
});

describe("time machine", () => {
  it("is refused without TIME_MACHINE=on, and on the production domain", async () => {
    delete process.env.TIME_MACHINE;
    await expect(setToday(admin, { requestId: rid(), day: addDays(cairoToday(), 3) })).rejects.toThrow(/الديمو بس/);
    process.env.TIME_MACHINE = "on";
    process.env.APP_URL = "https://stock.grandfurnitureeg.com";
    await expect(setToday(admin, { requestId: rid(), day: addDays(cairoToday(), 3) })).rejects.toThrow(/الديمو بس/);
  });

  it("moves the system's today forward, runs the day's jobs, and goes back to the real day", async () => {
    process.env.TIME_MACHINE = "on";
    process.env.APP_URL = "https://web-demo-ab28cbb5.up.railway.app";
    expect(installClock()).toBe(true);
    const real = cairoToday();
    await expect(setToday(bm, { requestId: rid(), day: addDays(real, 3) })).rejects.toThrow();
    await expect(setToday(admin, { requestId: rid(), day: addDays(real, -1) })).rejects.toThrow(/قبل النهارده الحقيقي/);

    const r = await setToday(admin, { requestId: rid(), day: addDays(real, 8) });
    expect(r).toMatchObject({ today: addDays(real, 8), offset: 8 });
    expect(r.jobs.ok).toBe(true);
    expect(cairoToday()).toBe(addDays(real, 8));
    expect(timeMachineState()).toMatchObject({ allowed: true, realToday: real, today: addDays(real, 8), offset: 8 });
    expect(Number((await prisma.appSetting.findUniqueOrThrow({ where: { key: "clockOffsetMs" } })).value)).toBeGreaterThan(7 * 86_400_000);
    // The coming day starts at noon in Cairo, so its morning reminders run.
    const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }).format(new Date()));
    expect(hour).toBe(12);
    // Rows written now carry the new day.
    const row = await prisma.loginAttempt.create({ data: { ip: "time-machine-test" } });
    expect(cairoToday(row.createdAt)).toBe(addDays(real, 8));
    expect(await prisma.auditLog.count({ where: { action: "admin.time_machine" } })).toBeGreaterThan(0);

    await setToday(admin, { requestId: rid(), day: null });
    expect(cairoToday()).toBe(real);
  });
});
