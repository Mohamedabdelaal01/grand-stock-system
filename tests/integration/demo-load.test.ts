import { afterAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import { loadDemoContracts } from "@/domain/admin/demo-load";
import { makeUser, makeVariant, rid } from "../helpers/fixtures";

/** Owner 2026-12-21: fill the demo with random contracts to watch the system under load. */
const saved = { TIME_MACHINE: process.env.TIME_MACHINE, APP_URL: process.env.APP_URL };
afterAll(() => {
  process.env.TIME_MACHINE = saved.TIME_MACHINE;
  process.env.APP_URL = saved.APP_URL;
});

describe("demo load", () => {
  it("is for the demo admin only", async () => {
    const admin = await makeUser("ADMIN");
    const bm = await makeUser("BRANCH_MANAGER", "NSR");
    delete process.env.TIME_MACHINE;
    await expect(loadDemoContracts(admin, { requestId: rid(), count: 2 })).rejects.toThrow(/الديمو بس/);
    process.env.TIME_MACHINE = "on";
    process.env.APP_URL = "https://stock.grandfurnitureeg.com";
    await expect(loadDemoContracts(admin, { requestId: rid(), count: 2 })).rejects.toThrow(/الديمو بس/);
    process.env.APP_URL = "https://web-demo-ab28cbb5.up.railway.app";
    await expect(loadDemoContracts(bm, { requestId: rid(), count: 2 })).rejects.toThrow();
  });

  it("registers and approves random test contracts through the normal services", async () => {
    process.env.TIME_MACHINE = "on";
    process.env.APP_URL = "https://web-demo-ab28cbb5.up.railway.app";
    const admin = await makeUser("ADMIN");
    await makeVariant();
    await makeUser("SALES", "NSR");
    await makeUser("BRANCH_MANAGER", "NSR");
    const before = await prisma.contract.count({ where: { contractNumber: { startsWith: "TST-" } } });
    const r = await loadDemoContracts(admin, { requestId: rid(), count: 4, spreadDays: 10 });
    expect(r.created + r.failed).toBe(4);
    expect(r.created).toBeGreaterThan(0);
    const made = await prisma.contract.findMany({ where: { contractNumber: { startsWith: "TST-" } }, orderBy: { createdAt: "desc" }, take: r.created });
    expect((await prisma.contract.count({ where: { contractNumber: { startsWith: "TST-" } } })) - before).toBe(r.created);
    for (const c of made) {
      expect(c.customerName).toMatch(/تجربة/);
      expect(c.promisedDeliveryDate).not.toBeNull();
    }
  }, 120_000);
});
