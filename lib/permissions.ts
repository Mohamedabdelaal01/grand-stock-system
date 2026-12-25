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
  "stock.target",
  "contract.create",
  "contract.view",
  "reservation.decide",
  "reservation.cancelPending",
  "reservation.cancelApproved",
  "contract.cancel",
  "contract.promisedDate",
  "contract.edit",
  "production.view",
  "production.create",
  "production.advance",
  "production.restock",
  "production.reorder",
  "production.cancel",
  "attachment.upload",
  "attachment.view",
  "production.receive",
  "production.reject",
  "quality.view",
  "return.record",
  "return.decide",
  "return.view",
  "maintenance.record",
  "maintenance.manage",
  "maintenance.view",
  "shortage.fillFromStock",
  "labels.print",
  "delivery.deliver",
  "delivery.partialApprove",
  "transfer.manage",
  "transfer.receive",
  "transfer.view",
  "transfer.approve",
  "borrow.decide",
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
  "units.bin",
  "units.parts",
  "admin.users",
  "user.signup.decide",
  "admin.locations",
  "admin.settings",
  "admin.view",
  "dashboard.view",
  "reports.view",
  "audit.view",
  "backup.view",
  "backup.export",
  "backup.run",
  "notifications.view",
] as const;
export type Action = (typeof ACTIONS)[number];

const R = (...roles: Role[]) => roles;

/** Admin "الصلاحيات" page: what each task is called, grouped like the system's menus. */
export const ACTION_AR: Record<Action, { label: string; group: string }> = {
  "stock.view": { label: "يشوف المخزون", group: "المخزون" },
  "stock.target": { label: "يحدد المخزن لازم يبقى فيه كام طقم من كل موديل", group: "المخزون" },
  "units.view": { label: "يشوف القطع وتفاصيلها", group: "المخزون" },
  "units.add": { label: "يضيف قطع جديدة للمخزون", group: "المخزون" },
  "units.opening": { label: "يسجّل رصيد افتتاحي / رصيد المعرض", group: "المخزون" },
  "units.condition": { label: "يغيّر حالة قطعة (تالفة، مفقودة…)", group: "المخزون" },
  "units.photos": { label: "يضيف صور للقطع", group: "المخزون" },
  "units.void": { label: "يلغي قطعة اتسجلت غلط", group: "المخزون" },
  "units.bin": { label: "يحدد مكان القطعة في المخزن (الباكية)", group: "المخزون" },
  "units.parts": { label: "يسجّل الأجزاء الناقصة من قطعة ويقفلها", group: "المخزون" },
  "labels.print": { label: "يطبع الملصقات", group: "المخزون" },
  "catalog.view": { label: "يشوف الكتالوج", group: "المخزون" },
  "catalog.edit": { label: "يعدّل الكتالوج", group: "المخزون" },
  "contract.create": { label: "يسجّل عقد جديد", group: "العقود" },
  "contract.view": { label: "يشوف العقود", group: "العقود" },
  "reservation.decide": { label: "يوافق أو يرفض حجز العقود", group: "العقود" },
  "reservation.cancelPending": { label: "يلغي حجز لسه ما اتوافقش عليه", group: "العقود" },
  "reservation.cancelApproved": { label: "يلغي حجز متوافق عليه", group: "العقود" },
  "contract.cancel": { label: "يلغي عقد", group: "العقود" },
  "contract.promisedDate": { label: "يغيّر ميعاد التسليم للعميل", group: "العقود" },
  "contract.edit": { label: "يعدّل العقد (بيانات العميل، يشيل أو يزوّد قطع، يغيّر لون)", group: "العقود" },
  "shortage.fillFromStock": { label: "يكمّل نواقص العقود من المخزون", group: "العقود" },
  "delivery.deliver": { label: "يسلّم العقود للعملاء", group: "العقود" },
  "delivery.partialApprove": { label: "يوافق على تسليم جزئي", group: "العقود" },
  "return.record": { label: "يسجّل مرتجع من عميل", group: "المرتجعات" },
  "return.decide": { label: "يقرر في المرتجع (بديل ولا لأ)", group: "المرتجعات" },
  "return.view": { label: "يشوف المرتجعات", group: "المرتجعات" },
  "maintenance.record": { label: "يسجّل طلب صيانة عند عميل", group: "الصيانة" },
  "maintenance.manage": { label: "يحدد مين يروح الصيانة وميعادها ويقفلها", group: "الصيانة" },
  "maintenance.view": { label: "يشوف طلبات الصيانة", group: "الصيانة" },
  "production.view": { label: "يشوف طلبات التصنيع", group: "المصنع" },
  "production.create": { label: "يعمل طلب تصنيع", group: "المصنع" },
  "attachment.upload": { label: "يرفع PDF العقد مع طلب التصنيع", group: "المصنع" },
  "attachment.view": { label: "يفتح ملفات الطلبات (PDF وصور)", group: "المصنع" },
  "production.advance": { label: "يحرّك طلبات التصنيع (بدأ، جاهز)", group: "المصنع" },
  "production.restock": { label: "يصنّع نواقص أطقم المخزن", group: "المصنع" },
  "production.reorder": { label: "يرتّب طابور المصنع (يقدّم طلب على طلب)", group: "المصنع" },
  "production.cancel": { label: "يلغي طلب تصنيع", group: "المصنع" },
  "production.receive": { label: "يستلم إنتاج المصنع في المخزن", group: "المصنع" },
  "production.reject": { label: "يرفض قطع من المصنع وقت الاستلام", group: "المصنع" },
  "quality.view": { label: "يشوف جودة المصنع", group: "المصنع" },
  "transfer.view": { label: "يشوف النقل والتحويلات", group: "النقل" },
  "transfer.manage": { label: "يعمل نقل ويبعته", group: "النقل" },
  "transfer.receive": { label: "يستلم النقل اللي جاي له", group: "النقل" },
  "transfer.approve": { label: "يوافق أو يرفض النقل", group: "النقل" },
  "borrow.decide": { label: "يوافق أو يرفض إن فرع ياخد من أرضية فرع تاني", group: "النقل" },
  "count.scan": { label: "يعدّ في الجرد", group: "الجرد" },
  "count.manage": { label: "يفتح جلسات الجرد", group: "الجرد" },
  "count.approve": { label: "يعتمد الجرد", group: "الجرد" },
  "dashboard.view": { label: "يشوف لوحة الشركة", group: "المتابعة" },
  "reports.view": { label: "يشوف التقارير", group: "المتابعة" },
  "audit.view": { label: "يشوف سجل العمليات", group: "المتابعة" },
  "notifications.view": { label: "يشوف الإشعارات", group: "المتابعة" },
  "user.signup.decide": { label: "يوافق على حسابات السيلز الجديدة", group: "الإدارة" },
  "admin.view": { label: "يدخل صفحات الإدارة", group: "الإدارة" },
  "admin.users": { label: "يضيف ويعدّل الحسابات وصلاحياتها", group: "الإدارة" },
  "admin.locations": { label: "يعدّل الفروع والمخازن", group: "الإدارة" },
  "admin.settings": { label: "يغيّر إعدادات السيستم", group: "الإدارة" },
  "backup.view": { label: "يشوف حالة النسخ الاحتياطي", group: "الإدارة" },
  "backup.export": { label: "ينزّل نسخة Excel كاملة", group: "الإدارة" },
  "backup.run": { label: "يعمل نسخة احتياطية دلوقتي", group: "الإدارة" },
};

