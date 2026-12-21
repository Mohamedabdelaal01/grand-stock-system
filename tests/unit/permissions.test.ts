import { describe, expect, it } from "vitest";
import { ACTIONS, ACTION_AR, MATRIX, actingRoles, can, grantRole, roleFor, scopeContracts, scopeProduction, canSeeCustomerPhone, ROLE_HOME } from "@/lib/permissions";
import { permissionRows } from "@/domain/admin/permissions";
import type { Role } from "@/lib/generated/prisma/enums";

const ROLES: Role[] = ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "COUNTER", "FACTORY_MANAGER", "CEO", "ADMIN"];

/** Section 6 expectations, written independently of MATRIX so a typo in either fails. */
const EXPECT: Partial<Record<(typeof ACTIONS)[number], Role[]>> = {
  "contract.create": ["SALES", "BRANCH_MANAGER"],
  "reservation.decide": ["BRANCH_MANAGER"],
  "contract.cancel": ["BRANCH_MANAGER"],
  "production.create": ["BRANCH_MANAGER"],
  "production.advance": ["FACTORY_MANAGER"],
  "production.restock": ["FACTORY_MANAGER"],
  "stock.target": ["CEO", "ADMIN"],
  "production.reorder": ["FACTORY_MANAGER", "CEO"],
  "borrow.decide": ["CEO"],
  "production.receive": ["WAREHOUSE_MANAGER"],
  "transfer.manage": ["WAREHOUSE_MANAGER", "BRANCH_MANAGER"],
  // Owner 2026-12-16: the CEO approves every transfer between showrooms and the warehouse.
  "transfer.approve": ["CEO"],
  "contract.promisedDate": ["BRANCH_MANAGER"],
  "delivery.partialApprove": ["BRANCH_MANAGER"],
  "dashboard.view": ["CEO", "ADMIN"],
  "count.approve": ["WAREHOUSE_MANAGER", "CEO"],
  "admin.users": ["ADMIN"],
  "backup.run": ["ADMIN"],
  "backup.export": ["CEO", "ADMIN"],
  "stock.view": ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"],
  "attachment.upload": ["BRANCH_MANAGER"],
  "catalog.edit": ["WAREHOUSE_MANAGER", "FACTORY_MANAGER", "ADMIN"],
  "units.add": ["WAREHOUSE_MANAGER", "ADMIN"],
  "units.opening": ["WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"],
  "units.photos": ["WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"],
  // follow-up 01 (C7 table)
  "production.reject": ["WAREHOUSE_MANAGER"],
  "quality.view": ["FACTORY_MANAGER", "CEO", "ADMIN"],
  "return.record": ["BRANCH_MANAGER", "WAREHOUSE_MANAGER"],
  "return.decide": ["BRANCH_MANAGER"],
  "shortage.fillFromStock": ["BRANCH_MANAGER"],
  "return.view": ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"],
};

