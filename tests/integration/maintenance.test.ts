import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { createContractRequest } from "@/domain/contracts/service";
import { cancelMaintenance, completeMaintenance, recordMaintenance, scheduleMaintenance } from "@/domain/maintenance/service";
import { getMaintenance, listMaintenance } from "@/domain/maintenance/queries";
import { cairoToday, addDays } from "@/domain/contracts/dates";
import { addUnits, deliverAll, inDays, makeUser, makeVariant, reqStatus, rid } from "../helpers/fixtures";

let sales: Actor, otherSales: Actor, manager: Actor, otherManager: Actor, warehouse: Actor, factory: Actor, ceo: Actor;

beforeAll(async () => {
  sales = await makeUser("SALES", "FSL");
  otherSales = await makeUser("SALES", "FSL");
  manager = await makeUser("BRANCH_MANAGER", "FSL");
  otherManager = await makeUser("BRANCH_MANAGER", "HLW");
  warehouse = await makeUser("WAREHOUSE_MANAGER", "WH1");
  factory = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
});

/** A contract of `sales` in FSL, approved by its manager and delivered (bed + 2 nightstands). */
async function deliveredContract() {
  const { variant, skus } = await makeVariant([["سرير", 1], ["كومود", 2]]);
  await addUnits(skus["سرير"]!.id, "WH1", 1);
  await addUnits(skus["كومود"]!.id, "WH1", 2);
  const { contractId } = await createContractRequest(manager, {
    requestId: rid(),
    contractNumber: `MN-${Date.now()}-${Math.floor(Math.random() * 1e5)}`,
    customerName: "عميل الصيانة",
    customerPhone: "01112345678",
    promisedDeliveryDate: inDays(20),
    lines: [{ variantId: variant.id, kind: "SET", qty: 1 }],
  });
  await prisma.contract.update({ where: { id: contractId }, data: { salesUserId: sales.id } });
  const status = await reqStatus(contractId);
  const req = (name: string) => status.find((r) => r.pieceSkuId === skus[name]!.id)!.requirementId;
  return { contractId, bed: req("سرير"), nightstand: req("كومود") };
}

