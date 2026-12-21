import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { cancelReservation, createContractRequest, decideReservation, expireHolds, previewContract } from "@/domain/contracts/service";
import { sendContractShortages } from "@/domain/contracts/shortages";
import { createRestockRequest, restockNeeds, restockPlan, setStockTarget, stockLevels } from "@/domain/production/restock";
import { inboxItems } from "@/domain/queries/inbox";
import { borrowsAwaitingApproval } from "@/domain/queries/ops";
import { borrowShortageFromDisplay } from "@/domain/contracts/borrow-shortage";
import { deliverContract, deliveryPlan } from "@/domain/contracts/delivery";
import { contractState } from "@/domain/contracts/readiness";
import { getContract } from "@/domain/queries/contracts";
import { addUnits, division, inDays, loc, makeUser, makeVariant, reqStatus, rid, unitStates, withSetting } from "../helpers/fixtures";

let sales: Actor, bm: Actor, ainBm: Actor, hlwBm: Actor, wood: Actor, uph: Actor, chief: Actor, ceo: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "MAD");
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  ainBm = await makeUser("BRANCH_MANAGER", "AIN");
  hlwBm = await makeUser("BRANCH_MANAGER", "HLW");
  wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
  uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
  chief = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
});

const number = (p: string) => `${p}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e5)}`;
const customer = { customerName: "عميل", customerPhone: "01012345678", promisedDeliveryDate: inDays(5) };
const notes = (userId: string, type: string) => prisma.notification.findMany({ where: { userId, type }, orderBy: { createdAt: "asc" } });
const autoRequests = (contractId: string) => prisma.productionRequest.findMany({ where: { contractId, isAuto: true }, include: { lines: true } });
const totalQty = (rs: { lines: { qty: number }[] }[]) => rs.flatMap((r) => r.lines).reduce((s, l) => s + l.qty, 0);

