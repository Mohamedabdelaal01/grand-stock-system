import { describe, expect, it } from "vitest";
import { mayActAs, switchScope, switcherUsernames } from "@/lib/auth/switch";

describe("acting as another account (lib/auth/switch.ts)", () => {
  it("the tester list is empty unless a variable names someone", () => {
    expect(switcherUsernames({})).toEqual([]);
    expect(switchScope({ username: "nour", role: "ADMIN" }, {})).toBeNull();
  });

  it("names testers case-insensitively; the newer variable wins over the old one", () => {
    expect(switcherUsernames({ DEMO_ROLE_SWITCH: " Nour , tester2 " })).toEqual(["nour", "tester2"]);
    expect(switcherUsernames({ ROLE_SWITCH_USERS: "nour", DEMO_ROLE_SWITCH: "other" })).toEqual(["nour"]);
    expect(switchScope({ username: "NOUR", role: "ADMIN" }, { ROLE_SWITCH_USERS: "nour" })).toBe("all");
    expect(switchScope({ username: "demo.admin", role: "ADMIN" }, { ROLE_SWITCH_USERS: "nour" })).toBeNull();
  });

  it("works on the production domain too (owner 2026-12-17)", () => {
    const env = { APP_URL: "https://stock.grandfurnitureeg.com", ROLE_SWITCH_USERS: "nour" };
    expect(switchScope({ username: "nour", role: "ADMIN" }, env)).toBe("all");
  });

  it("a named tester who is not ADMIN gets nothing (e.g. a self-registered sales called nour)", () => {
    const env = { ROLE_SWITCH_USERS: "nour" };
    expect(switchScope({ username: "nour", role: "SALES" }, env)).toBeNull();
    expect(switchScope({ username: "nour", role: "BRANCH_MANAGER" }, env)).toBeNull();
  });

  it("the CEO acts as branch managers only", () => {
    const scope = switchScope({ username: "ceo", role: "CEO" }, {});
    expect(scope).toBe("branch-managers");
    expect(mayActAs(scope, { role: "BRANCH_MANAGER", isActive: true })).toBe(true);
    expect(mayActAs(scope, { role: "ADMIN", isActive: true })).toBe(false);
    expect(mayActAs(scope, { role: "SALES", isActive: true })).toBe(false);
    expect(mayActAs(scope, { role: "BRANCH_MANAGER", isActive: false })).toBe(false);
  });

  it("the tester acts as anyone active; nobody else acts at all", () => {
    expect(mayActAs("all", { role: "CEO", isActive: true })).toBe(true);
    expect(mayActAs("all", { role: "SALES", isActive: false })).toBe(false);
    expect(mayActAs(null, { role: "SALES", isActive: true })).toBe(false);
    expect(switchScope({ username: "bm.fsl", role: "BRANCH_MANAGER" }, {})).toBeNull();
  });
});
