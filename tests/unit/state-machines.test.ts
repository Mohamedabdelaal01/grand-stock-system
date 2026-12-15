import { describe, expect, it } from "vitest";
import type { Commitment, UnitStatus } from "@/lib/generated/prisma/enums";
import { UNIT_RULES, canTransition, planTransition, isReservable, type TransitionType } from "@/domain/stock/state";
import { reservationMachine } from "@/domain/reservations/state";
import { productionMachine, assertCanCancelProduction } from "@/domain/production/state";
import { transferMachine } from "@/domain/transfers/state";
import { countMachine } from "@/domain/counts/state";
import { contractMachine } from "@/domain/contracts/state";
import { DomainError } from "@/domain/core/errors";

const STATUSES: UnitStatus[] = ["IN_STOCK", "ON_DISPLAY", "IN_TRANSIT", "DAMAGED", "DELIVERED", "LOST", "VOID"];
const COMMITS: Commitment[] = ["FREE", "HELD", "RESERVED"];

describe("unit state machine (R13)", () => {
  const types = Object.keys(UNIT_RULES) as TransitionType[];
  for (const type of types) {
    for (const status of STATUSES) {
      for (const commitment of COMMITS) {
        const rule = UNIT_RULES[type];
        const allowed = rule.from.status.includes(status) && rule.from.commitment.includes(commitment);
        it(`${type} from ${status}/${commitment} is ${allowed ? "allowed" : "forbidden"}`, () => {
          const from = { status, commitment, locationId: "A" };
          const opts = rule.moves === "required" ? { toLocationId: "B" } : {};
          expect(canTransition(type, from)).toBe(allowed);
          if (allowed) {
            const to = planTransition(type, from, opts);
            if (rule.toCommitment !== "keep") expect(to.commitment).toBe(rule.toCommitment);
            if (typeof rule.toStatus === "string" && rule.toStatus !== "keep") expect(to.status).toBe(rule.toStatus);
            if (rule.moves === "required") expect(to.locationId).toBe("B");
          } else {
            expect(() => planTransition(type, from, opts)).toThrow(DomainError);
          }
        });
      }
    }
  }

  it("moves are enforced: required needs a new location, never refuses one", () => {
    expect(() => planTransition("TRANSFER_DISPATCH", { status: "IN_STOCK", commitment: "FREE", locationId: "A" })).toThrow();
    expect(() => planTransition("TRANSFER_DISPATCH", { status: "IN_STOCK", commitment: "FREE", locationId: "A" }, { toLocationId: "A" })).toThrow();
    expect(() => planTransition("HOLD", { status: "IN_STOCK", commitment: "FREE", locationId: "A" }, { toLocationId: "B" })).toThrow();
    expect(planTransition("COUNT_ADJUST_FOUND", { status: "LOST", commitment: "FREE", locationId: "A" }, { toLocationId: "B" }).locationId).toBe("B");
    expect(planTransition("COUNT_ADJUST_FOUND", { status: "LOST", commitment: "FREE", locationId: "A" }).locationId).toBe("A");
  });

  it("transfer receive can land as ON_DISPLAY but not as DAMAGED", () => {
    const from = { status: "IN_TRANSIT" as const, commitment: "FREE" as const, locationId: "T" };
    expect(planTransition("TRANSFER_RECEIVE", from, { toLocationId: "B", toStatus: "ON_DISPLAY" }).status).toBe("ON_DISPLAY");
    expect(planTransition("TRANSFER_RECEIVE", from, { toLocationId: "B" }).status).toBe("IN_STOCK");
    expect(() => planTransition("TRANSFER_RECEIVE", from, { toLocationId: "B", toStatus: "DAMAGED" })).toThrow();
  });

  it("reservable units", () => {
    expect(isReservable({ status: "IN_STOCK", commitment: "FREE" }, false)).toBe(true);
    expect(isReservable({ status: "ON_DISPLAY", commitment: "FREE" }, false)).toBe(false);
    expect(isReservable({ status: "ON_DISPLAY", commitment: "FREE" }, true)).toBe(true);
    expect(isReservable({ status: "IN_STOCK", commitment: "HELD" }, true)).toBe(false);
    expect(isReservable({ status: "DAMAGED", commitment: "FREE" }, true)).toBe(false);
  });
});

function exhaustive<S extends string>(name: string, m: { allowed: Record<S, readonly S[]>; can(a: S, b: S): boolean; assert(a: S, b: S): void }) {
  describe(name, () => {
    const states = Object.keys(m.allowed) as S[];
    for (const a of states)
      for (const b of states) {
        const ok = m.allowed[a].includes(b);
        it(`${a} → ${b} ${ok ? "allowed" : "forbidden"}`, () => {
          expect(m.can(a, b)).toBe(ok);
          if (ok) expect(() => m.assert(a, b)).not.toThrow();
          else expect(() => m.assert(a, b)).toThrow(DomainError);
        });
      }
  });
}

exhaustive("reservation machine", reservationMachine);
exhaustive("production machine", productionMachine);
exhaustive("transfer machine", transferMachine);
exhaustive("count machine", countMachine);
exhaustive("contract machine", contractMachine);

describe("production cancel rules (R6)", () => {
  it("branch manager only while NEW; factory while NEW or IN_PROGRESS; others never", () => {
    expect(() => assertCanCancelProduction("BRANCH_MANAGER", "NEW")).not.toThrow();
    expect(() => assertCanCancelProduction("BRANCH_MANAGER", "IN_PROGRESS")).toThrow();
    expect(() => assertCanCancelProduction("FACTORY_MANAGER", "NEW")).not.toThrow();
    expect(() => assertCanCancelProduction("FACTORY_MANAGER", "IN_PROGRESS")).not.toThrow();
    expect(() => assertCanCancelProduction("FACTORY_MANAGER", "READY")).toThrow();
    expect(() => assertCanCancelProduction("CEO", "NEW")).toThrow();
    expect(() => assertCanCancelProduction("WAREHOUSE_MANAGER", "NEW")).toThrow();
  });
});
