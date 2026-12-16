import type { Role } from "@/lib/generated/prisma/enums";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { Actor } from "@/domain/core/actor";
import { ForbiddenError } from "@/domain/core/errors";

/**
 * R14 / Section 6: the permissions matrix. `can()` answers role-level questions;
 * `scope*()` return Prisma filters that every list/detail query must apply, so hiding a
 * button is never the only protection. Resource checks (own branch, own contract) live
 * in the domain services via `assertOwnBranch` and friends.
 */
export const ACTIONS = [
  "stock.view",
  "contract.create",
  "contract.view",
  "reservation.decide",
  "reservation.cancelPending",
  "reservation.cancelApproved",
  "contract.cancel",
  "production.view",
  "production.create",
  "production.advance",
  "production.cancel",
  "attachment.upload",
  "attachment.view",
  "production.receive",
  "production.reject",
  "quality.view",
  "return.record",
  "return.decide",
  "return.view",
  "shortage.fillFromStock",
  "labels.print",
  "delivery.deliver",
  "transfer.manage",
  "transfer.receive",
  "transfer.view",
  "count.scan",
  "count.manage",
  "count.approve",
  "catalog.view",
  "catalog.edit",
  "units.view",
  "units.add",
  "units.opening",
  "units.condition",
  "units.photos",
  "units.void",
  "admin.users",
  "user.signup.decide",
  "admin.locations",
  "admin.settings",
  "admin.view",
  "reports.view",
  "audit.view",
  "backup.view",
  "backup.export",
  "backup.run",
  "notifications.view",
] as const;
export type Action = (typeof ACTIONS)[number];

const R = (...roles: Role[]) => roles;

export const MATRIX: Record<Action, readonly Role[]> = {
  "stock.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "contract.create": R("SALES", "BRANCH_MANAGER"),
  "contract.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "CEO", "ADMIN"),
  "reservation.decide": R("BRANCH_MANAGER"),
  "reservation.cancelPending": R("SALES", "BRANCH_MANAGER"),
  "reservation.cancelApproved": R("BRANCH_MANAGER"),
  "contract.cancel": R("BRANCH_MANAGER"),
  "production.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN", "SALES"),
  "production.create": R("BRANCH_MANAGER"),
  "production.advance": R("FACTORY_MANAGER"),
  "production.cancel": R("BRANCH_MANAGER", "FACTORY_MANAGER"),
  "attachment.upload": R("BRANCH_MANAGER"),
  "attachment.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "production.receive": R("WAREHOUSE_MANAGER"),
  "production.reject": R("WAREHOUSE_MANAGER"),
  "quality.view": R("FACTORY_MANAGER", "CEO", "ADMIN"),
  "return.record": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER"),
  "return.decide": R("BRANCH_MANAGER"),
  "return.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "shortage.fillFromStock": R("BRANCH_MANAGER"),
  "labels.print": R("WAREHOUSE_MANAGER", "ADMIN"),
  "delivery.deliver": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "transfer.manage": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "transfer.receive": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "transfer.view": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "CEO"),
  "count.scan": R("WAREHOUSE_MANAGER", "COUNTER"),
  "count.manage": R("WAREHOUSE_MANAGER"),
  "count.approve": R("WAREHOUSE_MANAGER", "CEO"),
  "catalog.view": R("WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "catalog.edit": R("WAREHOUSE_MANAGER", "FACTORY_MANAGER", "ADMIN"),
  "units.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "units.add": R("WAREHOUSE_MANAGER", "ADMIN"),
  /** Opening balance: warehouse/admin anywhere, a branch manager for his own showroom only. */
  "units.opening": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"),
  "units.condition": R("WAREHOUSE_MANAGER"),
  /** Photos of a physical piece (display pieces in another colour). A branch manager: own branch only. */
  "units.photos": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"),
  /** Cancel a unit registered by mistake. A branch manager: his own showroom's opening balance only. */
  "units.void": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"),
  "admin.users": R("ADMIN"),
  "user.signup.decide": R("BRANCH_MANAGER", "ADMIN"),
  "admin.locations": R("ADMIN"),
  "admin.settings": R("ADMIN"),
  "admin.view": R("CEO", "ADMIN"),
  "reports.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "audit.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "backup.view": R("CEO", "ADMIN"),
  "backup.export": R("CEO", "ADMIN"),
  "backup.run": R("ADMIN"),
  "notifications.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "COUNTER", "FACTORY_MANAGER", "CEO", "ADMIN"),
};

export function can(actor: Pick<Actor, "role"> | null | undefined, action: Action): boolean {
  if (!actor) return false;
  return MATRIX[action].includes(actor.role);
}

export function assertCan(actor: Pick<Actor, "role">, action: Action, message?: string) {
  if (!can(actor, action)) throw new ForbiddenError(message);
}

export function assertOwnBranch(actor: Actor, branchId: string, message = "ده مش فرعك") {
  if (!actor.locationId || actor.locationId !== branchId) throw new ForbiddenError(message);
}

/** Contracts visible to the actor. */
export function scopeContracts(actor: Actor): Prisma.ContractWhereInput {
  switch (actor.role) {
    case "SALES":
      return { salesUserId: actor.id };
    case "BRANCH_MANAGER":
      return { branchId: actor.locationId ?? "00000000-0000-0000-0000-000000000000" };
    case "WAREHOUSE_MANAGER":
    case "CEO":
    case "ADMIN":
      return {};
    default:
      return { id: "00000000-0000-0000-0000-000000000000" };
  }
}

/** Production requests visible to the actor. */
export function scopeProduction(actor: Actor): Prisma.ProductionRequestWhereInput {
  switch (actor.role) {
    case "BRANCH_MANAGER":
      return { branchId: actor.locationId ?? "00000000-0000-0000-0000-000000000000" };
    case "SALES":
      return { contract: { salesUserId: actor.id } };
    case "FACTORY_MANAGER":
      // Follow-up 03: a division manager sees only his division; division-less sees both.
      return actor.factoryDivisionId ? { divisionId: actor.factoryDivisionId } : {};
    case "WAREHOUSE_MANAGER":
    case "CEO":
    case "ADMIN":
      return {};
    default:
      return { id: "00000000-0000-0000-0000-000000000000" };
  }
}

/** Whether the actor may see the customer's phone number (factory never does). */
export function canSeeCustomerPhone(actor: Pick<Actor, "role">) {
  return actor.role !== "FACTORY_MANAGER" && actor.role !== "COUNTER";
}

export const ROLE_AR: Record<Role, string> = {
  SALES: "سيلز",
  BRANCH_MANAGER: "مدير فرع",
  WAREHOUSE_MANAGER: "مدير المخزن",
  COUNTER: "عدّاد جرد",
  FACTORY_MANAGER: "مدير المصنع",
  CEO: "مدير الشركة",
  ADMIN: "أدمن",
};

/** Landing page per role. */
export const ROLE_HOME: Record<Role, string> = {
  SALES: "/stock",
  BRANCH_MANAGER: "/inbox",
  WAREHOUSE_MANAGER: "/warehouse",
  COUNTER: "/counts",
  FACTORY_MANAGER: "/factory",
  CEO: "/dashboard",
  ADMIN: "/admin",
};
