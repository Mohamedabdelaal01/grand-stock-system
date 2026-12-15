import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { cancelContract, createContractRequest, decideReservation } from "@/domain/contracts/service";
import { createProductionRequest } from "@/domain/production/service";
import { approvePartialDelivery, deliverContract } from "@/domain/contracts/delivery";
import { decideReturn, recordReturn } from "@/domain/returns/service";
import { contractUnits, unitContract } from "@/domain/queries/unit-trail";
import { addUnits, deliverAll, inDays, makePdf, makeUser, makeVariant, reqStatus, rid, unitStates, withSetting } from "../helpers/fixtures";

let bm: Actor, sales: Actor, wh: Actor;

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "AIN");
  sales = await makeUser("SALES", "AIN");
  wh = await makeUser("WAREHOUSE_MANAGER", "WH1");
});

const number = (p: string) => `${p}-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;

describe("which contract a piece belongs to, and cancelling after delivery (owner 2026-12-15)", () => {
  it("delivered pieces stay linked to the contract; everything returned with no replacement → cancelled", async () => {
    const v = await makeVariant([["كومود", 1]]);
    const units = await addUnits(v.skus["كومود"]!.id, "WH1", 2);
    const c = await createContractRequest(bm, {
      promisedDeliveryDate: inDays(30), requestId: rid(), contractNumber: number("TR"), customerName: "أحمد", customerPhone: "01012345678",
      lines: [{ variantId: v.variant.id, kind: "PIECE", pieceSkuId: v.skus["كومود"]!.id, qty: 2 }],
    });
    // Held/reserved: the unit shows its contract.
    expect(await unitContract(units[0]!)).toMatchObject({ contractId: c.contractId, customerName: "أحمد", state: "ACTIVE" });
    await deliverAll(wh, c.contractId);
    const serials = (await unitStates(units)).map((u) => u.serial);

    let trail = await contractUnits(c.contractId);
    expect(trail.map((t) => t.state)).toEqual(["DELIVERED", "DELIVERED"]);
    expect(await unitContract(units[0]!)).toMatchObject({ contractId: c.contractId, state: "DELIVERED" });

    const r1 = await recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[0]!, condition: "GOOD", reason: "CUSTOMER_CHANGED_MIND" }] });
    await decideReturn(bm, { requestId: rid(), returnId: r1.returnId, decision: "NO_REPLACEMENT", note: "العميل لغى" });
    expect((await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).status).toBe("DELIVERED");
    const link = await unitContract(units[0]!);
    expect(link).toMatchObject({ contractId: c.contractId, state: "RETURNED" });
    expect(link!.note).toContain("العميل غيّر رأيه");
    trail = await contractUnits(c.contractId);
    expect(trail.find((t) => t.unitId === units[0])?.state).toBe("RETURNED");
    expect(trail.find((t) => t.unitId === units[1])?.state).toBe("DELIVERED");

    const r2 = await recordReturn(wh, { requestId: rid(), contractId: c.contractId, items: [{ scan: serials[1]!, condition: "DAMAGED", reason: "CUSTOMER_CHANGED_MIND" }] });
    const d = await decideReturn(bm, { requestId: rid(), returnId: r2.returnId, decision: "NO_REPLACEMENT", note: "العميل لغى" });
    expect(d).toMatchObject({ contractStatus: "CANCELLED" });
    expect(await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } })).toMatchObject({ status: "CANCELLED", cancelReason: "العميل رجّع كل القطع" });
  });

  it("part delivered: cancelling closes the contract on what the customer has and frees the rest", async () => {
    await withSetting("partialDeliveryException", true, async () => {
      const sofa = await makeVariant([["كنبة 3", 1]], "انتريهات");
      const night = await makeVariant([["كومود", 1]]);
      const bed = await makeVariant([["سرير", 1]]);
      const [sofaUnit] = await addUnits(sofa.skus["كنبة 3"]!.id, "WH1", 1);
      const [nightUnit] = await addUnits(night.skus["كومود"]!.id, "WH1", 1);
      const c = await createContractRequest(sales, {
        requestId: rid(), contractNumber: number("TP"), customerName: "منى", customerPhone: "01012345678", promisedDeliveryDate: inDays(20),
        lines: [{ variantId: sofa.variant.id, kind: "SET", qty: 1 }, { variantId: night.variant.id, kind: "SET", qty: 1 }, { variantId: bed.variant.id, kind: "SET", qty: 1 }],
      });
      await decideReservation(bm, { requestId: rid(), reservationId: c.reservationId!, approve: true });
      const short = (await reqStatus(c.contractId)).find((x) => x.pieceSkuId === bed.skus["سرير"]!.id)!;
      const pr = await createProductionRequest(bm, {
        requestId: rid(), purpose: "CONTRACT", contractId: c.contractId, variantId: bed.variant.id, attachmentId: (await makePdf(bm.id)).id,
        lines: [{ pieceSkuId: bed.skus["سرير"]!.id, qty: 1, requirementId: short.requirementId }],
      });
      await approvePartialDelivery(bm, { requestId: rid(), contractId: c.contractId, unitIds: [sofaUnit!], reason: "العميل عايز الانتريه الأول" });
      await deliverContract(wh, { requestId: rid(), contractId: c.contractId, unitIds: [sofaUnit!] });

      const res = await cancelContract(bm, { requestId: rid(), contractId: c.contractId, reason: "العميل لغى الباقي" });
      expect(res).toMatchObject({ partly: true, released: 1, productionCancelled: 1 });
      const row = await prisma.contract.findUniqueOrThrow({ where: { id: c.contractId } });
      expect(row).toMatchObject({ status: "DELIVERED", cancelReason: "العميل لغى الباقي" });
      const reqs = await prisma.contractRequirement.findMany({ where: { contractId: c.contractId } });
      expect(reqs.every((r) => r.qtyRequired === r.qtyDelivered)).toBe(true);
      expect((await prisma.productionRequest.findUniqueOrThrow({ where: { id: pr.id } })).status).toBe("CANCELLED");
      expect((await unitStates([nightUnit!]))[0]).toMatchObject({ status: "IN_STOCK", commitment: "FREE" });

      const trail = await contractUnits(c.contractId);
      expect(trail.find((t) => t.unitId === sofaUnit)?.state).toBe("DELIVERED");
      expect(trail.find((t) => t.unitId === nightUnit)?.state).toBe("RELEASED");
      expect(await unitContract(nightUnit!)).toMatchObject({ contractId: c.contractId, state: "RELEASED" });
    });
  });
});