export const MATRIX: Record<Action, readonly Role[]> = {
  "stock.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  /** Owner 2026-12-21: sets per model the warehouse should hold (the factory makes up the rest). */
  "stock.target": R("CEO", "ADMIN"),
  "contract.create": R("SALES", "BRANCH_MANAGER"),
  "contract.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "CEO", "ADMIN"),
  "reservation.decide": R("BRANCH_MANAGER"),
  "reservation.cancelPending": R("SALES", "BRANCH_MANAGER"),
  "reservation.cancelApproved": R("BRANCH_MANAGER"),
  "contract.cancel": R("BRANCH_MANAGER"),
  "contract.promisedDate": R("BRANCH_MANAGER"),
  /** Owner 2026-12-21 (DECISIONS 113): only the contract branch's manager edits a contract. */
  "contract.edit": R("BRANCH_MANAGER"),
  "production.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN", "SALES"),
  "production.create": R("BRANCH_MANAGER"),
  "production.advance": R("FACTORY_MANAGER"),
  "production.restock": R("FACTORY_MANAGER"),
  /** Owner 2026-12-18: the order the factory makes waiting requests in (daily capacity queue). */
  "production.reorder": R("FACTORY_MANAGER", "CEO"),
  "production.cancel": R("BRANCH_MANAGER", "FACTORY_MANAGER"),
  "attachment.upload": R("BRANCH_MANAGER"),
  "attachment.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "production.receive": R("WAREHOUSE_MANAGER"),
  "production.reject": R("WAREHOUSE_MANAGER"),
  "quality.view": R("FACTORY_MANAGER", "CEO", "ADMIN"),
  "return.record": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER"),
  "return.decide": R("BRANCH_MANAGER"),
  "return.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  /** Owner 2026-12-21 (DECISIONS 114): maintenance at the customer's home after delivery. */
  "maintenance.record": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER"),
  "maintenance.manage": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER"),
  "maintenance.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "CEO", "ADMIN"),
  "shortage.fillFromStock": R("BRANCH_MANAGER"),
  "labels.print": R("WAREHOUSE_MANAGER", "ADMIN"),
  "delivery.deliver": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "delivery.partialApprove": R("BRANCH_MANAGER"),
  "transfer.manage": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "transfer.receive": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER"),
  "transfer.view": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "CEO"),
  /** Owner 2026-12-16: every move between showrooms and the warehouse waits for the CEO. */
  "transfer.approve": R("CEO"),
  /** Owner 2026-12-17: a branch selling another showroom's displayed set waits for the CEO. */
  "borrow.decide": R("CEO"),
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
  /** DECISIONS 106: the bay inside the warehouse. */
  "units.bin": R("WAREHOUSE_MANAGER", "ADMIN"),
  /** DECISIONS 106: a part missing from a piece. A branch manager: pieces in his showroom only. */
  "units.parts": R("WAREHOUSE_MANAGER", "BRANCH_MANAGER", "ADMIN"),
  "admin.users": R("ADMIN"),
  "user.signup.decide": R("BRANCH_MANAGER", "ADMIN"),
  "admin.locations": R("ADMIN"),
  "admin.settings": R("ADMIN"),
  "admin.view": R("CEO", "ADMIN"),
  "dashboard.view": R("CEO", "ADMIN"),
  "reports.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "audit.view": R("BRANCH_MANAGER", "WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN"),
  "backup.view": R("CEO", "ADMIN"),
  "backup.export": R("CEO", "ADMIN"),
  "backup.run": R("ADMIN"),
  "notifications.view": R("SALES", "BRANCH_MANAGER", "WAREHOUSE_MANAGER", "COUNTER", "FACTORY_MANAGER", "CEO", "ADMIN"),
};

