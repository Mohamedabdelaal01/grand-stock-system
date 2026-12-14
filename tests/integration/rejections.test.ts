import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { advanceProduction, createProductionRequest, receiveProduction } from "@/domain/production/service";
import { authorizeAttachment, sniffImage, uploadPhoto } from "@/domain/production/attachments";
import { listRejections, qualitySummary } from "@/domain/queries/quality";
import { getProduction } from "@/domain/queries/production";
import { loc, makePdf, makeUser, makeVariant, reqStatus, rid, inDays } from "../helpers/fixtures";

let sales: Actor, manager: Actor, otherManager: Actor, otherSales: Actor, factory: Actor, wh: Actor, ceo: Actor;

// Smallest valid headers for each accepted type.
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(60, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(60, 2)]);
const WEBP = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(60, 3)]);

beforeAll(async () => {
  sales = await makeUser("SALES", "ALX");
  otherSales = await makeUser("SALES", "ALX");
  manager = await makeUser("BRANCH_MANAGER", "ALX");
  otherManager = await makeUser("BRANCH_MANAGER", "AIN");
  factory = await makeUser("FACTORY_MANAGER");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
  ceo = await makeUser("CEO");
});

/** A contract short of 2 كومود with a READY production request for them. */
async function readyRequest(qty = 2) {
  const v = await makeVariant([["كومود", qty]]);
  const c = await createContractRequest(sales, { promisedDeliveryDate: inDays(30),
    requestId: rid(), contractNumber: `Q-${Date.now()}-${Math.floor(Math.random() * 1e4)}`, customerName: "عميل", customerPhone: "01012345678",
    lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
  });
  const [r] = await reqStatus(c.contractId);
  const pdf = await makePdf(manager.id);
  const pr = await createProductionRequest(manager, {
    requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: v.variant.id, attachmentId: pdf.id,
    lines: [{ pieceSkuId: v.skus["كومود"]!.id, qty, requirementId: r!.requirementId }],
  });
  await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) });
  await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
  const line = await prisma.productionRequestLine.findFirstOrThrow({ where: { requestId: pr.id } });
  return { v, c, pr, line, wh1: await loc("WH1") };
}

