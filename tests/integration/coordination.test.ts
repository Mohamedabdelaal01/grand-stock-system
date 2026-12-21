import { beforeAll, describe, expect, it } from "vitest";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, updatePromisedDate } from "@/domain/contracts/service";
import { advanceProduction, createProductionRequest, receiveProduction, setFactoryInfo } from "@/domain/production/service";
import { markReady, startRequest } from "@/prisma/demo-flow";
import { ceoDigest, coordinationSweep, evaluateCoordination } from "@/domain/factory/coordination";
import { sharedContracts, waitingRequestIds } from "@/domain/factory/shared";
import { inDays, loc, makePdf, makeUser, makeVariant, reqStatus, rid, withSetting } from "../helpers/fixtures";

let sales: Actor, manager: Actor, uph: Actor, wood: Actor, both: Actor, ceo: Actor, wh: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "MAD");
  manager = await makeUser("BRANCH_MANAGER", "MAD");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  both = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
  wh = await makeUser("WAREHOUSE_MANAGER");
});

/** A contract with a sofa (UPH) and a bed (WOOD), both short, one production request each. */
async function shared(promisedInDays = 30) {
  const sofa = await makeVariant([["كنبة 3", 1]], "انتريهات");
  const bed = await makeVariant([["سرير", 1]], "غرف نوم");
  const number = `CO-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
  // The wood queue is off here so a close customer date stays allowed (DECISIONS 101).
  const c = await withSetting("factoryDailySets", { UPH: 0, WOOD: 0 }, () =>
    createContractRequest(sales, {
      requestId: rid(), contractNumber: number, customerName: "عميل التنسيق", customerPhone: "01012345678", promisedDeliveryDate: inDays(promisedInDays),
      lines: [{ variantId: sofa.variant.id, kind: "SET", qty: 1 }, { variantId: bed.variant.id, kind: "SET", qty: 1 }],
    }),
  );
  const reqs = await reqStatus(c.contractId);
  const make = async (v: typeof sofa, piece: string) => {
    const r = reqs.find((x) => x.pieceSkuId === v.skus[piece]!.id)!;
    const pdf = await makePdf(manager.id);
    return createProductionRequest(manager, {
      requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: pdf.id,
      lines: [{ pieceSkuId: v.skus[piece]!.id, qty: 1, requirementId: r.requirementId }],
    });
  };
  return { number, contractId: c.contractId, sofaPr: await make(sofa, "كنبة 3"), bedPr: await make(bed, "سرير") };
}

const count = (user: Actor, type: string, number: string) =>
  prisma.notification.count({ where: { userId: user.id, type, OR: [{ titleAr: { contains: number } }, { bodyAr: { contains: number } }] } });
const start = (a: Actor, id: string, days: number) => startRequest(a, id, inDays(days));
const setDate = (a: Actor, id: string, days: number) => setFactoryInfo(a, { requestId: rid(), productionRequestId: id, expectedReadyDate: inDays(days) });

describe("follow-up 03 C4: expected date to start", () => {
  it("starting needs an expected date today or later, and it is saved", async () => {
    const s = await shared();
    await expect(advanceProduction(wood, { requestId: rid(), productionRequestId: s.bedPr.id, to: "IN_PROGRESS" })).rejects.toThrow(/الميعاد المتوقع/);
    await expect(start(wood, s.bedPr.id, -1)).rejects.toThrow();
    await start(wood, s.bedPr.id, 6);
    const pr = await prisma.productionRequest.findUniqueOrThrow({ where: { id: s.bedPr.id } });
    expect(pr.status).toBe("IN_PROGRESS");
    expect(pr.expectedReadyDate?.toISOString().slice(0, 10)).toBe(inDays(6));
  });
});

describe("follow-up 03 C5: coordination notifications", () => {
  it("waiting_on_division goes once a day, only to the division that is behind", async () => {
    const s = await shared();
    await start(uph, s.sofaPr.id, 3);
    await start(wood, s.bedPr.id, 4);
    // DECISIONS 104/110: the supplier sends the sofa to the warehouse («المورد بعته»), then it is received.
    await markReady(uph, s.sofaPr.id);
    const sofaLine = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: s.sofaPr.id } });
    await receiveProduction(wh, { requestId: rid(), productionRequestId: s.sofaPr.id, warehouseId: (await loc("WH1")).id, lines: [{ lineId: sofaLine.id, qty: 1 }] });
    expect(await count(wood, "contract.waiting_on_division", s.number)).toBe(1);
    expect(await count(both, "contract.waiting_on_division", s.number)).toBe(1);
    expect(await count(uph, "contract.waiting_on_division", s.number)).toBe(0);
    const uphDiv = (await prisma.productionRequest.findUniqueOrThrow({ where: { id: s.sofaPr.id } })).divisionId;
    await withTx((tx) => evaluateCoordination(tx, s.contractId, { readyDivisionId: uphDiv }));
    expect(await count(wood, "contract.waiting_on_division", s.number)).toBe(1);
    // Next day it may fire again.
    await withTx((tx) => evaluateCoordination(tx, s.contractId, { readyDivisionId: uphDiv, today: inDays(1) }));
    expect(await count(wood, "contract.waiting_on_division", s.number)).toBe(2);

    // C3: the bed request carries "العقد مستنيك"; the shared tab sorts it first for WOOD.
    const waiting = await waitingRequestIds([
      { id: s.sofaPr.id, contractId: s.contractId, divisionId: uphDiv },
      { id: s.bedPr.id, contractId: s.contractId, divisionId: (await prisma.productionRequest.findUniqueOrThrow({ where: { id: s.bedPr.id } })).divisionId },
    ]);
    expect([...waiting]).toEqual([s.bedPr.id]);
    const woodRows = await sharedContracts(wood, null);
    expect(woodRows.find((r) => r.contractId === s.contractId)?.chip).toBe("waiting");
    expect(woodRows[0]!.chip).toBe("waiting");
    const uphRow = (await sharedContracts(uph, null)).find((r) => r.contractId === s.contractId);
    expect(uphRow?.chip).not.toBe("waiting");
  });

  it("dates_gap fires once per change of dates while the gap is above the setting", async () => {
    const s = await shared();
    await start(uph, s.sofaPr.id, 3);
    await start(wood, s.bedPr.id, 5); // gap 2: nothing
    expect(await count(uph, "contract.dates_gap", s.number)).toBe(0);
    await setDate(wood, s.bedPr.id, 12); // gap 9
    expect(await count(uph, "contract.dates_gap", s.number)).toBe(1);
    expect(await count(wood, "contract.dates_gap", s.number)).toBe(1);
    await setFactoryInfo(wood, { requestId: rid(), productionRequestId: s.bedPr.id, expectedReadyDate: inDays(12), factoryNote: "نفس الميعاد" });
    expect(await count(wood, "contract.dates_gap", s.number)).toBe(1);
    await setDate(wood, s.bedPr.id, 13);
    expect(await count(wood, "contract.dates_gap", s.number)).toBe(2);
    expect((await sharedContracts(uph, null)).find((r) => r.contractId === s.contractId)?.chip).toBe("gap");
  });

  it("promise_at_risk fires on the slip, to the branch manager and the late division only, and re-arms", async () => {
    const s = await shared(10);
    await start(uph, s.sofaPr.id, 4);
    await start(wood, s.bedPr.id, 8);
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(0);
    await setDate(wood, s.bedPr.id, 12);
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(1);
    expect(await count(wood, "contract.promise_at_risk", s.number)).toBe(1);
    expect(await count(uph, "contract.promise_at_risk", s.number)).toBe(0);
    await setDate(wood, s.bedPr.id, 13);
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(1);
    await setDate(wood, s.bedPr.id, 9); // back on time
    await setDate(wood, s.bedPr.id, 14); // slips again
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(2);
    // Moving the customer's date out clears it.
    await updatePromisedDate(manager, { requestId: rid(), contractId: s.contractId, date: inDays(20), reason: "العميل وافق" });
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: s.contractId } });
    expect(c.riskNotifiedAt).toBeNull();
  });

  it("housekeeping: a request with no date 5 days before the customer's date is a risk (once); the CEO gets one line a day", async () => {
    const s = await shared(4);
    const first = await withTx((tx) => coordinationSweep(tx));
    expect(first.risk).toBeGreaterThanOrEqual(1);
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(1);
    await withTx((tx) => coordinationSweep(tx));
    expect(await count(manager, "contract.promise_at_risk", s.number)).toBe(1);

    await start(wood, s.bedPr.id, 9);
    const day = "2031-01-01";
    expect(await withTx((tx) => ceoDigest(tx, day))).toBe(1);
    expect(await withTx((tx) => ceoDigest(tx, day))).toBe(0);
    const line = await prisma.notification.findFirst({ where: { userId: ceo.id, type: "contract.promise_at_risk" }, orderBy: { createdAt: "desc" } });
    expect(line?.titleAr).toMatch(/متأخرين عن ميعاد العميل/);
  });
});
