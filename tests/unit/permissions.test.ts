import { describe, expect, it } from "vitest";
import { ACTIONS, MATRIX, can, scopeContracts, scopeProduction, canSeeCustomerPhone, ROLE_HOME } from "@/lib/permissions";
import type { Role } from "@/lib/generated/prisma/enums";

const ROLES: Role[] = ["SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "COUNTER", "FACTORY_MANAGER", "CEO", "ADMIN"];

/** Section 6 expectations, written independently of MATRIX so a typo in either fails. */
const EXPECT: Partial<Record<(typeof ACTIONS)[number], Role[]>> = {
  "contract.create": ["SALES", "BRANCH_MANAGER"],
  "reservation.decide": ["BRANCH_MANAGER"],
  "contract.cancel": ["BRANCH_MANAGER"],
  "production.create": ["BRANCH_MANAGER"],
  "production.advance": ["FACTORY_MANAGER"],
  "production.receive": ["WAREHOUSE_MANAGER"],
  "transfer.manage": ["WAREHOUSE_MANAGER", "BRANCH_MANAGER"],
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
    expect(scopeContracts({ ...base, role: "BRANCH_MANAGER" })).toEqual({ branchId: "b1" });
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