describe("display pieces (owner 2026-12-17)", () => {
  it("own showroom's display sells even when the warehouse has the piece; another showroom's only when picked", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const bed = v.skus["سرير"]!.id;
    await addUnits(bed, "WH1", 2);
    const mine = await addUnits(bed, "MAD", 1, "ON_DISPLAY");
    const theirs = await addUnits(bed, "AIN", 1, "ON_DISPLAY");

    const pv = await previewContract(prisma, sales, { lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: bed, qty: 2, fromDisplay: true }] });
    expect(pv.pieces[0]).toMatchObject({ available: 1, willHold: 1, short: 1 });

    const c = await createContractRequest(sales, {
      requestId: rid(),
      contractNumber: number("DSP"),
      ...customer,
      lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: bed, qty: 2, fromDisplay: true }],
    });
    expect(c).toMatchObject({ held: 1, short: 1 });
    expect((await unitStates(mine))[0]!.commitment).toBe("HELD");
    expect((await unitStates(theirs))[0]!.commitment).toBe("FREE");
  });

  it("another showroom is offered even when the warehouse has it (DECISIONS 93), for sets and single pieces", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    await addUnits(v.skus["كومود"]!.id, "WH1", 2);
    await addUnits(v.skus["سرير"]!.id, "AIN", 1, "ON_DISPLAY");
    await addUnits(v.skus["كومود"]!.id, "AIN", 2, "ON_DISPLAY");
    const ain = await loc("AIN");
    const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }];
    expect((await previewContract(prisma, sales, { lines })).borrow).toEqual([{ lineIndex: 0, options: [{ locationId: ain.id, name: ain.nameAr }] }]);
    const piece = [{ variantId: v.variant.id, kind: "PIECE" as const, pieceSkuId: v.skus["كومود"]!.id, qty: 3 }];
    expect((await previewContract(prisma, sales, { lines: piece })).borrow).toEqual([{ lineIndex: 0, options: [{ locationId: ain.id, name: ain.nameAr, n: 2 }] }]);
    const picked = await previewContract(prisma, sales, { lines: [{ ...piece[0]!, borrowFrom: ain.id }] });
    expect(picked.pieces[0]).toMatchObject({ borrowed: 2, willHold: 3, short: 0, borrowFrom: ain.nameAr });

    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("BRP"), ...customer, lines: [{ ...piece[0]!, borrowFrom: ain.id }] });
    expect(c).toMatchObject({ held: 1, borrowed: 2, short: 0 });
    const res = await prisma.reservation.findFirstOrThrow({ where: { contractId: c.contractId, source: "DISPLAY_BORROW" } });
    expect((await notes(ceo.id, "borrow.pending")).at(-1)?.bodyAr).toContain("كومود");
    expect((await borrowsAwaitingApproval(ceo)).map((h) => h.id)).toContain(res.id);
  });

  it("the whole displayed set of another showroom, approved by the CEO → reserved where it is, that showroom delivers it", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(v.skus["كومود"]!.id, "WH1", 1); // stock can't make a set
    const ain = await loc("AIN");
    const shown = [...(await addUnits(v.skus["سرير"]!.id, "AIN", 1, "ON_DISPLAY")), ...(await addUnits(v.skus["كومود"]!.id, "AIN", 2, "ON_DISPLAY"))];
    await addUnits(v.skus["سرير"]!.id, "HLW", 1, "ON_DISPLAY"); // HLW shows only part of it → not offered
    const lines = [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }];

    const pv = await previewContract(prisma, sales, { lines });
    expect(pv.borrow).toEqual([{ lineIndex: 0, options: [{ locationId: ain.id, name: ain.nameAr }] }]);
    const picked = await previewContract(prisma, sales, { lines: [{ ...lines[0]!, borrowFrom: ain.id }] });
    expect(picked.pieces.map((p) => [p.borrowed, p.willHold, p.short])).toEqual([[1, 1, 0], [2, 2, 0]]);

    const no = number("BRW");
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: no, ...customer, lines: [{ ...lines[0]!, borrowFrom: ain.id }] });
    expect(c).toMatchObject({ held: 0, borrowed: 3, short: 0, reservationId: null });
    expect((await unitStates(shown)).every((u) => u.commitment === "HELD" && u.status === "ON_DISPLAY")).toBe(true);
    const res = await prisma.reservation.findFirstOrThrow({ where: { contractId: c.contractId } });
    expect(res).toMatchObject({ source: "DISPLAY_BORROW", status: "PENDING", approverLocationId: ain.id });
    expect((await notes(ceo.id, "borrow.pending")).at(-1)?.bodyAr).toContain(no);
    expect((await notes(ainBm.id, "borrow.asked")).at(-1)?.bodyAr).toContain(no);
    expect((await notes(bm.id, "borrow.waiting")).at(-1)?.titleAr).toMatch(/مدير الشركة/);

    // Owner 2026-12-17: only the CEO decides; neither branch manager sees it in "المطلوب مني".
    expect((await borrowsAwaitingApproval(ceo)).map((h) => h.id)).toContain(res.id);
    expect(await borrowsAwaitingApproval(ainBm)).toEqual([]);
    expect((await inboxItems(ainBm.id, ain.id)).holds.map((h) => h.id)).not.toContain(res.id);
    expect((await inboxItems(bm.id, (await loc("MAD")).id)).holds.map((h) => h.id)).not.toContain(res.id);
    await expect(decideReservation(ainBm, { requestId: rid(), reservationId: res.id, approve: true })).rejects.toThrow(/لمدير الشركة/);
    await expect(decideReservation(bm, { requestId: rid(), reservationId: res.id, approve: true })).rejects.toThrow(/لمدير الشركة/);

    await decideReservation(ceo, { requestId: rid(), reservationId: res.id, approve: true });
    expect((await notes(ainBm.id, "borrow.handover")).at(-1)?.titleAr).toContain(no);
    // DECISIONS 93: no transfer — the pieces stay in the showroom and the customer gets them there.
    expect((await unitStates(shown)).every((u) => u.commitment === "RESERVED" && u.status === "ON_DISPLAY")).toBe(true);
    expect(await prisma.transferItem.count({ where: { unitId: { in: shown } } })).toBe(0);
    expect((await notes(sales.id, "borrow.approved")).at(-1)?.titleAr).toContain(no);
    expect((await reqStatus(c.contractId)).every((r) => r.qtyReserved === r.qtyRequired)).toBe(true);
    // That showroom's manager sees the contract and hands the set over himself.
    expect((await getContract(ainBm, c.contractId)).contractNumber).toBe(no);
    await expect(getContract(hlwBm, c.contractId)).rejects.toThrow();
    const plan = await deliveryPlan(prisma, ainBm, c.contractId);
    expect(plan.units.map((u) => u.unitId).sort()).toEqual([...shown].sort());
    await deliverContract(ainBm, { requestId: rid(), contractId: c.contractId, unitIds: plan.units.map((u) => u.unitId) });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
  });

  it("owner's example: the dining table is short, عين شمس shows it; the branch manager takes it from the contract page, the CEO approves, each place delivers its part", async () => {
    const v = await makeVariant([["ترابيزة سفرة", 1], ["كرسي", 6], ["بوفيه", 1]]);
    const table = v.skus["ترابيزة سفرة"]!.id;
    await addUnits(v.skus["كرسي"]!.id, "WH1", 6);
    await addUnits(v.skus["بوفيه"]!.id, "WH1", 1);
    const [shownTable] = await addUnits(table, "AIN", 1, "ON_DISPLAY");
    const ain = await loc("AIN");
    const no = number("MIRA");
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: no, ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    expect(c).toMatchObject({ held: 7, short: 1 });
    const tableReq = (await reqStatus(c.contractId)).find((r) => r.pieceSkuId === table)!;

    await expect(borrowShortageFromDisplay(sales, { requestId: rid(), contractId: c.contractId, fromLocationId: ain.id, requirementIds: [tableReq.requirementId] })).rejects.toThrow();
    await expect(borrowShortageFromDisplay(hlwBm, { requestId: rid(), contractId: c.contractId, fromLocationId: ain.id, requirementIds: [tableReq.requirementId] })).rejects.toThrow(/فرعك/);
    const b = await borrowShortageFromDisplay(bm, { requestId: rid(), contractId: c.contractId, fromLocationId: ain.id, requirementIds: [tableReq.requirementId] });
    expect(b).toMatchObject({ held: 1, stillShort: 0 });
    expect((await unitStates([shownTable!]))[0]).toMatchObject({ commitment: "HELD", status: "ON_DISPLAY" });
    expect((await notes(ainBm.id, "borrow.asked")).at(-1)?.titleAr).toMatch(/قطع من المعروض/);
    await expect(borrowShortageFromDisplay(bm, { requestId: rid(), contractId: c.contractId, fromLocationId: ain.id, requirementIds: [tableReq.requirementId] })).rejects.toThrow(/مش ناقصة/);

    // The branch manager approves the warehouse pieces: nothing is short, nothing goes to the factory.
    await decideReservation(bm, { requestId: rid(), reservationId: c.reservationId!, approve: true });
    expect(await autoRequests(c.contractId)).toHaveLength(0);
    expect((await contractState(prisma, c.contractId))!.waits.join(" ")).toMatch(/مدير الشركة/);
    await decideReservation(ceo, { requestId: rid(), reservationId: b.reservationId, approve: true });
    const st = (await contractState(prisma, c.contractId))!;
    expect(st.ready).toBe(true);
    expect((await notes(ainBm.id, "contract.ready")).at(-1)?.titleAr).toContain(no);

    const wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const whPlan = await deliveryPlan(prisma, wh, c.contractId);
    expect(whPlan.units).toHaveLength(7);
    expect(whPlan.others).toEqual([{ locationName: ain.nameAr, count: 1 }]);
    await deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: whPlan.units.map((u) => u.unitId) });
    expect((await notes(bm.id, "contract.delivered")).at(-1)?.titleAr).toMatch(/الباقي من/);
    const ainPlan = await deliveryPlan(prisma, ainBm, c.contractId);
    expect(ainPlan.units.map((u) => u.unitId)).toEqual([shownTable]);
    const done = await deliverContract(ainBm, { requestId: rid(), contractId: c.contractId, unitIds: [shownTable!] });
    expect(done.contractDelivered).toBe(true);
  });

  it("refused set stays on display; once the manager approved the shortages, the set goes to the factory", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    const ain = await loc("AIN");
    const shown = [...(await addUnits(v.skus["سرير"]!.id, "AIN", 1, "ON_DISPLAY")), ...(await addUnits(v.skus["كومود"]!.id, "AIN", 2, "ON_DISPLAY"))];
    // The branch manager registers it himself: his shortages are approved at once (nothing short now).
    const c = await createContractRequest(bm, { requestId: rid(), contractNumber: number("BRJ"), ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 1, borrowFrom: ain.id }] });
    expect(c).toMatchObject({ borrowed: 3, short: 0, factoryRequests: 0 });
    expect(await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).toMatchObject({ shortagesApprovedAt: expect.any(Date) });
    const res = await prisma.reservation.findFirstOrThrow({ where: { contractId: c.contractId, source: "DISPLAY_BORROW" } });

    await expect(decideReservation(hlwBm, { requestId: rid(), reservationId: res.id, approve: false, reason: "لا" })).rejects.toThrow();
    await decideReservation(ceo, { requestId: rid(), reservationId: res.id, approve: false, reason: "عايزينه للعرض" });
    expect((await notes(ainBm.id, "borrow.stays")).at(-1)?.bodyAr).toContain("عايزينه للعرض");
    expect((await unitStates(shown)).every((u) => u.commitment === "FREE" && u.status === "ON_DISPLAY")).toBe(true);
    const auto = await autoRequests(c.contractId);
    expect(totalQty(auto)).toBe(3);
    expect((await notes(bm.id, "borrow.released")).at(-1)?.bodyAr).toContain("اتبعتت للمصنع");
  });

  it("an unanswered borrow expires like any hold; cancelling it tells the showroom and the CEO", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const ain = await loc("AIN");
    await addUnits(v.skus["سرير"]!.id, "AIN", 2, "ON_DISPLAY");
    const line = { variantId: v.variant.id, kind: "SET" as const, qty: 1, borrowFrom: ain.id };
    const a = await createContractRequest(sales, { requestId: rid(), contractNumber: number("BEX"), ...customer, lines: [line] });
    const ra = await prisma.reservation.findFirstOrThrow({ where: { contractId: a.contractId } });
    await prisma.reservation.update({ where: { id: ra.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    await expireHolds(bm);
    expect((await prisma.reservation.findUniqueOrThrow({ where: { id: ra.id } })).status).toBe("EXPIRED");
    // Sales' contract was never approved by the branch manager → nothing sent to the factory.
    expect(await autoRequests(a.contractId)).toHaveLength(0);

    const b = await createContractRequest(sales, { requestId: rid(), contractNumber: number("BCN"), ...customer, lines: [line] });
    const rb = await prisma.reservation.findFirstOrThrow({ where: { contractId: b.contractId } });
    await cancelReservation(sales, { requestId: rid(), reservationId: rb.id });
    expect((await notes(ainBm.id, "borrow.cancelled")).length).toBeGreaterThan(0);
    expect((await notes(ceo.id, "borrow.cancelled")).length).toBeGreaterThan(0);
  });
});

