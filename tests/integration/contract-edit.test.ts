import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { editContract } from "@/domain/contracts/edit";
import { manufacturingStarted } from "@/domain/contracts/edit-lock";
import { decideFarContract } from "@/domain/contracts/far";
import { orderOutsideFromSupplier } from "@/domain/contracts/outside";
import { contractState } from "@/domain/contracts/readiness";
import { advanceProduction, receiveProduction } from "@/domain/production/service";
import { addUnits, deliverAll, inDays, loc, makeUser, makeVariant, reqStatus, rid, unitStates, withSetting } from "../helpers/fixtures";

let sales: Actor, manager: Actor, otherManager: Actor, factory: Actor, warehouse: Actor;
const phone = "01112345678";
const number = () => `ED-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;

beforeAll(async () => {
  sales = await makeUser("SALES", "FSL");
  manager = await makeUser("BRANCH_MANAGER", "FSL");
  otherManager = await makeUser("BRANCH_MANAGER", "HLW");
  factory = await makeUser("FACTORY_MANAGER");
  warehouse = await makeUser("WAREHOUSE_MANAGER", "WH1");
});

async function contractWith(actor: Actor, lines: { variantId: string; kind: "SET" | "PIECE"; pieceSkuId?: string; qty: number }[]) {
  const r = await createContractRequest(actor, {
    requestId: rid(),
    contractNumber: number(),
    customerName: "عميل التعديل",
    customerPhone: phone,
    promisedDeliveryDate: inDays(20),
    lines,
  });
  return r.contractId;
}

const base = (contractId: string) => ({ contractId, customerName: "عميل التعديل", customerPhone: phone });

describe("DECISIONS 113: editing an open contract", () => {
  it("only the contract branch's manager edits; a reason is needed for pieces; nothing changed is refused", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const id = await contractWith(sales, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    const [bed] = (await reqStatus(id)).filter((r) => r.pieceSkuId === skus["سرير"]!.id);
    const removal = { removals: [{ requirementId: bed!.requirementId, qty: 1 }], reason: "العميل شال السرير" };
    await expect(editContract(sales, { requestId: rid(), ...base(id), ...removal })).rejects.toMatchObject({ status: 403 });
    await expect(editContract(otherManager, { requestId: rid(), ...base(id), ...removal })).rejects.toMatchObject({ status: 403 });
    await expect(editContract(manager, { requestId: rid(), ...base(id), ...removal, reason: "" })).rejects.toThrow(/سبب التعديل/);
    await expect(editContract(manager, { requestId: rid(), ...base(id) })).rejects.toThrow(/مفيش حاجة اتغيّرت/);
  });

  it("fixes the customer's name and phone without a reason, keeps the change and tells the salesperson", async () => {
    const { variant } = await makeVariant([["سرير", 1]]);
    const id = await contractWith(sales, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    await editContract(manager, { requestId: rid(), contractId: id, customerName: "عميل صح", customerPhone: "01012345678" });
    const c = await prisma.contract.findUniqueOrThrow({ where: { id } });
    expect(c).toMatchObject({ customerName: "عميل صح", customerPhone: "01012345678" });
    const change = await prisma.contractChange.findFirstOrThrow({ where: { contractId: id } });
    expect(change.summary).toContain("عميل صح");
    expect(change.userId).toBe(manager.id);
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "contract.edited", titleAr: { contains: c.contractNumber } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: id, action: "contract.edit" } })).toBe(1);
  });

  it("taking a reserved piece off frees it; taking the short pieces off shrinks / cancels their factory request and the contract is ready", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["دولاب", 1], ["كومود", 2]]);
    const bedUnits = await addUnits(skus["سرير"]!.id, "WH1", 1);
    const wardrobe = await addUnits(skus["دولاب"]!.id, "WH1", 1);
    // The manager's own contract: what exists is reserved, the 2 nightstands go to the factory at once.
    const id = await contractWith(manager, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: id }, include: { lines: true } });
    expect(pr.status).toBe("NEW");
    const status = await reqStatus(id);
    const req = (name: string) => status.find((r) => r.pieceSkuId === skus[name]!.id)!.requirementId;

    const res = await editContract(manager, {
      requestId: rid(),
      ...base(id),
      removals: [
        { requirementId: req("دولاب"), qty: 1 },
        { requirementId: req("كومود"), qty: 2 },
      ],
      reason: "العميل مش عايز الدولاب والكومودينو",
    });
    expect(res).toMatchObject({ removed: 3, released: 1 });
    expect((await unitStates(wardrobe))[0]).toMatchObject({ commitment: "FREE", status: "IN_STOCK" });
    expect((await unitStates(bedUnits))[0]).toMatchObject({ commitment: "RESERVED" });
    expect(await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).toMatchObject({ status: "CANCELLED" });
    expect(res.production[0]).toContain("اتلغى");
    const after = await reqStatus(id);
    expect(after.find((r) => r.pieceSkuId === skus["كومود"]!.id)).toMatchObject({ qtyRequired: 0, qtyShort: 0, qtyInProduction: 0 });
    expect((await contractState(prisma, id))?.ready).toBe(true);
    expect(await prisma.notification.count({ where: { userId: factory.id, type: "production.cancelled", titleAr: { contains: pr.code } } })).toBe(1);
  });

  it("changes a colour in one save: the old wardrobe is freed and the new colour is reserved (or sent to the factory)", async () => {
    const brown = await makeVariant([["سرير", 1], ["دولاب", 1]]);
    const white = await makeVariant([["دولاب", 1]]);
    await addUnits(brown.skus["سرير"]!.id, "WH1", 1);
    const oldWardrobe = await addUnits(brown.skus["دولاب"]!.id, "WH1", 1);
    const newWardrobe = await addUnits(white.skus["دولاب"]!.id, "WH1", 1);
    const id = await contractWith(manager, [{ variantId: brown.variant.id, kind: "SET", qty: 1 }]);
    const wardrobeReq = (await reqStatus(id)).find((r) => r.pieceSkuId === brown.skus["دولاب"]!.id)!.requirementId;

    const res = await editContract(manager, {
      requestId: rid(),
      ...base(id),
      removals: [{ requirementId: wardrobeReq, qty: 1 }],
      lines: [{ variantId: white.variant.id, kind: "PIECE", pieceSkuId: white.skus["دولاب"]!.id, qty: 1 }],
      reason: "العميل غيّر لون الدولاب لأبيض",
    });
    expect(res).toMatchObject({ removed: 1, added: 1, held: 1, short: 0 });
    expect((await unitStates(oldWardrobe))[0]).toMatchObject({ commitment: "FREE" });
    expect((await unitStates(newWardrobe))[0]).toMatchObject({ commitment: "RESERVED" });
    const change = await prisma.contractChange.findFirstOrThrow({ where: { contractId: id } });
    expect(change.summary).toMatch(/شال: دولاب/);
    expect(change.summary).toMatch(/زوّد: دولاب/);
    expect(change.reason).toBe("العميل غيّر لون الدولاب لأبيض");
    expect((await contractState(prisma, id))?.ready).toBe(true);
  });

  it("pieces are locked once the factory started (owner 2026-12-22); the name and phone still change", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const extra = await makeVariant([["دولاب", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const id = await contractWith(manager, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: id } });
    expect(await manufacturingStarted(prisma, id)).toBeNull();
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(3) });
    expect(await manufacturingStarted(prisma, id)).not.toBeNull();
    const reqs = await reqStatus(id);
    const nightstands = reqs.find((r) => r.pieceSkuId === skus["كومود"]!.id)!.requirementId;
    const bed = reqs.find((r) => r.pieceSkuId === skus["سرير"]!.id)!.requirementId;

    // Not the started piece, not another piece of the contract, not a new one.
    await expect(editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: nightstands, qty: 2 }], reason: "شال الكومودينو" })).rejects.toThrow(/دخل تصنيع/);
    await expect(editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: bed, qty: 1 }], reason: "شال السرير" })).rejects.toThrow(/دخل تصنيع/);
    await expect(editContract(manager, { requestId: rid(), ...base(id), lines: [{ variantId: extra.variant.id, kind: "SET", qty: 1 }], reason: "زوّد دولاب" })).rejects.toThrow(/دخل تصنيع/);
    const after = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(after).toMatchObject({ status: "IN_PROGRESS", purpose: "CONTRACT", contractId: id });

    await editContract(manager, { requestId: rid(), contractId: id, customerName: "عميل التعديل الصح", customerPhone: phone });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id } })).customerName).toBe("عميل التعديل الصح");

    // Still locked after the pieces reached the warehouse.
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    const wh = await loc("WH1");
    const lines = await prisma.productionRequestLine.findMany({ where: { requestId: pr.id } });
    await receiveProduction(warehouse, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh.id, lines: lines.map((l) => ({ lineId: l.id, qty: l.qty })) });
    await expect(editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: bed, qty: 1 }], reason: "شال السرير" })).rejects.toThrow(/دخل تصنيع/);
  });

  it("a «تصنيع» line locks the pieces once it is ordered from the supplier, or (wood) its start day came", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    const uphCategory = await prisma.category.findFirstOrThrow({ where: { nameAr: "انتريهات" } });
    const woodCategory = await prisma.category.findFirstOrThrow({ where: { nameAr: "غرف نوم" } });
    const outsideLine = (categoryId: string) => ({ kind: "MADE" as const, categoryId, isPiece: false, qty: 1, pieces: [], note: "لون خاص" });
    const make = async (categoryId: string) => {
      const c = await createContractRequest(manager, {
        requestId: rid(), contractNumber: number(), customerName: "عميل التعديل", customerPhone: phone, promisedDeliveryDate: inDays(40),
        lines: [{ variantId: variant.id, kind: "SET", qty: 1 }], outside: [outsideLine(categoryId)],
      });
      const row = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
      if (row.reserveFrom && !row.farApprovedAt) {
        await decideFarContract(manager, { requestId: rid(), contractId: c.contractId, approve: true });
      }
      return c.contractId;
    };

    await withSetting("suppliers", ["مورد التعديل"], async () => {
      const id = await make(uphCategory.id);
      expect(await manufacturingStarted(prisma, id)).toBeNull();
      const item = await prisma.contractOutsideItem.findFirstOrThrow({ where: { contractId: id } });
      await orderOutsideFromSupplier(factory, { requestId: rid(), itemId: item.id, supplier: "مورد التعديل" });
      expect(await manufacturingStarted(prisma, id)).toMatch(/انتريهات تصنيع/);
      const bed = (await reqStatus(id)).find((r) => r.pieceSkuId === skus["سرير"]!.id)!.requirementId;
      await expect(editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: bed, qty: 1 }], reason: "شال السرير" })).rejects.toThrow(/دخل تصنيع/);
    });

    // Wood has no start button: the line counts as started from its start day (customer − 3 − lead days, 0 in tests).
    const wood = await make(woodCategory.id);
    expect(await manufacturingStarted(prisma, wood)).toBeNull();
    expect(await manufacturingStarted(prisma, wood, inDays(36))).toBeNull();
    expect(await manufacturingStarted(prisma, wood, inDays(37))).toMatch(/غرف نوم تصنيع/);
  });

  it("one nightstand off a NEW request of two shrinks it to one", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const id = await contractWith(manager, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    const pr = await prisma.productionRequest.findFirstOrThrow({ where: { contractId: id } });
    const nightstands = (await reqStatus(id)).find((r) => r.pieceSkuId === skus["كومود"]!.id)!.requirementId;
    const res = await editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: nightstands, qty: 1 }], reason: "كومودينو واحد بس" });
    expect(res.production[0]).toContain("قلّ 1");
    const after = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    expect(after.status).toBe("NEW");
    expect(after.lines[0]!.qty).toBe(1);
    expect((await reqStatus(id)).find((r) => r.requirementId === nightstands)).toMatchObject({ qtyRequired: 1, qtyInProduction: 1, qtyShort: 0 });
  });

  it("a held piece of a salesperson's contract is released too, and its empty hold closes", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["دولاب", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    const wardrobe = await addUnits(skus["دولاب"]!.id, "WH1", 1);
    const id = await contractWith(sales, [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["دولاب"]!.id, qty: 1 }, { variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }]);
    const res0 = await prisma.reservation.findFirstOrThrow({ where: { contractId: id } });
    expect(res0.status).toBe("PENDING");
    const status = await reqStatus(id);
    const removals = status.map((r) => ({ requirementId: r.requirementId, qty: 1 }));
    // Taking everything off is a cancellation, not an edit.
    await expect(editContract(manager, { requestId: rid(), ...base(id), removals, reason: "العميل لغى" })).rejects.toThrow(/الغي العقد/);
    await editContract(manager, { requestId: rid(), ...base(id), removals: removals.filter((r) => r.requirementId === status.find((s) => s.pieceSkuId === skus["دولاب"]!.id)!.requirementId), reason: "شال الدولاب" });
    expect((await unitStates(wardrobe))[0]).toMatchObject({ commitment: "FREE" });
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: res0.id } })).status).toBe("PENDING");
  });

  it("never takes off more than the customer is still owed, and a closed contract can't be edited", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(skus["سرير"]!.id, "WH1", 1);
    await addUnits(skus["كومود"]!.id, "WH1", 2);
    const id = await contractWith(manager, [{ variantId: variant.id, kind: "SET", qty: 1 }]);
    const bed = (await reqStatus(id)).find((r) => r.pieceSkuId === skus["سرير"]!.id)!.requirementId;
    await expect(editContract(manager, { requestId: rid(), ...base(id), removals: [{ requirementId: bed, qty: 2 }], reason: "غلط" })).rejects.toThrow(/تشيل 1 بس|اتسلّمت/);
    await deliverAll(warehouse, id);
    expect((await prisma.contract.findUniqueOrThrow({ where: { id } })).status).toBe("DELIVERED");
    await expect(editContract(manager, { requestId: rid(), contractId: id, customerName: "تاني", customerPhone: phone })).rejects.toThrow(/مقفول/);
  });

  it("the manager can now add lines to a salesperson's open contract by its number (R2)", async () => {
    const { variant, skus } = await makeVariant([["سرير", 1], ["دولاب", 1]]);
    await addUnits(skus["دولاب"]!.id, "WH1", 1);
    const id = await contractWith(sales, [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["سرير"]!.id, qty: 1 }]);
    const c = await prisma.contract.findUniqueOrThrow({ where: { id } });
    const res = await createContractRequest(manager, {
      requestId: rid(),
      contractNumber: c.contractNumber,
      customerName: c.customerName,
      customerPhone: c.customerPhone,
      lines: [{ variantId: variant.id, kind: "PIECE", pieceSkuId: skus["دولاب"]!.id, qty: 1 }],
    });
    expect(res).toMatchObject({ contractId: id, addedToExisting: true, held: 1 });
  });
});