describe("permissions matrix (Section 6)", () => {
  for (const [action, roles] of Object.entries(EXPECT)) {
    for (const role of ROLES) {
      const allowed = roles!.includes(role);
      it(`${role} ${allowed ? "can" : "cannot"} ${action}`, () => {
        expect(can({ role }, action as (typeof ACTIONS)[number])).toBe(allowed);
      });
    }
  }
  it("COUNTER can only scan counts and read notifications", () => {
    const allowed = ACTIONS.filter((a) => MATRIX[a].includes("COUNTER"));
    expect(allowed.sort()).toEqual(["count.scan", "notifications.view"]);
  });
  it("no session → nothing allowed", () => {
    expect(ACTIONS.some((a) => can(null, a))).toBe(false);
  });
  it("scopes restrict contracts and production by role", () => {
    const base = { id: "u1", nameAr: "x", locationId: "b1" };
    expect(scopeContracts({ ...base, role: "SALES" })).toEqual({ salesUserId: "u1" });
    // DECISIONS 93: plus contracts that took pieces from his showroom's display.
    expect(scopeContracts({ ...base, role: "BRANCH_MANAGER" })).toEqual({ OR: [{ branchId: "b1" }, { reservations: { some: { source: "DISPLAY_BORROW", approverLocationId: "b1", status: { in: ["PENDING", "APPROVED"] } } } }] });
    expect(scopeContracts({ ...base, role: "CEO" })).toEqual({});
    expect(scopeContracts({ ...base, role: "COUNTER" })).toHaveProperty("id");
    expect(scopeContracts({ ...base, role: "FACTORY_MANAGER" })).toHaveProperty("id");
    expect(scopeProduction({ ...base, role: "BRANCH_MANAGER" })).toEqual({ branchId: "b1" });
    expect(scopeProduction({ ...base, role: "FACTORY_MANAGER" })).toEqual({});
    expect(scopeProduction({ ...base, role: "COUNTER" })).toHaveProperty("id");
  });
  it("factory never sees the customer's phone", () => {
    expect(canSeeCustomerPhone({ role: "FACTORY_MANAGER" })).toBe(false);
    expect(canSeeCustomerPhone({ role: "SALES" })).toBe(true);
  });
  it("every role has a home", () => {
    for (const r of ROLES) expect(ROLE_HOME[r]).toMatch(/^\//);
  });
});

describe("per-account tasks (owner 2026-12-16)", () => {
  const sales = { id: "s1", role: "SALES" as const, locationId: "b1", nameAr: "س" };

  it("every task has an Arabic name and a group", () => {
    for (const a of ACTIONS) expect(ACTION_AR[a].label.length).toBeGreaterThan(3);
  });

  it("a turned-off task is refused even though the role has it", () => {
    expect(can({ role: "BRANCH_MANAGER", denies: ["reservation.decide"] }, "reservation.decide")).toBe(false);
    expect(can({ role: "BRANCH_MANAGER", denies: ["reservation.decide"] }, "contract.cancel")).toBe(true);
    // A deny wins over a grant of the same task.
    expect(can({ role: "SALES", grants: ["production.receive"], denies: ["production.receive"] }, "production.receive")).toBe(false);
  });

  it("a given task follows the rules of the role it belongs to", () => {
    expect(roleFor({ role: "SALES", grants: ["reservation.decide"] }, "reservation.decide")).toBe("BRANCH_MANAGER");
    expect(roleFor({ role: "SALES", grants: ["production.receive"] }, "production.receive")).toBe("WAREHOUSE_MANAGER");
    expect(roleFor({ role: "FACTORY_MANAGER", grants: ["transfer.approve"] }, "transfer.approve")).toBe("CEO");
    expect(roleFor({ role: "SALES" }, "production.receive")).toBeNull();
    // Branch-only tasks have no role to follow for accounts without a branch.
    expect(grantRole("FACTORY_MANAGER", "contract.create")).toBeNull();
    expect(grantRole("CEO", "user.signup.decide")).toBe("ADMIN");
  });

  it("scopes widen to the roles the account acts as", () => {
    expect(scopeContracts(sales)).toEqual({ salesUserId: "s1" });
    expect(scopeContracts({ ...sales, grants: ["reservation.decide"] })).toEqual({ OR: [{ salesUserId: "s1" }, { OR: [{ branchId: "b1" }, { reservations: { some: { source: "DISPLAY_BORROW", approverLocationId: "b1", status: { in: ["PENDING", "APPROVED"] } } } }] }] });
    expect(scopeContracts({ ...sales, grants: ["production.receive"] })).toEqual({});
    expect(actingRoles({ role: "SALES", grants: ["reservation.decide", "nonsense"] })).toEqual(["SALES", "BRANCH_MANAGER"]);
    expect(scopeProduction({ id: "f", role: "COUNTER", locationId: null, nameAr: "ع" })).toEqual({ id: "00000000-0000-0000-0000-000000000000" });
  });

  it("the admin page warns with the original role and where the task works", () => {
    const rows = permissionRows({ nameAr: "أحمد", role: "SALES", locationName: "فيصل", grants: ["reservation.decide"], denies: ["stock.view"] });
    const decide = rows.find((r) => r.action === "reservation.decide")!;
    expect(decide).toMatchObject({ inRole: false, on: true, blockedReason: null });
    expect(decide.warning).toBe("المهمة دي أصلاً لـمدير فرع. متأكد إنك عايز تديها لـأحمد (سيلز)؟ هيعملها على فرعه بس (فيصل).");
    expect(rows.find((r) => r.action === "stock.view")).toMatchObject({ inRole: true, on: false, warning: null });
    expect(rows.find((r) => r.action === "production.receive")!.warning).toMatch(/زي مدير المخزن بالظبط/);
  });
});
