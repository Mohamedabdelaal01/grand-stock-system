import { beforeAll, describe, expect, it } from "vitest";
import { prisma, withTx } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { deliverScan } from "@/domain/contracts/delivery";
import { createProductionRequest } from "@/domain/production/service";
import { authorizeAttachment, uploadPhoto } from "@/domain/production/attachments";
import { checkReturnScan, decideReturn, fillShortageFromStock, recordReturn } from "@/domain/returns/service";
import { getReturn, listReturns, returnsSummary } from "@/domain/queries/returns";
import { getContract } from "@/domain/queries/contracts";
import { inboxItems } from "@/domain/queries/inbox";
import { lockUnit, moveUnit } from "@/domain/stock/movements";
import { planTransition } from "@/domain/stock/state";
import { addUnits, loc, makePdf, makeUser, makeVariant, reqStatus, rid, unitStates, inDays } from "../helpers/fixtures";

let bm: Actor, sales: Actor, otherBm: Actor, otherSales: Actor, wh: Actor, factory: Actor, ceo: Actor;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 7)]);

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "MAD");
  sales = await makeUser("SALES", "MAD");
  otherBm = await makeUser("BRANCH_MANAGER", "HLW");
  otherSales = await makeUser("SALES", "HLW");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  factory = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
});

/** A contract (by a salesperson, approved by the manager) for `qty` كومود, fully delivered by the warehouse. */
async function deliveredContract(qty = 1, by: Actor = sales, manager: Actor = bm) {
  const v = await makeVariant([["كومود", 1]]);
  const units = await addUnits(v.skus["كومود"]!.id, "WH1", qty);
  const c = await createContractRequest(manager, { promisedDeliveryDate: inDays(30),
    requestId: rid(), contractNumber: `R-${Date.now()}-${Math.floor(Math.random() * 1e5)}`, customerName: "عميل المرتجع", customerPhone: "01012345678",
    lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["كومود"]!.id, qty }],
  });
  // Hand the contract to the salesperson so "his contract" checks are meaningful.
  if (by.id !== manager.id) await prisma.contract.update({ where: { id: c.contractId }, data: { salesUserId: by.id } });
  const serials = (await unitStates(units)).map((u) => u.serial);
  for (const s of serials) await deliverScan(wh, { requestId: rid(), contractId: c.contractId, scan: s });
  return { v, c, units, serials };
}

