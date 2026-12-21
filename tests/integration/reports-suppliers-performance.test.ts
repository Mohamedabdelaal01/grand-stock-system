import { describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { availableReports, reportDoc } from "@/domain/reports";
import { reportWorkbook } from "@/domain/reports/excel";
import type { ReportTable } from "@/domain/reports/doc";
import { addDays, cairoToday, dayDate } from "@/domain/contracts/dates";
import { addUnits, deliverAll, inDays, makeUser, makeVariant, rid } from "../helpers/fixtures";

const number = () => `RP-${Date.now()}-${Math.floor(Math.random() * 1e5)}`;
const today = cairoToday();
const daysAgo = (n: number) => new Date(dayDate(addDays(today, -n)).getTime() + 10 * 3_600_000);

async function contract(manager: Actor, variantId: string) {
  const { contractId } = await createContractRequest(manager, {
    requestId: rid(),
    contractNumber: number(),
    customerName: "عميل التقرير",
    customerPhone: "01112345678",
    promisedDeliveryDate: inDays(20),
    lines: [{ variantId, kind: "SET", qty: 1 }],
  });
  return contractId;
}

function table(doc: Awaited<ReturnType<typeof reportDoc>>) {
  return (doc.sections[0]?.items[0] ?? { rows: [] }) as ReportTable;
}

describe("DECISIONS 115: upholstery suppliers report", () => {
  it("counts per supplier: still there, sent, days to send, late vs the customer's day; wood-only managers don't get it", async () => {
    const manager = await makeUser("BRANCH_MANAGER", "ALX");
    const ceo = await makeUser("CEO");
    const supplier = `مورد ${Date.now()}`;
    const { variant } = await makeVariant([["كنبة 3", 1]], "انتريهات");
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push(await contract(manager, variant.id));
    const requests = await prisma.productionRequest.findMany({ where: { contractId: { in: ids } }, orderBy: { createdAt: "asc" } });
    expect(requests).toHaveLength(3);
    // 1: ordered 10 days ago, sent 4 days later, customer's day still ahead → on time.
    await prisma.productionRequest.update({ where: { id: requests[0]!.id }, data: { supplier, status: "READY", supplierOrderedAt: daysAgo(10), readyAt: daysAgo(6) } });
    // 2: ordered 12 days ago, sent 2 days ago, customer's day was 5 days ago → late.
    await prisma.productionRequest.update({ where: { id: requests[1]!.id }, data: { supplier, status: "READY", supplierOrderedAt: daysAgo(12), readyAt: daysAgo(2) } });
    await prisma.contract.update({ where: { id: ids[1]! }, data: { promisedDeliveryDate: dayDate(addDays(today, -5)) } });
    // 3: ordered 8 days ago, still at the supplier, customer's day was yesterday → late now.
    await prisma.productionRequest.update({ where: { id: requests[2]!.id }, data: { supplier, status: "IN_PROGRESS", supplierOrderedAt: daysAgo(8) } });
    await prisma.contract.update({ where: { id: ids[2]! }, data: { promisedDeliveryDate: dayDate(addDays(today, -1)) } });

    const doc = await reportDoc(ceo, "suppliers", { supplier });
    const row = table(doc).rows.find((r) => r.cells.s === supplier)!;
    expect(row.cells).toMatchObject({ n: 3, o: 1, ol: 1, d: 2, dl: 1, avg: "7 يوم" });
    expect(row.cells.ok).toMatchObject({ text: "50%" });
    expect(doc.tiles.find((t) => t.show === "late")!.value).toBe(2);

    const list = await reportDoc(ceo, "suppliers", { supplier, view: "list", show: "late" });
    expect(table(list).rows.map((r) => r.href)).toEqual(expect.arrayContaining([`/production/${requests[1]!.id}`, `/production/${requests[2]!.id}`]));
    expect(table(list).rows).toHaveLength(2);
    expect((await reportWorkbook(list)).length).toBeGreaterThan(1000);

    const uph = await makeUser("FACTORY_MANAGER", undefined, "UPH");
    const wood = await makeUser("FACTORY_MANAGER", undefined, "WOOD");
    expect(await availableReports(uph)).toContain("suppliers");
    expect(await availableReports(wood)).not.toContain("suppliers");
    await expect(reportDoc(wood, "suppliers")).rejects.toMatchObject({ status: 403 });
    expect(await availableReports(manager)).not.toContain("suppliers");
  });
});

describe("DECISIONS 116: branch and salesperson performance", () => {
  it("per salesperson in the period: written, delivered, delivered late, late now, cancelled; the branch manager sees his branch only", async () => {
    const manager = await makeUser("BRANCH_MANAGER", "MAD");
    const sales = await makeUser("SALES", "MAD");
    const warehouse = await makeUser("WAREHOUSE_MANAGER", "WH1");
    const ceo = await makeUser("CEO");
    const { variant, skus } = await makeVariant([["سرير", 1]]);
    await addUnits(skus["سرير"]!.id, "WH1", 2);
    const onTime = await contract(manager, variant.id);
    const late = await contract(manager, variant.id);
    const lateNow = await contract(manager, variant.id);
    const cancelled = await contract(manager, variant.id);
    await prisma.contract.updateMany({ where: { id: { in: [onTime, late, lateNow, cancelled] } }, data: { salesUserId: sales.id } });
    await deliverAll(warehouse, onTime);
    await deliverAll(warehouse, late);
    await prisma.contract.update({ where: { id: late }, data: { promisedDeliveryDate: dayDate(addDays(today, -3)) } });
    await prisma.contract.update({ where: { id: lateNow }, data: { promisedDeliveryDate: dayDate(addDays(today, -1)) } });
    await prisma.contract.update({ where: { id: cancelled }, data: { status: "CANCELLED", cancelReason: "اختبار" } });

    const doc = await reportDoc(ceo, "performance", { view: "sales" });
    expect(doc.applied.join(" ")).toContain("الشهر ده");
    const row = table(doc).rows.find((r) => String(r.cells.u).startsWith(sales.nameAr))!;
    expect(row.cells).toMatchObject({ n: 4, delivered: 2, deliveredLate: 1, lateNow: 1, cancelled: 1, open: 1 });
    expect(row.cells.ok).toMatchObject({ text: "50%" });

    const branches = await reportDoc(ceo, "performance", {});
    expect(branches.view).toBe("branches");
    expect(table(branches).rows.some((r) => String(r.href).includes(`branch=${sales.locationId}`))).toBe(true);

    const other = await makeUser("BRANCH_MANAGER", "FSL");
    const own = await reportDoc(other, "performance", { branch: sales.locationId! });
    expect(own.view).toBe("sales");
    expect(table(own).rows.some((r) => String(r.cells.u).startsWith(sales.nameAr))).toBe(false);
    expect((await reportDoc(manager, "performance", {})).sections.length).toBe(1);

    // A period before the contracts shows nothing.
    const before = await reportDoc(ceo, "performance", { view: "sales", from: "2020-01-01", to: "2020-01-31" });
    expect(before.sections).toHaveLength(0);
    await expect(reportDoc(sales, "performance")).rejects.toThrow();
  });
});