describe("shortages go to the factory on approval (owner 2026-12-17)", () => {
  it("sales: held + short → nothing until the manager approves; then one automatic request for the missing pieces", async () => {
    const v = await makeVariant([["سرير", 1], ["كومود", 2]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("SH"), ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    expect(c).toMatchObject({ held: 1, short: 2 });
    expect(await autoRequests(c.contractId)).toHaveLength(0);
    await decideReservation(bm, { requestId: rid(), reservationId: c.reservationId!, approve: true });
    const auto = await autoRequests(c.contractId);
    expect(auto).toHaveLength(1);
    expect(auto[0]).toMatchObject({ purpose: "CONTRACT", attachmentId: null, status: "NEW" });
    expect(totalQty(auto)).toBe(2);
    expect((await reqStatus(c.contractId)).every((r) => r.qtyShort === 0)).toBe(true);
    expect((await notes(wood.id, "production.new")).at(-1)?.bodyAr).toContain(c.contractNumber);
  });

  it("manager's own contract goes at once; a sales contract with nothing held waits for 'ابعت النواقص للمصنع'", async () => {
    const v = await makeVariant([["سرير", 1]]);
    const m = await createContractRequest(bm, { requestId: rid(), contractNumber: number("SHM"), ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 2 }] });
    expect(m.factoryRequests).toBe(1);
    expect(totalQty(await autoRequests(m.contractId))).toBe(2);

    const s = await createContractRequest(sales, { requestId: rid(), contractNumber: number("SHS"), ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    expect(s).toMatchObject({ held: 0, short: 1, reservationId: null });
    expect(await autoRequests(s.contractId)).toHaveLength(0);
    expect((await inboxItems(bm.id, (await loc("MAD")).id)).shortages.map((x) => x.contract_id)).toContain(s.contractId);
    await expect(sendContractShortages(sales, { requestId: rid(), contractId: s.contractId })).rejects.toThrow();
    await expect(sendContractShortages(ainBm, { requestId: rid(), contractId: s.contractId })).rejects.toThrow(/فرعك/);
    expect(await sendContractShortages(bm, { requestId: rid(), contractId: s.contractId })).toEqual({ requests: 1 });
    await expect(sendContractShortages(bm, { requestId: rid(), contractId: s.contractId })).rejects.toThrow(/مفيش نواقص/);
    expect((await inboxItems(bm.id, (await loc("MAD")).id)).shortages.map((x) => x.contract_id)).not.toContain(s.contractId);
  });
});

describe("نواقص مخزون (owner 2026-12-17)", () => {
  it("restockPlan: sets = the most-present piece; missing = what each lacks minus what is already ordered", () => {
    expect(restockPlan([{ qtyPerSet: 1, free: 1, open: 0 }, { qtyPerSet: 1, free: 2, open: 0 }, { qtyPerSet: 2, free: 4, open: 0 }])).toMatchObject({ sets: 2, fullNow: 1, missing: [1, 0, 0] });
    expect(restockPlan([{ qtyPerSet: 1, free: 2, open: 0 }, { qtyPerSet: 2, free: 3, open: 1 }])).toMatchObject({ sets: 2, fullNow: 1, missing: [0, 0] });
    expect(restockPlan([{ qtyPerSet: 1, free: 0, open: 0 }, { qtyPerSet: 2, free: 0, open: 0 }])).toMatchObject({ sets: 0, fullNow: 0, missing: [0, 0] });
  });

  it("restockPlan with a stock target (owner 2026-12-21): tops up to the target, whole sets + loose pieces", () => {
    // Owner's example: target 3, one full set + one set without its nightstand → 1 whole set + كومودينو × 1.
    const pieces = [{ qtyPerSet: 1, free: 2, open: 0 }, { qtyPerSet: 2, free: 2, open: 0 }];
    expect(restockPlan(pieces, 3)).toEqual({ sets: 3, fullNow: 1, missing: [1, 4], wholeSets: 1, extra: [0, 2] });
    // Nothing at all: the whole target, as sets.
    expect(restockPlan([{ qtyPerSet: 1, free: 0, open: 0 }, { qtyPerSet: 1, free: 0, open: 0 }], 2)).toEqual({ sets: 2, fullNow: 0, missing: [2, 2], wholeSets: 2, extra: [0, 0] });
    // Already ordered counts; above the target nothing is missing; a broken set still completes above it.
    expect(restockPlan([{ qtyPerSet: 1, free: 1, open: 1 }], 2).missing).toEqual([0]);
    expect(restockPlan([{ qtyPerSet: 1, free: 5, open: 0 }], 2).missing).toEqual([0]);
    expect(restockPlan([{ qtyPerSet: 1, free: 4, open: 0 }, { qtyPerSet: 1, free: 3, open: 0 }], 2)).toMatchObject({ sets: 4, missing: [0, 1], wholeSets: 0 });
  });

  it("each model's own target wins over the setting; only the CEO / ADMIN set it, audited", async () => {
    const v = await makeVariant([["سرير", 1], ["دولاب", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    await addUnits(v.skus["دولاب"]!.id, "WH1", 1);
    const woodId = (await division("WOOD")).id;
    const level = async () => (await stockLevels(woodId)).find((r) => r.variantId === v.variant.id)!;
    await withSetting("lowStockSets", 2, async () => {
      expect(await level()).toMatchObject({ fullNow: 1, target: 2, ownTarget: false, wholeSets: 1, missing: 2 });
      await expect(setStockTarget(wood, { requestId: rid(), variantId: v.variant.id, target: 4 })).rejects.toThrow(/التنفيذي والأدمن/);
      await setStockTarget(ceo, { requestId: rid(), variantId: v.variant.id, target: 4 });
      expect(await level()).toMatchObject({ target: 4, ownTarget: true, wholeSets: 3, missing: 6 });
      await setStockTarget(ceo, { requestId: rid(), variantId: v.variant.id, target: 1 });
      expect(await level()).toMatchObject({ target: 1, missing: 0 });
      expect((await restockNeeds(woodId)).some((r) => r.variantId === v.variant.id)).toBe(false);
      await setStockTarget(ceo, { requestId: rid(), variantId: v.variant.id, target: null });
      expect(await level()).toMatchObject({ target: 2, ownTarget: false });
    });
    const rows = await prisma.auditLog.findMany({ where: { action: "stock.target", entityId: v.variant.id }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.after)).toEqual([{ stockTargetSets: 4 }, { stockTargetSets: 1 }, { stockTargetSets: null }]);
  });

  it("a piece sold out of a warehouse set shows for its division; 'صنّع' opens a STOCK request once", async () => {
    const v = await makeVariant([["سرير", 1], ["دولاب", 1], ["كومود", 2]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 2);
    await addUnits(v.skus["دولاب"]!.id, "WH1", 1); // one wardrobe left the second set
    await addUnits(v.skus["كومود"]!.id, "WH1", 4);
    const woodId = (await division("WOOD")).id;

    const row = (await restockNeeds(woodId)).find((r) => r.variantId === v.variant.id);
    expect(row).toMatchObject({ sets: 2, fullNow: 1, missing: 1 });
    expect(row!.pieces.find((p) => p.pieceSkuId === v.skus["دولاب"]!.id)?.missing).toBe(1);
    expect((await restockNeeds((await division("UPH")).id)).some((r) => r.variantId === v.variant.id)).toBe(false);

    await expect(createRestockRequest(uph, { requestId: rid(), variantId: v.variant.id })).rejects.toThrow(/القسم التاني/);
    await expect(createRestockRequest(bm, { requestId: rid(), variantId: v.variant.id })).rejects.toThrow();
    const pr = await createRestockRequest(wood, { requestId: rid(), variantId: v.variant.id });
    const saved = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id }, include: { lines: true } });
    expect(saved).toMatchObject({ purpose: "STOCK", isRestock: true, destinationLocationId: (await loc("WH1")).id, divisionId: woodId });
    expect(saved.lines.map((l) => [l.pieceSkuId, l.qty])).toEqual([[v.skus["دولاب"]!.id, 1]]);

    // Ordered → no longer listed, and a second press finds nothing (also for the division-less manager).
    expect((await restockNeeds(woodId)).some((r) => r.variantId === v.variant.id)).toBe(false);
    await expect(createRestockRequest(chief, { requestId: rid(), variantId: v.variant.id })).rejects.toThrow(/اتطلبت قبل كده/);
  });

  it("custom colours are made to order and never listed", async () => {
    const v = await makeVariant([["سرير", 1], ["دولاب", 1]]);
    await prisma.finish.update({ where: { id: v.finish.id }, data: { code: `C-${v.finish.code}` } });
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    expect((await restockNeeds(null)).some((r) => r.variantId === v.variant.id)).toBe(false);
  });
});

describe("acting as someone else is recorded with the real person (owner 2026-12-17)", () => {
  it("the CEO acting as a branch manager: the audit row is the manager's, with the CEO in acting_user_id", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const c = await createContractRequest(sales, { requestId: rid(), contractNumber: number("ACT"), ...customer, lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }] });
    const asBm: Actor = { ...bm, realId: ceo.id };
    await decideReservation(asBm, { requestId: rid(), reservationId: c.reservationId!, approve: true });
    const row = await prisma.auditLog.findFirstOrThrow({ where: { action: "reservation.approve", entityId: c.reservationId! } });
    expect(row).toMatchObject({ userId: bm.id, actingUserId: ceo.id });
    const plain = await prisma.auditLog.findFirstOrThrow({ where: { action: "contract.request", entityId: c.contractId } });
    expect(plain.actingUserId).toBeNull();
  });
});
