import { describe, expect, it } from "vitest";
import { canSwitch, switcherUsernames } from "@/lib/auth/switch";

describe("demo role switch (lib/auth/switch.ts)", () => {
  it("is off unless DEMO_ROLE_SWITCH names the user", () => {
    expect(switcherUsernames({ APP_URL: "https://web-demo.up.railway.app" })).toEqual([]);
    expect(canSwitch("nour", { APP_URL: "https://web-demo.up.railway.app" })).toBe(false);
  });

  it("lets the named testers switch, case-insensitive", () => {
    const env = { APP_URL: "https://web-demo.up.railway.app", DEMO_ROLE_SWITCH: " Nour , tester2 " };
    expect(switcherUsernames(env)).toEqual(["nour", "tester2"]);
    expect(canSwitch("NOUR", env)).toBe(true);
    expect(canSwitch("demo.admin", env)).toBe(false);
  });

  it("never works on the production domain, even if the variable is set", () => {
    const env = { APP_URL: "https://stock.grandfurnitureeg.com", DEMO_ROLE_SWITCH: "nour" };
    expect(switcherUsernames(env)).toEqual([]);
    expect(canSwitch("nour", env)).toBe(false);
  });
});
