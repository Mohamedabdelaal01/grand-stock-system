import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest, previewContract, updatePromisedDate } from "@/domain/contracts/service";
import { advanceProduction, createProductionRequest, setFactoryInfo } from "@/domain/production/service";
import { contractState } from "@/domain/contracts/readiness";
import { fillShortageFromStock } from "@/domain/returns/service";
import { addDays, cairoToday, defaultNeededBy, dayLabel, daysBetween } from "@/domain/contracts/dates";
import { addUnits, inDays, makePdf, makeUser, makeVariant, reqStatus, rid, withSetting } from "../helpers/fixtures";

let sales: Actor, manager: Actor, otherManager: Actor, uph: Actor, wood: Actor;
const phone = "01112345678";

beforeAll(async () => {
  sales = await makeUser("SALES", "FSL");
  manager = await makeUser("BRANCH_MANAGER", "FSL");
  otherManager = await makeUser("BRANCH_MANAGER", "HLW");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
});

const number = () => `PD-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;

describe("follow-up 03 B: dates", () => {
  it("default needed-by is promised − buffer, never before today", () => {
    expect(defaultNeededBy("2030-01-10", 3, "2030-01-01")).toBe("2030-01-07");
    expect(defaultNeededBy("2030-01-02", 3, "2030-01-01")).toBe("2030-01-01");
    expect(defaultNeededBy(null, 3, "2030-01-01")).toBeNull();
    expect(addDays("2030-02-27", 3)).toBe("2030-03-02");
    expect(daysBetween("2030-01-01", "2030-01-06")).toBe(5);
    expect(dayLabel("2030-01-05")).toBe("5 يناير");
  });
});

describe("follow-up 03 B: promised delivery date on the contract", () => {
  it("is required on a new contract, must be today or later, and is stored", async () => {
    const { variant } = await makeVariant([["سرير", 1]]);
    const base = { contractNumber: number(), customerName: "عميل", customerPhone: phone, lines: [{ variantId: variant.id, kind: "SET" as const, qty: 1 }] };
    await expect(createContractRequest(sales, { ...base, requestId: rid() })).rejects.toThrow(/ميعاد التسليم المتفق عليه/);
    await expect(createContractRequest(sales, { ...base, requestId: rid(), promisedDeliveryDate: inDays(-1) })).rejects.toThrow(/النهارده أو بعد/);
    // DECISIONS 101: never before the earliest day we can deliver (at least tomorrow).
    const { earliest } = await previewContract(prisma, sales, { lines: base.lines });
    expect(earliest.day > cairoToday()).toBe(true);
    await expect(createContractRequest(sales, { ...base, requestId: rid(), promisedDeliveryDate: cairoToday() })).rejects.toThrow(/أقرب ميعاد تسليم متاح/);
    const ok = await createContractRequest(sales, { ...base, requestId: rid(), promisedDeliveryDate: earliest.day });
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: ok.contractId } });
    expect(c.promisedDeliveryDate!.toISOString().slice(0, 10)).toBe(earliest.day);
  });

  it("is optional when PROMISED_DATE_REQUIRED is false", async () => {
    const { variant } = await makeVariant([["سرير", 1]]);
    const res = await withSetting("promisedDateRequired", false, () =>
      createContractRequest(sales, { requestId: rid(), contractNumber: number(), customerName: "عميل", customerPhone: phone, lines: [{ variantId: variant.id, kind: "SET", qty: 1 }] }),
    );
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: res.contractId } })).promisedDeliveryDate).toBeNull();
  });

  it("only the contract's branch manager edits it, with a reason; sales and the divisions with open requests are told", async () => {
    const living = await makeVariant([["كنبة 3", 1]], "انتريهات");
    const c = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number(), customerName: "عميل", customerPhone: phone, promisedDeliveryDate: inDays(20),
      lines: [{ variantId: living.variant.id, kind: "SET", qty: 1 }],
    });
    const [r] = await reqStatus(c.contractId);
    const pdf = await makePdf(manager.id);
    await createProductionRequest(manager, {
      requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: living.variant.id, attachmentId: pdf.id,
      lines: [{ pieceSkuId: living.skus["كنبة 3"]!.id, qty: 1, requirementId: r!.requirementId }],
    });
    const input = { contractId: c.contractId, date: inDays(25), reason: "العميل طلب يأجل" };
    await expect(updatePromisedDate(sales, { ...input, requestId: rid() })).rejects.toMatchObject({ status: 403 });
    await expect(updatePromisedDate(otherManager, { ...input, requestId: rid() })).rejects.toMatchObject({ status: 403 });
    await expect(updatePromisedDate(manager, { ...input, requestId: rid(), reason: "" })).rejects.toThrow();
    await expect(updatePromisedDate(manager, { ...input, requestId: rid(), date: inDays(-2) })).rejects.toThrow(/النهارده/);
    await updatePromisedDate(manager, { ...input, requestId: rid() });
    const after = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
    expect(after.promisedDeliveryDate!.toISOString().slice(0, 10)).toBe(inDays(25));
    const log = await prisma.auditLog.findFirstOrThrow({ where: { entityId: c.contractId, action: "contract.promised_date" } });
    expect(log.after).toMatchObject({ promisedDeliveryDate: inDays(25), reason: "العميل طلب يأجل" });
    const told = (u: Actor) => prisma.notification.count({ where: { userId: u.id, type: "contract.promised_date", titleAr: { contains: after.contractNumber } } });
    expect(await told(sales)).toBe(1);
    expect(await told(uph)).toBe(1);
    expect(await told(wood)).toBe(0);
  });
});

describe("follow-up 03 B: expected complete date", () => {
  it("is today for reserved pieces, the latest factory date otherwise, and flags lateness", async () => {
    const bed = await makeVariant([["سرير", 1], ["كومود", 1]]);
    // A sales contract that held nothing (its shortages are not approved yet), then the manager
    // reserves the bed from stock: one piece reserved, one still to be ordered.
    const c = await createContractRequest(sales, {
      requestId: rid(), contractNumber: number(), customerName: "عميل", customerPhone: phone, promisedDeliveryDate: inDays(7),
      lines: [{ variantId: bed.variant.id, kind: "SET", qty: 1 }],
    });
    await addUnits(bed.skus["سرير"]!.id, "WH1", 1);
    const bedReq = (await reqStatus(c.contractId)).find((x) => x.pieceSkuId === bed.skus["سرير"]!.id)!;
    await fillShortageFromStock(manager, { requestId: rid(), contractId: c.contractId, requirementId: bedReq.requirementId });
    let s = (await contractState(prisma, c.contractId))!;
    expect(s.reserved).toBe(1);
    expect(s.short).toBe(1);
    expect(s.expectedUnknown).toBe(true);
    expect(s.waits.join(" ")).toMatch(/محتاج طلب تصنيع/);

    const short = (await reqStatus(c.contractId)).find((x) => x.qtyShort > 0)!;
    const pdf = await makePdf(manager.id);
    const pr = await createProductionRequest(manager, {
      requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: bed.variant.id, attachmentId: pdf.id,
      lines: [{ pieceSkuId: short.pieceSkuId, qty: 1, requirementId: short.requirementId }],
    });
    s = (await contractState(prisma, c.contractId))!;
    expect(s.expectedUnknown).toBe(true);
    expect(s.waits.join(" ")).toMatch(/لسه مستني تاريخ من المصنع/);
    expect(s.shared).toBe(true);

    await setFactoryInfo(wood, { requestId: rid(), productionRequestId: pr.id, expectedReadyDate: inDays(5) });
    await advanceProduction(wood, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS" });
    s = (await contractState(prisma, c.contractId))!;
    expect(s.expectedUnknown).toBe(false);
    expect(s.expectedComplete).toBe(inDays(5));
    expect(s.late).toBe(false);
    expect(s.waits.join(" ")).toMatch(/مستني قسم غرف النوم والسفرة والشبابي — متوقع/);

    await setFactoryInfo(wood, { requestId: rid(), productionRequestId: pr.id, expectedReadyDate: inDays(10) });
    s = (await contractState(prisma, c.contractId))!;
    expect(s.expectedComplete).toBe(inDays(10));
    expect(s.late).toBe(true);
  });
});
