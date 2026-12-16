import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { permissionRows, saveUserPermissions, userPermissions } from "@/domain/admin/permissions";
import { createContractRequest, decideReservation } from "@/domain/contracts/service";
import { usersWithPermission } from "@/domain/core/notify";
import { createTransfer, acceptTransfer } from "@/domain/transfers/service";
import { listContracts } from "@/domain/queries/contracts";
import { addUnits, inDays, loc, makeUser, makeVariant, rid } from "../helpers/fixtures";

let admin: Actor, bm: Actor, sales: Actor, otherSales: Actor, fm: Actor, ceo: Actor;

/** The actor as the session builds it: role + the account's own grants and denies. */
async function fresh(a: Actor): Promise<Actor> {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: a.id } });
  return { ...a, grants: u.permGrants, denies: u.permDenies };
}
const onNow = async (userId: string) => (await userPermissions(admin, userId)).rows.filter((r) => r.on).map((r) => r.action);
const number = (p: string) => `${p}-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

beforeAll(async () => {
  admin = await makeUser("ADMIN");
  bm = await makeUser("BRANCH_MANAGER", "ALX");
  sales = await makeUser("SALES", "ALX");
  otherSales = await makeUser("SALES", "FSL");
  fm = await makeUser("FACTORY_MANAGER");
  ceo = await makeUser("CEO");
});

describe("ADMIN turns tasks on and off per account (owner 2026-12-16)", () => {
  it("only ADMIN saves; the change is audited with before and after", async () => {
    await expect(saveUserPermissions(ceo, { userId: sales.id, on: [] })).rejects.toThrow(/للأدمن/);
    const on = (await onNow(sales.id)).filter((a) => a !== "contract.create");
    const r = await saveUserPermissions(admin, { userId: sales.id, on });
    expect(r).toMatchObject({ changed: true, denies: ["contract.create"], grants: [] });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "user.permissions", entityId: sales.id }, orderBy: { id: "desc" } });
    expect(log.after).toMatchObject({ turnedOff: ["يسجّل عقد جديد"] });
    // Same set again: nothing to save.
    expect((await saveUserPermissions(admin, { userId: sales.id, on })).changed).toBe(false);
  });

  it("a task turned off stops working for that account only", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 1);
    const input = () => ({
      requestId: rid(), contractNumber: number("PM"), customerName: "سارة", customerPhone: "01012345678", promisedDeliveryDate: inDays(5),
      lines: [{ variantId: v.variant.id, kind: "SET" as const, qty: 1 }],
    });
    await expect(createContractRequest(await fresh(sales), input())).rejects.toThrow();
    // Another salesman of the same role is untouched; turning it back on restores it.
    const other = await makeUser("SALES", "ALX");
    await createContractRequest(await fresh(other), input());
    await saveUserPermissions(admin, { userId: sales.id, on: [...(await onNow(sales.id)), "contract.create"] });
    expect((await fresh(sales)).denies).toEqual([]);
    await createContractRequest(await fresh(sales), input());
  });

  it("a salesman given the branch manager's approval approves contracts of his own branch only", async () => {
    const v = await makeVariant([["سرير", 1]]);
    await addUnits(v.skus["سرير"]!.id, "WH1", 2);
    const alxC = await createContractRequest(await fresh(otherSales), {
      requestId: rid(), contractNumber: number("PF"), customerName: "علي", customerPhone: "01012345678", promisedDeliveryDate: inDays(5),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    const mine = await createContractRequest(await makeUser("SALES", "ALX"), {
      requestId: rid(), contractNumber: number("PA"), customerName: "هدى", customerPhone: "01012345678", promisedDeliveryDate: inDays(5),
      lines: [{ variantId: v.variant.id, kind: "SET", qty: 1 }],
    });
    await expect(decideReservation(await fresh(sales), { requestId: rid(), reservationId: mine.reservationId!, approve: true })).rejects.toThrow();

    const row = permissionRows({ nameAr: "سيلز", role: "SALES", locationName: "إسكندرية", grants: [], denies: [] }).find((r) => r.action === "reservation.decide")!;
    expect(row.warning).toMatch(/أصلاً لـمدير فرع/);
    expect(row.warning).toMatch(/فرعه بس \(إسكندرية\)/);
    await saveUserPermissions(admin, { userId: sales.id, on: [...(await onNow(sales.id)), "reservation.decide"] });
    const s = await fresh(sales);
    expect(s.grants).toEqual(["reservation.decide"]);
    await decideReservation(s, { requestId: rid(), reservationId: mine.reservationId!, approve: true });
    await expect(decideReservation(s, { requestId: rid(), reservationId: alxC.reservationId!, approve: true })).rejects.toThrow(/فرعك/);
    // He now sees his branch's contracts (not only his own) and gets approval requests.
    const list = await listContracts(s, { status: "OPEN" });
    expect(list.some((c) => c.id === mine.contractId)).toBe(true);
    expect(list.some((c) => c.id === alxC.contractId)).toBe(false);
    const alx = await loc("ALX");
    expect(await usersWithPermission(prisma, "reservation.decide", alx.id)).toEqual(expect.arrayContaining([sales.id, bm.id]));
  });

  it("a branch-only task can't be given to an account with no branch", async () => {
    const row = (await userPermissions(admin, fm.id)).rows.find((r) => r.action === "contract.create")!;
    expect(row.blockedReason).toMatch(/للفروع بس/);
    await expect(saveUserPermissions(admin, { userId: fm.id, on: [...(await onNow(fm.id)), "contract.create"] })).rejects.toThrow(/للفروع بس/);
  });

  it("the factory manager given transfer approval approves like the CEO; a CEO with it turned off can't", async () => {
    await saveUserPermissions(admin, { userId: fm.id, on: [...(await onNow(fm.id)), "transfer.approve"] });
    await saveUserPermissions(admin, { userId: ceo.id, on: (await onNow(ceo.id)).filter((a) => a !== "transfer.approve") });
    const approvers = await usersWithPermission(prisma, "transfer.approve");
    expect(approvers).toContain(fm.id);
    expect(approvers).not.toContain(ceo.id);
    const v = await makeVariant([["نيش", 1]]);
    await addUnits(v.skus["نيش"]!.id, "WH1", 1);
    const [wh1, alx] = [await loc("WH1"), await loc("ALX")];
    const t = await createTransfer(await makeUser("WAREHOUSE_MANAGER", "WH1"), { requestId: rid(), fromLocationId: wh1.id, toLocationId: alx.id, pieces: [{ pieceSkuId: v.skus["نيش"]!.id, qty: 1 }] });
    await expect(acceptTransfer(await fresh(ceo), { requestId: rid(), transferId: t.id })).rejects.toThrow();
    await acceptTransfer(await fresh(fm), { requestId: rid(), transferId: t.id });
    await saveUserPermissions(admin, { userId: ceo.id, on: [...(await onNow(ceo.id)), "transfer.approve"] });
  });

  it("ADMIN can't lock himself out of the users page", async () => {
    await expect(saveUserPermissions(admin, { userId: admin.id, on: (await onNow(admin.id)).filter((a) => a !== "admin.users") })).rejects.toThrow(/على نفسك/);
  });
});