/** What `can()` needs: the role plus the account's own grants and denies (admin "الصلاحيات"). */
export type PermSubject = Pick<Actor, "role"> & { grants?: readonly string[] | null; denies?: readonly string[] | null };

const BRANCH_ROLES: readonly Role[] = ["SALES", "BRANCH_MANAGER"];
const NON_BRANCH_ORDER: readonly Role[] = ["WAREHOUSE_MANAGER", "FACTORY_MANAGER", "CEO", "ADMIN", "COUNTER"];
export const isBranchRole = (role: Role) => BRANCH_ROLES.includes(role);

/**
 * Owner 2026-12-16: a task given to an account outside its role follows the rules of the role it
 * belongs to. A showroom account (sales / branch manager) doing a branch task does it as that
 * branch's manager, on its own branch only; anything else follows the task's own role (e.g. a
 * salesman given "استلام إنتاج المصنع" receives like the warehouse manager).
 * Null: the task can't be given to this role (a branch-only task for an account with no branch).
 */
export function grantRole(role: Role, action: Action): Role | null {
  const home = MATRIX[action];
  if (home.includes(role)) return role;
  if (isBranchRole(role)) {
    if (home.includes("BRANCH_MANAGER")) return "BRANCH_MANAGER";
    if (home.includes("SALES")) return "SALES";
  }
  return NON_BRANCH_ORDER.find((r) => home.includes(r)) ?? null;
}

/** The role whose rules apply when this account does the task; null = not allowed. */
export function roleFor(actor: PermSubject | null | undefined, action: Action): Role | null {
  if (!actor) return null;
  if (actor.denies?.includes(action)) return null;
  if (MATRIX[action].includes(actor.role)) return actor.role;
  if (actor.grants?.includes(action)) return grantRole(actor.role, action);
  return null;
}

export function can(actor: PermSubject | null | undefined, action: Action): boolean {
  return roleFor(actor, action) !== null;
}

/** The account does this task under the rules of `role` (its own role or a granted task). */
export function actsAs(actor: PermSubject | null | undefined, action: Action, role: Role): boolean {
  return roleFor(actor, action) === role;
}

/** Every role whose rules the account follows for at least one task (its own role first). */
export function actingRoles(actor: PermSubject): Role[] {
  const out = new Set<Role>([actor.role]);
  for (const g of actor.grants ?? []) {
    if (!isAction(g) || actor.denies?.includes(g)) continue;
    const r = grantRole(actor.role, g);
    if (r) out.add(r);
  }
  return [...out];
}