describe("DECISIONS 114: after-sales maintenance", () => {
  it("only delivered pieces, up to what was delivered, by the contract's people", async () => {
    const { contractId, bed, nightstand } = await deliveredContract();
    const raw = { contractId, reason: "DAMAGE", problem: "رجل السرير مكسورة", items: [{ requirementId: bed, qty: 1 }] };
    await expect(recordMaintenance(sales, { requestId: rid(), ...raw })).rejects.toThrow(/لسه ما اتسلّمتش/);
    await deliverAll(warehouse, contractId);
    await expect(recordMaintenance(otherSales, { requestId: rid(), ...raw })).rejects.toMatchObject({ status: 403 });
    await expect(recordMaintenance(otherManager, { requestId: rid(), ...raw })).rejects.toMatchObject({ status: 403 });
    await expect(recordMaintenance(factory, { requestId: rid(), ...raw })).rejects.toMatchObject({ status: 403 });
    await expect(recordMaintenance(sales, { requestId: rid(), ...raw, items: [{ requirementId: nightstand, qty: 3 }] })).rejects.toThrow(/استلم 2 بس/);
    await expect(recordMaintenance(sales, { requestId: rid(), ...raw, problem: "" })).rejects.toThrow(/اكتب المشكلة/);

    const r = await recordMaintenance(sales, { requestId: rid(), ...raw });
    expect(r.code).toMatch(/^MNT-\d{4}-\d{6}$/);
    // Warehouse can record on any contract.
    await recordMaintenance(warehouse, { requestId: rid(), ...raw, reason: "INSTALLATION", problem: "الدولاب محتاج تظبيط", items: [{ requirementId: nightstand, qty: 2 }] });

    expect(await prisma.notification.count({ where: { userId: manager.id, type: "maintenance.new", titleAr: { contains: r.code } } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: warehouse.id, type: "maintenance.new", titleAr: { contains: r.code } } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "maintenance.new", titleAr: { contains: r.code } } })).toBe(0);
    expect(await prisma.auditLog.count({ where: { entityId: r.id, action: "maintenance.record" } })).toBe(1);
  });

  it("a manufacturing defect tells the factory without the customer or the contract", async () => {
    const { contractId, bed } = await deliveredContract();
    await deliverAll(warehouse, contractId);
    const c = await prisma.contract.findUniqueOrThrow({ where: { id: contractId } });
    const before = await prisma.notification.count({ where: { userId: factory.id, type: "maintenance.defect" } });
    await recordMaintenance(manager, { requestId: rid(), contractId, reason: "MANUFACTURING_DEFECT", problem: "الخشب اتشرخ", items: [{ requirementId: bed, qty: 1 }] });
    const notes = await prisma.notification.findMany({ where: { userId: factory.id, type: "maintenance.defect" }, orderBy: { createdAt: "desc" } });
    expect(notes.length).toBe(before + 1);
    const text = `${notes[0]!.titleAr} ${notes[0]!.bodyAr}`;
    expect(text).toContain("الخشب اتشرخ");
    expect(text).not.toContain(c.customerName);
    expect(text).not.toContain(c.contractNumber);
    await expect(listMaintenance(factory)).rejects.toMatchObject({ status: 403 });
  });

  it("the manager schedules, moves and closes it; scope and tabs follow the role", async () => {
    const { contractId, bed } = await deliveredContract();
    await deliverAll(warehouse, contractId);
    const { id, code } = await recordMaintenance(sales, { requestId: rid(), contractId, reason: "OTHER", problem: "صوت في الدرج", items: [{ requirementId: bed, qty: 1 }] });
    const yesterday = addDays(cairoToday(), -1);
    const tomorrow = addDays(cairoToday(), 1);
    await expect(scheduleMaintenance(sales, { requestId: rid(), maintenanceId: id, technician: "عم سيد", visitDate: tomorrow })).rejects.toMatchObject({ status: 403 });
    await expect(scheduleMaintenance(otherManager, { requestId: rid(), maintenanceId: id, technician: "عم سيد", visitDate: tomorrow })).rejects.toMatchObject({ status: 403 });
    await expect(scheduleMaintenance(manager, { requestId: rid(), maintenanceId: id, technician: "عم سيد", visitDate: yesterday })).rejects.toThrow(/النهارده أو بعد/);

    await scheduleMaintenance(manager, { requestId: rid(), maintenanceId: id, technician: "عم سيد", visitDate: tomorrow });
    await scheduleMaintenance(warehouse, { requestId: rid(), maintenanceId: id, technician: "حسن", visitDate: addDays(cairoToday(), 2) });
    let m = await getMaintenance(manager, id);
    expect(m).toMatchObject({ status: "SCHEDULED", technician: "حسن", canManage: true });
    expect(await prisma.notification.count({ where: { userId: sales.id, type: "maintenance.scheduled", bodyAr: { contains: code } } })).toBe(2);

    // Scope: the salesperson sees their own, another branch's manager doesn't, the CEO sees all.
    expect((await listMaintenance(sales, "scheduled")).rows.map((r) => r.id)).toContain(id);
    expect((await listMaintenance(otherManager, "all")).rows.map((r) => r.id)).not.toContain(id);
    expect((await listMaintenance(ceo, "all")).rows.map((r) => r.id)).toContain(id);
    await expect(getMaintenance(otherSales, id)).rejects.toMatchObject({ status: 404 });
    expect((await getMaintenance(sales, id)).canManage).toBe(false);

    await expect(completeMaintenance(manager, { requestId: rid(), maintenanceId: id, note: "" })).rejects.toThrow(/اتعمل إيه/);
    await completeMaintenance(manager, { requestId: rid(), maintenanceId: id, note: "اتغيّرت المجرى" });
    m = await getMaintenance(manager, id);
    expect(m).toMatchObject({ status: "DONE", doneNote: "اتغيّرت المجرى" });
    await expect(cancelMaintenance(manager, { requestId: rid(), maintenanceId: id, note: "غلط" })).rejects.toThrow();
    const tabs = await listMaintenance(manager, "done", { contractId });
    expect(tabs.rows.map((r) => r.id)).toEqual([id]);
    expect(tabs.counts).toMatchObject({ open: 0, scheduled: 0, done: 1, all: 1 });
  });

  it("cancelling needs a reason and closes it for good", async () => {
    const { contractId, bed } = await deliveredContract();
    await deliverAll(warehouse, contractId);
    const { id } = await recordMaintenance(sales, { requestId: rid(), contractId, reason: "OTHER", problem: "المراية مايلة", items: [{ requirementId: bed, qty: 1 }] });
    await cancelMaintenance(warehouse, { requestId: rid(), maintenanceId: id, note: "العميل ظبطها بنفسه" });
    const m = await prisma.maintenanceRequest.findUniqueOrThrow({ where: { id } });
    expect(m).toMatchObject({ status: "CANCELLED", cancelReason: "العميل ظبطها بنفسه" });
    await expect(scheduleMaintenance(manager, { requestId: rid(), maintenanceId: id, technician: "عم سيد", visitDate: addDays(cairoToday(), 1) })).rejects.toThrow();
    await expect(prisma.$executeRawUnsafe(`DELETE FROM maintenance_requests WHERE id = '${id}'`)).rejects.toThrow(/not allowed/);
  });
});