describe("B: rejecting defective pieces at production receipt", () => {
  it("good 1 + rejected 1 → 1 reserved, 1 rejection, back to IN_PROGRESS, rework_count 1, notifications, contract shows 1 in production", async () => {
    const { c, pr, line, wh1 } = await readyRequest(2);
    const photo = await uploadPhoto(wh, "REJECTION_PHOTO", { name: "cut.jpg", bytes: JPEG });
    const res = await receiveProduction(wh, {
      requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id,
      lines: [{ lineId: line.id, qty: 1, rejectedQty: 1, reason: "BROKEN_OR_SCRATCHED", note: "خدش في الوش", photoIds: [photo.id] }],
    });
    expect(res).toMatchObject({ rejected: 1, status: "IN_PROGRESS", complete: false });
    expect(res.units).toHaveLength(1);

    const after = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(after.status).toBe("IN_PROGRESS");
    expect(after.reworkCount).toBe(1);
    expect(after.readyAt).toBeNull();

    const rejections = await prisma.productionRejection.findMany({ where: { requestLineId: line.id } });
    expect(rejections).toHaveLength(1);
    expect(rejections[0]).toMatchObject({ qty: 1, reason: "BROKEN_OR_SCRATCHED", note: "خدش في الوش", createdBy: wh.id });
    const link = await prisma.entityAttachment.findFirstOrThrow({ where: { entityId: rejections[0]!.id } });
    expect(link).toMatchObject({ attachmentId: photo.id, entityType: "production_rejection" });
    expect((await prisma.attachment.findUniqueOrThrow({ where: { id: photo.id } })).linked).toBe(true);

    const [rs] = await reqStatus(c.contractId);
    expect(rs).toMatchObject({ qtyReserved: 1, qtyInProduction: 1, qtyShort: 0 });

    const notes = await prisma.notification.findMany({ where: { type: "production.rejected", link: `/production/${pr.id}` } });
    const toFactory = notes.find((n) => n.userId === factory.id);
    expect(toFactory?.titleAr).toMatch(/^اترفض 1 كومود من طلب PRQ-\d{4}-\d{6} — السبب: كسر أو خدش$/);
    expect(notes.some((n) => n.userId === manager.id)).toBe(true);
    expect(notes.some((n) => n.userId === sales.id)).toBe(true);

    const audit = await prisma.auditLog.findFirst({ where: { action: "production.rework", entityId: pr.id } });
    expect(audit).toBeTruthy();

    // History is visible to the requesting branch and the contract's salesperson, read-only.
    expect((await getProduction(manager, pr.id)).rejections).toHaveLength(1);
    expect((await getProduction(sales, pr.id)).rejections[0]!.photoIds).toEqual([photo.id]);

    // Factory makes it again → READY → warehouse receives the rest → RECEIVED.
    await advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "READY" });
    const last = await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect(last).toMatchObject({ complete: true, status: "RECEIVED", rejected: 0 });
    const [rs2] = await reqStatus(c.contractId);
    expect(rs2).toMatchObject({ qtyReserved: 2, qtyInProduction: 0, qtyShort: 0 });
  });

  it("a partial receipt without rejections stays READY", async () => {
    const { pr, line, wh1 } = await readyRequest(2);
    const res = await receiveProduction(wh, { requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id, lines: [{ lineId: line.id, qty: 1 }] });
    expect(res.status).toBe("READY");
    const after = await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } });
    expect(after).toMatchObject({ status: "READY", reworkCount: 0 });
  });

  it("rejecting everything creates no units and no reservation", async () => {
    const { c, pr, line, wh1 } = await readyRequest(1);
    const res = await receiveProduction(wh, {
      requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id,
      lines: [{ lineId: line.id, qty: 0, rejectedQty: 1, reason: "OTHER", note: "الدرج مش بيقفل" }],
    });
    expect(res).toMatchObject({ units: [], reservationId: null, status: "IN_PROGRESS" });
    expect(await prisma.reservation.count({ where: { contractId: c.contractId, source: "PRODUCTION_RECEIPT" } })).toBe(0);
  });

  it("over-quantity, a missing reason and OTHER without a note are refused in Arabic", async () => {
    const { pr, line, wh1 } = await readyRequest(2);
    const base = { productionRequestId: pr.id, warehouseId: wh1.id };
    await expect(
      receiveProduction(wh, { ...base, requestId: rid(), lines: [{ lineId: line.id, qty: 2, rejectedQty: 1, reason: "WRONG_SIZE" }] }),
    ).rejects.toThrow("السليم والمرفوض مع بعض أكتر من الباقي (2) في كومود");
    await expect(receiveProduction(wh, { ...base, requestId: rid(), lines: [{ lineId: line.id, qty: 1, rejectedQty: 1 }] })).rejects.toThrow(
      /اختار سبب الرفض/,
    );
    await expect(
      receiveProduction(wh, { ...base, requestId: rid(), lines: [{ lineId: line.id, qty: 1, rejectedQty: 1, reason: "OTHER" }] }),
    ).rejects.toThrow(/اكتب السبب/);
    expect(await prisma.productionRejection.count({ where: { requestLineId: line.id } })).toBe(0);
    expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe("READY");
  });

  it("READY → IN_PROGRESS is refused outside the receipt service", async () => {
    const { pr } = await readyRequest(1);
    await expect(advanceProduction(factory, { requestId: rid(), productionRequestId: pr.id, to: "IN_PROGRESS", expectedReadyDate: inDays(7) })).rejects.toThrow(
      /مش ممكن طلب التصنيع تتحول من "جاهز للاستلام" لـ "تحت التصنيع"/,
    );
  });

  it("photos: only JPEG/PNG/WebP by magic bytes, ≤ 10 MB, uploader-only; cross-branch download → 403", async () => {
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(WEBP)).toBe("image/webp");
    await expect(uploadPhoto(wh, "REJECTION_PHOTO", { name: "x.jpg", bytes: Buffer.from("%PDF-1.4 not an image") })).rejects.toThrow(/JPG أو PNG أو WebP/);
    const big = Buffer.concat([JPEG, Buffer.alloc(10 * 1024 * 1024)]);
    await expect(uploadPhoto(wh, "REJECTION_PHOTO", { name: "big.jpg", bytes: big })).rejects.toThrow(/أكبر من 10 ميجا/);
    await expect(uploadPhoto(manager, "REJECTION_PHOTO", { name: "x.png", bytes: PNG })).rejects.toMatchObject({ status: 403 });

    const { pr, line, wh1 } = await readyRequest(2);
    const photo = await uploadPhoto(wh, "REJECTION_PHOTO", { name: "w.webp", bytes: WEBP });
    // Before it is linked only the uploader can open it.
    await expect(authorizeAttachment(manager, photo.id)).rejects.toMatchObject({ status: 403 });
    await receiveProduction(wh, {
      requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id,
      lines: [{ lineId: line.id, qty: 1, rejectedQty: 1, reason: "MANUFACTURING_DEFECT", photoIds: [photo.id] }],
    });
    for (const ok of [manager, sales, factory, wh, ceo]) await expect(authorizeAttachment(ok, photo.id)).resolves.toMatchObject({ id: photo.id });
    await expect(authorizeAttachment(otherManager, photo.id)).rejects.toMatchObject({ status: 403 });
    await expect(authorizeAttachment(otherSales, photo.id)).rejects.toMatchObject({ status: 403 });

    // A linked photo can't be reused for another rejection.
    const again = await readyRequest(1);
    await expect(
      receiveProduction(wh, {
        requestId: rid(), productionRequestId: again.pr.id, warehouseId: wh1.id,
        lines: [{ lineId: again.line.id, qty: 0, rejectedQty: 1, reason: "WRONG_FINISH", photoIds: [photo.id] }],
      }),
    ).rejects.toThrow(/مربوطة بحاجة تانية/);
  });

  it("CEO quality card: this month by reason and by model, with drill-down; refused for branch roles", async () => {
    const { v, pr, line, wh1 } = await readyRequest(2);
    await receiveProduction(wh, {
      requestId: rid(), productionRequestId: pr.id, warehouseId: wh1.id,
      lines: [{ lineId: line.id, qty: 0, rejectedQty: 2, reason: "WRONG_SIZE" }],
    });
    const s = await qualitySummary(ceo);
    expect(s.total).toBeGreaterThanOrEqual(2);
    expect(s.byReason.find((r) => r.reason === "WRONG_SIZE")?.qty).toBeGreaterThanOrEqual(2);
    expect(s.byModel.find((m) => m.modelId === v.model.id)?.qty).toBe(2);
    const drill = await listRejections(ceo, { modelId: v.model.id });
    expect(drill).toHaveLength(1);
    expect(drill[0]).toMatchObject({ qty: 2, reasonAr: "مقاس غلط", requestCode: expect.stringMatching(/^PRQ-/) });
    expect(JSON.stringify(drill)).not.toContain("01012345678");
    expect(await listRejections(factory, { reason: "WRONG_SIZE" })).not.toHaveLength(0);
    await expect(qualitySummary(manager)).rejects.toMatchObject({ status: 403 });
    await expect(qualitySummary(sales)).rejects.toMatchObject({ status: 403 });
  });
});
