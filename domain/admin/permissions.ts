import { z } from "zod";
import { prisma, withTx } from "@/lib/db";
import type { Role } from "@/lib/generated/prisma/enums";
import type { Actor } from "@/domain/core/actor";
import { audit } from "@/domain/core/audit";
import { DomainError, NotFoundError } from "@/domain/core/errors";
import { uuidSchema } from "@/domain/core/validation";
import { ACTION_AR, ACTIONS, MATRIX, ROLE_AR, assertCan, grantRole, isAction, isBranchRole, type Action } from "@/lib/permissions";

/**
 * Owner 2026-12-16: ADMIN turns any task of an account's role off, or gives the account a task of
 * another role (after a warning that names that role). A showroom account does branch tasks on its
 * own branch only; a task of the warehouse / factory / CEO is done the way that role does it.
 */
export const permissionsSchema = z.object({
  requestId: z.string().uuid().optional(),
  userId: uuidSchema,
  /** The full set of tasks that should be ON for this account. */
  on: z.array(z.string()).max(ACTIONS.length),
});

/** ADMIN can't lock himself out of the page that turns things back on. */
const SELF_KEEP: readonly Action[] = ["admin.view", "admin.users"];

export type PermissionRow = {
  action: Action;
  label: string;
  group: string;
  /** Part of the role: on unless turned off. */
  inRole: boolean;
  on: boolean;
  /** Can't be given to this account (a branch task for an account with no branch). */
  blockedReason: string | null;
  /** Shown before giving a task of another role. */
  warning: string | null;
};

const rolesText = (roles: readonly Role[]) => roles.map((r) => ROLE_AR[r]).join(" و");

/** The rows of the "الصلاحيات" page for one account, in menu order. */
export function permissionRows(u: { nameAr: string; role: Role; locationName: string | null; grants: readonly string[]; denies: readonly string[] }): PermissionRow[] {
  return ACTIONS.map((action) => {
    const inRole = MATRIX[action].includes(u.role);
    const as = grantRole(u.role, action);
    const needsBranch = !inRole && as !== null && isBranchRole(as) && !isBranchRole(u.role);
    const blockedReason = inRole ? null : as === null || needsBranch ? "المهمة دي للفروع بس — الحساب ده مش مربوط بفرع" : null;
    let warning: string | null = null;
    if (!inRole && !blockedReason && as) {
      warning = `المهمة دي أصلاً لـ${rolesText(MATRIX[action])}. متأكد إنك عايز تديها لـ${u.nameAr} (${ROLE_AR[u.role]})؟`;
      warning += isBranchRole(as)
        ? ` هيعملها على فرعه بس${u.locationName ? ` (${u.locationName})` : ""}.`
        : ` هيعملها زي ${ROLE_AR[as]} بالظبط.`;
    }
    return {
      action,
      label: ACTION_AR[action].label,
      group: ACTION_AR[action].group,
      inRole,
      on: inRole ? !u.denies.includes(action) : u.grants.includes(action) && !blockedReason,
      blockedReason,
      warning,
    };
  });
}

export async function userPermissions(actor: Actor, userId: string) {
  assertCan(actor, "admin.view");
  const u = await prisma.user.findUnique({ where: { id: userId }, include: { location: true } });
  if (!u) throw new NotFoundError("الحساب مش موجود");
  return {
    user: { id: u.id, nameAr: u.nameAr, role: u.role, locationName: u.location?.nameAr ?? null, isActive: u.isActive },
    rows: permissionRows({ nameAr: u.nameAr, role: u.role, locationName: u.location?.nameAr ?? null, grants: u.permGrants, denies: u.permDenies }),
  };
}

/** Save the account's tasks: role tasks left off become denies, other roles' tasks become grants. Audited. */
export async function saveUserPermissions(actor: Actor, raw: z.input<typeof permissionsSchema>) {
  assertCan(actor, "admin.users", "الصلاحيات للأدمن بس");
  const input = permissionsSchema.parse(raw);
  const on = new Set(input.on.filter(isAction));
  return withTx(async (tx) => {
    await tx.$queryRaw`SELECT id FROM users WHERE id = ${input.userId}::uuid FOR UPDATE`;
    const u = await tx.user.findUnique({ where: { id: input.userId }, include: { location: true } });
    if (!u) throw new NotFoundError("الحساب مش موجود");
    const rows = permissionRows({ nameAr: u.nameAr, role: u.role, locationName: u.location?.nameAr ?? null, grants: u.permGrants, denies: u.permDenies });
    const grants: Action[] = [];
    const denies: Action[] = [];
    for (const r of rows) {
      if (r.inRole) {
        if (!on.has(r.action)) denies.push(r.action);
      } else if (on.has(r.action)) {
        if (r.blockedReason) throw new DomainError(`"${r.label}": ${r.blockedReason}`, "PERMISSION_NEEDS_BRANCH");
        grants.push(r.action);
      }
    }
    if (u.id === actor.id && SELF_KEEP.some((a) => denies.includes(a))) {
      throw new DomainError("مينفعش تقفل على نفسك صفحة المستخدمين — اطلب من أدمن تاني");
    }
    const before = { grants: u.permGrants, denies: u.permDenies };
    const after = { grants, denies };
    if (JSON.stringify(before) === JSON.stringify(after)) return { changed: false, grants, denies };
    await tx.user.update({ where: { id: u.id }, data: { permGrants: grants, permDenies: denies } });
    const label = (a: string) => (isAction(a) ? ACTION_AR[a].label : a);
    await audit(tx, actor, "user.permissions", "user", u.id, before, {
      ...after,
      added: grants.filter((g) => !u.permGrants.includes(g)).map(label),
      removedGrants: u.permGrants.filter((g) => !grants.includes(g as Action)).map(label),
      turnedOff: denies.filter((d) => !u.permDenies.includes(d)).map(label),
      turnedBackOn: u.permDenies.filter((d) => !denies.includes(d as Action)).map(label),
    });
    return { changed: true, grants, denies };
  });
}