describe("C: customer returns", () => {
  it("good return → IN_STOCK + FREE at the warehouse, CUSTOMER_RETURN movement, PENDING_DECISION, requirement unchanged, R8 offer sent", async () => {
    const { v, c, units, serials } = await deliveredContract(1);
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");

    // Another contract of the branch is short of the same piece with a NEW production request.
    const other = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
      requestId: rid(), contractNumber: `RO-${Date.now()}`, customerName: "عميل تاني", customerPhone: "01012345678",
      lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["كومود"]!.id, qty: 1 }],
    });
    const [short] = await reqStatus(other.contractId);
    const pr = await createProductionRequest(bm, {
      requestId: rid(), purpose: "CONTRACT", contractId: other.contractId, variantId: v.variant.id, attachmentId: (await makePdf(bm.id)).id,
      lines: [{ pieceSkuId: v.skus["كومود"]!.id, qty: 1, requirementId: short!.requirementId }],
    });

    expect(await checkReturnScan(wh, { contractId: c.contractId, scan: serials[0]! })).toMatchObject({ unitId: units[0], serial: serials[0] });
    const photo = await uploadPhoto(wh, "RETURN_PHOTO", { name: "r.jpg", bytes: JPEG });
    const res = await recordReturn(wh, {
      requestId: rid(), contractId: c.contractId,
      items: [{ scan: serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND", photoIds: [photo.id] }],
    });
    expect(res.code).toMatch(/^RET-\d{4}-\d{6}$/);

    const [u] = await unitStates(units);
    const wh1 = await loc("WH1");
    expect(u).toMatchObject({ status: "IN_STOCK", commitment: "FREE", locationId: wh1.id });
    const move = await prisma.stockMovement.findFirstOrThrow({ where: { unitId: units[0]!, type: "CUSTOMER_RETURN" } });
    expect(move).toMatchObject({ fromStatus: "DELIVERED", toStatus: "IN_STOCK", toCommitment: "FREE", refType: "customer_return", refId: res.returnId });

    const ret = await prisma.customerReturn.findUniqueOrThrow({ where: { id: res.returnId }, include: { items: true } });
    expect(ret).toMatchObject({ status: "PENDING_DECISION", receivedLocationId: wh1.id, recordedBy: wh.id });
    expect(ret.items[0]).toMatchObject({ condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND" });

    const [rs] = await reqStatus(c.contractId);
    expect(rs).toMatchObject({ qtyRequired: 1, qtyDelivered: 1, qtyShort: 0 });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");

    // Contract shows "مرتجع — مستني قرار"; the manager's inbox lists it.
    const view = await getContract(bm, c.contractId);
    expect(view.pieces[0]!.segments).toEqual([{ kind: "returned", qty: 1 }]);
    expect((await inboxItems(bm.id, bm.locationId!)).returns.map((r) => r.id)).toContain(res.returnId);

    const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id } });
    const offer = await prisma.scheduledOffer.findFirst({ where: { unitId: units[0]!, requestLineId: line.id } });
    expect(offer).toBeTruthy();

    const notes = await prisma.notification.findMany({ where: { type: { startsWith: "return." } , link: { in: [`/returns/${res.returnId}`, `/contracts/${c.contractId}`] } } });
    expect(notes.some((n) => n.userId === bm.id && n.type === "return.pending")).toBe(true);
    expect(notes.some((n) => n.userId === sales.id && n.type === "return.recorded")).toBe(true);
    // Not a manufacturing defect → the factory isn't told.
    expect(await prisma.notification.count({ where: { userId: factory.id, type: "return.defect", bodyAr: { contains: res.code } } })).toBe(0);

    // Same unit can't come back twice.
    await expect(recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "OTHER", note: "تاني" }] })).rejects.toThrow(
      /ما اتسلّمتش لسه/,
    );
  });

  it("damaged return → DAMAGED; a manufacturing defect tells the factory without customer data", async () => {
    const { c, units, serials } = await deliveredContract(1);
    const res = await recordReturn(bm, {
      requestId: rid(), contractId: c.contractId,
      items: [{ scan: serials[0]!, condition: "DAMAGED", reason: "MANUFACTURING_DEFECT", note: "الضلفة مايلة" }],
    });
    const [u] = await unitStates(units);
    const mad = await loc("MAD");
    expect(u).toMatchObject({ status: "DAMAGED", commitment: "FREE", locationId: mad.id });
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: factory.id, type: "return.defect", bodyAr: { contains: res.code } } });
    expect(`${note.titleAr} ${note.bodyAr}`).not.toContain("عميل المرتجع");
    expect(`${note.titleAr} ${note.bodyAr}`).not.toContain(c.contractNumber);

    const seen = await getReturn(factory, res.returnId);
    expect(seen.contract).toBeNull();
    expect(JSON.stringify(seen)).not.toContain("01012345678");
    expect((await listReturns(factory, { reason: "MANUFACTURING_DEFECT" })).map((r) => r.id)).toContain(res.returnId);
  });

  it("wrong contract, undelivered or unknown units are refused with the right message", async () => {
    const a = await deliveredContract(1);
    const b = await deliveredContract(1);
    await expect(checkReturnScan(wh, { contractId: a.c.contractId, scan: b.serials[0]! })).rejects.toThrow("القطعة دي اتسلّمت على عقد تاني");
    const [free] = await addUnits(a.v.skus["كومود"]!.id, "WH1", 1);
    const [freeUnit] = await unitStates([free!]);
    await expect(checkReturnScan(wh, { contractId: a.c.contractId, scan: freeUnit!.serial })).rejects.toThrow("القطعة دي ما اتسلّمتش لسه");
    await expect(checkReturnScan(wh, { contractId: a.c.contractId, scan: "U-999999" })).rejects.toThrow("الملصق ده مش متسجّل");
    await expect(
      recordReturn(wh, { requestId: rid(), contractId: a.c.contractId, items: [{ scan: b.serials[0]!, condition: "GOOD", reason: "SIZE_NOT_SUITABLE" }] }),
    ).rejects.toThrow(/اتسلّمت على عقد تاني/);
    expect(await prisma.customerReturn.count({ where: { contractId: a.c.contractId } })).toBe(0);
    await expect(
      recordReturn(wh, { requestId: rid(), contractId: a.c.contractId, items: [{ scan: a.serials[0]!, condition: "GOOD", reason: "OTHER" }] }),
    ).rejects.toThrow(/اكتب السبب/);
  });

  it("REPLACEMENT on a DELIVERED contract → OPEN and short; 'سكّن من المخزون' reserves; a lost race says it was taken", async () => {
    const { v, c, serials } = await deliveredContract(1);
    const ret = await recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "DAMAGED", reason: "TRANSPORT_OR_INSTALL_DAMAGE" }] });
    await expect(decideReturn(bm, { requestId: rid(), returnId: ret.returnId, decision: "REPLACEMENT", note: "" })).rejects.toThrow(/اكتب السبب/);
    const d = await decideReturn(bm, { requestId: rid(), returnId: ret.returnId, decision: "REPLACEMENT", note: "العميل عايز واحدة سليمة" });
    expect(d).toMatchObject({ status: "DECIDED", contractStatus: "OPEN" });
    const contract = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
    expect(contract).toMatchObject({ status: "OPEN", deliveredAt: null });
    const [rs] = await reqStatus(c.contractId);
    expect(rs).toMatchObject({ qtyRequired: 1, qtyDelivered: 0, qtyShort: 1 });
    await expect(decideReturn(bm, { requestId: rid(), returnId: ret.returnId, decision: "NO_REPLACEMENT", note: "تاني" })).rejects.toThrow(/اتاخد فيه قرار/);
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "return.decided" } })).toBeGreaterThan(0);

    // No free unit yet → "taken".
    await expect(fillShortageFromStock(bm, { requestId: rid(), contractId: c.contractId, requirementId: rs!.requirementId })).rejects.toThrow("القطعة اتمسكت لطلب تاني");
    const [spare] = await addUnits(v.skus["كومود"]!.id, "WH1", 1);
    // Display pieces are used only when asked.
    await addUnits(v.skus["كومود"]!.id, "MAD", 1, "ON_DISPLAY");
    const filled = await fillShortageFromStock(bm, { requestId: rid(), contractId: c.contractId, requirementId: rs!.requirementId });
    expect(filled).toMatchObject({ reserved: 1, stillShort: 0 });
    const [u] = await unitStates([spare!]);
    expect(u!.commitment).toBe("RESERVED");
    const res = await prisma.reservation.findUniqueOrThrow({ where: { id: filled.reservationId } });
    expect(res).toMatchObject({ source: "MANAGER_DIRECT", status: "APPROVED" });
    const [after] = await reqStatus(c.contractId);
    expect(after).toMatchObject({ qtyReserved: 1, qtyShort: 0 });
    await expect(fillShortageFromStock(bm, { requestId: rid(), contractId: c.contractId, requirementId: rs!.requirementId })).rejects.toThrow(/مش ناقصة/);
    await expect(fillShortageFromStock(sales, { requestId: rid(), contractId: c.contractId, requirementId: rs!.requirementId })).rejects.toMatchObject({ status: 403 });

    // Deliver the replacement → DELIVERED again.
    await deliverScan(wh, { requestId: rid(), contractId: c.contractId, scan: u!.serial });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
  });

  it("NO_REPLACEMENT → qty_required reduced, contract DELIVERED", async () => {
    const { c, serials } = await deliveredContract(2);
    const ret = await recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[1]!, condition: "GOOD", reason: "SIZE_NOT_SUITABLE" }] });
    const d = await decideReturn(bm, { requestId: rid(), returnId: ret.returnId, decision: "NO_REPLACEMENT", note: "العميل مش عايزها" });
    expect(d.contractStatus).toBe("DELIVERED");
    const [rs] = await reqStatus(c.contractId);
    expect(rs).toMatchObject({ qtyRequired: 1, qtyDelivered: 1, qtyShort: 0 });
    const row = await prisma.customerReturn.findUniqueOrThrow({ where: { id: ret.returnId } });
    expect(row).toMatchObject({ status: "DECIDED", decision: "NO_REPLACEMENT", decidedBy: bm.id, decisionNote: "العميل مش عايزها" });
    expect(row.decidedAt).toBeTruthy();

    // A single-piece requirement can drop to zero.
    const one = await deliveredContract(1);
    const r1 = await recordReturn(wh, { requestId: rid(), contractId: one.c.contractId, items: [{ scan: one.serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND" }] });
    await decideReturn(bm, { requestId: rid(), returnId: r1.returnId, decision: "NO_REPLACEMENT", note: "استرجع فلوسه" });
    const [z] = await reqStatus(one.c.contractId);
    expect(z).toMatchObject({ qtyRequired: 0, qtyDelivered: 0, qtyShort: 0 });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: one.c.contractId } })).status).toBe("DELIVERED");
  });

  it("permissions: cross-branch decide/record → 403; sales and counter can't record; photos follow the return", async () => {
    const { c, serials } = await deliveredContract(1);
    await expect(
      recordReturn(otherBm, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND" }] }),
    ).rejects.toMatchObject({ status: 403 });
    await expect(
      recordReturn(sales, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND" }] }),
    ).rejects.toMatchObject({ status: 403 });
    const photo = await uploadPhoto(wh, "RETURN_PHOTO", { name: "p.jpg", bytes: JPEG });
    const ret = await recordReturn(wh, {
      requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND", photoIds: [photo.id] }],
    });
    await expect(decideReturn(otherBm, { requestId: rid(), returnId: ret.returnId, decision: "REPLACEMENT", note: "مش فرعي" })).rejects.toMatchObject({ status: 403 });
    await expect(decideReturn(wh, { requestId: rid(), returnId: ret.returnId, decision: "REPLACEMENT", note: "مخزن" })).rejects.toMatchObject({ status: 403 });

    for (const ok of [bm, sales, wh, ceo]) await expect(authorizeAttachment(ok, photo.id)).resolves.toBeTruthy();
    for (const no of [otherBm, otherSales, factory]) await expect(authorizeAttachment(no, photo.id)).rejects.toMatchObject({ status: 403 });
    await expect(getReturn(otherBm, ret.returnId)).rejects.toMatchObject({ status: 404 });
    await expect(getReturn(otherSales, ret.returnId)).rejects.toMatchObject({ status: 404 });
    await expect(getReturn(factory, ret.returnId)).rejects.toMatchObject({ status: 404 });
  });

  it("DELIVERED → IN_STOCK / DAMAGED is refused outside the return service", async () => {
    const { units } = await deliveredContract(1);
    await withTx(async (tx) => {
      const u = await lockUnit(tx, units[0]!);
      expect(u.status).toBe("DELIVERED");
      for (const t of ["REPAIRED", "DISPLAY_OFF", "COUNT_ADJUST_FOUND", "RELEASE", "TRANSFER_RECEIVE"] as const) {
        await expect(moveUnit(tx, wh, { ...u }, t, { toStatus: "IN_STOCK" })).rejects.toThrow();
      }
    });
    expect(() => planTransition("CUSTOMER_RETURN" as never, { status: "DELIVERED", commitment: "RESERVED", locationId: "x" })).toThrow();
    const [after] = await unitStates(units);
    expect(after!.status).toBe("DELIVERED");
  });

  it("CEO returns card: this month by reason and model, share of delivered pieces, pending decisions", async () => {
    const { v, c, serials } = await deliveredContract(2);
    await recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "SIZE_NOT_SUITABLE" }] });
    const s = await returnsSummary(ceo);
    expect(s.total).toBeGreaterThanOrEqual(1);
    expect(s.delivered).toBeGreaterThanOrEqual(2);
    expect(s.share).toBeGreaterThan(0);
    expect(s.pending).toBeGreaterThanOrEqual(1);
    expect(s.byModel.find((m) => m.modelId === v.model.id)?.qty).toBe(1);
    expect(s.byReason.find((r) => r.reason === "SIZE_NOT_SUITABLE")?.qty).toBeGreaterThanOrEqual(1);
    expect((await listReturns(ceo, { modelId: v.model.id, month: true })).length).toBe(1);
    await expect(returnsSummary(bm)).rejects.toMatchObject({ status: 403 });
  });
});
