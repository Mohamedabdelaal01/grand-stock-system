import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseQuick, QUICK } from "@/app/(app)/factory/quick";
import { contractStep, readyShare, type StepInput } from "@/domain/contracts/step";
import type { SheetRow } from "@/domain/queries/production";
import { helpFor } from "@/lib/help";
import { HOME_ACTIONS } from "@/lib/home-actions";
import { DAILY, navFor, pageItem, RARE } from "@/lib/nav";
import { can, ROLE_HOME } from "@/lib/permissions";
import { Role } from "@/lib/generated/prisma/enums";

/** Owner 2026-12-22 (DECISIONS 123): simple for every role; daily pages in sight, the rest apart. */
const ROLES = Object.values(Role);
const user = (role: Role, extra: { grants?: string[]; denies?: string[] } = {}) => ({ role, locationId: "loc", ...extra });
/** Label printing has its own bare layout, next to the app's. */
const pageExists = (href: string) => ["app/(app)", "app"].some((g) => existsSync(path.join(g, href.split(/[?#]/)[0]!, "page.tsx")));

describe("menu", () => {
  it.each(ROLES)("%s: home first, at most five daily pages, each page once, every page exists", (role) => {
    expect(ROLE_HOME[role]).toBe("/home");
    expect(DAILY[role][0]).toBe("/home");
    expect(DAILY[role].length).toBeLessThanOrEqual(5);
    const all = [...DAILY[role], ...RARE[role].flatMap((g) => g.items)];
    expect(new Set(all).size).toBe(all.length);
    for (const h of all) {
      expect(pageExists(h), h).toBe(true);
      expect(pageItem(h, role).hint.length).toBeGreaterThan(5);
    }
    // Nothing in a role's own lists is a page the role may not open.
    const nav = navFor(user(role), { labels: true });
    expect([...nav.daily, ...nav.rare.flatMap((g) => g.items)].map((i) => i.href)).toEqual(all);
    expect(nav.tabs.length).toBeLessThanOrEqual(4);
  });

  it("a task given to an account adds its page under the folded part; a task taken away hides it", () => {
    const given = navFor(user("SALES", { grants: ["reservation.decide"] }));
    expect(given.rare.at(-1)).toMatchObject({ title: "مهام زيادة ليك", items: [{ href: "/inbox" }] });
    const denied = navFor(user("WAREHOUSE_MANAGER", { denies: ["delivery.deliver"] }));
    expect(denied.daily.map((d) => d.href)).not.toContain("/deliver");
  });

  it("label printing is not in the menu while labels are off", () => {
    const hrefs = (labels: boolean) => navFor(user("WAREHOUSE_MANAGER"), { labels }).rare.flatMap((g) => g.items.map((i) => i.href));
    expect(hrefs(true)).toContain("/labels");
    expect(hrefs(false)).not.toContain("/labels");
  });
});

describe("home and help", () => {
  it.each(ROLES)("%s: the big buttons and the answers open pages that exist, and the role may use them", (role) => {
    for (const a of HOME_ACTIONS[role]) expect(pageExists(a.href), a.href).toBe(true);
    const help = helpFor(role, (a) => can(user(role), a));
    expect(help.length).toBeGreaterThan(0);
    for (const h of help) {
      expect(pageExists(h.href), h.href).toBe(true);
      expect(h.steps.length).toBeGreaterThan(0);
      expect(h.steps.length).toBeLessThanOrEqual(5);
    }
  });

  it("every «button» the help names is written on a screen", () => {
    const read = (dir: string): string =>
      readdirSync(dir).map((f) => {
        const p = path.join(dir, f);
        if (statSync(p).isDirectory()) return f === "generated" ? "" : read(p);
        return /\.tsx?$/.test(f) && p !== path.join("lib", "help.ts") ? readFileSync(p, "utf8") : "";
      }).join("\n");
    const screens = ["app", "components", "lib", "domain"].map(read).join("\n");
    const named = new Set(ROLES.flatMap((role) => helpFor(role, () => true)).flatMap((h) => h.steps).flatMap((s) => [...s.matchAll(/«([^»]+)»/g)].map((m) => m[1]!)));
    expect(named.size).toBeGreaterThan(10);
    expect([...named].filter((n) => !screens.includes(n))).toEqual([]);
  });
});

describe("contractStep", () => {
  const state = { ready: false, held: 0, short: 0, inProduction: 0, inTransit: 0, outsideWaiting: 0, floorWaiting: 0, owed: 4, waits: [], divisions: [] } as NonNullable<StepInput["state"]>;
  const c = (s: Partial<NonNullable<StepInput["state"]>> | null, over: Partial<StepInput> = {}): StepInput => ({
    status: "OPEN", reserveFrom: null, farApprovedAt: null, farRejectedAt: null, farReservedAt: null, state: s ? { ...state, ...s } : null, ...over,
  });
  const div = (ready: boolean) => ({ ready }) as NonNullable<StepInput["state"]>["divisions"][number];

  it.each([
    ["delivered", c(null, { status: "DELIVERED" })],
    ["cancelled", c(null, { status: "CANCELLED" })],
    ["ready", c({ ready: true })],
    ["manager", c({ held: 1, short: 2, waits: ["موافقة مدير الفرع"] })],
    ["ceo", c({ held: 1, waits: ["موافقة مدير الشركة"] })],
    ["ask", c({ short: 2, inProduction: 1 })],
    ["making", c({ inProduction: 2, divisions: [div(true), div(false)] })],
    ["receive", c({ inProduction: 2, divisions: [div(true)] })],
    ["transit", c({ inTransit: 1 })],
    ["special", c({ outsideWaiting: 1 })],
    ["ceo", c({ floorWaiting: 1, owed: 0 })],
    ["outside", c({ owed: 0 })],
    ["manager", c({}, { reserveFrom: new Date() })],
    ["refused", c({}, { reserveFrom: new Date(), farRejectedAt: new Date() })],
  ] as const)("%s", (key, input) => {
    expect(contractStep(input).key).toBe(key);
  });

  it("counts what is ready of what the customer is owed; a piece on the road is not ready", () => {
    expect(readyShare({ owed: 5, reserved: 4, inTransit: 1 })).toEqual({ ready: 3, owed: 5, pct: 60 });
    expect(readyShare({ owed: 0, reserved: 0, inTransit: 0 }).pct).toBe(0);
  });
});

describe("factory quick lists", () => {
  const row = (r: Partial<SheetRow>) => ({ status: "NEW", startOn: null, expected: null, ...r }) as SheetRow;
  const keys = (r: SheetRow) => QUICK.filter((q) => q.is(r, "2026-12-22")).map((q) => q.key);

  it("puts a request where the factory looks for it", () => {
    expect(keys(row({}))).toEqual(["new"]);
    expect(keys(row({ startOn: "2027-01-05" }))).toEqual(["later"]);
    expect(keys(row({ status: "IN_PROGRESS", expected: "2026-12-25" }))).toEqual(["working"]);
    expect(keys(row({ status: "IN_PROGRESS", expected: "2026-12-20" }))).toEqual(["working", "late"]);
    expect(keys(row({ status: "READY" }))).toEqual(["ready"]);
  });

  it("reads ?show= and ignores anything else", () => {
    expect(parseQuick("late")).toBe("late");
    expect(parseQuick("x")).toBeNull();
    expect(parseQuick()).toBeNull();
  });
});