export const isAction = (x: string): x is Action => (ACTIONS as readonly string[]).includes(x);

export function assertCan(actor: PermSubject, action: Action, message?: string) {
  if (!can(actor, action)) throw new ForbiddenError(message);
}

export function assertOwnBranch(actor: Actor, branchId: string, message = "ده مش فرعك") {
  if (!actor.locationId || actor.locationId !== branchId) throw new ForbiddenError(message);
}

const NONE = "00000000-0000-0000-0000-000000000000";

/** OR of the scopes of every role the account acts as; `{}` wins, "nothing" (null) drops out. */
export function unionScope<T extends object>(actor: Actor, one: (role: Role) => T | null): T {
  const parts: T[] = [];
  for (const role of actingRoles(actor)) {
    const w = one(role);
    if (!w) continue;
    if (!Object.keys(w).length) return {} as T;
    parts.push(w);
  }
  if (!parts.length) return { id: NONE } as T;
  return (parts.length === 1 ? parts[0] : { OR: parts }) as T;
}

/** Contracts visible to the actor. */
export function scopeContracts(actor: Actor): Prisma.ContractWhereInput {
  return unionScope<Prisma.ContractWhereInput>(actor, (role) => {
    switch (role) {
      case "SALES":
        return { salesUserId: actor.id };
      case "BRANCH_MANAGER":
        // DECISIONS 93: also contracts that took pieces from his showroom's display (he hands them over).
        return actor.locationId
          ? {
              OR: [
                { branchId: actor.locationId },
                { reservations: { some: { source: "DISPLAY_BORROW", approverLocationId: actor.locationId, status: { in: ["PENDING", "APPROVED"] } } } },
              ],
            }
          : null;
      case "WAREHOUSE_MANAGER":
      case "CEO":
      case "ADMIN":
        return {};
      default:
        return null;
    }
  });
}

/** Maintenance requests visible to the actor (DECISIONS 114): like the contracts they belong to. */
export function scopeMaintenance(actor: Actor): Prisma.MaintenanceRequestWhereInput {
  return unionScope<Prisma.MaintenanceRequestWhereInput>(actor, (role) => {
    switch (role) {
      case "SALES":
        return { contract: { salesUserId: actor.id } };
      case "BRANCH_MANAGER":
        return actor.locationId ? { branchId: actor.locationId } : null;
      case "WAREHOUSE_MANAGER":
      case "CEO":
      case "ADMIN":
        return {};
      default:
        return null;
    }
  });
}

/** Production requests visible to the actor. */
export function scopeProduction(actor: Actor): Prisma.ProductionRequestWhereInput {
  return unionScope<Prisma.ProductionRequestWhereInput>(actor, (role) => {
    switch (role) {
      case "BRANCH_MANAGER":
        return actor.locationId ? { branchId: actor.locationId } : null;
      case "SALES":
        return { contract: { salesUserId: actor.id } };
      case "FACTORY_MANAGER":
        // Follow-up 03: a division manager sees only his division; division-less sees both.
        return actor.role === "FACTORY_MANAGER" && actor.factoryDivisionId ? { divisionId: actor.factoryDivisionId } : {};
      case "WAREHOUSE_MANAGER":
      case "CEO":
      case "ADMIN":
        return {};
      default:
        return null;
    }
  });
}

/** The branch manager's "المطلوب مني" page: his role, or branch-manager tasks given to the account. */
export function canUseInbox(actor: PermSubject & { locationId?: string | null }) {
  if (!actor.locationId) return false;
  return actor.role === "BRANCH_MANAGER" || actsAs(actor, "reservation.decide", "BRANCH_MANAGER") || actsAs(actor, "production.create", "BRANCH_MANAGER");
}

/** The factory pages (المطلوب، الطلبات، عقود مشتركة): factory managers, the CEO/ADMIN, or anyone given factory work. */
export function canSeeFactory(actor: PermSubject) {
  return actor.role === "FACTORY_MANAGER" || can(actor, "production.advance") || can(actor, "dashboard.view");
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

/** Landing page: the same simple page for every role (DECISIONS 123). */
export const ROLE_HOME: Record<Role, string> = {
  SALES: "/home",
  BRANCH_MANAGER: "/home",
  WAREHOUSE_MANAGER: "/home",
  COUNTER: "/home",
  FACTORY_MANAGER: "/home",
  CEO: "/home",
  ADMIN: "/home",
};
