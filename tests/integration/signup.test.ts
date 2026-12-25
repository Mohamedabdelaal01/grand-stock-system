import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/db";
import type { Actor } from "@/domain/core/actor";
import { decideSignup, pendingSignups, registerSales, SIGNUP_LIMIT } from "@/domain/admin/signup";
import { checkLogin } from "@/lib/auth/login";
import { homeTodo } from "@/domain/queries/home";
import { inboxItems } from "@/domain/queries/inbox";
import { loc, makeUser } from "../helpers/fixtures";

let bm: Actor, otherBm: Actor, admin: Actor, sales: Actor;
let n = 0;
const ip = () => `10.9.${Date.now() % 250}.${++n}`;
const phone = () => `015${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`;
const uname = () => `new.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

beforeAll(async () => {
  bm = await makeUser("BRANCH_MANAGER", "ALX");
  otherBm = await makeUser("BRANCH_MANAGER", "FSL");
  admin = await makeUser("ADMIN");
  sales = await makeUser("SALES", "ALX");
});

describe("sales register themselves (owner 2026-12-16)", () => {
  it("the account stays closed until the branch's manager approves; then the person logs in", async () => {
    const alx = await loc("ALX");
    const username = uname();
    const p = phone();
    const r = await registerSales({ nameAr: "أحمد الجديد", phone: p, username, password: "Sales@2026", confirm: "Sales@2026", branchId: alx.id }, ip());
    const u = await prisma.user.findUniqueOrThrow({ where: { id: r.id } });
    expect(u).toMatchObject({ role: "SALES", locationId: alx.id, isActive: false, signupStatus: "PENDING", mustChangePassword: false });
    expect((await prisma.notification.findMany({ where: { userId: bm.id, type: "user.signup" } })).at(-1)?.titleAr).toContain("أحمد الجديد");
    expect(await prisma.notification.count({ where: { userId: admin.id, type: "user.signup" } })).toBeGreaterThan(0);
    expect(await prisma.notification.count({ where: { userId: otherBm.id, type: "user.signup" } })).toBe(0);

    // Wrong password says nothing about the request; the right one says it is waiting.
    expect(await checkLogin(username, "Wrong@2026", ip())).toMatchObject({ ok: false, error: expect.stringMatching(/غلط/) });
    expect(await checkLogin(username, "Sales@2026", ip())).toMatchObject({ ok: false, error: expect.stringMatching(/مستني موافقة/) });

    const items = await inboxItems(bm.id, alx.id);
    expect(items.signups.map((x) => x.id)).toContain(r.id);
    expect((await homeTodo(bm)).find((t) => t.key === "signups")?.count).toBeGreaterThan(0);
    expect((await pendingSignups(otherBm)).map((x) => x.id)).not.toContain(r.id);
    expect((await pendingSignups(admin)).map((x) => x.id)).toContain(r.id);

    await expect(decideSignup(otherBm, { userId: r.id, approve: true })).rejects.toThrow(/فرعك/);
    await expect(decideSignup(sales, { userId: r.id, approve: true })).rejects.toThrow();
    await decideSignup(bm, { userId: r.id, approve: true });
    await expect(decideSignup(bm, { userId: r.id, approve: true })).rejects.toThrow(/قرار/);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ isActive: true, signupStatus: "APPROVED", signupDecidedBy: bm.id });
    expect(await checkLogin(username, "Sales@2026", ip())).toMatchObject({ ok: true, userId: r.id });
    expect(await prisma.auditLog.count({ where: { entityId: r.id, action: { in: ["user.signup", "user.signup.approve"] } } })).toBe(2);
  });

  it("rejected with a reason: the person sees it, and may send the request again with the same details", async () => {
    const fsl = await loc("FSL");
    const username = uname();
    const p = phone();
    const r = await registerSales({ nameAr: "منى", phone: p, username, password: "Sales@2026", confirm: "Sales@2026", branchId: fsl.id }, ip());
    await expect(decideSignup(otherBm, { userId: r.id, approve: false, reason: "" })).rejects.toThrow();
    await decideSignup(admin, { userId: r.id, approve: false, reason: "مش شغالة عندنا" });
    expect(await checkLogin(username, "Sales@2026", ip())).toMatchObject({ ok: false, error: expect.stringContaining("مش شغالة عندنا") });
    await expect(registerSales({ nameAr: "منى", phone: p, username, password: "Sales@2026", confirm: "Sales@2026", branchId: fsl.id }, ip())).resolves.toMatchObject({ id: r.id });
    expect(await prisma.user.findUniqueOrThrow({ where: { id: r.id } })).toMatchObject({ signupStatus: "PENDING", signupRejectReason: null, isActive: false });
    // A second request while one waits is refused.
    await expect(registerSales({ nameAr: "منى", phone: p, username, password: "Sales@2026", confirm: "Sales@2026", branchId: fsl.id }, ip())).rejects.toThrow(/مستني موافقة/);
  });

  it("checks the details and limits requests per device", async () => {
    const alx = await loc("ALX");
    const base = { nameAr: "اختبار", phone: phone(), username: uname(), password: "Sales@2026", confirm: "Sales@2026", branchId: alx.id };
    await expect(registerSales({ ...base, confirm: "Other@2026" }, ip())).rejects.toThrow();
    await expect(registerSales({ ...base, branchId: (await loc("WH1")).id }, ip())).rejects.toThrow(/فرعك/);
    const taken = await prisma.user.findUniqueOrThrow({ where: { id: sales.id } });
    await expect(registerSales({ ...base, phone: taken.phone }, ip())).rejects.toThrow(/رقم الموبايل/);
    const same = "10.77.77.77";
    for (let i = 0; i < SIGNUP_LIMIT; i++) await registerSales({ ...base, phone: phone(), username: uname() }, same);
    await expect(registerSales({ ...base, phone: phone(), username: uname() }, same)).rejects.toThrow(/طلبات كتير/);
  });
});
