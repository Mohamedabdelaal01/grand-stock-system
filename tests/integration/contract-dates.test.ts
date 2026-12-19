import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { advanceProduction, receiveProduction } from "@/domain/production/service";
import { contractMilestones, milestoneLabel } from "@/domain/contracts/milestones";
import { reportDoc } from "@/domain/reports";
import { addUnits, deliverAll, inDays, loc, makeUser, makeVariant, rid } from "../helpers/fixtures";

let sales: Actor, manager: Actor, wh: Actor, wood: Actor, ceo: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "HLW");
  manager = await makeUser("BRANCH_MANAGER", "HLW");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  ceo = await makeUser("CEO");
});

async function contract(withFactory: boolean) {
  const sofa = await makeVariant([["كنبة 3", 1]], "انتريهات");
  await addUnits(sofa.skus["كنبة 3"]!.id, "WH1", 1);
  const bed = withFactory ? await makeVariant([["سرير", 1]], "غرف نوم") : null;
  const number = `CD-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
  const c = await createContractRequest(sales, {
    requestId: rid(), contractNumber: number, customerName: "عميل مواعيد", customerPhone: "01012345678", promisedDeliveryDate: inDays(20),
    lines: [{ variantId: sofa.variant.id, kind: "SET", qty: 1 }, ...(bed ? [{ variantId: bed.variant.id, kind: "SET" as const, qty: 1 }] : [])],
  });
  await decideReservation(manager, { requestId: rid(), reservationId: c.reservationId!, approve: true });
  return { number, contractId: c.contractId };
}

describe("owner 2026-12-19: contract dates (factory, warehouse, customer, promised)", () => {
  it("fills each date as the contract moves, and shows them in the contracts report", async () => {
    const c = await contract(true);
    let m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
    expect(m.promised).not.toBeNull();
    expect([m.factory, m.warehouse, m.customer].map((x) => milestoneLabel(x))).toEqual(["لسه", "لسه", "لسه"]);

    const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: c.contractId } });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(5) });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
    expect(m.factory.at).not.toBeNull();
    expect(m.factory.partial).toBe(false);
    expect(m.warehouse.at).toBeNull();

    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id } });
    await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: (await loc("WH1")).id, lines: [{ lineId: line.id, qty: 1 }] });
    m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
    expect(m.warehouse.at).not.toBeNull();
    expect(m.customer.at).toBeNull();

    await deliverAll(wh, c.contractId);
    m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
    expect(m.customer.at).not.toBeNull();
    expect(milestoneLabel(m.customer)).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);

    const doc = await reportDoc(ceo, "contracts", { q: c.number });
    const item = doc.sections[0]!.items[0]!;
    if (item.type !== "table") throw new Error("expected a table");
    expect(item.columns.map((x) => x.label)).toEqual(expect.arrayContaining(["خلص في المصنع", "وصل المخزن", "استلمه العميل", "ميعاد العميل"]));
    const cells = item.rows[0]!.cells;
    for (const k of ["fac", "wh", "cust", "promised"]) expect(String(cells[k])).toMatch(/^\d{4}\/\d{2}\/\d{2}$/);
  });

  it("a contract served from stock says so instead of a factory date", async () => {
    const c = await contract(false);
    const m = (await contractMilestones(prisma, [c.contractId])).get(c.contractId)!;
    expect(milestoneLabel(m.factory)).toBe("من المخزون");
    expect(milestoneLabel(m.warehouse)).toBe("من المخزون");
    expect(milestoneLabel(m.customer)).toBe("لسه");
  });
});
